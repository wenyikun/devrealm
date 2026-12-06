import { randomUUID } from 'node:crypto';
import { mkdtemp, rm, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, afterEach, describe, expect, it } from 'vitest';
import { GameEngine, type PlayerAction } from '@devrealm/core';
import { NarrativeGenerator } from '@devrealm/narrative';
import { JsonSaveStore } from '@devrealm/storage';
import { xianxia } from '@devrealm/world-xianxia';
import { chronicle, currentMinute, firstFact, frame, timeAt } from '../fixtures/chronicle';
import { mockProvider } from '../fixtures/mock-provider';

const profile = {name:'陆长生',address:'',origin:'village',background:''} as const;
const free = (text: string): PlayerAction => ({id:randomUUID(),input:{kind:'free',text}});

describe('阶段 1 叙事与存档', () => {
  let directory: string;
  let store: JsonSaveStore;
  let saveId: string;
  const setup = (reply = chronicle) => new GameEngine(xianxia,new NarrativeGenerator(mockProvider(reply)),new JsonSaveStore(directory));

  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(),'devrealm-phase1-'));
    store = new JsonSaveStore(directory);
    saveId = randomUUID();
  });
  afterEach(() => rm(directory,{recursive:true,force:true}));

  it('完成 30 个行动回合并中途重启，终局仍记得首回事实', async () => {
    let engine = setup();
    let save = await engine.startGame(saveId,profile);
    const seen = new Set();
    for (let number = 1; number <= 30; number++) {
      if (number === 16) {
        engine = setup();
        expect(await engine.loadGame(saveId)).toEqual(save);
      }
      const options = save.turns.at(-1)!.options;
      const request: PlayerAction = number % 2 === 0 && options.length && number < 30
        ? {id:randomUUID(),input:{kind:'option',optionId:options[0].id}}
        : free(number === 30 ? '带着引气诀抄本去见孟七' : '顺着自己的计划观察路口');
      let streamed = '';
      const old = save;
      save = await engine.submitAction(saveId,save.revision,request,{onText:delta => {streamed += delta;}});
      expect(save.revision).toBe(number);
      expect(save.turns[number].body).toBe(streamed);
      expect(streamed).not.toContain('@@TURN@@');
      expect(save.state.scene.minute).toBeGreaterThanOrEqual(old.state.scene.minute);
      expect(save.state.player.realm).toBe('凡人');
      expect(seen.has(save.turns[number].action!.request.id)).toBe(false);
      seen.add(request.id);
      if (number === 12) expect(await engine.submitAction(saveId,old.revision,request)).toEqual(save);
    }
    expect(save.turns).toHaveLength(31);
    expect(save.turns[30].body).toContain('孟七看见陆长生带着《引气诀》抄本');
    expect(save.state.facts.filter(fact => fact.id === 'returned-bowl')).toHaveLength(1);
    expect(save.state.facts.find(fact => fact.id === 'returned-bowl')?.sourceTurn).toBe(1);
    expect(await setup().loadGame(saveId)).toEqual(save);
    expect((await store.list()).saves[0].turns).toBe(30);
  });

  it('取消、坏输出和矛盾事实均不中途写盘，同一行动可安全重试', async () => {
    const initial = await setup().startGame(saveId,profile);
    const before = await readFile(join(directory,saveId + '.json'),'utf8');
    const request = free('向孟老七接过粗陶碗');
    const controller = new AbortController();
    await expect(setup().submitAction(saveId,0,request,{
      signal:controller.signal,onText:() => controller.abort(),
    })).rejects.toMatchObject({name:'AbortError'});
    await expect(setup(() => '模型连接中途停了').submitAction(saveId,0,request)).rejects.toThrow('完整');
    await expect(setup(() => frame(initial.state.scene.minute, '柴房里根本没有断剑。',{
      scene:{location:initial.state.scene.location,elapsedMinutes:0,present:[]}, options:[],
      facts:[{id:'fallen-sword-jade',statement:'柴房里只掉下一块普通石头。',about:['断剑'],kind:'observed'}],
    })).submitAction(saveId,0,request)).rejects.toThrow(/冲突.*fallen-sword-jade/);
    await expect(setup(() => frame(initial.state.scene.minute, '陆长生一夜直接筑基。',{
      scene:{location:initial.state.scene.location,elapsedMinutes:60,present:[]}, options:[],
      facts:[], realm:'筑基初期',
    })).submitAction(saveId,0,request)).rejects.toThrow('境界');
    expect(await readFile(join(directory,saveId + '.json'),'utf8')).toBe(before);
    const body = '孟老七从怀里取出旧碗，交到陆长生手里。';
    const {location, present, minute} = initial.state.scene;
    let attempts = 0;
    const recovering = setup(messages => {
      if (++attempts === 1) return body;
      expect(JSON.parse(messages[1].content).body).toBe(body);
      return JSON.stringify({options:[], scene:{location, present, endTime:timeAt(minute + 2)}, facts:[firstFact]});
    });
    const once = await recovering.submitAction(saveId,0,request);
    expect(attempts).toBe(2);
    expect(once.turns).toHaveLength(2);
    expect(once.turns[1].body).toBe(body);
    expect(once.state.facts).toContainEqual({...firstFact,sourceTurn:1});
    expect(await setup().submitAction(saveId,0,request)).toEqual(once);
    await expect(setup().submitAction(saveId,0,{...request,input:{kind:'free',text:'已经是另一件事'}})).rejects.toThrow('标识');
    await expect(setup().submitAction(saveId,1,{id:randomUUID(),input:{kind:'option',optionId:'0:1'}})).rejects.toThrow('失效');
  });

  it('两个窗口基于同一版本写入时只接受一个不同的行动', async () => {
    await setup().startGame(saveId,profile);
    const results = await Promise.allSettled([
      setup().submitAction(saveId,0,free('帮他')),
      setup().submitAction(saveId,0,free('离开')),
    ]);
    expect(results.filter(r => r.status === 'fulfilled')).toHaveLength(1);
    expect(results.find(r => r.status === 'rejected')).toMatchObject({reason:{code:'conflict'}});
    expect((await store.load(saveId))?.revision).toBe(1);
  });

  it('并发提交同一行动只追加一次，损坏存档与其余存档独立', async () => {
    await setup().startGame(saveId,profile);
    const request = free('收起粗陶碗');
    const [a,b] = await Promise.all([setup().submitAction(saveId,0,request),setup().submitAction(saveId,0,request)]);
    expect(a).toEqual(b);
    expect(a.turns).toHaveLength(2);
    const corrupt = randomUUID();
    await writeFile(join(directory,corrupt + '.json'),'{"revision":999}');
    expect(await store.list()).toMatchObject({damaged:1,saves:[{id:saveId}]});
    await expect(store.load(corrupt)).rejects.toMatchObject({code:'corrupt'});
  });

  it('每种出身以玩家设定的姓名开篇，自定义出身的流式提示词使用第三人称', async () => {
    const titles = new Set<string>();
    for (const origin of ['village','clan','swordsman','servant','custom'] as const) {
      const id = randomUUID();
      const character = {...profile,name:'沈霁',origin,background:origin === 'custom' ? '江边修伞的手艺人' : ''};
      const engine = setup(messages => {
        expect(messages[0].content).toContain('用自然的第三人称写开篇与续写');
        expect(messages[1].content).toContain('姓名：' + character.name);
        expect(messages[1].content).toContain('性别：男');
        return frame(currentMinute(messages[1].content), '沈霁把补了一半的伞放低，避开檐头的雨水。',{
          title:'檐下故人', scene:{location:'青云坊市 · 河埠',elapsedMinutes:0,present:[]},options:['把伞送到渡口'],facts:[],
        });
      });
      const save = await engine.startGame(id,character);
      titles.add(save.turns[0].title!);
      const narration = save.turns[0].body.replace(/“[^”]*”/gu, '');
      expect(narration).toContain(character.name);
      expect(narration).not.toMatch(/[你您]/u);
      expect(save.state.player.profile).toEqual(character);
      expect(await engine.startGame(id,character)).toEqual(save);
    }
    expect(titles.size).toBe(5);
  });

  it('允许按步突破境界并在重开后正确校验恢复', async () => {
    await setup().startGame(saveId, profile);
    const engine = setup(messages => frame(currentMinute(messages[1].content), '陆长生按《引气诀》吐纳一夜，终于引得一缕微弱灵气入脉。', {
      scene: {location: '青石村 · 陆家旧院', elapsedMinutes: 360, present: []},
      options: ['稳固初成的一丝灵气'],
      facts: [{id: 'entered-qi-1', statement: '主角借玉片灵气与《引气诀》踏入炼气一层。', about: ['主角', '引气诀'], kind: 'observed'}],
      realm: '炼气一层',
    }));
    const saved = await engine.submitAction(saveId, 0, free('盘膝依照《引气诀》吐纳引气'));
    expect(saved.state.player.realm).toBe('炼气一层');
    expect(saved.turns[1].changes.realm).toBe('炼气一层');
    expect((await setup().loadGame(saveId))?.state.player.realm).toBe('炼气一层');
  });

  it('同回合重名、听闻转亲历和视野外旧事实撞号会自动分配新 ID，不误报冲突', async () => {
    const initial = await setup().startGame(saveId, profile);
    const scene = {location: initial.state.scene.location, elapsedMinutes: 5, present: []};
    const turn1 = await setup(() => frame(initial.state.scene.minute, '陆长生在路口听说北渡有异光，又记下两件事。', {
      scene, options: [],
      facts: [
        {id: 'market-clue', statement: '药铺掌柜近日急收止血草。', about: ['药铺'], kind: 'observed'},
        {id: 'market-clue', statement: '村口渡船亥时后不再摆渡。', about: ['渡船'], kind: 'observed'},
        {id: 'north-light', statement: '有人传言北渡夜里泛起青光。', about: ['北渡'], kind: 'reported'},
      ],
    })).submitAction(saveId, 0, free('到村口打听消息'));
    expect(turn1.turns[1].changes.facts.map(fact => fact.id)).toEqual(['market-clue', 'market-clue-t1', 'north-light']);

    const turn2 = await setup(() => frame(turn1.state.scene.minute, '陆长生亲眼看见北渡水面上浮起一道青光。', {
      scene, options: [],
      facts: [
        {id: 'north-light', statement: '陆长生亲眼看见北渡水面上浮起青光。', about: ['北渡'], kind: 'observed'},
      ],
    })).submitAction(saveId, 1, free('夜探北渡'));
    expect(turn2.turns[2].changes.facts.map(fact => fact.id)).toEqual(['north-light-t2']);

    let current = turn2;
    for (let round = 3; round <= 23; round++) {
      current = await setup(messages => frame(currentMinute(messages[1].content), `第 ${round} 回巡查河滩。`, {
        scene: {location: '赤水河滩', elapsedMinutes: 5, present: []}, options: [],
        facts: [{id: `patrol-${round}`, statement: `第 ${round} 回巡查河滩未见异常。`, about: ['赤水河滩'], kind: 'observed'}],
      })).submitAction(saveId, current.revision, free('巡查赤水河滩'));
    }

    const collided = await setup(messages => {
      expect(messages[1].content).not.toContain('[market-clue]');
      return frame(currentMinute(messages[1].content), '陆长生在河滩边又打听到一则新市价。', {
        scene: {location: '赤水河滩', elapsedMinutes: 5, present: []}, options: [],
        facts: [{id: 'market-clue', statement: '河滩坊市的下品符纸涨价了两成。', about: ['符纸'], kind: 'observed'}],
      });
    }).submitAction(saveId, current.revision, free('顺路问问河滩坊市行情'));
    expect(collided.turns.at(-1)?.changes.facts.map(fact => fact.id)).toEqual(['market-clue-t24']);
    expect(await setup().loadGame(saveId)).toEqual(collided);
  });
});
