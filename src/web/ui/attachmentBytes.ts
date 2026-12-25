/** 附件草稿字节：IndexedDB 持久化；不可用时退回当前页面内存，绝不把大文件塞进 localStorage。 */
const DB_NAME = 'dsh-orchestra-input';
const STORE = 'attachment-bytes';
const memory = new Map<string, Blob>();
let database: Promise<IDBDatabase | null> | undefined;

function openDatabase(): Promise<IDBDatabase | null> {
  if (database !== undefined) return database;
  database = new Promise((resolve) => {
    if (typeof indexedDB === 'undefined') {
      resolve(null);
      return;
    }
    let settled = false;
    const done = (value: IDBDatabase | null): void => {
      if (settled) return;
      settled = true;
      resolve(value);
    };
    try {
      const request = indexedDB.open(DB_NAME, 1);
      request.onupgradeneeded = () => {
        if (!request.result.objectStoreNames.contains(STORE)) request.result.createObjectStore(STORE, { keyPath: 'id' });
      };
      request.onsuccess = () => done(request.result);
      request.onerror = () => done(null);
      request.onblocked = () => done(null);
    } catch {
      done(null);
    }
  });
  return database;
}

export function attachmentBytesPersistent(): boolean {
  return typeof indexedDB !== 'undefined';
}

export async function putAttachmentBytes(id: string, bytes: Blob): Promise<boolean> {
  memory.set(id, bytes);
  const db = await openDatabase();
  if (db === null) return false;
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).put({ id, bytes });
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('附件字节写入失败'));
      tx.onabort = () => reject(tx.error ?? new Error('附件字节写入被中止'));
    });
    return true;
  } catch {
    return false;
  }
}

export async function getAttachmentBytes(id: string): Promise<Blob | null> {
  const cached = memory.get(id);
  if (cached !== undefined) return cached;
  const db = await openDatabase();
  if (db === null) return null;
  try {
    const value = await new Promise<unknown>((resolve, reject) => {
      const tx = db.transaction(STORE, 'readonly');
      const request = tx.objectStore(STORE).get(id);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error ?? new Error('附件字节读取失败'));
    });
    if (value === null || typeof value !== 'object') return null;
    const bytes = (value as { bytes?: unknown }).bytes;
    if (bytes === null || typeof bytes !== 'object' || !['[object Blob]', '[object File]'].includes(Object.prototype.toString.call(bytes)) ||
        typeof (bytes as Blob).arrayBuffer !== 'function' || typeof (bytes as Blob).size !== 'number' || (bytes as Blob).size < 0) return null;
    memory.set(id, bytes as Blob);
    return bytes as Blob;
  } catch {
    return null;
  }
}

export async function deleteAttachmentBytes(ids: readonly string[]): Promise<void> {
  for (const id of ids) memory.delete(id);
  if (ids.length === 0) return;
  const db = await openDatabase();
  if (db === null) return;
  await new Promise<void>((resolve) => {
    const tx = db.transaction(STORE, 'readwrite');
    const store = tx.objectStore(STORE);
    for (const id of ids) store.delete(id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => resolve();
    tx.onabort = () => resolve();
  });
}
