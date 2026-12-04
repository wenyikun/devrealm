import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { expect, it } from 'vitest';
import type { ExtensionContext } from 'vscode';
import { Session } from '../../apps/vscode/extension/src/session';
import type { ClientMessage, ViewMessage } from '../../apps/vscode/protocol';

it('侧栏可创建游戏、流式续写、取消重试、回到大厅并在重启后继续', async () => {
  const path = await mkdtemp(tmpdir() + '/devrealm-sidebar-');
  const persisted = new Map();
  const secrets = new Map();
  const context = {
    globalStorageUri: {fsPath:path},
    globalState: {get:(key:string) => persisted.get(key),update:async (key:string,value:unknown) => {persisted.set(key,value);}},
    secrets: {get:async (key:string) => secrets.get(key),store:async (key:string,value:string) => {secrets.set(key,value);}},
  } as unknown as ExtensionContext;
  const view: ViewMessage[] = [];
  let session = new Session(context,message => view.push(message));
  const send = (request: ClientMessage) => session.receive(request);
  try {
    await send({type:'ready'});
    expect(view.at(-1)).toMatchObject({type:'init',settings:{provider:'unset'}});
    await send({type:'settings',operation:'save',settings:{provider:'demo',endpoint:'',model:'',key:'',usage:false}});
    expect(view.at(-1)).toMatchObject({type:'settings',settings:{provider:'demo'}});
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
    expect(view.at(-1)).toMatchObject({type:'saves',saves:[{id,turns:1}]});
    await send({type:'load',id});
    session.dispose();
    session = new Session(context,message => view.push(message));
    await send({type:'ready'});
    expect(view.at(-1)).toMatchObject({type:'init',settings:{provider:'demo'},game:{id,revision:1}});
  } finally {
    session.dispose();
    await rm(path,{recursive:true,force:true});
  }
});
