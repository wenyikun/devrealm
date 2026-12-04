import type { Message } from '@devrealm/ai';
import type { NarrationInput } from '@devrealm/core';
import { narratorPrompt } from '../prompts';

export function buildMessages(input: NarrationInput): Message[] {
  return [
    {role: 'system', content: narratorPrompt},
    {role: 'user', content: JSON.stringify({
      world: input.lore,
      rules: input.worldRules,
      player: input.state.player,
      scene: input.state.scene,
      facts: input.facts,
      recent: input.recent.map(turn => ({
        turn: turn.number,
        action: turn.action?.text,
        text: turn.body,
        endScene: turn.changes.scene,
      })),
      action: input.action,
      request: input.action === null ? '从角色出身写出开篇，交给玩家第一个真实抉择。' : '沿当前行动推进故事。',
    })},
  ];
}
