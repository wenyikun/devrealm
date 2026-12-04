import type { WorldState } from '../state';

export function relatedFacts(state: WorldState, action: string | null) {
  const context = [state.scene.location, ...state.scene.present, action ?? ''];
  const score = (fact: WorldState['facts'][number]) => fact.about.filter(topic =>
    context.some(text => text.includes(topic) || (text.length > 1 && topic.includes(text)))).length;
  return state.facts
    .map(fact => ({ fact, score: score(fact) }))
    .sort((a, b) => b.score - a.score || b.fact.sourceTurn - a.fact.sourceTurn)
    .slice(0, 20)
    .map(({ fact }) => fact);
}
