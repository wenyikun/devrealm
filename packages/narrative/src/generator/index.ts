import { withTimeout, type Provider, type Usage } from '@devrealm/ai';
import { GameError, narrativeSchema, type GenerationOptions, type NarrationDraft, type NarrationInput, type Narrator } from '@devrealm/core';
import { buildMessages, formatSceneTime, protagonistGender } from '../context';
import { actionOptionsPrompt, turnMetadataInstructions } from '../prompts';
import { readActionOptions, readTurnMetadata, TurnOutput } from './output';

export class NarrativeGenerator implements Narrator {
  constructor(private readonly provider: Provider) {}

  async generate(input: NarrationInput, options?: GenerationOptions) {
    const {retry, signal, onDraft} = options ?? {};
    signal?.throwIfAborted();
    const draft = retry?.draft ?? await this.generateDraft(input, options);
    signal?.throwIfAborted();
    onDraft?.(draft);

    const metadata = readTurnMetadata(draft.metadata ?? '', input.state.scene.minute);
    let proposal = metadata.proposal;
    let model = draft.model;
    if (retry || !proposal?.options.length) {
      options?.onRepair?.();
      const repaired = await this.repairMetadata(input, draft.body, metadata, {
        signal, reason:retry?.reason,
        onPartial: (record, usage) => {
          model = {...model, usage:combineUsage(model.usage, usage)};
          onDraft?.({body:draft.body, metadata:JSON.stringify(record), model});
        },
      });
      if (repaired) {
        proposal = repaired.proposal;
        model = {...model, usage:combineUsage(model.usage, repaired.usage)};
        onDraft?.({body:draft.body, metadata:JSON.stringify(repaired.record), model});
      }
    }
    signal?.throwIfAborted();
    return narrativeSchema.parse({...proposal, body:draft.body, model});
  }

  private async generateDraft(input: NarrationInput, options?: GenerationOptions): Promise<NarrationDraft> {
    const output = new TurnOutput(options?.onText);
    const completion = await withTimeout(signal => this.provider.complete({
      messages: buildMessages(input),
      signal,
      onText: delta => {
        if (!signal.aborted) output.append(delta);
      },
    }), {
      signal: options?.signal, ms: 300_000, error: new Error('模型正文生成超时，请重试。'),
    });

    options?.signal?.throwIfAborted();
    output.finish();
    const streamedBody = output.body.trim();
    const body = streamedBody || readTurnMetadata(output.metadata ?? '', input.state.scene.minute).body;
    if (!body) throw new GameError('invalid', '模型未返回可用的续写正文，请重试。');
    if (body.length > 11_000) throw new GameError('invalid', '模型返回的正文过长，请重试。');
    if (!streamedBody) options?.onText?.(body);
    return {body, metadata:output.metadata, model:{name:completion.model, usage:completion.usage}};
  }

  private async repairMetadata(input: NarrationInput, body: string, metadata: ReturnType<typeof readTurnMetadata>, {
    signal, reason, onPartial,
  }: {signal?: AbortSignal; reason?: string; onPartial?: (record: Record<string, unknown>, usage?: Usage) => void}) {
    const {draft, proposal:current, invalidFields, invalidDetails} = metadata;
    const player = {...input.state.player, gender:protagonistGender};
    const optionsOnly = current && !reason;
    const clockOnly = invalidFields?.includes('scene.endTime')
      && invalidFields.every(field => field === 'scene.endTime' || field === 'options');
    const knownCharacters = input.state.story?.characters.length
      ? input.state.story.characters.map(({id, name}) => ({id, name})) : undefined;
    let text = '';
    try {
      const completion = await withTimeout(repairSignal => this.provider.complete({
        messages: [
          {
            role:'system',
            content:optionsOnly ? actionOptionsPrompt : [
              '根据已完成的正文补录本回合的结构化记录，只输出一个 JSON 对象。若正文只有报错提示或明显中断，输出 {}。',
              '若有 draft，只输出缺失或有误的字段，直接使用原字段名，程序会合并补录结果。invalidFields、invalidDetails 和 validationError 指出具体需要修正的问题。补录列表时输出修正后的整个列表，无有效条目时用 []；若需清除 draft 中有误的可选字段（如 realm、title、recap、story），将其设为 null。若没有 draft，先写完整 scene，再按正文提取行动建议、事实和有明确依据的人物或故事进展。',
              '以原正文中的行动结果为准。修复人物引用时使用 knownCharacters 或本轮新增档案的 ID。主角参与经历通过 playerInvolved 标记。facts 只保留本回合新增事实；若 validationError 指出某条 fact ID 冲突，删除改写旧事的条目或为新事实换一个新 ID。',
              '若 draft 里只有 options，沿用这些建议，根据正文补全 scene、facts 以及有明确依据的其他回合记录。',
              'previousSceneTime 是本轮开场时刻。若原地未动，location 沿用 previousScene.location。幕后未写明的进展省略。',
              turnMetadataInstructions,
            ].join('\n'),
          },
          {
            role:'user',
            content:JSON.stringify(optionsOnly ? {
              player:{...player, realm:current.realm ?? player.realm},
              scene:current.scene, facts:current.facts, action:input.action, body,
            } : {
              player, previousScene:input.state.scene, previousSceneTime:formatSceneTime(input.state.scene.minute),
              facts:input.facts, memory:input.memory, action:input.action, body, draft, invalidFields, invalidDetails,
              validationError:reason, knownCharacters,
            }),
          },
        ],
        signal:repairSignal,
        onText: delta => {
          if (repairSignal.aborted) return;
          text += delta;
          if (text.length > 16_000) throw incompleteTurn();
        },
      }), {
        signal, ms: optionsOnly ? 20_000 : 90_000,
        error: new GameError('invalid', optionsOnly ? '补齐行动建议超时。' : '正文已生成，但补录回合记录超时，请重试。'),
      });
      if (optionsOnly) {
        const options = readActionOptions(text);
        return {proposal:{...current, options}, record:{...draft, options}, usage:completion.usage};
      }
      const {proposal, draft:record, invalidFields:remaining, invalidDetails:remainingDetails} = readTurnMetadata(
        text, input.state.scene.minute, draft, clockOnly,
      );
      if (proposal) return {proposal, record, usage:completion.usage};
      if (record && Object.keys(record).length && (!draft || (remaining?.length ?? Infinity) < (invalidFields?.length ?? Infinity))) {
        onPartial?.(record, completion.usage);
      }
      if (remaining?.includes('scene.endTime')) {
        throw new GameError('invalid', '回合记录的收场时刻无效，请重试补录。');
      }
      console.warn('[devrealm] 补录回合记录未通过校验', {
        remaining, remainingDetails, textLength: text.length,
      });
    } catch (error) {
      signal?.throwIfAborted();
      if (optionsOnly) return;
      if (error instanceof GameError) throw error;
      if (error instanceof Error) throw new GameError('invalid', '补录回合记录失败。' + error.message);
    }
    throw incompleteTurn();
  }
}

function incompleteTurn() {
  return new GameError('invalid', '已生成正文，但未能补全完整的回合记录，请重试。');
}

function combineUsage(first: Usage | undefined, second: Usage | undefined): Usage | undefined {
  if (!first || !second) return;
  const sum = (a?: number, b?: number) => a !== undefined && b !== undefined ? a + b : undefined;
  return {
    inputTokens:sum(first.inputTokens, second.inputTokens),
    outputTokens:sum(first.outputTokens, second.outputTokens),
    totalTokens:sum(first.totalTokens, second.totalTokens),
  };
}
