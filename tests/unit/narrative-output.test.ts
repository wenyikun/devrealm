import { describe, expect, it, vi } from 'vitest';
import type { CompletionRequest, Provider, Usage } from '@devrealm/ai';
import type { NarrationDraft, NarrationInput } from '@devrealm/core';
import { NarrativeGenerator } from '@devrealm/narrative';
import { xianxia } from '@devrealm/world-xianxia';
import { timeAt } from '../fixtures/chronicle';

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
const startMinute = input.state.scene.minute;
const endTime = timeAt(startMinute + proposal.scene.elapsedMinutes);
const sceneFields = {location:proposal.scene.location, present:proposal.scene.present};
const modelRecord = {...proposal, scene:{...sceneFields, endTime}};
const {options: originalOptions, ...turnRecord} = modelRecord;
const optionRecord = JSON.stringify({options:originalOptions});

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
    ['选项在前、回合记录在后', body + '\n@@TURN@@\n' + optionRecord + '\n' + JSON.stringify(turnRecord)],
    ['单条回合记录', body + '\n@@TURN@@\n' + JSON.stringify(modelRecord)],
    ['CRLF、缩进与围栏', body + '\r\n  @@turn@@ \r\n' + fence + 'json\r\n' + JSON.stringify(modelRecord) + '\r\n' + fence],
    ['缺少分隔行', body + '\n' + JSON.stringify(modelRecord)],
    ['只有 JSON 围栏', body + '\n' + fence + 'json\n' + JSON.stringify(modelRecord) + '\n' + fence + '\n已写完。'],
    ['正文和记录放在同一个 JSON 对象', JSON.stringify({...modelRecord,body})],
  ])('不重复请求，兼容%s', async (_name, text) => {
    const {calls,narrator} = providerFor({text});
    let streamed = '';
    const story = await narrator.generate(input,{onText:delta => {streamed += delta;}});
    expect(story.body).toBe(body);
    expect(story).toMatchObject(proposal);
    expect(streamed.trim()).toBe(body);
    expect(calls).toHaveLength(1);
  });

  it('缺省事实和空标题可直接规整，正文内普通大括号不截断', async () => {
    const story = '油伞内侧烙着{赤水}两个字。';
    const text = story + '\n@@TURN@@\n' + JSON.stringify({options:proposal.options, title:'  ', scene:modelRecord.scene});
    const {calls,narrator} = providerFor({text});
    expect(await narrator.generate(input)).toMatchObject({body:story, options:proposal.options, facts:[], scene:proposal.scene});
    expect(calls).toHaveLength(1);
  });

  it('收纳多余行动建议，保持有效的场景和事实', async () => {
    const options = ['问问孟老七','拾起伞','看看门槛','退到院外','去隔壁打听'];
    const {calls,narrator} = providerFor({text:body + '\n@@TURN@@\n' + JSON.stringify({...modelRecord,options})});
    expect(await narrator.generate(input)).toMatchObject({...proposal,options:options.slice(0,4)});
    expect(calls).toHaveLength(1);
  });

  it('清理空白、重复和格式错误的选项，保留正文及有效建议', async () => {
    const options = [null, '  ', {text:'去门外'}, ' 问问孟老七 ', '问问孟老七', '看看门槛', '字'.repeat(161)];
    const {calls,narrator} = providerFor({text:body + '\n@@TURN@@\n' + JSON.stringify({...modelRecord, options})});
    expect(await narrator.generate(input)).toMatchObject({...proposal, body, options:['问问孟老七','看看门槛']});
    expect(calls).toHaveLength(1);
  });

  it.each([
    {label:'缺少字段', options:undefined},
    {label:'空数组', options:[]},
    {label:'空白建议', options:['  ']},
  ])('没有可用选项时由模型只补建议（$label）', async ({options}) => {
    const suggestions = ['拾起油伞，仔细看看绳结','留伞在原处，向孟老七打听失主'];
    const story = {characters:[{id:'meng-qi', situation:'正站在院门边。'}]};
    const {calls,narrator} = providerFor(
      {text:body + '\n@@TURN@@\n' + JSON.stringify({...modelRecord, options, story})},
      {text:JSON.stringify({options:suggestions, scene:null, story:null, facts:[]})},
    );
    const onRepair = vi.fn();
    expect(await narrator.generate(input,{onRepair})).toMatchObject({...proposal, options:suggestions, body, story});
    expect(calls).toHaveLength(2);
    expect(onRepair).toHaveBeenCalledTimes(1);
    expect(calls[0].messages[1].content).toContain('性别：男');
    expect(calls[1].messages[0].content).toContain('唯一字段为 options');
    expect(JSON.parse(calls[1].messages[1].content)).toMatchObject({
      player:{gender:'男'}, body, scene:proposal.scene, facts:proposal.facts,
    });
  });

  it('空的人物记忆列表和旧场景附带的时刻不影响有效记录', async () => {
    const characters = [{id:'meng-qi', situation:'正在收拾门前的油伞。'}];
    const {calls,narrator} = providerFor({text:body + '\n@@TURN@@\n' + JSON.stringify({
      ...modelRecord,
      scene:{...modelRecord.scene, minute:input.state.scene.minute},
      story:{characters, experiences:[], relationships:[], threads:[], foreshadowing:[]},
      recap:null,
    })});
    const result = await narrator.generate(input);
    expect(result).toMatchObject({...proposal, story:{characters}});
    expect(result.story).toEqual({characters});
    expect(result.scene).toEqual(proposal.scene);
    expect(calls).toHaveLength(1);
  });

  it.each([false, true])('DeepSeek 的单项关系依据数组可以解析（经过补录 %s）', async repaired => {
    const relationship = {from:'meng-qi', to:'player', attitude:'愿意多谈两句。', basis:'exp-1-shared-umbrella'};
    const thread = {id:'umbrella-owner', title:'油伞的失主', summary:'门槛下的伞骨上系着细绳。'};
    const wrap = (basis: string[]) => ({relationships:[{...relationship, basis, sourceTurn:1}], threads:[{...thread, updatedTurn:1}]});
    const initial = wrap(repaired ? ['umbrella-rope', relationship.basis] : [relationship.basis]);
    const {calls,narrator} = providerFor(
      {text:body + '\n@@TURN@@\n' + JSON.stringify({...modelRecord, story:initial})},
      {text:JSON.stringify({story:wrap([relationship.basis])})},
    );
    const result = await narrator.generate(input);
    expect(result).toMatchObject({...proposal, body});
    expect(result.story).toEqual({relationships:[relationship], threads:[thread]});
    expect(calls).toHaveLength(repaired ? 2 : 1);
    if (repaired) expect(JSON.parse(calls[1].messages[1].content).invalidFields).toEqual(['story.relationships.0.basis']);
  });

  it('只补缺失的场景字段，保留正文、事实和已经生成的人物记录', async () => {
    const scene = sceneFields;
    const story = {characters:[{id:'meng-qi', situation:'正在收拾门前的油伞。'}]};
    const {calls,narrator} = providerFor(
      {text:body + '\n@@TURN@@\n' + JSON.stringify({...modelRecord, scene, story})},
      {text:JSON.stringify({scene:{endTime}})},
    );
    expect(await narrator.generate(input)).toMatchObject({...proposal, body, story});
    expect(calls).toHaveLength(2);
    expect(JSON.parse(calls[1].messages[1].content)).toMatchObject({
      body, draft:{scene, story}, invalidFields:['scene.endTime'],
    });
  });

  it('同时缺场景字段和选项时通过同一次补录修复', async () => {
    const scene = sceneFields;
    const {calls,narrator} = providerFor(
      {text:body + '\n@@TURN@@\n' + JSON.stringify({...modelRecord, scene, options:[]})},
      {text:JSON.stringify({scene:{endTime}, options:proposal.options})},
    );
    expect(await narrator.generate(input)).toMatchObject({...proposal, body});
    expect(calls).toHaveLength(2);
    expect(JSON.parse(calls[1].messages[1].content).invalidFields).toEqual(['scene.endTime','options']);
  });

  it('选项之后的 JSON 截断时保留首轮选项，只补回合记录', async () => {
    const {calls,narrator} = providerFor(
      {text:body + '\n@@TURN@@\n' + optionRecord + '\n{"scene":{"location":"青石村"'},
      {text:JSON.stringify({...turnRecord, options:['先回房休息']})},
    );
    expect(await narrator.generate(input)).toMatchObject({...proposal, body});
    expect(calls).toHaveLength(2);
    expect(calls[0].messages[0].content).toContain('紧接着用一行输出仅含 options 的 JSON');
    expect(JSON.parse(calls[1].messages[1].content)).toMatchObject({
      draft:{options:originalOptions}, invalidFields:['scene'],
    });
  });

  it.each([
    ['整个回合记录', ''],
    ['必填场景信息', '\n@@TURN@@\n{"options":[],"scene":{"location":"青石村"},"facts":[]}'],
    ['回合 JSON 被截断', '\n@@TURN@@\n{"scene":{"location":"青石村"'],
  ])('缺少%s时保留正文，只补录一次并累计用量', async (_name, suffix) => {
    const {calls,narrator} = providerFor(
      {text:body + suffix,usage:{inputTokens:300,outputTokens:120,totalTokens:420}},
      {text:fence + 'json\n' + JSON.stringify(modelRecord) + '\n' + fence,usage:{inputTokens:60,outputTokens:25,totalTokens:85}},
    );
    let streamed = '';
    const result = await narrator.generate(input,{onText:delta => {streamed += delta;}});
    expect(streamed).toBe(body);
    expect(result).toMatchObject({...proposal,body,model:{usage:{inputTokens:360,outputTokens:145,totalTokens:505}}});
    expect(calls).toHaveLength(2);
    expect(JSON.parse(calls[1].messages[1].content)).toMatchObject({body,action:input.action,previousScene:input.state.scene});
  });

  it('没有正文时失败且不补录，补录失败时不会发出第三次请求', async () => {
    const empty = providerFor({text:JSON.stringify(modelRecord)});
    await expect(empty.narrator.generate(input)).rejects.toThrow('未返回可用的续写正文');
    expect(empty.calls).toHaveLength(1);
    const invalid = providerFor({text:body},{text:'{"options":[],"facts":[]}'});
    await expect(invalid.narrator.generate(input)).rejects.toThrow('未能补全完整的回合记录');
    expect(invalid.calls).toHaveLength(2);
  });

  it('补录失败后可以继续补录同一份正文', async () => {
    const {calls,narrator} = providerFor({text:body}, {text:'{}'}, {text:JSON.stringify(modelRecord)});
    let draft: NarrationDraft | undefined;
    await expect(narrator.generate(input,{onDraft:value => {draft = value;}})).rejects.toThrow('未能补全完整的回合记录');
    if (!draft) throw new Error('完整正文未保留');
    const result = await narrator.generate(input,{retry:{draft,reason:'缺少回合记录'}});
    expect(result).toMatchObject({...proposal,body});
    expect(calls).toHaveLength(3);
    expect(JSON.parse(calls[2].messages[1].content)).toMatchObject({body,validationError:'缺少回合记录'});
  });

  it('只有旧的时长字段时从正文补录收场时刻，保留有效记录', async () => {
    const days = '陆长生把陶碗放回案上。药圃的夜更换了三班，今日收工回来，篱笆外多了几个人。';
    const scene = {...sceneFields, elapsedMinutes:0};
    const repairedTime = {day:4, hour:18, minute:0};
    const {calls,narrator} = providerFor(
      {text:days + '\n@@TURN@@\n' + JSON.stringify({...modelRecord,scene})},
      {text:JSON.stringify({scene:{endTime:repairedTime,location:'别处',present:[]},facts:[]})},
    );
    const result = await narrator.generate(input);
    expect(result).toMatchObject({...proposal,body:days,scene:{...sceneFields,elapsedMinutes:4020}});
    expect(calls).toHaveLength(2);
    expect(JSON.parse(calls[1].messages[1].content)).toMatchObject({
      body:days, invalidFields:['scene.endTime'], previousSceneTime:'第 1 日 23:00',
    });
  });

  it('补录的时刻仍早于开场时拒绝结算该回合', async () => {
    const {calls,narrator} = providerFor(
      {text:body + '\n@@TURN@@\n' + JSON.stringify({...modelRecord,scene:{...sceneFields, endTime:timeAt(startMinute - 1)}})},
      {text:JSON.stringify({scene:{endTime:timeAt(startMinute - 10)}})},
    );
    await expect(narrator.generate(input)).rejects.toThrow('收场时刻无效');
    expect(calls).toHaveLength(2);
  });

  it.each([
    {story:'孟七说五日后再到渡口来。陆长生点了点头。', elapsedMinutes:0},
    {story:'星斗移过檐角，陆长生直到更鼓换班才收回目光。', elapsedMinutes:95},
    {story:'等通行文书盖上最后一方印，铺子门上的三张换班告示已轮过一遍。', elapsedMinutes:4490},
  ])('根据模型给出的收场时刻结算 $elapsedMinutes 分钟', async ({story, elapsedMinutes}) => {
    const scene = {...sceneFields, endTime:timeAt(startMinute + elapsedMinutes)};
    const {calls,narrator} = providerFor({text:story + '\n@@TURN@@\n' + JSON.stringify({...modelRecord,scene})});
    expect(await narrator.generate(input)).toMatchObject({body:story,scene:{...sceneFields,elapsedMinutes}});
    expect(calls).toHaveLength(1);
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

  it('行动建议补录超时后交回正文和有效记录供游戏兜底', async () => {
    vi.useFakeTimers();
    try {
      const complete = vi.fn<Provider['complete']>()
        .mockImplementationOnce(async ({onText}) => {
          onText(body + '\n@@TURN@@\n' + JSON.stringify({...modelRecord, options:[]}));
          return {model:'test-model'};
        })
        .mockImplementationOnce(async () => new Promise<never>(() => {}));
      const result = new NarrativeGenerator({complete}).generate(input);
      await vi.advanceTimersByTimeAsync(20_000);
      expect(await result).toMatchObject({...proposal, options:[], body});
      expect(complete).toHaveBeenCalledTimes(2);
      expect(complete.mock.calls[1][0].signal?.aborted).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it('容错规整常见模型偏差（sourceTurn、null 可选字段、下划线 ID、伏笔多余字段、字符串时刻、无突破境界）', async () => {
    const messyRecord = {
      options: proposal.options,
      title: '  ' + '雨'.repeat(60),
      realm: '无变化',
      recap: '记'.repeat(260),
      scene: {
        location: proposal.scene.location,
        endTime: '第 1 日 23:01',
        present: ['孟老七', '', null, '孟老七'],
      },
      facts: [{
        id: 'Umbrella_Rope',
        statement: '伞骨上有一根细绳。',
        about: ['油伞', '门槛', '细绳', '雨夜', '旧院', '多余第六项'],
        kind: 'observed',
        sourceTurn: 1,
      }],
      story: {
        characters: [{
          id: 'Meng_Qi',
          situation: '正站在院门边。',
          secret: null,
          demeanor: null,
          extraField: 'ignored',
        }],
        experiences: [{
          id: 'Exp_1_Umbrella',
          characterIds: ['Meng_Qi'],
          statement: '孟老七提醒陆长生留意伞骨上的绳结。',
          visibility: 'observed',
          significance: 'ordinary',
          playerInvolved: true,
        }],
        relationships: [{
          from: 'Meng_Qi',
          to: 'player',
          attitude: '愿意照应一二。',
          basis: 'Exp_1_Umbrella',
        }],
        foreshadowing: [{
          id: 'Old_Clue',
          status: 'paid-off',
          outcome: '绳结印证了先前的传闻。',
          clue: '旧线索描述',
          topics: ['绳结'],
          threadId: 'old-thread',
        }],
      },
    };
    const {calls, narrator} = providerFor({text: body + '@@TURN@@' + JSON.stringify(messyRecord)});
    const result = await narrator.generate(input);
    expect(calls).toHaveLength(1);
    expect(result.body).toBe(body);
    expect(result.title).toHaveLength(48);
    expect(result.recap).toHaveLength(240);
    expect(result.realm).toBeUndefined();
    expect(result.scene).toEqual(proposal.scene);
    expect(result.facts).toEqual([{
      id: 'umbrella-rope',
      statement: '伞骨上有一根细绳。',
      about: ['油伞', '门槛', '细绳', '雨夜', '旧院'],
      kind: 'observed',
    }]);
    expect(result.story).toEqual({
      characters: [{id: 'meng-qi', situation: '正站在院门边。'}],
      experiences: [{
        id: 'exp-1-umbrella',
        characterIds: ['meng-qi'],
        topics: [],
        statement: '孟老七提醒陆长生留意伞骨上的绳结。',
        visibility: 'observed',
        significance: 'ordinary',
        playerInvolved: true,
      }],
      relationships: [{
        from: 'meng-qi',
        to: 'player',
        attitude: '愿意照应一二。',
        basis: 'exp-1-umbrella',
      }],
      foreshadowing: [{
        id: 'old-clue',
        status: 'paid-off',
        outcome: '绳结印证了先前的传闻。',
      }],
    });
  });

  it('跳过前置说明里的花括号、兼容尾随逗号，并合并首条含额外字段的双 JSON', async () => {
    const first = '{"options":["拾起油伞看看",],"title":"夜雨油伞",}';
    const second = '{"scene":{"location":"青石村 · 陆家旧院","endTime":{"day":"1","hour":"23","minute":"1"},"present":["孟老七",],},"facts":[],}';
    const text = body + '\n@@TURN@@\n已按 {scene} 格式整理：\n' + first + '\n' + second;
    const {calls, narrator} = providerFor({text});
    const result = await narrator.generate(input);
    expect(calls).toHaveLength(1);
    expect(result).toMatchObject({body, title: '夜雨油伞', options: proposal.options, scene: proposal.scene, facts: []});
  });

  it('补录时附带具体校验原因，且完整补录可替换首轮残留的非法可选字段', async () => {
    const {calls, narrator} = providerFor(
      {text: body + '\n@@TURN@@\n' + JSON.stringify({...modelRecord, realm: '金丹期'})},
      {text: JSON.stringify(modelRecord)},
    );
    const result = await narrator.generate(input);
    expect(calls).toHaveLength(2);
    expect(result).toMatchObject({...proposal, body});
    expect(result.realm).toBeUndefined();
    const repairPayload = JSON.parse(calls[1].messages[1].content);
    expect(repairPayload.invalidFields).toEqual(['realm']);
    expect(repairPayload.invalidDetails).toEqual([expect.stringContaining('realm:')]);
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
