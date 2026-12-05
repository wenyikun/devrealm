import type { StoryState, Turn, WorldState } from '../state';

const recentCount = 6;
const chapterSize = 8;
type ChapterSummary = {from: number; to: number; highlights: {turn: number; summary: string}[]};
export type StoryContext = StoryState & {
  chapters: ChapterSummary[];
  background?: {thread: StoryState['threads'][number]; characters: StoryState['characters']};
};

export function narrationMemory(state: WorldState, turns: Turn[], action: string | null) {
  const actionText = action ?? state.player.profile.background;
  const position = [state.scene.location, ...state.scene.present];
  const relevance = (labels: string[]) => rankLabels(labels, actionText, position);
  const facts = ranked(state.facts, fact => relevance([fact.id, ...fact.about]), fact => fact.sourceTurn, 20);
  const chapters = summarize(turns.slice(0, -recentCount), relevance);
  const story = state.story;
  const characters = story?.characters ?? [];
  const scoreById = new Map(characters.map(character => [character.id, relevance([
    character.id, character.name, ...character.topics,
  ])]));
  for (const entry of story?.experiences ?? []) {
    const score = relevance([entry.id, ...entry.topics]);
    for (const id of entry.characterIds) scoreById.set(id, Math.max(scoreById.get(id) ?? 0, score));
  }
  const castScore = (ids: string[]) => Math.max(0, ...ids.map(id => scoreById.get(id) ?? 0));
  const scoreByThread = new Map<string, number>();
  for (const hook of story?.foreshadowing ?? []) {
    if (!hook.threadId) continue;
    const direct = relevance([hook.id, ...hook.topics]);
    scoreByThread.set(hook.threadId, Math.max(scoreByThread.get(hook.threadId) ?? 0, direct));
  }

  const threads = ranked(story?.threads ?? [], thread => {
    const direct = Math.max(relevance([thread.id, thread.title, ...thread.topics]), scoreByThread.get(thread.id) ?? 0);
    const related = castScore(thread.characterIds);
    if (thread.status === 'resolved' && !direct) return 0;
    return direct * 2 + related + (thread.status === 'active' && (direct || related) ? 2 : 0);
  }, thread => thread.updatedTurn, 5, true);
  const threadIds = new Set(threads.map(thread => thread.id));
  const foreshadowing = ranked(story?.foreshadowing ?? [], entry => {
    const direct = relevance([entry.id, ...entry.topics]);
    const linked = entry.threadId && threadIds.has(entry.threadId) ? 4 : 0;
    return entry.status === 'planted' ? direct * 2 + linked : direct;
  }, entry => entry.closedTurn ?? entry.plantedTurn, 5, true);

  const threadCast = new Set(threads.flatMap(thread => thread.characterIds));
  const importantCast = ranked(characters, character => (scoreById.get(character.id) ?? 0) * 2
    + (threadCast.has(character.id) ? 4 : 0), character => character.updatedTurn, 6, true);
  const activeCast = new Set(importantCast.map(character => character.id));
  const relationships = ranked(story?.relationships ?? [], entry => activeCast.has(entry.from)
    && (entry.to === 'player' || activeCast.has(entry.to)) ? 1 + castScore([entry.from, entry.to]) : 0,
  entry => entry.sourceTurn, 6, true);

  const bases = new Set(relationships.map(entry => entry.basis));
  const experiences = ranked(story?.experiences ?? [], entry => {
    const direct = relevance([entry.id, ...entry.topics]);
    const related = entry.characterIds.some(id => activeCast.has(id));
    if (!direct && !related && !bases.has(entry.id)) return 0;
    return direct * 2 + (related ? 5 : 0) + (bases.has(entry.id) ? 12 : 0)
      + (entry.significance === 'lasting' ? 9 : 0);
  }, entry => entry.sourceTurn, 10, true);

  const offscreen = ranked(story?.threads ?? [], thread => thread.status === 'active' && !threadIds.has(thread.id) ? 1 : 0,
    thread => thread.updatedTurn, 1, true)[0];
  const background = offscreen && {
    thread: offscreen,
    characters: characters.filter(character => !activeCast.has(character.id) && offscreen.characterIds.includes(character.id)).slice(0, 2),
  };
  const memory: StoryContext = {characters: importantCast, experiences, relationships, threads, foreshadowing, chapters, background};
  return {recent: turns.slice(-recentCount), facts, memory};
}

function summarize(older: Turn[], relevance: (labels: string[]) => number): ChapterSummary[] {
  const chapters = [];
  for (let start = 0; start < older.length; start += chapterSize) {
    const group = older.slice(start, start + chapterSize);
    const last = group[group.length - 1];
    const score = (turn: Turn) => relevance([
      turn.changes.scene.location, ...turn.changes.scene.present,
      ...turn.changes.facts.flatMap(fact => [fact.id, ...fact.about]),
      ...(turn.changes.story?.experiences?.flatMap(entry => entry.topics) ?? []),
    ]);
    const withEvents = ranked(group, turn => score(turn) + eventWeight(turn), turn => turn.number, 3);
    const highlights = withEvents.sort((a, b) => a.number - b.number).map(turn => ({
      turn: turn.number, summary: summarizeTurn(turn),
    }));
    chapters.push({from: group[0].number, to: last.number, highlights, score: Math.max(...group.map(score))});
  }
  const latest = chapters.slice(-2);
  const related = ranked(chapters.slice(0, -2), chapter => chapter.score, chapter => chapter.to, 2, true);
  return [...related, ...latest].sort((a, b) => a.from - b.from)
    .map(({from, to, highlights}) => ({from, to, highlights}));
}

function eventWeight(turn: Turn) {
  return (turn.changes.story?.relationships?.length ? 4 : 0)
    + (turn.changes.story?.experiences?.some(entry => entry.significance === 'lasting') ? 4 : 0)
    + (turn.changes.facts.length ? 2 : 0) + (turn.changes.recap ? 1 : 0);
}

function summarizeTurn(turn: Turn) {
  if (turn.changes.recap) return turn.changes.recap;
  const fact = turn.changes.facts[0];
  if (fact) return fact.kind === 'reported' ? `听闻：${fact.statement}` : fact.statement;
  const line = turn.body.replace(/\s+/gu, ' ');
  const text = line.length > 115 ? `${line.slice(0, 115)}…` : line;
  return `${turn.changes.scene.location} · ${text}`;
}

function rankLabels(labels: string[], action: string, position: string[]) {
  const match = (text: string, label: string) => text === label || label.length >= 2 && text.includes(label);
  const normalized = [...new Set(labels.map(label => label.trim().toLowerCase()).filter(Boolean))];
  const actionText = action.toLowerCase();
  const scene = position.map(value => value.toLowerCase());
  const actionHits = normalized.filter(label => match(actionText, label)).length;
  const sceneHits = normalized.filter(label => scene.some(text => match(text, label))).length;
  return Math.min(actionHits, 3) * 8 + Math.min(sceneHits, 3) * 5;
}

function ranked<T>(items: readonly T[], score: (item: T) => number, freshness: (item: T) => number, limit: number, relevantOnly = false) {
  return items.map(item => ({item, score: score(item)}))
    .filter(entry => !relevantOnly || entry.score > 0)
    .sort((a, b) => b.score - a.score || freshness(b.item) - freshness(a.item))
    .slice(0, limit)
    .map(entry => entry.item);
}
