import { narrativeSchema, sceneSchema, type GameSave, type Narrative, type Turn, type WorldState } from '../state';

export class GameError extends Error {
  constructor(readonly code: 'conflict' | 'missing' | 'invalid' | 'corrupt', message: string) {
    super(message);
    this.name = 'GameError';
  }
}

export function settle(state: WorldState, raw: Narrative, number: number) {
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

  const options = [...new Set(narrative.options)].map((text, index) => ({id: number + ':' + (index + 1), text}));
  return { narrative, options, changes: { scene: checkedScene.data, facts } };
}

export function assertSaveHistory(save: GameSave) {
  const actionIds = new Set<string>();
  const facts = new Map<string, Turn['changes']['facts'][number]>();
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
    last = turn;
  }
  if (save.revision !== last.number || save.updatedAt !== last.committedAt
    || save.createdAt !== save.turns[0].committedAt
    || JSON.stringify(save.state.scene) !== JSON.stringify(last.changes.scene)
    || JSON.stringify(save.state.facts) !== JSON.stringify([...facts.values()])) invalidHistory();
}

function invalidHistory(): never {
  throw new GameError('corrupt', '这份存档的回合记录不完整。');
}
