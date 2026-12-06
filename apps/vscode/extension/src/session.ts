import type { ExtensionContext } from 'vscode';
import { join } from 'node:path';
import { withTimeout } from '@devrealm/ai';
import { availableOptions, GameEngine, GameError, type GameSave, type NarrationDraft } from '@devrealm/core';
import { NarrativeGenerator } from '@devrealm/narrative';
import { JsonSaveStore } from '@devrealm/storage';
import { xianxia } from '@devrealm/world-xianxia';
import { generationId, type ClientMessage, type Generation, type ModelProvider, type Pending, type ReaderGame, type ViewMessage } from '../../protocol';
import { SettingsStore } from './settings';
import type { Copilot } from './copilot';

const readingKey = 'reader.activeSave.v1';

export class Session {
  private readonly saves: JsonSaveStore;
  private readonly settings: SettingsStore;
  private game?: GameSave;
  private pending?: Pending & {controller: AbortController};
  private lastFailure?: Extract<ViewMessage, {type:'failed'|'cancelled'}>;
  private retryDraft?: {request: Generation; draft: NarrationDraft; reason: string};
  private ready?: Promise<void>;
  private loading = false;
  private testingSettings = false;

  constructor(private readonly context: ExtensionContext, private readonly post: (message: ViewMessage) => void,
    copilot: Copilot) {
    this.saves = new JsonSaveStore(join(context.globalStorageUri.fsPath, 'phase1', 'saves'));
    this.settings = new SettingsStore(context,copilot);
  }

  async receive(message: ClientMessage) {
    try {
      switch (message.type) {
        case 'ready': return await this.initialize();
        case 'saves': return this.post({type:'saves', ...await this.saves.list()});
        case 'deleteSave': return await this.deleteSave(message.id);
        case 'purgeDamaged': return await this.purgeDamaged();
        case 'home':
          if (!this.pending && !this.loading) {
            this.game = undefined;
            this.lastFailure = undefined;
            this.retryDraft = undefined;
            await this.context.globalState.update(readingKey, undefined);
          }
          return;
        case 'load': return await this.load(message.id);
        case 'start':
        case 'act': return await this.generate(message);
        case 'cancel':
          if (this.pending?.id === message.id) this.pending.controller.abort();
          return;
        case 'settings': return await this.updateSettings(message);
        case 'models': return await this.listModels(message.provider, message.refresh);
      }
    } catch (error) {
      this.post({type:'failed', message:describe(error)});
    }
  }

  private async listModels(provider: ModelProvider, refresh = true) {
    try {
      this.post({type:'models',provider,...await this.settings.listModels(provider, refresh)});
    } catch (error) {
      this.post({type:'models',provider,models:[],error:describe(error)});
    }
  }

  dispose() {
    this.pending?.controller.abort();
  }

  private async initialize() {
    let restoreError: string | undefined;
    this.ready ??= (async () => {
      const reading = this.context.globalState.get<string>(readingKey);
      if (!reading) return;
      try {
        const save = await this.saves.load(reading);
        if (save) this.game = save;
        else throw new GameError('missing','找不到上次阅读的存档。');
      } catch (error) {
        restoreError = describe(error);
        await this.context.globalState.update(readingKey, undefined);
      }
    })();
    await this.ready;
    const [settings, library] = await Promise.all([this.settings.read(), this.saves.list()]);
    this.post({
      type:'init', settings, ...library,
      game: this.game ? readerView(this.game) : undefined,
      pending: this.pending ? publicPending(this.pending) : undefined, restoreError,
    });
    if (!this.pending && this.lastFailure) this.post(this.lastFailure);
  }

  private async load(id: string) {
    if (this.pending || this.loading) return;
    this.loading = true;
    this.lastFailure = undefined;
    this.retryDraft = undefined;
    try {
      const save = await this.saves.load(id);
      if (!save) throw new GameError('missing','找不到这份存档。');
      await this.show(save);
    } finally { this.loading = false; }
  }

  private async deleteSave(id: string) {
    if (this.pending || this.loading) return;
    this.loading = true;
    try {
      await this.saves.delete(id);
      if (this.game?.id === id) {
        this.game = undefined;
        this.lastFailure = undefined;
        this.retryDraft = undefined;
      }
      if (this.context.globalState.get<string>(readingKey) === id) {
        await this.context.globalState.update(readingKey, undefined);
      }
      this.post({type:'saves', ...await this.saves.list()});
    } finally { this.loading = false; }
  }

  private async purgeDamaged() {
    if (this.pending || this.loading) return;
    this.loading = true;
    try {
      await this.saves.purgeDamaged();
      this.post({type:'saves', ...await this.saves.list()});
    } finally { this.loading = false; }
  }

  private async generate(request: Generation) {
    if (this.pending || this.loading) return;
    const retry = JSON.stringify(this.retryDraft?.request) === JSON.stringify(request) ? this.retryDraft : undefined;
    let completedDraft = retry?.draft;
    this.retryDraft = undefined;
    const pending = {
      id:generationId(request), request, draft:completedDraft?.body ?? '', repairing:!!retry, controller:new AbortController(),
    };
    this.pending = pending;
    this.lastFailure = undefined;
    this.post({type:'started',pending:publicPending(pending)});

    const signal = pending.controller.signal;
    try {
      if (request.type === 'act' && this.game?.id !== request.saveId) {
        throw new GameError('conflict','请先打开要继续的存档。');
      }
      const provider = await withTimeout(() => this.settings.provider(), {
        signal, ms: 20_000, error: new Error('加载所选模型超时，请重试。'),
      });
      const narrator = new NarrativeGenerator(provider);
      const engine = new GameEngine(xianxia, narrator, this.saves);
      const stream = {
        signal, retry,
        onDraft: (draft: NarrationDraft) => { completedDraft = draft; },
        onText: (delta: string) => {
          pending.draft += delta;
          this.post({type:'text',id:pending.id,delta});
        },
        onRepair: () => {
          pending.repairing = true;
          this.post({type:'repairing',id:pending.id});
        },
      };
      const save = request.type === 'start'
        ? await engine.startGame(request.id, request.profile, stream)
        : await engine.submitAction(request.saveId, request.revision, request.action, stream);
      this.pending = undefined;
      await this.show(save, pending.id);
    } catch (error) {
      let canRetry = true;
      if (error instanceof GameError && error.code === 'conflict' && request.type === 'act') {
        const latest = await this.saves.load(request.saveId).catch(() => null);
        if (latest && latest.revision !== request.revision) {
          canRetry = false;
          await this.show(latest);
        }
      }
      const message = describe(error);
      if (canRetry && completedDraft) this.retryDraft = {request, draft:completedDraft, reason:signal.aborted && retry ? retry.reason : message};
      this.lastFailure = signal.aborted
        ? {type:'cancelled',id:pending.id,request}
        : {type:'failed',id:pending.id,request:canRetry ? request : undefined,message};
      this.pending = undefined;
      this.post(this.lastFailure);
    } finally {
      if (this.pending === pending) this.pending = undefined;
    }
  }

  private async show(save: GameSave, completedId?: string) {
    this.game = save;
    this.post({type:'game',game:readerView(save),completedId});
    await Promise.resolve(this.context.globalState.update(readingKey, save.id)).catch(() => undefined);
  }

  private async updateSettings({operation,settings}: Extract<ClientMessage,{type:'settings'}>) {
    if (this.testingSettings) return;
    this.testingSettings = true;
    try {
      const message = await this.settings[operation](settings);
      this.post({type:'settings',settings:await this.settings.read(),operation,message});
    } catch (error) {
      this.post({type:'settingsFailed',operation,message:describe(error)});
    } finally { this.testingSettings = false; }
  }
}

function publicPending({id,request,draft,repairing}: Pending): Pending {
  return {id,request,draft,repairing};
}

function readerView(save: GameSave): ReaderGame {
  const {state, turns} = save;
  const people = new Map<string, string[]>();
  for (const turn of turns) {
    for (const name of turn.changes.scene.present) {
      if (name !== state.player.profile.name && !people.has(name)) people.set(name, []);
    }
  }
  const names = new Map(state.story?.characters.map(character => [character.id, character.name]));
  for (const experience of state.story?.experiences ?? []) {
    if (experience.visibility !== 'observed') continue;
    for (const id of experience.characterIds) {
      const name = names.get(id);
      if (!name) continue;
      people.set(name, [...(people.get(name) ?? []), experience.statement].slice(-3));
    }
  }
  return {
    id:save.id, revision:save.revision, profile:state.player.profile, realm:state.player.realm, scene:state.scene,
    visited: [...new Set(turns.map(turn => turn.changes.scene.location))],
    notes: state.facts.filter(fact => fact.kind === 'observed').slice(-16).reverse().map(fact => fact.statement),
    people: [...people].map(([name, memories]) => ({name, memories: [...memories].reverse()})),
    turns: turns.map(turn => ({
      number:turn.number, title:turn.title, body:turn.body, action:turn.action?.text,
      location:turn.changes.scene.location, minute:turn.changes.scene.minute,
      present:turn.changes.scene.present,
      options:turn.number === save.revision ? availableOptions(turn, state.player.profile.name) : turn.options,
    })),
  };
}

function describe(error: unknown) {
  if (error instanceof Error && !('code' in error && typeof error.code === 'string' && error.code.startsWith('E'))) {
    return error.message.slice(0, 260);
  }
  return '暂时无法读写游戏，稍后再试。';
}
