import { characterProfileSchema, type StoryChanges, type StoryState } from '../state/story';
import { GameError } from './error';

const playerId = 'player';
type Experience = NonNullable<StoryChanges['experiences']>[number];

export function normalizeExperienceChanges(previous: StoryState | undefined, changes: StoryChanges, turn: number): StoryChanges {
  const {experiences, relationships, ...other} = changes;
  if (!experiences?.length || hasDuplicates(experiences.map(entry => entry.id))) return changes;

  const known = new Map(previous?.experiences.map(entry => [entry.id, entry]));
  const usedIds = new Set([...known.keys(), ...experiences.map(entry => entry.id)]);
  const accepted: Experience[] = [];
  const omitted = new Set<string>();
  const renamed = new Map<string, Experience>();
  let sequence = 0;

  for (const entry of experiences) {
    const prior = known.get(entry.id);
    if (!entry.characterIds.length) {
      if (!prior) omitted.add(entry.id);
      continue;
    }
    if (!prior) {
      accepted.push(entry);
      continue;
    }
    const {sourceTurn: _, ...recorded} = prior;
    if (JSON.stringify(recorded) === JSON.stringify(entry)) continue;

    let id: string;
    do { id = `experience-${turn}-${++sequence}`; } while (usedIds.has(id));
    const replacement = {...entry, id};
    accepted.push(replacement);
    renamed.set(entry.id, replacement);
  }

  const linked = relationships?.filter(entry => !omitted.has(entry.basis)).map(entry => {
    const replacement = renamed.get(entry.basis);
    return replacement && supportsRelationship(replacement, [entry.from, entry.to])
      ? {...entry, basis:replacement.id} : entry;
  });
  return {
    ...other,
    ...(accepted.length ? {experiences:accepted} : {}),
    ...(linked?.length ? {relationships:linked} : {}),
  };
}

export function applyStory(previous: StoryState | undefined, changes: StoryChanges | undefined, turn: number) {
  if (!changes || !Object.keys(changes).length) return previous;

  const characters = new Map(previous?.characters.map(entry => [entry.id, entry]));
  const experiences = new Map(previous?.experiences.map(entry => [entry.id, entry]));
  const relationships = new Map(previous?.relationships.map(entry => [relationKey(entry), entry]));
  const threads = new Map(previous?.threads.map(entry => [entry.id, entry]));
  const foreshadowing = new Map(previous?.foreshadowing.map(entry => [entry.id, entry]));

  for (const batch of [changes.seedCharacters, changes.characters, changes.experiences, changes.threads, changes.foreshadowing]) {
    if (batch && hasDuplicates(batch.map(entry => entry.id))) invalid('同一标识在本回合重复变更');
  }
  if (hasDuplicates(changes.relationships?.map(relationKey) ?? [])) invalid('同一关系在本回合重复变更');

  for (const seed of changes.seedCharacters ?? []) {
    if (characters.has(seed.id)) invalid('人物档案重复初始化');
    characters.set(seed.id, {...seed, updatedTurn: turn});
  }
  for (const patch of changes.characters ?? []) {
    const prior = characters.get(patch.id);
    if (prior && ((patch.name && patch.name !== prior.name) || (patch.identity && patch.identity !== prior.identity))) {
      invalid('人物姓名与既定身份来历须保留');
    }
    const {updatedTurn: _, ...profile} = prior ?? {};
    const next = characterProfileSchema.safeParse({...profile, ...patch});
    if (!next.success) invalid('新人物缺少身份、动机或处境');
    if (!prior || JSON.stringify(profile) !== JSON.stringify(next.data)) {
      characters.set(patch.id, {...next.data, updatedTurn: turn});
    }
  }
  if (characters.has(playerId) || hasDuplicates([...characters.values()].map(entry => entry.name))) {
    invalid('人物标识或姓名有冲突');
  }
  const checkCharacterIds = (ids: string[]) => {
    if (hasDuplicates(ids) || ids.some(id => !characters.has(id))) invalid('关联的人物不存在或重复');
  };

  for (const entry of changes.experiences ?? []) {
    checkCharacterIds(entry.characterIds);
    if (!entry.characterIds.length || experiences.has(entry.id)) invalid('人物经历需要有效人物与新标识');
    experiences.set(entry.id, {...entry, sourceTurn: turn});
  }
  for (const entry of changes.relationships ?? []) {
    const participants = [entry.from, entry.to];
    checkCharacterIds(participants.filter(id => id !== playerId));
    const basis = experiences.get(entry.basis);
    if (!basis || entry.from === playerId || entry.from === entry.to || !supportsRelationship(basis, participants)) {
      invalid('人物关系变化缺少当事人的确切经历');
    }
    const key = relationKey(entry);
    const prior = relationships.get(key);
    if (prior && basis.sourceTurn < experiences.get(prior.basis)!.sourceTurn) invalid('人物关系不能回退到更早的依据');
    if (!prior || prior.attitude !== entry.attitude || prior.basis !== entry.basis) {
      relationships.set(key, {...entry, sourceTurn: turn});
    }
  }

  for (const patch of changes.threads ?? []) {
    const prior = threads.get(patch.id);
    if (prior?.status === 'resolved') invalid('已收束的故事线不能继续改写');
    if (prior && patch.title && patch.title !== prior.title) invalid('故事线标题须保留');
    const title = prior?.title ?? patch.title;
    const status = patch.status ?? prior?.status ?? 'active';
    const ids = patch.characterIds ?? prior?.characterIds ?? [];
    if (!title || (!prior && status !== 'active')) invalid('新故事线需要标题并从进行中开始');
    checkCharacterIds(ids);
    threads.set(patch.id, {id: patch.id, title, status, summary: patch.summary,
      characterIds: ids, topics: patch.topics ?? prior?.topics ?? [], updatedTurn: turn});
  }

  for (const entry of changes.foreshadowing ?? []) {
    const prior = foreshadowing.get(entry.id);
    if (entry.status === 'planted') {
      if (prior || (entry.threadId && !threads.has(entry.threadId)) || (!entry.threadId && !entry.topics.length)) {
        invalid('伏笔需要新标识及关联的故事线或线索主题');
      }
      foreshadowing.set(entry.id, {...entry, plantedTurn: turn});
    } else {
      if (!prior || prior.status !== 'planted' || prior.plantedTurn >= turn) invalid('只能回收或失效此前留下的伏笔');
      foreshadowing.set(entry.id, {...prior, status: entry.status, closedTurn: turn, outcome: entry.outcome});
    }
  }

  return {
    characters: [...characters.values()], experiences: [...experiences.values()],
    relationships: [...relationships.values()], threads: [...threads.values()], foreshadowing: [...foreshadowing.values()],
  };
}

function relationKey(entry: {from: string; to: string}) {
  return `${entry.from}:${entry.to}`;
}

function supportsRelationship(experience: Experience, participants: string[]) {
  return experience.visibility !== 'reported'
    && participants.every(id => id === playerId ? experience.playerInvolved : experience.characterIds.includes(id));
}

function hasDuplicates(ids: string[]) {
  return new Set(ids).size !== ids.length;
}

function invalid(reason: string): never {
  throw new GameError('invalid', `回合记录中的${reason}，请重试。`);
}
