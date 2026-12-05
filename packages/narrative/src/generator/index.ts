import { withTimeout, type Provider, type Usage } from '@devrealm/ai';
import { GameError, narrativeSchema, type GenerationOptions, type NarrationInput, type Narrator } from '@devrealm/core';
import { buildMessages } from '../context';
import { turnMetadataInstructions } from '../prompts';
import { readTurnMetadata, TurnOutput } from './output';

export class NarrativeGenerator implements Narrator {
  constructor(private readonly provider: Provider) {}

  async generate(input: NarrationInput, options?: GenerationOptions) {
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
    const metadata = readTurnMetadata(output.metadata ?? '');
    const body = output.body.trim() || metadata.body;
    if (!body) throw new GameError('invalid', '模型未返回可用的续写正文，请重试。');
    if (body.length > 11_000) throw new GameError('invalid', '模型返回的正文过长，请重试。');
    if (!output.body.trim()) options?.onText?.(body);

    let proposal = metadata.proposal;
    let usage = completion.usage;
    if (!proposal) {
      options?.onRepair?.();
      const repaired = await this.repairMetadata(input, body, metadata, options?.signal);
      proposal = repaired.proposal;
      usage = combineUsage(usage, repaired.usage);
    }
    options?.signal?.throwIfAborted();
    return narrativeSchema.parse({...proposal, body, model:{name:completion.model, usage}});
  }

  private async repairMetadata(input: NarrationInput, body: string, metadata: ReturnType<typeof readTurnMetadata>, signal?: AbortSignal) {
    const {draft, invalidFields} = metadata;
    let text = '';
    try {
      const completion = await withTimeout(repairSignal => this.provider.complete({
        messages: [
          {
            role:'system',
            content:[
              '根据已完成的正文补录本回合的结构化记录，只输出一个 JSON 对象。若正文只有报错提示或明显中断，输出 {}。',
              '若有 draft，只输出缺失或有误的字段，直接使用原字段名，程序会合并补录结果。invalidFields 指出需要修正的位置。补录列表时输出修正后的整个列表。若没有 draft，先写完整 scene，再按正文提取行动建议、事实和有明确依据的人物或故事进展。',
              'scene 记录正文结束时的情形。若原地未动，location 沿用 previousScene.location；时间不明确时用 0；present 填结束时仍在场的人物姓名。幕后未写明的进展省略。',
              turnMetadataInstructions,
            ].join('\n'),
          },
          {
            role:'user',
            content:JSON.stringify({
              player:input.state.player, previousScene:input.state.scene, facts:input.facts, memory:input.memory,
              action:input.action, body, draft, invalidFields,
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
        signal, ms: 90_000, error: new GameError('invalid', '正文已生成，但补录回合记录超时，请重试。'),
      });
      const {proposal} = readTurnMetadata(text, draft);
      if (proposal) return {proposal, usage:completion.usage};
    } catch (error) {
      signal?.throwIfAborted();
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
