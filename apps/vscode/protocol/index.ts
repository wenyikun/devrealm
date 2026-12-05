import { z } from 'zod';
import { actionSchema, profileSchema, uuid, type Profile, type SaveSummary, type Scene } from '@devrealm/core';

const modelProvider = z.enum(['copilot', 'deepseek', 'openai', 'anthropic', 'google', 'openrouter']);
export const AI_PROVIDERS = {
  copilot: 'GitHub Copilot',
  deepseek: 'DeepSeek',
  openai: 'OpenAI',
  anthropic: 'Anthropic',
  google: 'Google Gemini',
  openrouter: 'OpenRouter',
  compatible: 'OpenAI 兼容接口',
} as const;
export const settingFields = z.object({
  provider: z.enum(['unset', 'compatible', ...modelProvider.options]),
  endpoint: z.string().trim().max(350),
  model: z.string().trim().max(256),
  usage: z.boolean(),
}).strict();
export const settingsInput = settingFields.extend({key: z.string().trim().max(5000)}).strict();

export const startRequest = z.object({type: z.literal('start'), id: uuid, profile: profileSchema}).strict();
export const actRequest = z.object({
  type: z.literal('act'), saveId: uuid, revision: z.number().int().nonnegative(), action: actionSchema,
}).strict();
export const clientSchema = z.discriminatedUnion('type', [
  z.object({type: z.literal('ready')}).strict(),
  z.object({type: z.literal('saves')}).strict(),
  z.object({type: z.literal('deleteSave'), id: uuid}).strict(),
  z.object({type: z.literal('purgeDamaged')}).strict(),
  z.object({type: z.literal('home')}).strict(),
  startRequest,
  z.object({type: z.literal('load'), id: uuid}).strict(),
  actRequest,
  z.object({type: z.literal('cancel'), id: uuid}).strict(),
  z.object({type: z.literal('models'), provider: modelProvider, refresh: z.boolean().optional()}).strict(),
  z.object({type: z.literal('settings'), operation: z.enum(['test', 'save']), settings: settingsInput}).strict(),
]);

export type ClientMessage = z.infer<typeof clientSchema>;
export type SettingsInput = z.infer<typeof settingsInput>;
export type SavedProviderProfile = {endpoint: string; model: string; usage: boolean; hasKey: boolean};
export type ProviderId = Exclude<SettingsInput['provider'], 'unset'>;
export type PublicSettings = z.infer<typeof settingFields> & {
  hasKey: boolean;
  profiles?: Partial<Record<ProviderId, SavedProviderProfile>>;
};
export type ModelProvider = z.infer<typeof modelProvider>;
export type ModelOption = {id: string; name: string};
export type Generation = z.infer<typeof startRequest> | z.infer<typeof actRequest>;
export type ReaderTurn = {
  number: number; title?: string; body: string;
  action?: string; location: string; minute: number; present: string[];
  options: {id: string; text: string}[];
};
export type ReaderGame = {
  id: string; revision: number; profile: Profile; realm: string; scene: Scene;
  turns: ReaderTurn[]; visited: string[]; notes: string[];
  people: {name: string; memories: string[]}[];
};
export type Pending = {id: string; request: Generation; draft: string; repairing: boolean};
export type ViewMessage =
  | {type:'init'; settings: PublicSettings; saves: SaveSummary[]; damaged: number; game?: ReaderGame; pending?: Pending; restoreError?: string}
  | {type:'saves'; saves: SaveSummary[]; damaged: number}
  | {type:'game'; game: ReaderGame; completedId?: string}
  | {type:'started'; pending: Pending}
  | {type:'text'; id: string; delta: string}
  | {type:'repairing'; id: string}
  | {type:'failed'; message: string; id?: string; request?: Generation}
  | {type:'cancelled'; id: string; request: Generation}
  | {type:'models'; provider: ModelProvider; models: ModelOption[]; error?: string}
  | {type:'settings'; settings: PublicSettings; operation: 'test'|'save'; message: string}
  | {type:'settingsFailed'; operation: 'test'|'save'; message: string};

export function generationId(request: Generation) {
  return request.type === 'start' ? request.id : request.action.id;
}
