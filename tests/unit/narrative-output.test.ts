import { describe, expect, it, vi } from 'vitest';
import type { CompletionRequest, Provider, Usage } from '@devrealm/ai';
import type { NarrationInput } from '@devrealm/core';
import { NarrativeGenerator } from '@devrealm/narrative';
import { xianxia } from '@devrealm/world-xianxia';

const opening = xianxia.opening({name:'陆长生',address:'',origin:'village',background:''});
const input: NarrationInput = {
  lore:xianxia.lore, worldRules:xianxia.rules, state:opening.state, recent:[], facts:[],
  action:'看看门槛上的伞',
};
const body = '陆长生远远看见门槛下有一柄伞。\n\n伞骨上绑着一根细绳。';
const proposal = {
  options:['拾起油伞看看'],
  scene:{location:input.state.scene.location, elapsedMinutes:1, present:['孟老七']},
  facts:[{id:'umbrella-rope',statement:'伞骨上有一根细绳，绳结像是「{心}」。',about:['油伞'],kind:'observed'}],
};
const fence = '\x60\x60\x60';

function providerFor(...responses: {text:string, usage?:Usage}[]) {
  const calls: CompletionRequest[] = [];
  const provider: Provider = {
    async complete(request) {
      const response = responses[calls.length];
      calls.push(request);
      if (!response) throw new Error('Unexpected model request');
      for (const delta of response.text) {
        request.signal?.throwIfAborted();
        request.onText(delta);
      }
      return {model:'test-model',usage:response.usage};
    },
  };
  return {calls,narrator:new NarrativeGenerator(provider)};
}

describe('流式续写回合记录', () => {
  it.each([
    ['标准分隔行', body + '\n@@TURN@@\n' + JSON.stringify(proposal)],
    ['CRLF、缩进与围栏', body + '\r\n  @@turn@@ \r\n' + fence + 'json\r\n' + JSON.stringify(proposal) + '\r\n' + fence],
    ['缺少分隔行', body + '\n' + JSON.stringify(proposal)],
    ['只有 JSON 围栏', body + '\n' + fence + 'json\n' + JSON.stringify(proposal) + '\n' + fence + '\n已写完。'],
    ['正文和记录放在同一个 JSON 对象', JSON.stringify({...proposal,body})],
  ])('不重复请求，兼容%s', async (_name, text) => {
    const {calls,narrator} = providerFor({text});
    let streamed = '';
    const story = await narrator.generate(input,{onText:delta => {streamed += delta;}});
    expect(story.body).toBe(body);
    expect(story).toMatchObject(proposal);
    expect(streamed.trim()).toBe(body);
    expect(calls).toHaveLength(1);
  });

  it('缺省列表、空标题和数字字符串可直接规整，正文内普通大括号不截断', async () => {
    const story = '油伞内侧烙着{赤水}两个字。';
    const text = story + '\n@@TURN@@\n' + JSON.stringify({title:'  ',scene:{...proposal.scene,elapsedMinutes:' 1 '}});
    const {calls,narrator} = providerFor({text});
    expect(await narrator.generate(input)).toMatchObject({body:story, options:[], facts:[], scene:proposal.scene});
    expect(calls).toHaveLength(1);
  });

  it('收纳多余行动建议，保持有效的场景和事实', async () => {
    const options = ['问问孟老七','拾起伞','看看门槛','退到院外','去隔壁打听'];
    const {calls,narrator} = providerFor({text:body + '\n@@TURN@@\n' + JSON.stringify({...proposal,options})});
    expect(await narrator.generate(input)).toMatchObject({...proposal,options:options.slice(0,4)});
    expect(calls).toHaveLength(1);
  });

  it('空的人物记忆列表和旧场景附带的时刻不影响有效记录', async () => {
    const characters = [{id:'meng-qi', situation:'正在收拾门前的油伞。'}];
    const {calls,narrator} = providerFor({text:body + '\n@@TURN@@\n' + JSON.stringify({
      ...proposal,
      scene:{...proposal.scene, minute:input.state.scene.minute},
      story:{characters, experiences:[], relationships:[], threads:[], foreshadowing:[]},
      recap:null,
    })});
    const result = await narrator.generate(input);
    expect(result).toMatchObject({...proposal, story:{characters}});
    expect(result.story).toEqual({characters});
    expect(result.scene).toEqual(proposal.scene);
    expect(calls).toHaveLength(1);
  });

  it('只补缺失的场景字段，保留正文、事实和已经生成的人物记录', async () => {
    const {elapsedMinutes, ...scene} = proposal.scene;
    const story = {characters:[{id:'meng-qi', situation:'正在收拾门前的油伞。'}]};
    const {calls,narrator} = providerFor(
      {text:body + '\n@@TURN@@\n' + JSON.stringify({...proposal, scene, story})},
      {text:JSON.stringify({scene:{elapsedMinutes}})},
    );
    expect(await narrator.generate(input)).toMatchObject({...proposal, body, story});
    expect(calls).toHaveLength(2);
    expect(JSON.parse(calls[1].messages[1].content)).toMatchObject({
      body, draft:{scene, story}, invalidFields:['scene.elapsedMinutes'],
    });
  });

  it.each([
    ['整个回合记录', ''],
    ['必填场景信息', '\n@@TURN@@\n{"options":[],"scene":{"location":"青石村"},"facts":[]}'],
    ['回合 JSON 被截断', '\n@@TURN@@\n{"scene":{"location":"青石村"'],
  ])('缺少%s时保留正文，只补录一次并累计用量', async (_name, suffix) => {
    const {calls,narrator} = providerFor(
      {text:body + suffix,usage:{inputTokens:300,outputTokens:120,totalTokens:420}},
      {text:fence + 'json\n' + JSON.stringify(proposal) + '\n' + fence,usage:{inputTokens:60,outputTokens:25,totalTokens:85}},
    );
    let streamed = '';
    const result = await narrator.generate(input,{onText:delta => {streamed += delta;}});
    expect(streamed).toBe(body);
    expect(result).toMatchObject({...proposal,body,model:{usage:{inputTokens:360,outputTokens:145,totalTokens:505}}});
    expect(calls).toHaveLength(2);
    expect(JSON.parse(calls[1].messages[1].content)).toMatchObject({body,action:input.action,previousScene:input.state.scene});
  });

  it('没有正文时失败且不补录，补录失败时不会发出第三次请求', async () => {
    const empty = providerFor({text:JSON.stringify(proposal)});
    await expect(empty.narrator.generate(input)).rejects.toThrow('未返回可用的续写正文');
    expect(empty.calls).toHaveLength(1);
    const invalid = providerFor({text:body},{text:'{"options":[],"facts":[]}'});
    await expect(invalid.narrator.generate(input)).rejects.toThrow('未能补全完整的回合记录');
    expect(invalid.calls).toHaveLength(2);
  });

  it('取消会中止正在补录的请求', async () => {
    const controller = new AbortController();
    let attempt = 0;
    const narrator = new NarrativeGenerator({
      async complete({onText,signal}) {
        if (++attempt === 1) onText(body);
        else {
          controller.abort();
          signal?.throwIfAborted();
        }
        return {model:'test-model'};
      },
    });
    await expect(narrator.generate(input,{signal:controller.signal})).rejects.toMatchObject({name:'AbortError'});
    expect(attempt).toBe(2);
  });

  it('补录有独立的超时，模型不响应取消时也能退出', async () => {
    vi.useFakeTimers();
    try {
      let repairSignal: AbortSignal | undefined;
      const complete = vi.fn<Provider['complete']>()
        .mockImplementationOnce(async ({onText}) => {
          onText(body);
          return {model:'test-model'};
        })
        .mockImplementationOnce(async ({signal}) => {
          repairSignal = signal;
          return new Promise<never>(() => {});
        });
      const onRepair = vi.fn();
      const onText = vi.fn();
      const narration = new NarrativeGenerator({complete}).generate(input,{onText,onRepair});
      const timedOut = expect(narration).rejects.toThrow('正文已生成，但补录回合记录超时，请重试。');
      await vi.advanceTimersByTimeAsync(89_999);
      expect(onText).toHaveBeenCalledWith(body);
      expect(onRepair).toHaveBeenCalledTimes(1);
      expect(repairSignal?.aborted).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      await timedOut;
      expect(repairSignal?.aborted).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });
});
