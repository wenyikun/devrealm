import type { Provider, Usage } from '@devrealm/ai';
import { GameError, narrativeSchema, type GenerationOptions, type NarrationInput, type Narrator } from '@devrealm/core';
import { buildMessages } from '../context';
import { turnMetadataInstructions } from '../prompts';
import { readTurnMetadata, TurnOutput } from './output';

export class NarrativeGenerator implements Narrator {
  constructor(private readonly provider: Provider) {}

  async generate(input: NarrationInput, options?: GenerationOptions) {
    const output = new TurnOutput(options?.onText);
    const completion = await this.provider.complete({
      messages: buildMessages(input),
      signal: options?.signal,
      onText: delta => output.append(delta),
    });

    options?.signal?.throwIfAborted();
    const metadata = readTurnMetadata(output.metadata ?? '');
    const body = output.body.trim() || metadata.body;
    if (!body) throw new GameError('invalid', '模型未返回可用的续写正文，请重试。');
    if (body.length > 11_000) throw new GameError('invalid', '模型返回的正文过长，请重试。');

    let proposal = metadata.proposal;
    let usage = completion.usage;
    if (!proposal) {
      const repaired = await this.repairMetadata(input, body, options?.signal);
      proposal = repaired.proposal;
      usage = combineUsage(usage, repaired.usage);
    }
    options?.signal?.throwIfAborted();
    const result = narrativeSchema.parse({...proposal, body, model:{name:completion.model, usage}});
    if (!output.body.trim()) options?.onText?.(body);
    return result;
  }

  private async repairMetadata(input: NarrationInput, body: string, signal?: AbortSignal) {
    let text = '';
    const deadline = AbortSignal.timeout(25_000);
    const repairSignal = signal ? AbortSignal.any([signal, deadline]) : deadline;
    try {
      const completion = await this.provider.complete({
        messages: [
          {
            role:'system',
            content:[
              '根据已完成的正文补录本回合的结构化记录，只输出一个 JSON 对象。若正文只有报错提示或明显中断，输出 {}。按原文提取场景变化和发生的事实，保持已知事实一致。时间不明确时用 0，原地时沿用当前地点。',
              turnMetadataInstructions,
            ].join('\n'),
          },
          {
            role:'user',
            content:JSON.stringify({
              player:input.state.player, previousScene:input.state.scene, facts:input.facts,
              action:input.action, body,
            }),
          },
        ],
        signal:repairSignal,
        onText: delta => {
          text += delta;
          if (text.length > 16_000) throw incompleteTurn();
        },
      });
      repairSignal.throwIfAborted();
      const {proposal} = readTurnMetadata(text);
      if (proposal) return {proposal, usage:completion.usage};
    } catch (error) {
      signal?.throwIfAborted();
      if (deadline.aborted) throw new GameError('invalid', '正文已生成，补录回合记录超时，请重试。');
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
