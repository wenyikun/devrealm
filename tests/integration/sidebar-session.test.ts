import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { expect, it, vi } from 'vitest';
import type { ExtensionContext } from 'vscode';
import { Copilot } from '../../apps/vscode/extension/src/copilot';
import { Session } from '../../apps/vscode/extension/src/session';
import type { ClientMessage, ViewMessage } from '../../apps/vscode/protocol';
import { copilotApi } from '../fixtures/copilot-api';
import { frame } from '../fixtures/chronicle';

it('侧栏可选择和测试 Copilot、续写、取消重试并在重启后继续', async () => {
  const path = await mkdtemp(tmpdir() + '/devrealm-sidebar-');
  const persisted = new Map<string,unknown>([['ai.settings.v1',{provider:'demo',endpoint:'',model:'',usage:false}]]);
  const secrets = new Map();
  const context = {
    globalStorageUri: {fsPath:path},
    globalState: {get:(key:string) => persisted.get(key),update:async (key:string,value:unknown) => {persisted.set(key,value);}},
    secrets: {get:async (key:string) => secrets.get(key),store:async (key:string,value:string) => {secrets.set(key,value);}},
  } as unknown as ExtensionContext;
  const body = '陆长生低头端详，陶碗里放着半片折断的芦苇。';
  const turn = frame(body,{
    scene:{location:'青石村 · 陆家旧院',elapsedMinutes:1,present:['孟老七']},
    options:['仔细看碗里有什么'],facts:[],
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
  const copilot = new Copilot(copilotApi([model]).api);
  const view: ViewMessage[] = [];
  let session = new Session(context,message => view.push(message),copilot);
  const send = (request: ClientMessage) => session.receive(request);
  try {
    await send({type:'ready'});
    expect(view.at(-1)).toMatchObject({type:'init',settings:{provider:'unset'}});
    await send({type:'copilotModels'});
    expect(view.at(-1)).toEqual({type:'copilotModels',models:[{id:model.id,name:model.name}]});
    const settings = {provider:'copilot',endpoint:'',model:model.id,key:'',usage:false} as const;
    await send({type:'settings',operation:'save',settings});
    expect(view.at(-1)).toMatchObject({type:'settings',settings:{provider:'copilot',model:model.id,hasKey:false}});
    expect(sendRequest).not.toHaveBeenCalled();
    expect(secrets.size).toBe(0);
    await send({type:'settings',operation:'test',settings});
    expect(view.at(-1)).toMatchObject({type:'settings',operation:'test',message:'连接成功。'});
    const id = randomUUID();
    await send({type:'start',id,profile:{name:'陆长生',address:'',origin:'village',background:''}});
    expect(view.at(-1)).toMatchObject({type:'game',game:{id,revision:0}});
    const action = {id:randomUUID(),input:{kind:'option',optionId:'0:1'}} as const;
    const request = {type:'act',saveId:id,revision:0,action} as const;
    const busy = send(request);
    await send({type:'cancel',id:action.id});
    await busy;
    expect(view.at(-1)).toMatchObject({type:'cancelled',request});
    await send(request);
    expect(view.filter(event => event.type === 'text').length).toBeGreaterThan(1);
    const completed = view.at(-1);
    expect(completed).toMatchObject({type:'game',game:{id,revision:1}});
    if (completed?.type !== 'game') throw new Error('续写未完成');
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
      game:{id,revision:1,turns:[expect.objectContaining({present:['孟七']}),expect.objectContaining({present:['孟老七']})]},
    });
    const initView = view.at(-1);
    if (initView?.type === 'init') expect(initView.game?.notes.length).toBeGreaterThan(0);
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
