export type Message = { role: 'system' | 'user'; content: string };
export type Usage = { inputTokens?: number; outputTokens?: number; totalTokens?: number };
export type Completion = { model: string; usage?: Usage };
export type CompletionRequest = {
  messages: Message[];
  // A caller supplying a signal controls the deadline as well as cancellation.
  signal?: AbortSignal;
  onText: (delta: string) => void;
};
export interface Provider {
  complete(request: CompletionRequest): Promise<Completion>;
}
