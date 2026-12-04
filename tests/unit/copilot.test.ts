import { expect, it, vi } from 'vitest';
import type { CancellationToken, LanguageModelChat } from 'vscode';
import { Copilot } from '../../apps/vscode/extension/src/copilot';
import { copilotApi, TestLanguageModelError } from '../fixtures/copilot-api';

const model = {id:'copilot/test',name:'Copilot Test'};

function response(...chunks: string[]) {
  const text = async function* () { yield* chunks; };
  return {text:text(),stream:text()};
}

it('使用准确的 Copilot 模型，将规则和输入传给 VS Code 并转发文本流', async () => {
  const sendRequest = vi.fn<LanguageModelChat['sendRequest']>(async () => response('河埠','起雾了。'));
  const {api,select,dispose} = copilotApi([{...model,sendRequest}]);
  const copilot = new Copilot(api);
  expect(await copilot.list()).toEqual([model]);
  expect(select).toHaveBeenLastCalledWith({vendor:'copilot'});
  const provider = await copilot.provider(model.id);
  expect(select).toHaveBeenLastCalledWith({vendor:'copilot',id:model.id});
  const onText = vi.fn();
  expect(await provider.complete({
    messages:[{role:'system',content:'写作规则'},{role:'user',content:'本轮行动'}],onText,
  })).toEqual({model:model.name});
  expect(sendRequest.mock.calls[0][0]).toMatchObject([{role:1,content:[{value:'写作规则\n\n本轮行动'}]}]);
  expect(onText.mock.calls).toEqual([['河埠'],['起雾了。']]);
  expect(dispose).toHaveBeenCalledTimes(1);
});

it('取消续写时取消 VS Code 请求并阻止后续片段', async () => {
  let token: CancellationToken | undefined;
  const {api,dispose} = copilotApi([{...model,async sendRequest(_messages,_options,current) {
    token = current;
    return response('第一段','第二段');
  }}]);
  const provider = await new Copilot(api).provider(model.id);
  const controller = new AbortController();
  const onText = vi.fn(() => controller.abort());
  await expect(provider.complete({messages:[],signal:controller.signal,onText})).rejects.toMatchObject({name:'AbortError'});
  expect(token?.isCancellationRequested).toBe(true);
  expect(onText.mock.calls).toHaveLength(1);
  expect(dispose).toHaveBeenCalledTimes(1);
});

it('没有可用模型时提示登录，已选模型消失时提示重新选择', async () => {
  const copilot = new Copilot(copilotApi([]).api);
  await expect(copilot.list()).rejects.toThrow('启用 GitHub Copilot 并登录');
  await expect(copilot.provider(model.id)).rejects.toThrow('所选 Copilot 模型不可用');
});

it.each([
  [new TestLanguageModelError('NoPermissions'),'允许摸鱼仙途使用所选模型'],
  [new TestLanguageModelError('Blocked'),'配额或组织权限'],
  [new TestLanguageModelError('Unknown',{cause:new Error('off_topic')}),'拒绝了这次剧情请求'],
])('说明 Copilot 的权限、配额或服务限制', async (error,message) => {
  const {api} = copilotApi([{...model,async sendRequest() { throw error; }}]);
  const provider = await new Copilot(api).provider(model.id);
  await expect(provider.complete({messages:[],onText:vi.fn()})).rejects.toThrow(message);
});
