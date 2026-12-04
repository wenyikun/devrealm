import type { Message } from '@devrealm/ai';
import { METADATA_MARKER } from '@devrealm/narrative';
import type { Fact, Narrative } from '@devrealm/core';

export const firstFact = {
  id:'returned-bowl', statement:'孟老七把父亲留下的粗陶碗交给了主角。', about:['孟老七','粗陶碗'], kind:'observed',
} satisfies Omit<Fact,'sourceTurn'>;

export function chronicle(messages: Message[]) {
  const context = JSON.parse(messages[1].content);
  const {name} = context.player.profile;
  const turn = context.recent.at(-1).turn + 1;
  if (turn === 30 && !context.facts.some((fact: Fact) => fact.id === 'returned-bowl')) {
    throw new Error('The last scene must remember who returned the bowl.');
  }
  const scene = turn < 10 ? '青石村 · 陆家旧院' : turn < 25 ? '青云镇 · 西街' : '青石村 · 巷口';
  return frame(turn === 1 ? '孟老七从怀里摸出粗陶碗，交到' + name + '手上。那是父亲留下的碗。'
    : turn === 30 ? '孟老七看见' + name + '带着粗陶碗，认得那是当初亲手递过去的那一只。'
    : name + '在' + scene + '停了一刻。街上的人仍各忙各的。', {
    scene:{location:scene,elapsedMinutes:turn % 5 === 0 ? 12 : 0,present:turn < 10 || turn >=25 ? ['孟老七'] : []},
    options:turn % 3 === 0 ? [] : ['在附近看看','暂且往前走'],
    facts:turn === 1 ? [firstFact] : [],
  });
}
export function frame(body: string, output: Omit<Narrative,'body'|'model'>) {
  return body + METADATA_MARKER + JSON.stringify(output);
}
