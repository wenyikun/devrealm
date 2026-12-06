import type { GenerationOptions, Narrator, SaveStore, WorldDefinition } from '../ports';
import { narrationMemory } from '../memory';
import { availableOptions, GameError, settle } from '../rules';
import { applyStory } from '../rules/story';
import { actionSchema, profileSchema, uuid, type CharacterProfile, type GameSave, type PlayerAction, type Profile, type Turn, type WorldState } from '../state';

export class GameEngine {
  constructor(readonly world: WorldDefinition, readonly narrator: Narrator, readonly saves: SaveStore) {}

  async startGame(id: string, profile: Profile, options?: GenerationOptions) {
    uuid.parse(id);
    const cleanProfile = profileSchema.parse(profile);
    const previous = await this.saves.load(id);
    if (previous) {
      if (JSON.stringify(previous.state.player.profile) !== JSON.stringify(cleanProfile)) {
        throw new GameError('conflict', '这个开局标识已使用。请重新开局。');
      }
      return previous;
    }
    options?.signal?.throwIfAborted();
    const opening = this.world.opening(cleanProfile);
    const seeds = this.unrecordedCast(opening.state);
    const state = this.withCast(opening.state, seeds, 0);
    const memory = narrationMemory(state, [], null);
    const output = opening.narrative ?? await this.narrator.generate({
      lore: this.world.lore, worldRules: this.world.rules, state,
      ...memory, action: null,
    }, options);
    const result = settle(opening.state, output, 0, seeds, memory.facts.map(fact => fact.id));
    const now = Date.now();
    const turn: Turn = {
      number: 0, action: null, title: result.narrative.title, body: result.narrative.body,
      options: result.options, changes: {...result.changes, facts: [...opening.state.facts, ...result.changes.facts]},
      committedAt: now, model: result.narrative.model,
    };
    options?.signal?.throwIfAborted();
    return this.saves.create({
      schemaVersion: 1, id, worldId: this.world.id, revision: 0, createdAt: now, updatedAt: now,
      state: {...opening.state, scene: turn.changes.scene, facts: turn.changes.facts, story: result.story},
      turns: [turn],
    });
  }

  async loadGame(id: string) {
    const save = await this.saves.load(uuid.parse(id));
    if (!save) throw new GameError('missing', '找不到这份存档。');
    if (save.worldId !== this.world.id) throw new GameError('invalid', '这份存档属于其他世界。');
    return save;
  }

  async submitAction(id: string, expectedRevision: number, request: PlayerAction, options?: GenerationOptions) {
    const action = actionSchema.parse(request);
    const save = await this.loadGame(id);
    const previous = save.turns.find(turn => turn.action?.request.id === action.id);
    if (previous) {
      if (JSON.stringify(previous.action?.request) !== JSON.stringify(action)) {
        throw new GameError('conflict', '此行动标识已用于其他行动。');
      }
      return save;
    }
    if (save.revision !== expectedRevision) throw new GameError('conflict', '存档已有新进展，请重新确认行动。');
    const latest = save.turns[save.revision];
    const input = action.input;
    const text = input.kind === 'free' ? input.text
      : availableOptions(latest, save.state.player.profile.name).find(option => option.id === input.optionId)?.text;
    if (!text) throw new GameError('invalid', '这条行动建议已经失效。');

    options?.signal?.throwIfAborted();
    const number = latest.number + 1;
    const seeds = this.unrecordedCast(save.state);
    const state = this.withCast(save.state, seeds, number);
    const memory = narrationMemory(state, save.turns, text);
    const output = await this.narrator.generate({
      lore: this.world.lore, worldRules: this.world.rules, state,
      ...memory, action: text,
    }, options);
    const result = settle(save.state, output, number, seeds, memory.facts.map(fact => fact.id));
    const now = Math.max(Date.now(), save.updatedAt);
    const turn: Turn = {
      number, action: { request: action, text }, title: result.narrative.title, body: result.narrative.body,
      options: result.options, changes: result.changes, model: result.narrative.model, committedAt: now,
    };
    const nextPlayer = result.changes.realm
      ? { ...save.state.player, realm: result.changes.realm }
      : save.state.player;
    const candidate: GameSave = {
      ...save, revision: number, updatedAt: now, turns: [...save.turns, turn],
      state: {
        player: nextPlayer, scene: result.changes.scene,
        facts: [...save.state.facts, ...result.changes.facts], story: result.story,
      },
    };
    options?.signal?.throwIfAborted();
    return this.saves.commit(id, expectedRevision, candidate);
  }

  private unrecordedCast(state: WorldState) {
    const recorded = state.story?.characters ?? [];
    return (this.world.cast ?? []).filter(seed => !recorded.some(entry => entry.id === seed.id || entry.name === seed.name));
  }

  private withCast(state: WorldState, seeds: CharacterProfile[], turn: number): WorldState {
    return seeds.length ? {...state, story: applyStory(state.story, {seedCharacters: seeds}, turn)} : state;
  }
}
