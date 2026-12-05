import { narrativeSchema, REALMS, sceneSchema, type CharacterProfile, type GameSave, type Narrative, type Realm, type StoryState, type Turn, type WorldState } from '../state';
import { GameError } from './error';
import { applyStory } from './story';

export { GameError } from './error';

export function settle(state: WorldState, raw: Narrative, number: number, seeds: CharacterProfile[] = []) {
  const validated = narrativeSchema.safeParse(raw);
  if (!validated.success) throw new GameError('invalid', '这段续写的格式不完整，请重试。');
  const narrative = validated.data;

  const known = new Map(state.facts.map(fact => [fact.id, fact]));
  const facts: WorldState['facts'] = [];
  for (const proposal of narrative.facts) {
    const existing = known.get(proposal.id);
    if (existing) {
      if (existing.statement !== proposal.statement || existing.kind !== proposal.kind) {
        throw new GameError('invalid', '这段续写与已经发生的事冲突，请重试。');
      }
      continue;
    }
    if ([...known.values()].some(fact => fact.statement === proposal.statement && fact.kind === proposal.kind)) continue;
    const fact = { ...proposal, sourceTurn: number };
    known.set(fact.id, fact);
    facts.push(fact);
  }

  const checkedScene = sceneSchema.safeParse({
    location: narrative.scene.location,
    minute: state.scene.minute + narrative.scene.elapsedMinutes,
    present: [...new Set(narrative.scene.present)],
  });
  if (!checkedScene.success) throw new GameError('invalid', '这段续写的场景时间无效，请重试。');

  let realmChange: Realm | undefined;
  if (narrative.realm && narrative.realm !== state.player.realm) {
    const currentRank = REALMS.indexOf(state.player.realm);
    const nextRank = REALMS.indexOf(narrative.realm);
    if (number === 0 || nextRank <= currentRank || nextRank > currentRank + 1) {
      throw new GameError('invalid', '这段续写的境界变化不合理，请重试。');
    }
    realmChange = narrative.realm;
  }

  const options = [...new Set(narrative.options)].map((text, index) => ({id: number + ':' + (index + 1), text}));
  const storyChanges = {...narrative.story, ...(seeds.length ? {seedCharacters: seeds} : {})};
  const story = applyStory(state.story, storyChanges, number);
  return {
    narrative,
    options,
    story,
    changes: {
      scene: checkedScene.data, facts,
      ...(realmChange ? {realm: realmChange} : {}),
      ...(story !== state.story ? {story: storyChanges} : {}),
      ...(narrative.recap ? {recap: narrative.recap} : {}),
    },
  };
}

export function assertSaveHistory(save: GameSave) {
  const actionIds = new Set<string>();
  const facts = new Map<string, Turn['changes']['facts'][number]>();
  let realm: Realm = '凡人';
  let story: StoryState | undefined;
  let last = save.turns[0];
  for (const [index, turn] of save.turns.entries()) {
    if (turn.number !== index || (index === 0) !== (turn.action === null)
      || turn.changes.scene.minute < last.changes.scene.minute || turn.committedAt < last.committedAt
      || turn.options.some((option, pos) => option.id !== index + ':' + (pos + 1))
      || (turn.action && actionIds.has(turn.action.request.id))) invalidHistory();
    if (turn.action) actionIds.add(turn.action.request.id);
    for (const fact of turn.changes.facts) {
      if (facts.has(fact.id) || fact.sourceTurn !== index) invalidHistory();
      facts.set(fact.id, fact);
    }
    if (turn.changes.realm) {
      if (index === 0 || REALMS.indexOf(turn.changes.realm) !== REALMS.indexOf(realm) + 1) invalidHistory();
      realm = turn.changes.realm;
    }
    try { story = applyStory(story, turn.changes.story, index); }
    catch (error) {
      if (error instanceof GameError) invalidHistory();
      throw error;
    }
    last = turn;
  }
  if (save.revision !== last.number || save.updatedAt !== last.committedAt
    || save.createdAt !== save.turns[0].committedAt
    || save.state.player.realm !== realm
    || JSON.stringify(save.state.story) !== JSON.stringify(story)
    || JSON.stringify(save.state.scene) !== JSON.stringify(last.changes.scene)
    || JSON.stringify(save.state.facts) !== JSON.stringify([...facts.values()])) invalidHistory();
}

function invalidHistory(): never {
  throw new GameError('corrupt', '这份存档的回合记录不完整。');
}
