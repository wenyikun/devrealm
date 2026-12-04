import { z } from 'zod';
import { readSse } from '../streaming/sse';
import type { CompletionRequest, Provider, Usage } from './types';

export type OpenAISettings = { endpoint: string; key: string; model: string; sendUsage?: boolean };
const responseEvent = z.object({
  model: z.string().optional(),
  error: z.unknown().optional(),
  choices: z.array(z.object({
    index: z.number().optional(),
    delta: z.object({content: z.string().nullish()}).optional(),
    finish_reason: z.string().nullish(),
  })).optional(),
  usage: z.object({
    prompt_tokens: z.number().int().nonnegative().optional(),
    completion_tokens: z.number().int().nonnegative().optional(),
    total_tokens: z.number().int().nonnegative().optional(),
  }).nullish(),
});

export function chatCompletionsUrl(endpoint: string) {
  let url: URL;
  try { url = new URL(endpoint); } catch { throw new Error('请输入有效的模型接口地址。'); }
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if ((url.protocol !== 'https:' && !(local && url.protocol === 'http:'))
    || url.username || url.password || url.search || url.hash) {
    throw new Error('模型接口需使用 HTTPS，本机接口可以使用 HTTP。');
  }
  const path = url.pathname.replace(/\/+$/, '');
  if (!path.endsWith('/chat/completions')) url.pathname = path + '/chat/completions';
  return url.toString();
}

export class OpenAICompatibleProvider implements Provider {
  constructor(private readonly config: OpenAISettings, private readonly transport = fetch) {}

  async complete(request: CompletionRequest) {
    const timeout = AbortSignal.timeout(150_000);
    const signal = request.signal ? AbortSignal.any([request.signal, timeout]) : timeout;
    try {
      const response = await this.transport(chatCompletionsUrl(this.config.endpoint), {
        method: 'POST', redirect: 'error', signal,
        headers: {
          'Content-Type': 'application/json', Accept: 'text/event-stream',
          ...(this.config.key ? {Authorization: 'Bearer ' + this.config.key} : {}),
        },
        body: JSON.stringify({
          model: this.config.model, messages: request.messages, stream: true,
          ...(this.config.sendUsage ? {stream_options: {include_usage: true}} : {}),
        }),
      });
      if (!response.ok) {
        await response.body?.cancel().catch(() => undefined);
        if (response.status === 401 || response.status === 403) throw new Error('模型服务拒绝了请求，请检查 API Key 和权限。');
        if (response.status === 429) throw new Error('模型服务暂时限流，请稍后重试。');
        throw new Error('模型服务返回 HTTP ' + response.status + '，请检查模型和接口地址。');
      }
      if (!response.body || !response.headers.get('content-type')?.includes('text/event-stream')) {
        throw new Error('模型接口没有返回 SSE 正文流。');
      }

      let finished = false;
      let model = this.config.model;
      let usage: Usage | undefined;
      for await (const data of readSse(response.body)) {
        signal.throwIfAborted();
        if (data.trim() === '[DONE]') { finished = true; break; }
        let json: unknown;
        try { json = JSON.parse(data); } catch { throw new Error('模型返回了无法读取的流数据。'); }
        const event = responseEvent.safeParse(json);
        if (!event.success || event.data.error) throw new Error('模型服务在续写过程中返回了错误。');
        const value = event.data;
        model = value.model?.trim().slice(0, 160) || model;
        if (value.usage) usage = {
          inputTokens: value.usage.prompt_tokens,
          outputTokens: value.usage.completion_tokens,
          totalTokens: value.usage.total_tokens,
        };
        const choice = value.choices?.find(item => (item.index ?? 0) === 0);
        if (choice?.delta?.content) request.onText(choice.delta.content);
        if (choice?.finish_reason === 'stop') finished = true;
        else if (choice?.finish_reason) throw new Error('模型提前结束了续写，请重试。');
      }
      signal.throwIfAborted();
      if (!finished) throw new Error('模型连接在续写完成前中断，请重试。');
      return {model, usage};
    } catch (error) {
      request.signal?.throwIfAborted();
      if (timeout.aborted) throw new Error('模型等候超时，请重试。');
      if (error instanceof TypeError) throw new Error('无法连接模型服务，请检查地址和网络。');
      throw error;
    }
  }
}
