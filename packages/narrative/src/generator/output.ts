import { GameError, proposalSchema, sceneSchema } from '@devrealm/core';
import { z } from 'zod';

const bodyLimit = 11_000;
const metadataLimit = 16_000;
const trailerStart = /(?:^|\r?\n)[ \t]*(?=@@TURN@@|\x60{3}|\{)|(?=@@TURN@@)/i;
const trailerPrefixes = ['@@TURN@@', '\x60\x60\x60', '{'];
const markerToken = '@@TURN@@';
const idPattern = /^[a-z][a-z0-9-]{0,63}$/;
const noRealmChange = new Set(['无', '无变化', '未突破', '不变', '暂无', 'none', 'null']);
const modelProposalSchema = proposalSchema.extend({scene: proposalSchema.shape.scene.strip()});
const integerField = z.preprocess(
  value => typeof value === 'string' && /^\d+$/.test(value.trim()) ? Number(value.trim()) : value,
  z.number().int(),
);
const endTimeSchema = z.object({
  day: integerField.refine(value => value >= 1),
  hour: integerField.refine(value => value >= 0 && value <= 23),
  minute: integerField.refine(value => value >= 0 && value <= 59),
});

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
        let end = holdLine
          ? Math.max(0, newline - Number(this.buffer[newline - 1] === '\r'))
          : this.buffer.length - Number(this.buffer.endsWith('\r'));
        if (!holdLine) {
          const inlineHold = trailingMarkerPrefix(this.buffer.slice(0, end));
          if (inlineHold < end) end = inlineHold;
        }
        this.emit(this.buffer.slice(0, end));
        this.buffer = this.buffer.slice(end);
      }
    }
    if ((this.metadata?.length ?? this.buffer.length) > metadataLimit) {
      throw new GameError('invalid', '模型返回的回合记录过长，请重试。');
    }
  }

  finish() {
    if (this.metadata !== undefined || !this.buffer) return;
    const trimmed = this.buffer.trim().toUpperCase();
    if (!trimmed || trailerPrefixes.some(marker => marker.startsWith(trimmed))) return;
    this.emit(this.buffer);
    this.buffer = '';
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

export function readTurnMetadata(text: string, startMinute: number, previous?: Record<string, unknown>, clockOnly = false) {
  const first = readJsonObject(text);
  if (!first) return {};

  const next = !('scene' in first.value) ? readJsonObject(first.rest)?.value : undefined;
  const raw = next ? {...first.value, ...next} : first.value;
  const {body, ...changes} = raw;
  const fields = clockOnly ? {
    ...(isObject(changes.scene) && 'endTime' in changes.scene ? {scene:{endTime:changes.scene.endTime}} : {}),
    ...('options' in changes ? {options:changes.options} : {}),
  } : changes;
  const draft = {...previous, ...fields};
  for (const key of ['scene', 'story']) {
    const original = previous?.[key];
    const patch = fields[key];
    if (isObject(original) && isObject(patch)) {
      draft[key] = key === 'story' && !Object.keys(patch).length ? undefined : {...original, ...patch};
    }
  }

  let suggestions = normalizeOptions(previous?.options);
  if (!suggestions.length) suggestions = normalizeOptions(first.value.options);
  if (!suggestions.length) suggestions = normalizeOptions(draft.options);

  const parsed = evaluateProposal(draft, startMinute, suggestions);
  if (parsed.success) {
    return {
      proposal: parsed.data,
      invalidFields: undefined,
      invalidDetails: undefined,
      draft,
      body: typeof body === 'string' ? body.trim() : undefined,
    };
  }

  // If the repair response provided a complete standalone record (e.g., omitting a broken optional
  // field like realm or story from the previous draft), accept it instead of keeping stale errors.
  if (previous && !clockOnly) {
    const standaloneOptions = normalizeOptions(fields.options);
    const fallbackOptions = standaloneOptions.length ? standaloneOptions : suggestions;
    const standalone = evaluateProposal(fields, startMinute, fallbackOptions);
    if (standalone.success) {
      return {
        proposal: standalone.data,
        invalidFields: undefined,
        invalidDetails: undefined,
        draft: {...fields, options: fallbackOptions},
        body: typeof body === 'string' ? body.trim() : undefined,
      };
    }
  }

  const invalidFields = [...new Set([
    ...parsed.error.issues.map(({path}) => path[0] === 'scene' && path[1] === 'elapsedMinutes' ? 'scene.endTime' : path.join('.')),
    ...(!suggestions.length ? ['options'] : []),
  ])];
  const invalidDetails = [...new Set([
    ...parsed.error.issues.map(formatInvalidIssue),
    ...(!suggestions.length ? ['options: 缺少 2 到 4 条有效的中文行动建议'] : []),
  ])];
  return {
    proposal: undefined,
    invalidFields,
    invalidDetails,
    draft,
    body: typeof body === 'string' ? body.trim() : undefined,
  };
}

export function readActionOptions(text: string) {
  const raw = readJsonObject(text)?.value;
  return raw ? normalizeOptions(raw.options) : [];
}

function evaluateProposal(draft: Record<string, unknown>, startMinute: number, suggestions: string[]) {
  const {facts, title, scene, realm, story, recap} = draft;
  return modelProposalSchema.safeParse({
    options: suggestions,
    facts: normalizeFacts(facts),
    title: optionalText(title, 48),
    scene: normalizeScene(scene, startMinute),
    realm: normalizeRealm(realm),
    story: normalizeStory(story),
    recap: optionalText(recap, 240),
  });
}

function readElapsedMinutes(value: unknown, startMinute: number) {
  const end = parseEndTime(value);
  if (!end.success) return;
  const {day, hour, minute} = end.data;
  const endMinute = (day - 1) * 1440 + hour * 60 + minute;
  if (sceneSchema.shape.minute.safeParse(endMinute).success) return endMinute - startMinute;
}

function parseEndTime(value: unknown) {
  if (typeof value === 'string') {
    const match = /^\s*第\s*(\d+)\s*[日天]\s*(\d{1,2})\s*[:：]\s*(\d{1,2})\s*$/u.exec(value);
    if (match) return endTimeSchema.safeParse({day:Number(match[1]), hour:Number(match[2]), minute:Number(match[3])});
  }
  return endTimeSchema.safeParse(value);
}

function normalizeScene(scene: unknown, startMinute: number) {
  if (!isObject(scene)) return scene;
  return {
    ...scene,
    location: typeof scene.location === 'string' ? clip(scene.location, 160) : scene.location,
    present: Array.isArray(scene.present) ? normalizeTextList(scene.present, 36, 12) : scene.present,
    elapsedMinutes: readElapsedMinutes(scene.endTime, startMinute),
  };
}

function normalizeOptions(options: unknown) {
  if (!Array.isArray(options)) return [];
  const suggestions = options.flatMap(value => {
    const option = modelProposalSchema.shape.options.element.safeParse(value);
    return option.success ? [option.data] : [];
  });
  return [...new Set(suggestions)].slice(0, 4);
}

function normalizeFacts(facts: unknown) {
  if (facts == null) return [];
  if (!Array.isArray(facts)) return facts;
  return facts.slice(0, 8).map(entry => {
    if (!isObject(entry)) return entry;
    const cleaned = pick(entry, ['id', 'statement', 'about', 'kind']);
    if ('id' in cleaned) cleaned.id = normalizeId(cleaned.id);
    if (typeof cleaned.statement === 'string') cleaned.statement = clip(cleaned.statement, 240);
    if (cleaned.about == null) cleaned.about = [];
    else if (typeof cleaned.about === 'string') cleaned.about = normalizeTextList([cleaned.about], 160, 5);
    else if (Array.isArray(cleaned.about)) cleaned.about = normalizeTextList(cleaned.about, 160, 5);
    return cleaned;
  });
}

function normalizeRealm(value: unknown) {
  const text = optionalText(value);
  if (typeof text === 'string' && noRealmChange.has(text.toLowerCase())) return;
  return text;
}

function optionalText(value: unknown, maxLength?: number) {
  if (typeof value !== 'string') return value ?? undefined;
  const trimmed = value.trim();
  if (!trimmed) return;
  return maxLength ? trimmed.slice(0, maxLength).trim() || undefined : trimmed;
}

function normalizeStory(story: unknown) {
  if (!isObject(story)) return story ?? undefined;
  const result: Record<string, unknown> = {};
  for (const [field, value] of Object.entries(story)) {
    if (value == null || (Array.isArray(value) && value.length === 0)) continue;
    if (!Array.isArray(value)) {
      result[field] = value;
      continue;
    }
    switch (field) {
      case 'characters':
        result[field] = value.slice(0, 6).map(normalizeCharacter);
        break;
      case 'experiences':
        result[field] = value.slice(0, 6).map(normalizeExperience);
        break;
      case 'relationships':
        result[field] = value.slice(0, 6).map(normalizeRelationship);
        break;
      case 'threads':
        result[field] = value.slice(0, 4).map(normalizeThread);
        break;
      case 'foreshadowing':
        result[field] = value.slice(0, 4).map(normalizeForeshadowing);
        break;
      default:
        result[field] = value;
    }
  }
  return Object.keys(result).length ? result : undefined;
}

function normalizeCharacter(entry: unknown) {
  if (!isObject(entry)) return entry;
  const cleaned = pick(entry, ['id', 'name', 'identity', 'demeanor', 'goal', 'situation', 'topics', 'secret']);
  if ('id' in cleaned) cleaned.id = normalizeId(cleaned.id);
  if (typeof cleaned.name === 'string') cleaned.name = clip(cleaned.name, 36);
  if (typeof cleaned.identity === 'string') cleaned.identity = clip(cleaned.identity, 160);
  if (typeof cleaned.goal === 'string') cleaned.goal = clip(cleaned.goal, 320);
  if (typeof cleaned.situation === 'string') cleaned.situation = clip(cleaned.situation, 320);
  normalizeOptionalField(cleaned, 'demeanor', 320);
  normalizeOptionalField(cleaned, 'secret', 320);
  if ('topics' in cleaned) cleaned.topics = normalizeStringOrArray(cleaned.topics, 160, 6);
  return cleaned;
}

function normalizeExperience(entry: unknown) {
  if (!isObject(entry)) return entry;
  const cleaned = pick(entry, ['id', 'characterIds', 'topics', 'statement', 'visibility', 'significance', 'playerInvolved']);
  if ('id' in cleaned) cleaned.id = normalizeId(cleaned.id);
  if (Array.isArray(cleaned.characterIds)) cleaned.characterIds = normalizeIdList(cleaned.characterIds, 6);
  else if (typeof cleaned.characterIds === 'string') cleaned.characterIds = normalizeIdList([cleaned.characterIds], 6);
  if (cleaned.topics == null) cleaned.topics = [];
  else cleaned.topics = normalizeStringOrArray(cleaned.topics, 160, 6);
  if (typeof cleaned.statement === 'string') cleaned.statement = clip(cleaned.statement, 320);
  if (cleaned.playerInvolved === undefined && cleaned.visibility === 'hidden') cleaned.playerInvolved = false;
  return cleaned;
}

function normalizeRelationship(entry: unknown) {
  if (!isObject(entry)) return entry;
  const cleaned = pick(entry, ['from', 'to', 'attitude', 'basis']);
  if ('from' in cleaned) cleaned.from = normalizeId(cleaned.from);
  if ('to' in cleaned) cleaned.to = normalizeId(cleaned.to);
  if (typeof cleaned.attitude === 'string') cleaned.attitude = clip(cleaned.attitude, 160);
  if (Array.isArray(cleaned.basis) && cleaned.basis.length === 1) cleaned.basis = cleaned.basis[0];
  if (typeof cleaned.basis === 'string') cleaned.basis = normalizeId(cleaned.basis);
  return cleaned;
}

function normalizeThread(entry: unknown) {
  if (!isObject(entry)) return entry;
  const cleaned = pick(entry, ['id', 'title', 'status', 'summary', 'characterIds', 'topics']);
  if ('id' in cleaned) cleaned.id = normalizeId(cleaned.id);
  normalizeOptionalField(cleaned, 'title', 36);
  if (typeof cleaned.summary === 'string') cleaned.summary = clip(cleaned.summary, 320);
  if ('characterIds' in cleaned) {
    cleaned.characterIds = Array.isArray(cleaned.characterIds)
      ? normalizeIdList(cleaned.characterIds, 6)
      : typeof cleaned.characterIds === 'string' ? normalizeIdList([cleaned.characterIds], 6) : cleaned.characterIds;
  }
  if ('topics' in cleaned) cleaned.topics = normalizeStringOrArray(cleaned.topics, 160, 6);
  return cleaned;
}

function normalizeForeshadowing(entry: unknown) {
  if (!isObject(entry)) return entry;
  if (entry.status === 'planted') {
    const cleaned = pick(entry, ['id', 'status', 'clue', 'topics', 'threadId']);
    if ('id' in cleaned) cleaned.id = normalizeId(cleaned.id);
    if (typeof cleaned.clue === 'string') cleaned.clue = clip(cleaned.clue, 320);
    if (cleaned.topics == null) cleaned.topics = [];
    else cleaned.topics = normalizeStringOrArray(cleaned.topics, 160, 6);
    if ('threadId' in cleaned) {
      const normalized = normalizeId(cleaned.threadId);
      if (normalized === '' || normalized == null) delete cleaned.threadId;
      else cleaned.threadId = normalized;
    }
    return cleaned;
  }
  if (entry.status === 'paid-off' || entry.status === 'expired') {
    const cleaned = pick(entry, ['id', 'status', 'outcome']);
    if ('id' in cleaned) cleaned.id = normalizeId(cleaned.id);
    if (typeof cleaned.outcome === 'string') cleaned.outcome = clip(cleaned.outcome, 320);
    return cleaned;
  }
  const {sourceTurn: _source, updatedTurn: _updated, plantedTurn: _planted, closedTurn: _closed, ...rest} = stripNullish(entry);
  return rest;
}

function pick(source: Record<string, unknown>, keys: readonly string[]) {
  const result: Record<string, unknown> = {};
  for (const key of keys) {
    const value = source[key];
    if (value != null) result[key] = value;
  }
  return result;
}

function stripNullish(source: Record<string, unknown>) {
  const result: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(source)) {
    if (value != null) result[key] = value;
  }
  return result;
}

function normalizeOptionalField(target: Record<string, unknown>, key: string, maxLength: number) {
  if (!(key in target)) return;
  const text = optionalText(target[key], maxLength);
  if (text === undefined) delete target[key];
  else target[key] = text;
}

function normalizeId(value: unknown) {
  if (typeof value !== 'string') return value;
  const trimmed = value.trim();
  if (idPattern.test(trimmed)) return trimmed;
  const candidate = trimmed
    .toLowerCase()
    .replace(/[\s_]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64)
    .replace(/-+$/g, '');
  return idPattern.test(candidate) ? candidate : trimmed;
}

function normalizeIdList(values: unknown[], limit: number) {
  const normalized = values.map(normalizeId);
  const deduped: unknown[] = [];
  const seen = new Set<string>();
  for (const item of normalized) {
    if (typeof item === 'string') {
      if (!item || seen.has(item)) continue;
      seen.add(item);
    }
    deduped.push(item);
    if (deduped.length >= limit) break;
  }
  return deduped;
}

function normalizeStringOrArray(value: unknown, maxLength: number, limit: number) {
  if (typeof value === 'string') return normalizeTextList([value], maxLength, limit);
  if (Array.isArray(value)) return normalizeTextList(value, maxLength, limit);
  return value;
}

function normalizeTextList(values: unknown[], maxLength: number, limit: number) {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const value of values) {
    if (typeof value !== 'string') continue;
    const text = clip(value, maxLength);
    if (!text || seen.has(text)) continue;
    seen.add(text);
    result.push(text);
    if (result.length >= limit) break;
  }
  return result;
}

function clip(value: string, maxLength: number) {
  return value.trim().slice(0, maxLength).trim();
}

function formatInvalidIssue(issue: z.ZodIssue) {
  const path = issue.path[0] === 'scene' && issue.path[1] === 'elapsedMinutes'
    ? 'scene.endTime'
    : issue.path.join('.') || '(root)';
  if (path === 'scene.endTime') {
    return 'scene.endTime: 缺少有效收场时刻（格式 {"day":1,"hour":8,"minute":30}）或收场时刻早于开场时刻';
  }
  if (issue.code === 'unrecognized_keys') {
    return `${path}: 包含不允许的多余字段 ${issue.keys.join(', ')}`;
  }
  if (issue.code === 'invalid_union') {
    return `${path}: 结构不匹配允许的格式（如 foreshadowing 回收只写 id/status/outcome，埋下写 id/status:"planted"/clue/topics）`;
  }
  if (issue.code === 'invalid_string' && issue.validation === 'regex') {
    return `${path}: ID 须以小写英文字母开头，只能包含小写英文字母、数字和连字符（-）`;
  }
  if (issue.code === 'invalid_enum_value') {
    return `${path}: 必须是 ${issue.options.join(' / ')} 之一`;
  }
  return `${path}: ${issue.message}`;
}

function trailingMarkerPrefix(text: string) {
  const maxCheck = Math.min(text.length, markerToken.length - 1);
  for (let length = maxCheck; length >= 1; length--) {
    const suffix = text.slice(text.length - length).toUpperCase();
    if (markerToken.startsWith(suffix)) return text.length - length;
  }
  return text.length;
}

function readJsonObject(text: string): {value: Record<string, unknown>; rest: string} | undefined {
  let attempts = 0;
  for (let cursor = 0; cursor < text.length && attempts < 64; ) {
    const start = text.indexOf('{', cursor);
    if (start === -1) return;
    attempts++;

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
        const parsed = parseJsonObject(text.slice(start, index + 1));
        if (parsed) return {value: parsed, rest: text.slice(index + 1)};
        break;
      }
    }
    cursor = start + 1;
  }
}

function parseJsonObject(raw: string): Record<string, unknown> | undefined {
  for (const candidate of [raw, stripTrailingCommas(raw)]) {
    try {
      const parsed = JSON.parse(candidate);
      if (isObject(parsed)) return parsed;
    } catch {}
  }
}

function stripTrailingCommas(raw: string) {
  let result = '';
  let quoted = false;
  let escaped = false;
  for (let index = 0; index < raw.length; index++) {
    const character = raw[index];
    if (quoted) {
      result += character;
      if (escaped) escaped = false;
      else if (character === '\\') escaped = true;
      else if (character === '"') quoted = false;
      continue;
    }
    if (character === '"') {
      quoted = true;
      result += character;
      continue;
    }
    if (character === ',') {
      let next = index + 1;
      while (next < raw.length && /\s/.test(raw[next])) next++;
      if (raw[next] === '}' || raw[next] === ']') continue;
    }
    result += character;
  }
  return result;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
