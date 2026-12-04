import { randomUUID } from 'node:crypto';
import { mkdir, open, readFile, readdir, rename, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { lock } from 'proper-lockfile';
import { assertSaveHistory, GameError, saveSchema, uuid, type GameSave, type SaveSummary } from '@devrealm/core';

export class JsonSaveStore {
  constructor(private readonly directory: string) {}

  async load(id: string): Promise<GameSave | null> {
    let contents: string;
    try { contents = await readFile(this.path(id), 'utf8'); }
    catch (error) {
      if (hasCode(error, 'ENOENT')) return null;
      throw error;
    }
    let raw: unknown;
    try { raw = JSON.parse(contents); }
    catch { throw new GameError('corrupt', '这份存档无法读取。'); }
    const data = saveSchema.safeParse(raw);
    if (!data.success || data.data.id !== id) throw new GameError('corrupt', '这份存档的格式不匹配。');
    assertSaveHistory(data.data);
    return data.data;
  }

  async list() {
    await mkdir(this.directory, {recursive: true, mode: 0o700});
    const files = await readdir(this.directory, {withFileTypes: true});
    const saves: SaveSummary[] = [];
    let damaged = 0;
    for (const entry of files) {
      if (!entry.isFile() || !entry.name.endsWith('.json')) continue;
      const id = entry.name.slice(0, -5);
      if (!uuid.safeParse(id).success) continue;
      try {
        const save = await this.load(id);
        if (save) {
          const latestTitle = [...save.turns].reverse().find(turn => turn.title)?.title;
          saves.push({
            id,
            player: save.state.player.profile.name,
            realm: save.state.player.realm,
            origin: save.state.player.profile.origin,
            location: save.state.scene.location,
            title: latestTitle,
            turns: save.revision,
            updatedAt: save.updatedAt,
          });
        }
      } catch (error) {
        if (!(error instanceof GameError) || error.code !== 'corrupt') throw error;
        damaged++;
      }
    }
    return {saves: saves.sort((a, b) => b.updatedAt - a.updatedAt || a.id.localeCompare(b.id)), damaged};
  }

  async create(save: GameSave) {
    return this.withLock(save.id, async () => {
      const existing = await this.load(save.id);
      if (existing) {
        if (existing.worldId !== save.worldId
          || JSON.stringify(existing.state.player.profile) !== JSON.stringify(save.state.player.profile)) {
          throw new GameError('conflict', '这个开局标识已使用。请重新开局。');
        }
        return existing;
      }
      if (save.revision !== 0) throw new GameError('invalid', '开局必须从首回开始。');
      return this.write(save);
    });
  }

  async commit(id: string, expectedRevision: number, candidate: GameSave) {
    return this.withLock(id, async () => {
      const current = await this.load(id);
      if (!current) throw new GameError('missing', '找不到这份存档。');
      const action = candidate.turns.at(-1)?.action?.request;
      if (!action) throw new GameError('invalid', '缺少本轮行动。');
      const duplicate = current.turns.find(turn => turn.action?.request.id === action.id);
      if (duplicate) {
        if (JSON.stringify(duplicate.action?.request) !== JSON.stringify(action)) {
          throw new GameError('conflict', '此行动标识已用于其他行动。');
        }
        return current;
      }
      if (current.revision !== expectedRevision) throw new GameError('conflict', '存档已有新进展，请重新确认行动。');
      if (candidate.id !== id || candidate.revision !== expectedRevision + 1
        || candidate.worldId !== current.worldId
        || JSON.stringify(candidate.state.player.profile) !== JSON.stringify(current.state.player.profile)
        || JSON.stringify(candidate.turns.slice(0, -1)) !== JSON.stringify(current.turns)) {
        throw new GameError('invalid', '存档更新与当前回合不一致。');
      }
      return this.write(candidate);
    });
  }

  async delete(id: string) {
    uuid.parse(id);
    return this.withLock(id, async () => {
      try {
        await unlink(this.path(id));
        return true;
      } catch (error) {
        if (hasCode(error, 'ENOENT')) return false;
        throw error;
      }
    });
  }

  async purgeDamaged() {
    await mkdir(this.directory, {recursive: true, mode: 0o700});
    const files = await readdir(this.directory, {withFileTypes: true});
    let removed = 0;
    for (const entry of files) {
      if (!entry.isFile() || !entry.name.endsWith('.json')) continue;
      const id = entry.name.slice(0, -5);
      if (!uuid.safeParse(id).success) continue;
      try {
        await this.load(id);
      } catch (error) {
        if (!(error instanceof GameError) || error.code !== 'corrupt') throw error;
        if (await this.delete(id)) removed++;
      }
    }
    return removed;
  }

  private path(id: string) {
    return join(this.directory, uuid.parse(id) + '.json');
  }

  private async withLock<T>(id: string, work: () => Promise<T>) {
    const path = this.path(id);
    await mkdir(this.directory, {recursive: true, mode: 0o700});
    const release = await lock(path, {
      realpath: false, stale: 30_000, retries: {retries: 25, minTimeout: 25, maxTimeout: 160},
    }).catch((error: unknown) => {
      if (hasCode(error, 'ELOCKED')) throw new GameError('conflict', '这份存档正在写入，请稍后重试。');
      throw error;
    });
    try { return await work(); }
    finally { await release(); }
  }

  private async write(raw: GameSave) {
    const save = saveSchema.parse(raw);
    assertSaveHistory(save);
    const path = this.path(save.id);
    const temporary = path + '.' + randomUUID() + '.temp';
    const file = await open(temporary, 'wx', 0o600);
    try {
      try {
        await file.writeFile(JSON.stringify(save) + '\n', 'utf8');
        await file.sync();
      } finally { await file.close(); }
      await rename(temporary, path);
    } finally {
      await unlink(temporary).catch(error => {
        if (!hasCode(error, 'ENOENT')) throw error;
      });
    }
    return save;
  }
}

function hasCode(error: unknown, code: string) {
  return error instanceof Error && 'code' in error && error.code === code;
}
