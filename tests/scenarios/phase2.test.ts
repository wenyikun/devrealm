import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { GameEngine, type Narrative, type PlayerAction } from '@devrealm/core';
import { NarrativeGenerator } from '@devrealm/narrative';
import { JsonSaveStore } from '@devrealm/storage';
import { xianxia } from '@devrealm/world-xianxia';
import { currentMinute, frame } from '../fixtures/chronicle';
import { mockProvider } from '../fixtures/mock-provider';

const profile = {name:'陆长生', address:'', origin:'servant', background:''} as const;
const free = (text: string): PlayerAction => ({id:randomUUID(), input:{kind:'free', text}});
const finalAction = '回赤水北滩，按腰牌上刻的亥时查水势，找一条能脱身的路';
const remoteScene = '雁回岭 · 采药棚';

const helped = {
  id:'shielded-shen', characterIds:['shen-qinghe'], topics:['巡守','裂袖','旧承诺'],
  statement:'陆长生扯开自己的衣袖引走巡守，替沈青禾藏下染血腰牌。',
  visibility:'observed', significance:'lasting', playerInvolved:true,
} as const;
const refused = {
  ...helped, id:'declined-shen', statement:'陆长生当面退回腰牌，请她另寻可信之人。',
};

function reply(prompt: string) {
  const start = currentMinute(prompt);
  const round = Number([...prompt.matchAll(/--- 第 (\d+) 回/gu)].at(-1)?.[1]) + 1;
  const currentAction = prompt.split('【本回合主角行动】\n')[1]?.split('\n\n')[0];
  const scene = {location:remoteScene, elapsedMinutes:60, present:[] as string[]};
  const base = {scene, options:['查探下一处落脚点'], facts:[]};

  if (round === 1) {
    const agreed = currentAction?.includes('引走巡守');
    const event = agreed ? helped : refused;
    expect(prompt).toContain('弄清兄长在赤水失踪的真相');
    expect(prompt).toContain('说话短促直切要害');
    return frame(start, event.statement + '入夜后他随采药车队去了雁回岭。', {
      ...base,
      recap:event.statement,
      story:{
        experiences:[{...event, characterIds:[...event.characterIds], topics:[...event.topics]}],
        relationships:[{from:'shen-qinghe', to:'player', basis:event.id,
          attitude:agreed ? '欠他一次援手，愿意在力所能及的时候照应。' : '尊重他的界限，查访时另寻帮手。'}],
      },
    });
  }
  if (round === 2) {
    expect(prompt).toContain('【可选幕后进展');
    expect(prompt).toContain('"id":"missing-shen"');
    return frame(start, '雁回岭一早起了霜，陆长生帮采药人把箩筐移到檐下。', {
      ...base,
      story:{
        characters:[{id:'shen-qinghe', situation:'按自己的查访计划赶到赤水北滩，在老水闸下找到了通行痕迹。'}],
        experiences:[{id:'checked-sluice-alone', characterIds:['shen-qinghe'], topics:['水闸','赤水北滩'],
          statement:'沈青禾独自查访北滩，亲见巡舟换班时水闸底会露出一处退路。',
          visibility:'hidden', significance:'lasting', playerInvolved:false}],
        threads:[{id:'missing-shen', summary:'沈青禾在北滩查到水闸通道，正蹲守下一次巡舟换班。'}],
      },
    });
  }
  if (round === 45) {
    expect(currentAction).toBe(finalAction);
    expect(prompt).toContain('【人物关系');
    expect(prompt).toContain('说话短促直切要害');
    expect(prompt).toContain('"id":"checked-sluice-alone"');
    expect(prompt).toContain('"id":"north-bank-inscription"');
    expect(prompt).toContain('【过往章节摘要');
    expect(prompt).not.toContain('--- 第 1 回');
    const agreed = prompt.includes('"basis":"shielded-shen"');
    expect(agreed || prompt.includes('"basis":"declined-shen"')).toBe(true);
    const outcome = '腰牌所刻时辰正是巡舟换班，也是北滩水闸底露出通道的片刻。';
    const ending = agreed ? '沈青禾从闸底伸出手，接过他湿透的符纸，将他拽上岸。' : '此处无人等他。陆长生只得舍下行囊，游过横在闸口的暗流。';
    return frame(start, outcome + ending, {
      ...base, scene:{...scene, location:'赤水北滩 · 水闸', present:agreed ? ['沈青禾'] : []},
      story:{
        threads:[{id:'missing-shen', summary:'北滩的进出通道已查明，失踪案的下一步须从巡舟值守人查起。'}],
        foreshadowing:[{id:'north-bank-inscription', status:'paid-off', outcome}],
      },
    });
  }

  expect(prompt).not.toContain('【人物关系');
  return frame(start, `山风吹过采药棚。陆长生试着辨认第 ${round} 日取来的药茎。`, {
    ...base,
    facts:[{id:`herb-${round}`, statement:`第 ${round} 日取来的药茎晒干后呈青灰色。`, about:['雁回岭','药茎'], kind:'observed'}],
  });
}

describe('阶段 2 人物与长期记忆', () => {
  let directory: string;
  let store: JsonSaveStore;
  const make = (respond = reply) => new GameEngine(xianxia, new NarrativeGenerator(mockProvider(messages => {
    const prompt = messages[1].content;
    return prompt.startsWith('{') ? JSON.stringify({options:[]}) : respond(prompt);
  })), new JsonSaveStore(directory));
  const file = (id: string) => join(directory, id + '.json');

  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), 'devrealm-phase2-'));
    store = new JsonSaveStore(directory);
  });
  afterEach(() => rm(directory, {recursive:true, force:true}));

  it.each([true, false])('跨场景推进 45 回，早期援手 %s 改变水闸脱身结果', async agreed => {
    let engine = make();
    const id = randomUUID();
    let save = await engine.startGame(id, profile);
    const first = free(agreed ? '帮沈青禾引走巡守，再随车队去雁回岭' : '退还腰牌后离开，随采药人去雁回岭');
    save = await engine.submitAction(id, 0, first);
    expect(await engine.submitAction(id, 0, first)).toEqual(save);
    for (let round = 2; round <= 45; round++) {
      if (round === 24) {
        engine = make();
        expect(await engine.loadGame(id)).toEqual(save);
        expect(save.state.story?.characters.find(entry => entry.id === 'shen-qinghe')?.situation).toContain('水闸');
      }
      const action = round === 45 ? finalAction : '留在雁回岭，独自练习辨药';
      save = await engine.submitAction(id, save.revision, free(action));
    }
    expect(save.turns[45].body).toContain(agreed ? '将他拽上岸' : '此处无人等他');
    expect(save.turns.slice(2, 45).every(turn => !turn.body.includes('沈青禾'))).toBe(true);
    expect(save.state.story?.foreshadowing).toContainEqual(expect.objectContaining({
      id:'north-bank-inscription', status:'paid-off', plantedTurn:0, closedTurn:45,
    }));
    expect(save.state.story?.experiences.find(entry => entry.id === 'checked-sluice-alone')?.sourceTurn).toBe(2);
    expect(await store.load(id)).toEqual(save);
  });

  it('拒绝不成立的变更，保留落盘状态并允许同一次行动重试', async () => {
    const id = randomUUID();
    await make().startGame(id, profile);
    const before = await readFile(file(id), 'utf8');
    const action = free('收好腰牌，去柜前避雨');
    const scene = {location:'青云宗 · 外院', elapsedMinutes:1, present:['沈青禾']};
    const output = (story: Narrative['story']) => (prompt: string) => frame(currentMinute(prompt), '陆长生收好腰牌，躲到柜前檐下。', {scene, facts:[], options:[], story});
    await expect(make(output({characters:[{id:'shen-qinghe', name:'从未存在的另一人'}]}))
      .submitAction(id, 0, action)).rejects.toThrow('姓名');
    await expect(make(output({relationships:[{from:'shen-qinghe', to:'player', attitude:'前嫌尽释', basis:'no-shared-event'}]}))
      .submitAction(id, 0, action)).rejects.toThrow('确切经历');
    await expect(make(output({threads:[{id:'new-thread', title:'柜前风声', summary:'风声难辨。', characterIds:['unknown-person']}]}))
      .submitAction(id, 0, action)).rejects.toThrow('关联的人物');
    await expect(make(output({foreshadowing:[{id:'unknown-clue', status:'paid-off', outcome:'线索揭开了往事。'}]}))
      .submitAction(id, 0, action)).rejects.toThrow('此前留下的伏笔');
    expect(await readFile(file(id), 'utf8')).toBe(before);
    const updated = await make(output({
      characters:[{id:'shen-qinghe', demeanor:'经此变故后越发慎言，问话更直接。'}],
      threads:[{id:'missing-shen', status:'dormant', summary:'雨势封山，查访暂缓。'}],
    })).submitAction(id, 0, action);
    expect(updated.state.story?.threads[0].status).toBe('dormant');
    expect(updated.state.story?.characters.find(entry => entry.id === 'shen-qinghe')?.demeanor).toBe('经此变故后越发慎言，问话更直接。');
  });

  it('无关联人物的经历不阻塞正文、选项和其他有效记录落盘', async () => {
    const id = randomUUID();
    const experience = {...helped, characterIds:['shen-qinghe'], topics:[...helped.topics]};
    const body = `${experience.statement}随后他独自去檐下避雨。`;
    const engine = make(prompt => frame(currentMinute(prompt), body, {
      scene:{location:'青云宗 · 外院', elapsedMinutes:10, present:[]},
      options:['雨停后去试剑坪'],
      facts:[{id:'rain-at-court', statement:'外院下雨了。', about:['外院'], kind:'observed'}],
      story:{
        experiences:[experience, {...experience, id:'waited-alone', statement:'陆长生独自在檐下避雨。', characterIds:[]}],
        relationships:[
          {from:'shen-qinghe', to:'player', attitude:'记得这次援手。', basis:experience.id},
          {from:'meng-qi', to:'player', attitude:'心生感激。', basis:'waited-alone'},
        ],
      },
    }));
    await engine.startGame(id, profile);
    const saved = await engine.submitAction(id, 0, free('引开巡守，然后去檐下避雨'));
    expect(saved.turns[1]).toMatchObject({body, options:[{text:'雨停后去试剑坪'}]});
    expect(saved.state.facts.at(-1)?.id).toBe('rain-at-court');
    expect(saved.state.story?.experiences.map(entry => entry.id)).toEqual([experience.id]);
    expect(saved.state.story?.relationships.map(entry => entry.basis)).toEqual([experience.id]);
    expect(await store.load(id)).toEqual(saved);
  });

  it('已保存的经历可被引用，新经历撞号时分配新标识并更新关系依据', async () => {
    const id = randomUUID();
    const original = {...helped, characterIds:['shen-qinghe'], topics:[...helped.topics]};
    const scene = {location:'青云宗 · 外院', elapsedMinutes:1, present:['沈青禾']};
    const first = make(prompt => frame(currentMinute(prompt), original.statement, {scene, options:[], facts:[], story:{experiences:[original]}}));
    await first.startGame(id, profile);
    await first.submitAction(id, 0, free('引开巡守'));

    const repeated = make(prompt => frame(currentMinute(prompt), '沈青禾提起藏腰牌的旧事。', {
      scene, facts:[], options:[], story:{experiences:[original], relationships:[
        {from:'shen-qinghe', to:'player', attitude:'感念旧日援手。', basis:original.id},
      ]},
    }));
    const recalled = await repeated.submitAction(id, 1, free('提起藏腰牌的旧事'));
    expect(recalled.turns[2].changes.story?.experiences).toBeUndefined();
    expect(recalled.state.story?.relationships[0].basis).toBe(original.id);

    const next = {...original, statement:'陆长生把巡查簿交给沈青禾。'};
    const followup = make(prompt => frame(currentMinute(prompt), next.statement, {scene, facts:[], options:[], story:{
      experiences:[next], relationships:[{from:'shen-qinghe', to:'player', attitude:'愿意分享查访线索。', basis:next.id}],
    }}));
    const action = free('交出巡查簿');
    const saved = await followup.submitAction(id, 2, action);
    const newId = saved.state.story?.experiences[1].id;
    expect(newId).toBeDefined();
    expect(newId).not.toBe(original.id);
    expect(saved.state.story?.experiences).toEqual([
      {...original, sourceTurn:1}, {...next, id:newId, sourceTurn:3},
    ]);
    expect(saved.state.story?.relationships[0]).toMatchObject({basis:newId, sourceTurn:3});
    expect(await store.load(id)).toEqual(saved);
    expect(await followup.submitAction(id, 2, action)).toEqual(saved);
  });

  it('可继续不含 demeanor 的旧人物存档，并兼容阶段一原存档与校验损坏', async () => {
    const legacyId = randomUUID();
    const legacy = await make().startGame(legacyId, profile);
    for (const character of legacy.state.story!.characters) delete character.demeanor;
    for (const character of legacy.turns[0].changes.story!.seedCharacters!) delete character.demeanor;
    await writeFile(file(legacyId), JSON.stringify(legacy));
    expect(await store.load(legacyId)).toEqual(legacy);

    const id = randomUUID();
    const opened = await make().startGame(id, profile);
    delete opened.state.story;
    delete opened.turns[0].changes.story;
    await writeFile(file(id), JSON.stringify(opened));
    expect(await store.load(id)).toEqual(opened);
    const engine = make(prompt => frame(currentMinute(prompt), '陆长生望着外院晨雾。', {
      scene:{location:'青云宗 · 外院', elapsedMinutes:4, present:['沈青禾']}, options:[], facts:[],
    }));
    const saved = await engine.submitAction(id, 0, free('稍等片刻'));
    expect(saved.turns[0]).toEqual(opened.turns[0]);
    expect(saved.state.story?.characters.map(entry => entry.name)).toContain('沈青禾');
    saved.state.story!.characters[0].goal = '无来源地改写意图';
    await writeFile(file(id), JSON.stringify(saved));
    await expect(store.load(id)).rejects.toMatchObject({code:'corrupt'});
  });
});
