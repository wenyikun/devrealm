import { createModels, type Api, type Model } from '@earendil-works/pi-ai';
import { anthropicProvider } from '@earendil-works/pi-ai/providers/anthropic';
import { deepseekProvider } from '@earendil-works/pi-ai/providers/deepseek';
import { googleProvider } from '@earendil-works/pi-ai/providers/google';
import { openaiProvider } from '@earendil-works/pi-ai/providers/openai';
import { openrouterProvider } from '@earendil-works/pi-ai/providers/openrouter';
import type { Provider } from './types';
import type { PiCatalogModel } from './pi-catalog';

const providers = {
  deepseek: deepseekProvider(),
  openai: openaiProvider(),
  anthropic: anthropicProvider(),
  google: googleProvider(),
  openrouter: openrouterProvider(),
};
export type PiProviderId = keyof typeof providers;
const models = createModels();
for (const provider of Object.values(providers)) models.setProvider(provider);

export function listPiModels(provider: PiProviderId, catalog?: PiCatalogModel[]) {
  const entries = catalog?.filter(model => catalogModel(provider, model));
  return (entries ?? models.getModels(provider)).map(({id, name}) => ({id, name}));
}

function catalogModel(provider: PiProviderId, entry: PiCatalogModel): Model<Api> | undefined {
  const builtin = models.getModel(provider, entry.id);
  const matching = builtin?.api === entry.api ? builtin : undefined;
  const endpoint = matching ?? models.getModels(provider).find(model => model.api === entry.api);
  // The catalog can update model metadata. Credentials stay on the SDK's built-in endpoints.
  if (endpoint) return {...matching, ...entry, provider, baseUrl:endpoint.baseUrl};
}

export function piProvider(provider: PiProviderId, id: string, key: string, reportUsage: boolean, entry?: PiCatalogModel): Provider | undefined {
  const model = (entry && catalogModel(provider, entry)) || models.getModel(provider, id);
  if (!model) return;

  return {
    async complete(request) {
      const timeout = AbortSignal.timeout(150_000);
      const signal = request.signal ? AbortSignal.any([request.signal, timeout]) : timeout;
      signal.throwIfAborted();
      let status: number | undefined;
      const safeFetch: typeof fetch = async (input, options) => {
        const response = await fetch(input, {...options, redirect:'error'});
        status = response.status;
        return response;
      };
      const timestamp = Date.now();
      const stream = models.stream(model, {
        messages: request.messages.map(message => ({...message, timestamp})),
      }, {
        apiKey: key, signal, maxRetries: 0,
        // Gemini's SDK owns its transport and accepts only the default fetch.
        ...(provider === 'google' ? {} : {fetch:safeFetch}),
      });
      let hasText = false;
      for await (const event of stream) {
        if (signal.aborted) break;
        if (event.type === 'text_delta') {
          if (event.delta.trim()) hasText = true;
          request.onText(event.delta);
        }
      }
      request.signal?.throwIfAborted();
      if (timeout.aborted) throw new Error('模型等候超时，请重试。');
      const result = await stream.result();
      if (status === 401 || status === 403) throw new Error('模型服务拒绝了请求，请检查 API Key 和权限。');
      if (status === 429) throw new Error('模型服务暂时限流，请稍后重试。');
      if (result.stopReason === 'length') throw new Error('续写已达到模型输出上限，请重试或切换模型。');
      if (result.stopReason !== 'stop') throw new Error('模型未完成请求，请检查网络、模型和账号权限。');
      if (!hasText) throw new Error('模型没有返回文本，请重试。');
      const {input, output, cacheRead, cacheWrite, totalTokens} = result.usage;
      return {
        model: (result.responseModel?.trim() || model.id).slice(0, 160),
        usage: reportUsage ? {inputTokens:input + cacheRead + cacheWrite, outputTokens:output, totalTokens} : undefined,
      };
    },
  };
}
