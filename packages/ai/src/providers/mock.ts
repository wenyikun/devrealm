import { setTimeout as wait } from 'node:timers/promises';
import type { CompletionRequest, Message, Provider } from './types';

export class MockProvider implements Provider {
  constructor(private readonly reply: (messages: Message[]) => string, private readonly delay = 0) {}

  async complete({messages, signal, onText}: CompletionRequest) {
    const characters = Array.from(this.reply(messages));
    for (let start = 0; start < characters.length; start += 16) {
      signal?.throwIfAborted();
      if (this.delay) await wait(this.delay, undefined, {signal});
      onText(characters.slice(start, start + 16).join(''));
    }
    return {model: '本地预览'};
  }
}
