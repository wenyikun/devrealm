import { narrativeSchema, REALMS, sceneSchema, type CharacterProfile, type GameSave, type Narrative, type Realm, type StoryState, type Turn, type WorldState } from '../state';
import { GameError } from './error';
import { applyStory, normalizeExperienceChanges } from './story';

export { GameError } from './error';

export function settle(
  state: WorldState,
  raw: Narrative,
  number: number,
  seeds: CharacterProfile[] = [],
  visibleFactIds?: Iterable<string>,
) {
  const validated = narrativeSchema.safeParse(raw);
  if (!validated.success) throw new GameError('invalid', '这段续写的格式不完整，请重试。');
  const narrative = validated.data;

  const historical = new Map(state.facts.map(fact => [fact.id, fact]));
  const visible = visibleFactIds ? new Set(visibleFactIds) : undefined;
  const known = new Map(historical);
  const usedIds = new Set([...known.keys(), ...narrative.facts.map(fact => fact.id)]);
  const facts: WorldState['facts'] = [];
  for (const proposal of narrative.facts) {
    const existing = known.get(proposal.id);
    if (existing) {
      if (existing.statement === proposal.statement && existing.kind === proposal.kind) continue;
      if ([...known.values()].some(fact => fact.statement === proposal.statement && fact.kind === proposal.kind)) continue;
      const inHistory = historical.has(proposal.id);
      const blindCollision = inHistory && visible !== undefined && !visible.has(proposal.id);
      const confirmedHearsay = existing.kind === 'reported' && proposal.kind === 'observed';
      if (!inHistory || blindCollision || confirmedHearsay) {
        const id = allocateFactId(proposal.id, number, usedIds);
        const fact = { ...proposal, id, sourceTurn: number };
        known.set(id, fact);
        facts.push(fact);
        continue;
      }
      const snippet = existing.statement.length > 80 ? `${existing.statement.slice(0, 80)}…` : existing.statement;
      throw new GameError(
        'invalid',
        `这段续写与已经发生的事冲突（事实 ${proposal.id} 已记录为「${snippet}」，不能改写，新事实请使用新 ID），请重试。`,
      );
    }
    if ([...known.values()].some(fact => fact.statement === proposal.statement && fact.kind === proposal.kind)) continue;
    const fact = { ...proposal, sourceTurn: number };
    known.set(fact.id, fact);
    usedIds.add(fact.id);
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

  const options = narrative.options.length
    ? numberedOptions(number, narrative.options)
    : fallbackOptions(number, checkedScene.data.present, state.player.profile.name);
  const storyChanges = normalizeExperienceChanges(state.story, {
    ...narrative.story, ...(seeds.length ? {seedCharacters: seeds} : {}),
  }, number);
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

export function availableOptions(turn: Turn, playerName: string) {
  return turn.options.length ? turn.options : fallbackOptions(turn.number, turn.changes.scene.present, playerName);
}

function fallbackOptions(number: number, present: string[], playerName: string) {
  const other = present.find(name => name !== playerName);
  return numberedOptions(number, [
    '顺着眼下的打算继续，推进到下一件要紧的事',
    other ? `先与${other}交涉，看看能否得到援手或线索` : '暂缓原计划，先在附近找别的线索或去路',
  ]);
}

function numberedOptions(number: number, texts: string[]): Turn['options'] {
  return [...new Set(texts)].map((text, index) => ({id: number + ':' + (index + 1), text}));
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

function allocateFactId(baseId: string, turn: number, usedIds: Set<string>) {
  const suffixBase = `-t${turn}`;
  const stem = baseId.slice(0, Math.max(1, 64 - suffixBase.length - 4)).replace(/-+$/g, '') || 'fact';
  let candidate = `${stem}${suffixBase}`;
  for (let sequence = 2; usedIds.has(candidate); sequence++) {
    const suffix = `${suffixBase}-${sequence}`;
    const shortStem = baseId.slice(0, Math.max(1, 64 - suffix.length)).replace(/-+$/g, '') || 'fact';
    candidate = `${shortStem}${suffix}`;
  }
  usedIds.add(candidate);
  return candidate;
}

function invalidHistory(): never {
  throw new GameError('corrupt', '这份存档的回合记录不完整。');
}
