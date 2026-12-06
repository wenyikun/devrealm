import type { Message } from '@devrealm/ai';
import { METADATA_MARKER } from '@devrealm/narrative';
import type { Fact, Narrative } from '@devrealm/core';

export const firstFact = {
  id:'returned-bowl', statement:'孟七把半篇《引气诀》抄本交给了主角。', about:['孟七','引气诀'], kind:'observed',
} satisfies Omit<Fact,'sourceTurn'>;

export function chronicle(messages: Message[]) {
  const prompt = messages[1].content;
  if (prompt.startsWith('{')) return JSON.stringify({options:[]});
  const name = /姓名：([^\n（]+)/u.exec(prompt)?.[1]?.trim() ?? '陆长生';
  const turns = [...prompt.matchAll(/--- 第 (\d+) 回/gu)].map(match => Number(match[1]));
  const turn = (turns.at(-1) ?? 0) + 1;
  if (turn === 30 && !prompt.includes('[returned-bowl]')) {
    throw new Error('The last scene must remember the first-turn fact.');
  }
  const scene = turn < 10 ? '青石村 · 陆家旧院' : turn < 25 ? '青云坊市 · 西街' : '青石村 · 村口';
  return frame(currentMinute(prompt), turn === 1 ? '孟七从怀里摸出半篇《引气诀》抄本，交到' + name + '手上。那是散修保命的法门。'
    : turn === 30 ? '孟七看见' + name + '带着《引气诀》抄本回来，认得正是当初亲手递过去的那一册。'
    : name + '在' + scene + '停了一刻。灵气微凉，街市往来散修仍各自戒备。', {
    scene:{location:scene,elapsedMinutes:turn % 5 === 0 ? 12 : 0,present:turn < 10 || turn >=25 ? ['孟七'] : []},
    options:turn % 3 === 0 ? [] : ['在坊间打探灵石行价','暂且隐忍离去'],
    facts:turn === 1 ? [firstFact] : [],
  });
}
export function frame(startMinute: number, body: string, output: Omit<Narrative,'body'|'model'>) {
  const {options, scene:{elapsedMinutes, ...scene}, ...record} = output;
  const endTime = timeAt(startMinute + elapsedMinutes);
  return body + METADATA_MARKER + JSON.stringify({options}) + '\n' + JSON.stringify({...record, scene:{...scene, endTime}});
}

export function timeAt(minute: number) {
  return {day:Math.floor(minute / 1440) + 1, hour:Math.floor((minute % 1440) / 60), minute:minute % 60};
}

export function currentMinute(prompt: string) {
  const line = prompt.split('【当前场景】\n')[1]?.split('\n')[1];
  if (!line) throw new Error('模型提示词缺少当前场景的时刻');
  const [, day, , clock] = line.split(' ');
  const [hour, minute] = clock.split(':').map(Number);
  return (Number(day) - 1) * 1440 + hour * 60 + minute;
}
