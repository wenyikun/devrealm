import type { LanguageModelChat } from 'vscode';
import { vi } from 'vitest';
import type { CopilotApi } from '../../apps/vscode/extension/src/copilot';

export class TestLanguageModelError extends Error {
  constructor(readonly code: string, options?: ErrorOptions) { super(code,options); }
}

export function copilotApi(models: Pick<LanguageModelChat,'id'|'name'|'sendRequest'>[]) {
  const select = vi.fn(async (selector: {vendor?: string; id?: string}) =>
    models.filter(model => !selector.id || model.id === selector.id));
  const dispose = vi.fn();
  const api = {
    lm:{selectChatModels:select},
    LanguageModelChatMessage:{User:(content:string) => ({role:1,content:[{value:content}]})},
    LanguageModelError:TestLanguageModelError,
    CancellationTokenSource:class {
      token = {isCancellationRequested:false};
      cancel() { this.token.isCancellationRequested = true; }
      dispose() { dispose(); }
    },
  } as unknown as CopilotApi;
  return {api,select,dispose};
}
