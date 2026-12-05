import { z } from 'zod';
import { id, name, short, count } from './fields';
import { recapSchema, storyChangesSchema, storyProposalSchema, storyStateSchema } from './story';

export { id } from './fields';
export type { CharacterProfile, StoryChanges, StoryState } from './story';

export const uuid = z.string().uuid();
export const profileSchema = z.object({
  name,
  address: z.string().trim().max(18),
  origin: z.enum(['village', 'clan', 'swordsman', 'servant', 'custom']),
  background: z.string().trim().max(240).default(''),
}).strict().refine(profile => profile.origin !== 'custom' || !!profile.background, '请输入自定义出身');
export const REALMS = [
  '凡人',
  '炼气一层',
  '炼气二层',
  '炼气三层',
  '炼气四层',
  '炼气五层',
  '炼气六层',
  '炼气七层',
  '炼气八层',
  '炼气九层',
  '炼气大圆满',
  '筑基初期',
] as const;
export const realmSchema = z.enum(REALMS);
export const playerSchema = z.object({profile: profileSchema, realm: realmSchema}).strict();
export const sceneSchema = z.object({
  location: short,
  minute: count.max(1440 * 365 * 200),
  present: z.array(name).max(12),
}).strict();
export const factProposalSchema = z.object({
  id,
  statement: z.string().trim().min(1).max(240),
  about: z.array(short).max(5),
  kind: z.enum(['observed', 'reported']),
}).strict();
const factSchema = factProposalSchema.extend({sourceTurn: count});
export const stateSchema = z.object({
  player: playerSchema,
  scene: sceneSchema,
  facts: z.array(factSchema),
  story: storyStateSchema.optional(),
}).strict();

export const proposalSchema = z.object({
  title: z.string().trim().min(1).max(48).optional(),
  options: z.array(z.string().trim().min(1).max(160)).max(4),
  scene: z.object({
    location: short,
    elapsedMinutes: count.max(1440 * 365),
    present: z.array(name).max(12),
  }).strict(),
  facts: z.array(factProposalSchema).max(8),
  realm: realmSchema.optional(),
  story: storyProposalSchema.optional(),
  recap: recapSchema.optional(),
}).strict();
export const usageSchema = z.object({
  inputTokens: count.optional(),
  outputTokens: count.optional(),
  totalTokens: count.optional(),
}).strict();
export const modelSchema = z.object({name: short, usage: usageSchema.optional()}).strict();
export const narrativeSchema = proposalSchema.extend({
  body: z.string().trim().min(1).max(11000),
  model: modelSchema.optional(),
});
export const actionSchema = z.object({
  id: uuid,
  input: z.discriminatedUnion('kind', [
    z.object({kind: z.literal('free'), text: z.string().trim().min(1).max(1200)}).strict(),
    z.object({kind: z.literal('option'), optionId: z.string().regex(/^\d+:[1-4]$/)}).strict(),
  ]),
}).strict();

export const turnSchema = z.object({
  number: count,
  action: z.object({request: actionSchema, text: z.string().min(1).max(1200)}).strict().nullable(),
  title: z.string().min(1).max(48).optional(),
  body: z.string().min(1).max(11000),
  options: z.array(z.object({id: z.string(), text: short}).strict()).max(4),
  changes: z.object({
    scene: sceneSchema, facts: z.array(factSchema), realm: realmSchema.optional(),
    story: storyChangesSchema.optional(), recap: recapSchema.optional(),
  }).strict(),
  model: modelSchema.optional(),
  committedAt: count,
}).strict();
export const saveSchema = z.object({
  schemaVersion: z.literal(1),
  id: uuid,
  worldId: id,
  revision: count,
  state: stateSchema,
  turns: z.array(turnSchema).min(1),
  createdAt: count,
  updatedAt: count,
}).strict();

export type Realm = z.infer<typeof realmSchema>;
export type Profile = z.infer<typeof profileSchema>;
export type Scene = z.infer<typeof sceneSchema>;
export type Fact = z.infer<typeof factSchema>;
export type WorldState = z.infer<typeof stateSchema>;
export type Narrative = z.infer<typeof narrativeSchema>;
export type PlayerAction = z.infer<typeof actionSchema>;
export type Turn = z.infer<typeof turnSchema>;
export type GameSave = z.infer<typeof saveSchema>;
export type Usage = z.infer<typeof usageSchema>;
export type SaveSummary = {
  id: string;
  player: string;
  realm: Realm;
  origin: Profile['origin'];
  location: string;
  title?: string;
  turns: number;
  updatedAt: number;
};
