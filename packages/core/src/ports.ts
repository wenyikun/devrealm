import type { CharacterProfile, Fact, GameSave, Narrative, Profile, SaveSummary, WorldState } from './state';
import type { StoryContext } from './memory';

export type NarrationInput = {
  lore: string;
  worldRules: string;
  state: WorldState;
  recent: GameSave['turns'];
  facts: Fact[];
  memory?: StoryContext;
  action: string | null;
};
export type NarrationDraft = {
  body: string;
  metadata?: string;
  model: NonNullable<Narrative['model']>;
};
export type GenerationOptions = {
  signal?: AbortSignal;
  onText?: (delta: string) => void;
  onRepair?: () => void;
  onDraft?: (draft: NarrationDraft) => void;
  retry?: {draft: NarrationDraft; reason: string};
};
export interface Narrator {
  generate(input: NarrationInput, options?: GenerationOptions): Promise<Narrative>;
}
export type Opening = { state: WorldState; narrative?: Narrative };
export interface WorldDefinition {
  id: string;
  lore: string;
  rules: string;
  cast?: readonly CharacterProfile[];
  opening(profile: Profile): Opening;
}
export interface SaveStore {
  create(save: GameSave): Promise<GameSave>;
  load(id: string): Promise<GameSave | null>;
  list(): Promise<{ saves: SaveSummary[]; damaged: number }>;
  commit(id: string, expectedRevision: number, candidate: GameSave): Promise<GameSave>;
}
