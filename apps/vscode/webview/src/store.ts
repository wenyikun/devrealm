import { create } from 'zustand';
import type { SaveSummary } from '@devrealm/core';
import type { ClientMessage, Generation, ModelProvider, Pending, PublicSettings, ReaderGame, ViewMessage } from '../../protocol';
import { generationId } from '../../protocol';

type Page = 'home'|'create'|'reader'|'world'|'saves'|'settings';
type Local = {page?: Page; draft?: string; draftFor?: string; request?: Generation; settingsBack?: Page};
type Host = {postMessage(message:ClientMessage):void; getState():Local|undefined; setState(state:Local):void};
type Notice = {kind:'error'|'cancelled'; message:string};
declare function acquireVsCodeApi(): Host;
const host = acquireVsCodeApi();
const previous = host.getState() ?? {};
export const send = (message: ClientMessage) => host.postMessage(message);
type State = {
  page: Page; settingsBack: Page; game?: ReaderGame; settings?: PublicSettings;
  saves: SaveSummary[]; damaged: number; ready: boolean; loading: boolean;
  draft: string; draftFor?: string; pending?: Pending; retry?: Generation; notice?: Notice;
  settingStatus?: {operation:'test'|'save'; message:string; error:boolean};
  modelLists: Partial<Record<ModelProvider, Extract<ViewMessage,{type:'models'}>>>;
};
export const useReader = create<State>(() => ({
  page: previous.page ?? 'home', settingsBack:previous.settingsBack ?? 'home',
  saves: [], damaged: 0, ready: false, loading: false, modelLists:{},
  draft: previous.draft ?? '', draftFor:previous.draftFor, retry:previous.request,
}));

const get = useReader.getState;
const set = useReader.setState;
useReader.subscribe(state => host.setState({
  page:state.page, draft:state.draft, draftFor:state.draftFor, settingsBack:state.settingsBack,
  request:state.pending?.request ?? state.retry,
}));

export function navigate(page: Page) {
  const state = get();
  if (state.pending || state.loading) return;
  if (page === 'home') send({type:'home'});
  if (page === 'saves' || page === 'home') send({type:'saves'});
  set({page, notice:undefined, settingStatus:undefined, ...(page === 'home' ? {game:undefined,retry:undefined} : {})});
}

export function enter() {
  if (get().settings?.provider === 'unset') openSettings('create');
  else navigate('create');
}

export function openSettings(back = get().page) {
  if (get().pending || get().loading) return;
  set({page:'settings', settingsBack:back, settingStatus:undefined, notice:undefined});
}

export function draft(text: string) {
  set({draft:text, draftFor:get().game?.id, retry:undefined, notice:undefined});
}

export function dismissNotice() {
  set({notice:undefined, retry:undefined});
}

export function continueSave(id: string) {
  if (get().pending || get().loading) return;
  set({loading:true,notice:undefined,retry:undefined});
  send({type:'load',id});
}

export function deleteSave(id: string) {
  if (get().pending || get().loading) return;
  set({loading:true,notice:undefined});
  send({type:'deleteSave',id});
}

export function purgeDamagedSaves() {
  if (get().pending || get().loading) return;
  set({loading:true,notice:undefined});
  send({type:'purgeDamaged'});
}

export function submit(request: Generation) {
  if (get().pending || get().loading) return;
  set({pending:{id:generationId(request),request,draft:'',repairing:false},retry:undefined,notice:undefined});
  send(request);
}

function matchesCommitted(request: Generation | undefined, game: ReaderGame | undefined) {
  if (!request || !game) return false;
  if (request.type === 'start') return request.id === game.id;
  return request.saveId !== game.id || request.revision !== game.revision;
}

window.addEventListener('message', ({data}: MessageEvent<ViewMessage>) => {
  const current = get();
  switch (data.type) {
    case 'init': {
      const {game, pending} = data;
      const page = pending?.request.type === 'start' ? 'create'
        : game ? (['reader','world','settings'].includes(current.page) ? current.page : 'reader')
        : ['reader','world'].includes(current.page) ? 'home' : current.page;
      const retry = matchesCommitted(current.retry,game) ? undefined : current.retry;
      set({
        ready:true, settings:data.settings, saves:data.saves, damaged:data.damaged, game, pending, page, retry,
        notice:data.restoreError ? {kind:'error',message:data.restoreError} : undefined,
        ...(game && current.draftFor !== game.id ? {draft:'',draftFor:game.id} : {}),
      });
      break;
    }
    case 'saves': {
      const activeMissing = current.game && !data.saves.some(item => item.id === current.game!.id);
      set({
        saves:data.saves, damaged:data.damaged, loading:false,
        ...(activeMissing ? {game:undefined, retry:undefined} : {}),
      });
      break;
    }
    case 'started': set({pending:data.pending,retry:undefined,notice:undefined}); break;
    case 'text':
      if (current.pending?.id === data.id) set({pending:{...current.pending,draft:current.pending.draft + data.delta}});
      break;
    case 'repairing':
      if (current.pending?.id === data.id) set({pending:{...current.pending,repairing:true}});
      break;
    case 'game': {
      const submittedFree = current.pending?.request.type === 'act'
        && current.pending.request.action.input.kind === 'free' && !!data.completedId;
      set({
        game:data.game, page:'reader', pending:undefined, loading:false, retry:undefined, notice:undefined,
        draftFor:data.game.id, draft:submittedFree || current.draftFor !== data.game.id ? '' : current.draft,
      });
      break;
    }
    case 'failed':
      set({pending:undefined, loading:false, retry:data.request, notice:{kind:'error',message:data.message}});
      break;
    case 'cancelled':
      set({pending:undefined, loading:false, retry:data.request, notice:{kind:'cancelled',message:'续写已取消'}});
      break;
    case 'models':
      set({modelLists:{...current.modelLists,[data.provider]:data}});
      break;
    case 'settings':
      set({settings:data.settings, settingStatus:{operation:data.operation,message:data.message,error:false}});
      if (data.operation === 'save' && current.settings?.provider === 'unset' && current.settingsBack === 'create') {
        set({page:'create'});
      }
      break;
    case 'settingsFailed':
      set({settingStatus:{operation:data.operation,message:data.message,error:true}});
      break;
  }
});
