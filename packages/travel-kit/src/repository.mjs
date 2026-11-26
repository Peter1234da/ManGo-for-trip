import { mkdir, readFile, writeFile, rename, unlink } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { randomUUID } from 'node:crypto';
const locks = new Map();

/**
 * Local Node repository for a single application process. Store full trip and
 * extras in ONE JSON file, so new fields cannot disappear through legacy D1.
 * No writes occur until saveTrip/saveCatalog is explicitly called.
 */
export function createFileRepository(directory) {
  const root = resolve(directory);
  function file(id) {
    if (!/^[a-zA-Z0-9_-]{1,80}$/.test(id)) throw new Error('文件编号不正确。');
    return join(root, 'trips', id + '.json');
  }
  async function read(path) {
    try { return JSON.parse(await readFile(path, 'utf8')); }
    catch (error) { if (error.code === 'ENOENT') return null; throw error; }
  }
  async function atomicWrite(path, value) {
    await mkdir(resolve(path, '..'), { recursive: true });
    const temporary = path + '.' + randomUUID() + '.tmp';
    try {
      await writeFile(temporary, JSON.stringify(value, null, 2) + '\n', { encoding: 'utf8', mode: 0o600, flag: 'wx' });
      await rename(temporary, path);
    } catch (error) {
      await unlink(temporary).catch(() => {});
      throw error;
    }
  }
  function serialize(key, operation) {
    const pending = (locks.get(key) || Promise.resolve()).then(operation);
    const tail = pending.catch(() => {});
    locks.set(key, tail);
    void tail.then(() => { if (locks.get(key) === tail) locks.delete(key); });
    return pending;
  }
  return Object.freeze({
    readTrip: id => read(file(id)),
    saveTrip(id, payload, { expectedRevision } = {}) {
      const path = file(id), content = structuredClone(payload);
      if (!Number.isInteger(expectedRevision) || expectedRevision < 0) throw new Error('保存需要当前版本；新行程使用 0。');
      if (!content.trip || content.extras?.schemaVersion !== 1) throw new Error('行程与扩展数据需要一并保存。');
      return serialize(path, async () => {
        const previous = await read(path);
        if ((previous?.revision || 0) !== expectedRevision) {
          const error = new Error('行程已有更新，请重新读取后再保存。');
          error.code = 'REVISION_CONFLICT'; throw error;
        }
        const revision = expectedRevision + 1;
        const record = { schemaVersion: 1, id, revision, savedAt: new Date().toISOString(), trip: content.trip, extras: content.extras };
        await atomicWrite(path, record);
        return { revision };
      });
    },
    readCatalog: () => read(join(root, 'catalog.json')),
    saveCatalog(catalog) {
      if (catalog.schemaVersion !== 1) throw new Error('不支持的素材目录版本。');
      const value = structuredClone(catalog), path = join(root, 'catalog.json');
      return serialize(path, () => atomicWrite(path, value));
    },
  });
}
