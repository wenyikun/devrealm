import type { Message } from '@devrealm/ai';
import type { NarrationInput } from '@devrealm/core';
import { narratorPrompt } from '../prompts';

const ORIGIN_LABELS = {
  village: '山村少年',
  clan: '没落世家',
  swordsman: '江湖游侠',
  servant: '宗门杂役',
  custom: '自定义出身',
} as const;

function formatSceneTime(minute: number) {
  const day = Math.floor(minute / 1440) + 1;
  const hour = String(Math.floor((minute % 1440) / 60)).padStart(2, '0');
  const min = String(minute % 60).padStart(2, '0');
  return `第 ${day} 日 ${hour}:${min}`;
}

export function buildMessages(input: NarrationInput): Message[] {
  const { profile, realm } = input.state.player;
  const { location, minute, present } = input.state.scene;

  const profileLines = [
    `姓名：${profile.name}${profile.address ? `（称谓：${profile.address}）` : ''}`,
    `当前境界：${realm}`,
    `出身：${ORIGIN_LABELS[profile.origin]}${profile.background ? ` — ${profile.background}` : ''}`,
  ];

  const factLines = input.facts.length
    ? input.facts.map(fact => {
      const kind = fact.kind === 'observed' ? '亲历' : '听闻';
      const about = fact.about.length ? `（关联：${fact.about.join('、')}）` : '';
      return `- [${fact.id}]（${kind}）${fact.statement}${about}`;
    })
    : ['（暂无）'];

  const recentBlocks = input.recent.length
    ? input.recent.map(turn => {
      const heading = `--- 第 ${turn.number} 回${turn.title ? ` · ${turn.title}` : ''} ---`;
      const actionLine = turn.action?.text ? `主角行动：${turn.action.text}\n` : '';
      const endPresent = turn.changes.scene.present.length ? turn.changes.scene.present.join('、') : '无人';
      const tail = `（本回结束：${turn.changes.scene.location} · ${formatSceneTime(turn.changes.scene.minute)} · 在场：${endPresent}）`;
      return `${heading}\n${actionLine}${turn.body}\n${tail}`;
    })
    : ['（尚未开篇）'];

  const requestLine = input.action === null
    ? '根据主角出身写出凡人流修仙开篇：第一幕便让主角直面仙凡之隔与真实修仙异象（灵气、法器、修士或宗门手段），并给出一个机遇与凶险并存的真实抉择。'
    : '承接上文与主角本回合行动推进剧情，写出真实修仙质感与实质进展，在新的利害抉择点自然收束。';

  const sections = [
    `【世界设定】\n${input.lore}`,
    `【世界规则】\n${input.worldRules}`,
    `【主角状态】\n${profileLines.join('\n')}`,
    `【当前场景】\n地点：${location}\n时间：${formatSceneTime(minute)}\n在场人物：${present.length ? present.join('、') : '独自一人'}`,
    `【已知事实（不得违背；复用 ID 时保留原陈述）】\n${factLines.join('\n')}`,
    `【近期剧情】\n${recentBlocks.join('\n\n')}`,
    `【本回合主角行动】\n${input.action ?? '（开篇）'}`,
    `【续写要求】\n${requestLine}`,
  ];

  return [
    { role: 'system', content: narratorPrompt },
    { role: 'user', content: sections.join('\n\n') },
  ];
}
