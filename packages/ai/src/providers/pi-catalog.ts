import { z } from 'zod';
import type { PiProviderId } from './pi';

export const piCatalogModel = z.object({
  type: z.literal('chat').optional(),
  id: z.string().max(256).regex(/^[\w~][\w.~:@-]*(?:\/[\w~][\w.~:@-]*)*$/u),
  name: z.string().trim().min(1).max(256),
  api: z.enum(['openai-completions', 'openai-responses', 'anthropic-messages', 'google-generative-ai']),
  reasoning: z.boolean(),
  input: z.array(z.enum(['text', 'image'])).refine(input => input.includes('text')),
  cost: z.object({
    input: z.number().finite().nonnegative(), output: z.number().finite().nonnegative(),
    cacheRead: z.number().finite().nonnegative(), cacheWrite: z.number().finite().nonnegative(),
  }),
  contextWindow: z.number().int().positive(),
  maxTokens: z.number().int().positive(),
});
export type PiCatalogModel = z.infer<typeof piCatalogModel>;

export async function fetchPiCatalog(provider: PiProviderId) {
  const url = new URL(`https://pi.dev/api/models/providers/${provider}`);
  url.searchParams.set('types', 'chat');
  const response = await fetch(url, {
    headers: {accept:'application/json'}, redirect:'error', signal:AbortSignal.timeout(5_000),
  });
  if (!response.ok) throw new Error('无法刷新 Pi 模型目录。');

  const body: unknown = await response.json();
  const wrapped = z.object({models:z.array(z.unknown())}).safeParse(body);
  const entries = Array.isArray(body) ? body : wrapped.success ? wrapped.data.models
    : body && typeof body === 'object' ? Object.values(body) : [];
  const catalog = new Map<string, PiCatalogModel>();
  for (const entry of entries) {
    const parsed = piCatalogModel.safeParse(entry);
    if (parsed.success) catalog.set(parsed.data.id, parsed.data);
  }
  return [...catalog.values()];
}
