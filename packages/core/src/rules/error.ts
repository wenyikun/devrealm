export class GameError extends Error {
  constructor(readonly code: 'conflict' | 'missing' | 'invalid' | 'corrupt', message: string) {
    super(message);
    this.name = 'GameError';
  }
}
