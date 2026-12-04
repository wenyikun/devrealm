import type { Message, Provider } from '@devrealm/ai';

export function mockProvider(reply: (messages: Message[]) => string): Provider {
  return {
    async complete({messages,signal,onText}) {
      const characters = Array.from(reply(messages));
      for (let start = 0; start < characters.length; start += 16) {
        signal?.throwIfAborted();
        onText(characters.slice(start,start + 16).join(''));
      }
      return {model:'fixture'};
    },
  };
}
