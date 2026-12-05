import { z } from 'zod';
import { id, name, short, count } from './fields';

const detail = z.string().trim().min(1).max(320);
const topics = z.array(short).max(6);
const characterIds = z.array(id).max(6);

export const characterProfileSchema = z.object({
  id, name, identity: short, demeanor: detail.optional(), goal: detail, situation: detail, topics,
  secret: detail.optional(),
}).strict();
const characterProposal = characterProfileSchema.partial().required({id: true});

const experience = z.object({
  id, characterIds, topics, statement: detail,
  visibility: z.enum(['observed', 'reported', 'hidden']),
  significance: z.enum(['ordinary', 'lasting']),
  playerInvolved: z.boolean(),
}).strict();
const relationship = z.object({from: id, to: id, attitude: short, basis: id}).strict();

const thread = z.object({
  id, title: name, status: z.enum(['active', 'dormant', 'resolved']),
  summary: detail, characterIds, topics,
}).strict();
const threadProposal = thread.partial().required({id: true, summary: true});

const clue = z.object({id, threadId: id.optional(), clue: detail, topics}).strict();
const plant = clue.extend({status: z.literal('planted')});
const close = z.object({
  id, status: z.enum(['paid-off', 'expired']), outcome: detail,
}).strict();
const foreshadowing = clue.extend({
  status: z.enum(['planted', 'paid-off', 'expired']),
  plantedTurn: count, closedTurn: count.optional(), outcome: detail.optional(),
});

export const storyProposalSchema = z.object({
  characters: z.array(characterProposal).min(1).max(6).optional(),
  experiences: z.array(experience).min(1).max(6).optional(),
  relationships: z.array(relationship).min(1).max(6).optional(),
  threads: z.array(threadProposal).min(1).max(4).optional(),
  foreshadowing: z.array(z.union([plant, close])).min(1).max(4).optional(),
}).strict();

export const storyChangesSchema = storyProposalSchema.extend({
  seedCharacters: z.array(characterProfileSchema).min(1).optional(),
});
export const storyStateSchema = z.object({
  characters: z.array(characterProfileSchema.extend({updatedTurn: count})),
  experiences: z.array(experience.extend({sourceTurn: count})),
  relationships: z.array(relationship.extend({sourceTurn: count})),
  threads: z.array(thread.extend({updatedTurn: count})),
  foreshadowing: z.array(foreshadowing),
}).strict();
export const recapSchema = z.string().trim().min(1).max(240);

export type CharacterProfile = z.infer<typeof characterProfileSchema>;
export type StoryChanges = z.infer<typeof storyChangesSchema>;
export type StoryState = z.infer<typeof storyStateSchema>;
