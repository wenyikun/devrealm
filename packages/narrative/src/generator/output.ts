import { GameError, proposalSchema } from '@devrealm/core';

const bodyLimit = 11_000;
const metadataLimit = 16_000;
const trailerStart = /(?:^|\r?\n)[ \t]*(?=@@TURN@@|\x60{3}|\{)/i;
const trailerPrefixes = ['@@TURN@@', '\x60\x60\x60', '{'];
const modelProposalSchema = proposalSchema.extend({scene: proposalSchema.shape.scene.strip()});

export class TurnOutput {
  body = '';
  metadata?: string;
  private buffer = '';

  constructor(private readonly onText?: (delta: string) => void) {}

  append(delta: string) {
    if (this.metadata !== undefined) {
      this.metadata += delta;
    } else {
      this.buffer += delta;
      // A chunk boundary in an existing prose line is not a new line.
      const prefix = this.body ? 'x' : '';
      const start = trailerStart.exec(prefix + this.buffer);
      if (start) {
        const boundary = start.index - prefix.length;
        this.emit(this.buffer.slice(0, boundary));
        this.metadata = this.buffer.slice(boundary);
        this.buffer = '';
      } else {
        const newline = this.buffer.lastIndexOf('\n');
        const startsLine = newline !== -1 || !this.body;
        const lastLine = this.buffer.slice(newline + 1).trimStart().toUpperCase();
        const holdLine = startsLine && trailerPrefixes.some(marker => marker.startsWith(lastLine));
        // Keep a partial marker, including its newline, out of the visible prose.
        const end = holdLine
          ? Math.max(0, newline - Number(this.buffer[newline - 1] === '\r'))
          : this.buffer.length - Number(this.buffer.endsWith('\r'));
        this.emit(this.buffer.slice(0, end));
        this.buffer = this.buffer.slice(end);
      }
    }
    if ((this.metadata?.length ?? this.buffer.length) > metadataLimit) {
      throw new GameError('invalid', '模型返回的回合记录过长，请重试。');
    }
  }

  private emit(delta: string) {
    if (!delta) return;
    this.body += delta;
    if (this.body.length > bodyLimit) {
      throw new GameError('invalid', '模型返回的正文过长，请重试。');
    }
    this.onText?.(delta);
  }
}

export function readTurnMetadata(text: string, previous?: Record<string, unknown>) {
  const raw = readJsonObject(text);
  if (!isObject(raw)) return {};

  const {body, ...fields} = raw;
  const draft = {...previous, ...fields};
  for (const key of ['scene', 'story']) {
    const original = previous?.[key];
    const patch = fields[key];
    if (isObject(original) && isObject(patch)) draft[key] = {...original, ...patch};
  }

  const {options, facts, title, scene, realm, story, recap} = draft;
  const proposal = modelProposalSchema.safeParse({
    options: Array.isArray(options) ? options.slice(0, 4) : options ?? [],
    facts: facts ?? [],
    title: optionalText(title),
    scene: isObject(scene) && typeof scene.elapsedMinutes === 'string' && /^\d+$/.test(scene.elapsedMinutes.trim())
      ? {...scene, elapsedMinutes: Number(scene.elapsedMinutes)}
      : scene,
    realm: optionalText(realm),
    story: normalizeStory(story),
    recap: optionalText(recap),
  });
  return {
    proposal: proposal.success ? proposal.data : undefined,
    invalidFields: proposal.success ? undefined : [...new Set(proposal.error.issues.map(issue => issue.path.join('.')))],
    draft,
    body: typeof body === 'string' ? body.trim() : undefined,
  };
}

function optionalText(value: unknown) {
  return typeof value === 'string' ? value.trim() || undefined : value ?? undefined;
}

function normalizeStory(story: unknown) {
  if (!isObject(story)) return story ?? undefined;
  const changes = Object.entries(story).filter(([, value]) => value != null && !(Array.isArray(value) && value.length === 0));
  return changes.length ? Object.fromEntries(changes) : undefined;
}

function readJsonObject(text: string): unknown {
  const start = text.indexOf('{');
  if (start === -1) return;

  let depth = 0;
  let quoted = false;
  let escaped = false;
  for (let index = start; index < text.length; index++) {
    const character = text[index];
    if (quoted) {
      if (escaped) escaped = false;
      else if (character === '\\') escaped = true;
      else if (character === '"') quoted = false;
    } else if (character === '"') {
      quoted = true;
    } else if (character === '{') {
      depth++;
    } else if (character === '}' && --depth === 0) {
      try { return JSON.parse(text.slice(start, index + 1)); }
      catch { return; }
    }
  }
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
