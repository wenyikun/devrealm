import type * as vscode from 'vscode';
import type { CompletionRequest, Provider } from '@devrealm/ai';
import type { ModelOption } from '../../protocol';

export type CopilotApi = Pick<typeof vscode, 'lm'|'LanguageModelChatMessage'|'LanguageModelError'|'CancellationTokenSource'>;

export class Copilot {
  constructor(private readonly api: CopilotApi) {}

  async list(): Promise<ModelOption[]> {
    const models = await this.select();
    if (!models.length) throw new Error('未找到 GitHub Copilot 模型。请在 VS Code 中启用 GitHub Copilot 并登录。');
    return models.map(({id,name}) => ({id,name}));
  }

  async requireModel(id: string) {
    const models = await this.select(id);
    const model = models.find(candidate => candidate.id === id);
    if (!model) throw new Error('所选 Copilot 模型不可用，请到 AI 设置中重新加载模型。');
    return model;
  }

  async provider(id: string): Promise<Provider> {
    const model = await this.requireModel(id);
    return {complete: request => this.complete(model, request)};
  }

  private async select(id?: string) {
    if (!this.api.lm?.selectChatModels) throw new Error('当前 VS Code 环境不提供语言模型接口。');
    try {
      return await this.api.lm.selectChatModels(id ? {vendor:'copilot',id} : {vendor:'copilot'});
    } catch (error) {
      throw this.userError(error);
    }
  }

  private async complete(model: vscode.LanguageModelChat, request: CompletionRequest) {
    const signal = request.signal ?? AbortSignal.timeout(150_000);
    signal.throwIfAborted();
    const cancellation = new this.api.CancellationTokenSource();
    const cancel = () => {
      cancellation.cancel();
      cancellation.dispose();
    };
    signal.addEventListener('abort',cancel,{once:true});
    try {
      // Keep the narration instructions and turn data together in a user message.
      const prompt = request.messages.map(message => message.content).join('\n\n');
      const response = await model.sendRequest([this.api.LanguageModelChatMessage.User(prompt)],{
        justification:'为《问道》生成开篇和续写。',
      },cancellation.token);
      signal.throwIfAborted();
      let hasText = false;
      for await (const text of response.text) {
        signal.throwIfAborted();
        if (text.trim()) hasText = true;
        request.onText(text);
      }
      signal.throwIfAborted();
      if (!hasText) throw new Error('Copilot 没有返回文本，请重试。');
      return {model:(model.name.trim() || model.id).slice(0,160)};
    } catch (error) {
      if (!signal.aborted) cancellation.cancel();
      request.signal?.throwIfAborted();
      if (signal.aborted) throw new Error('Copilot 响应超时，请重试。');
      throw this.userError(error);
    } finally {
      signal.removeEventListener('abort',cancel);
      if (!signal.aborted) cancellation.dispose();
    }
  }

  private userError(error: unknown) {
    if (error instanceof this.api.LanguageModelError) {
      switch (error.code) {
        case 'NoPermissions': return new Error('请在 VS Code 中登录 GitHub Copilot，并允许摸鱼仙途使用所选模型。');
        case 'NotFound': return new Error('所选 Copilot 模型不可用，请到 AI 设置中重新加载模型。');
        case 'Blocked': return new Error('Copilot 暂时无法使用，请检查账号配额或组织权限。');
      }
      if (error.cause instanceof Error && error.cause.message.includes('off_topic')) {
        return new Error('Copilot 服务拒绝了这次剧情请求，可在 AI 设置中切换服务商。');
      }
    }
    return error;
  }
}
