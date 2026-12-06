import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import type { ExtensionContext } from 'vscode';
import type { GameSave } from '@devrealm/core';
import { xianxia } from '@devrealm/world-xianxia';
import { Copilot } from '../../apps/vscode/extension/src/copilot';
import { Session } from '../../apps/vscode/extension/src/session';
import { SettingsStore } from '../../apps/vscode/extension/src/settings';
import type { ClientMessage, ViewMessage } from '../../apps/vscode/protocol';
import { copilotApi } from '../fixtures/copilot-api';
import { frame } from '../fixtures/chronicle';

it('侧栏重试沿用校验失败的正文，并在重启后从空选项继续', async () => {
  const path = await mkdtemp(tmpdir() + '/devrealm-sidebar-');
  const persisted = new Map<string,unknown>([['ai.settings.v1',{provider:'demo',endpoint:'',model:'',usage:false}]]);
  const secrets = new Map();
  const context = {
    globalStorageUri: {fsPath:path},
    globalState: {get:(key:string) => persisted.get(key),update:async (key:string,value:unknown) => {persisted.set(key,value);}},
    secrets: {get:async (key:string) => secrets.get(key),store:async (key:string,value:string) => {secrets.set(key,value);}},
  } as unknown as ExtensionContext;
  const profile = {name:'陆长生',address:'',origin:'village',background:''} as const;
  const startMinute = xianxia.opening(profile).state.scene.minute;
  const body = '陆长生低头端详，陶碗里放着半片折断的芦苇。';
  const turn = frame(startMinute, body,{
    scene:{location:'青石村 · 陆家旧院',elapsedMinutes:1,present:['孟七']},
    options:['仔细看碗里有什么'],facts:[],
    story:{
      characters:[{id:'meng-qi', secret:'废渡改用私印'}],
      experiences:[
        {id:'bowl-reed', characterIds:['meng-qi'], topics:['陶碗'], statement:'孟七给陆长生看了碗里的半片芦苇。',
          visibility:'observed', significance:'ordinary', playerInvolved:true},
        {id:'sealed-wharf', characterIds:['yan-jiuniang'], topics:['账簿'], statement:'严九娘扣下了货主的隐秘账页。',
          visibility:'hidden', significance:'lasting', playerInvolved:false},
      ],
      threads:[{id:'offscreen-goods', title:'账页去向', summary:'暗市另有买家正在追账。', characterIds:['yan-jiuniang']}],
    },
  });
  const sendRequest = vi.fn(async () => ({
    async *text() {
      yield turn.slice(0,10);
      yield turn.slice(10);
    },
  }));
  const model = {
    id:'test-model', name:'Test Copilot',
    async sendRequest() {
      const response = await sendRequest();
      return {text:response.text(), stream:response.text()};
    },
  };
  const {api,dispose} = copilotApi([model]);
  const copilot = new Copilot(api);
  const view: ViewMessage[] = [];
  let session = new Session(context,message => view.push(message),copilot);
  const send = (request: ClientMessage) => session.receive(request);
  try {
    await send({type:'ready'});
    expect(view.at(-1)).toMatchObject({type:'init',settings:{provider:'unset'}});
    await send({type:'models',provider:'copilot'});
    expect(view.at(-1)).toEqual({type:'models',provider:'copilot',models:[{id:model.id,name:model.name}]});
    const settings = {provider:'copilot',endpoint:'',model:model.id,key:'',usage:false} as const;
    await send({type:'settings',operation:'save',settings});
    expect(view.at(-1)).toMatchObject({type:'settings',settings:{provider:'copilot',model:model.id,hasKey:false}});
    expect(sendRequest).not.toHaveBeenCalled();
    expect(secrets.size).toBe(0);
    await send({type:'settings',operation:'test',settings});
    expect(view.at(-1)).toMatchObject({type:'settings',operation:'test',message:'连接成功。'});
    const id = randomUUID();
    await send({type:'start',id,profile});
    expect(view.at(-1)).toMatchObject({type:'game',game:{id,revision:0}});
    const action = {id:randomUUID(),input:{kind:'option',optionId:'0:1'}} as const;
    const request = {type:'act',saveId:id,revision:0,action} as const;
    const busy = send(request);
    await send({type:'cancel',id:action.id});
    await busy;
    expect(view.at(-1)).toMatchObject({type:'cancelled',request});

    let modelStarted!: () => void;
    const started = new Promise<void>(resolve => { modelStarted = resolve; });
    sendRequest.mockImplementationOnce(async () => {
      modelStarted();
      return new Promise<never>(() => {});
    });
    dispose.mockClear();
    vi.useFakeTimers();
    try {
      const stalled = send(request);
      await started;
      await vi.advanceTimersByTimeAsync(299_999);
      expect(view.at(-1)).toMatchObject({type:'started',pending:{request}});
      await vi.advanceTimersByTimeAsync(1);
      await stalled;
      expect(view.at(-1)).toMatchObject({type:'failed',request,message:'模型正文生成超时，请重试。'});
      expect(dispose).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }

    const invalidTurn = turn.replace('"characterIds":["meng-qi"]', '"characterIds":["lu-changsheng","meng-qi"]');
    sendRequest.mockImplementationOnce(async () => ({
      async *text() { yield invalidTurn; },
    }));
    await send(request);
    expect(view.at(-1)).toMatchObject({type:'failed',request,message:expect.stringContaining('关联的人物')});
    const callsBeforeRetry = sendRequest.mock.calls.length;
    const {story:{experiences}} = JSON.parse(turn.split('\n').at(-1)!);
    sendRequest.mockImplementationOnce(async () => ({
      async *text() { yield JSON.stringify({story:{experiences}}); },
    }));
    await send(request);
    expect(view.findLast(event => event.type === 'started')).toMatchObject({pending:{request,draft:body,repairing:true}});
    expect(sendRequest.mock.calls).toHaveLength(callsBeforeRetry + 1);
    expect(view.filter(event => event.type === 'repairing')).toHaveLength(1);
    const completed = view.at(-1);
    expect(completed).toMatchObject({type:'game',game:{id,revision:1}});
    if (completed?.type !== 'game') throw new Error('续写未完成');
    expect(completed.game.people).toEqual([{name:'孟七', memories:['孟七给陆长生看了碗里的半片芦苇。']}]);
    expect(JSON.stringify(completed.game)).not.toMatch(/废渡改用私印|严九娘|账页去向|offscreen-goods|自称“老夫”/u);
    expect(view.filter(event => event.type === 'text').map(event => event.delta).join('')).toBe(body);
    const narration = completed.game.turns[1].body.replace(/“[^”]*”/gu, '');
    expect(narration).toContain('陆长生低头端详');
    expect(narration).not.toMatch(/[你您]/u);
    await send({type:'home'});
    await send({type:'saves'});
    expect(view.at(-1)).toMatchObject({type:'saves',saves:[{id,turns:1,realm:'凡人',origin:'village'}]});
    await send({type:'load',id});
    session.dispose();
    session = new Session(context,message => view.push(message),copilot);
    await send({type:'ready'});
    expect(view.at(-1)).toMatchObject({
      type:'init',
      settings:{provider:'copilot',model:model.id},
      game:{id,revision:1,turns:[expect.objectContaining({present:['孟七']}),expect.objectContaining({present:['孟七']})]},
    });
    const initView = view.at(-1);
    if (initView?.type === 'init') expect(initView.game?.notes.length).toBeGreaterThan(0);

    const savePath = join(path, 'phase1', 'saves', `${id}.json`);
    const legacy: GameSave = JSON.parse(await readFile(savePath, 'utf8'));
    legacy.turns[1].options = [];
    const legacyJson = JSON.stringify(legacy);
    await writeFile(savePath, legacyJson);
    await send({type:'load',id});
    const loaded = view.at(-1);
    if (loaded?.type !== 'game') throw new Error('旧存档加载失败');
    const recovered = loaded.game.turns[1].options;
    expect(recovered.map(option => option.id)).toEqual(['1:1','1:2']);
    expect(recovered[1].text).toContain('孟七');
    expect(await readFile(savePath, 'utf8')).toBe(legacyJson);

    const nextBody = '陆长生放下陶碗，独自沿石阶往村口走去。';
    const repairedOptions = ['沿村口石阶下山，往赤水渡口去', '去村口茶棚打听陶碗的来历'];
    sendRequest
      .mockImplementationOnce(async () => ({
        async *text() {
          yield frame(legacy.state.scene.minute, nextBody, {scene:{location:'青石村 · 村口', elapsedMinutes:5, present:['陆长生']}, facts:[], options:[]});
        },
      }))
      .mockImplementationOnce(async () => ({
        async *text() { yield JSON.stringify({options:repairedOptions}); },
      }));
    const callsBefore = sendRequest.mock.calls.length;
    await send({type:'act', saveId:id, revision:1, action:{id:randomUUID(), input:{kind:'option', optionId:recovered[0].id}}});
    expect(view.at(-1)).toMatchObject({type:'game',game:{revision:2,turns:[
      expect.anything(), expect.anything(), expect.objectContaining({body:nextBody, action:recovered[0].text}),
    ]}});
    const next: GameSave = JSON.parse(await readFile(savePath, 'utf8'));
    expect(next.turns[2].options).toEqual(repairedOptions.map((text, index) => ({id:`2:${index + 1}`, text})));
    expect(view.filter(event => event.type === 'repairing')).toHaveLength(2);
    expect(sendRequest.mock.calls).toHaveLength(callsBefore + 2);
    await send({type:'deleteSave',id});
    expect(view.at(-1)).toMatchObject({type:'saves',saves:[]});
    session.dispose();
    session = new Session(context,message => view.push(message),copilot);
    await send({type:'ready'});
    expect(view.at(-1)).toMatchObject({type:'init',game:undefined,saves:[]});
  } finally {
    session.dispose();
    await rm(path,{recursive:true,force:true});
  }
});

it('使用在线目录的新模型，刷新失败后仍能在重启时续用', async () => {
  const persisted = new Map();
  const keys = new Map();
  const context = {
    globalState:{get:(key:string) => persisted.get(key),update:async (key:string,value:unknown) => {persisted.set(key,value);}},
    secrets:{get:async (key:string) => keys.get(key),store:async (key:string,value:string) => {keys.set(key,value);}},
  } as unknown as ExtensionContext;
  const copilot = new Copilot(copilotApi([]).api);
  const model = {
    id:'deepseek-next', name:'DeepSeek Next', api:'openai-completions', type:'chat',
    reasoning:false, input:['text'], cost:{input:0,output:0,cacheRead:0,cacheWrite:0},
    contextWindow:128000, maxTokens:4096, baseUrl:'https://unused.example', headers:{authorization:'ignored'},
  };
  const transport = vi.spyOn(globalThis, 'fetch');
  try {
    transport.mockRejectedValueOnce(new Error('offline'));
    const store = new SettingsStore(context, copilot);
    expect(await store.listModels('deepseek', false)).toEqual({
      models:expect.arrayContaining([expect.objectContaining({id:'deepseek-v4-pro'})]),
    });
    expect(transport).not.toHaveBeenCalled();

    expect(await store.listModels('deepseek')).toMatchObject({
      models:expect.arrayContaining([expect.objectContaining({id:'deepseek-v4-pro'})]),
      error:'目录刷新失败，显示内置模型。',
    });

    transport.mockResolvedValueOnce(Response.json({models:[model, {...model, id:'image-model', type:'image'}]}));
    expect(await store.listModels('deepseek')).toEqual({models:[{id:model.id,name:model.name}]});
    const [input, options] = transport.mock.calls.at(-1)!;
    const catalogRequest = new Request(input, options);
    expect(catalogRequest.url).toBe('https://pi.dev/api/models/providers/deepseek?types=chat');
    expect(catalogRequest.headers.has('authorization')).toBe(false);
    const settings = {provider:'deepseek',endpoint:'',model:model.id,key:'test-key',usage:false} as const;
    await store.save(settings);
    await store.save({provider:'compatible',endpoint:'https://proxy.example/v1',model:'custom-m',key:'proxy-key',usage:true});
    const afterSwitch = await store.read();
    expect(afterSwitch.profiles?.deepseek).toMatchObject({model:model.id, hasKey:true});
    expect(afterSwitch.profiles?.compatible).toMatchObject({
      endpoint:'https://proxy.example/v1/chat/completions', model:'custom-m', hasKey:true, usage:true,
    });
    await store.save({...settings, key:''});

    const restarted = new SettingsStore(context, copilot);
    transport.mockRejectedValueOnce(new Error('offline'));
    expect(await restarted.listModels('deepseek')).toEqual({
      models:[{id:model.id,name:model.name}], error:'目录刷新失败，显示上次同步的模型。',
    });
    const chunk = {choices:[{index:0,delta:{content:'OK'},finish_reason:'stop'}]};
    transport.mockResolvedValueOnce(new Response(`data: ${JSON.stringify(chunk)}\n\ndata: [DONE]\n\n`, {
      headers:{'content-type':'text/event-stream'},
    }));
    const onText = vi.fn();
    await (await restarted.provider()).complete({messages:[{role:'user',content:'继续故事'}],onText});
    const [providerInput, providerOptions] = transport.mock.calls.at(-1)!;
    const providerRequest = new Request(providerInput, providerOptions);
    expect(providerRequest.url).toBe('https://api.deepseek.com/chat/completions');
    expect(providerRequest.headers.get('authorization')).toBe('Bearer test-key');
    expect(await providerRequest.json()).toMatchObject({model:model.id});
    expect(onText).toHaveBeenCalledWith('OK');
  } finally {
    transport.mockRestore();
  }
});
