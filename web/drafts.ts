import { gcm } from '@noble/ciphers/aes.js';
import { useEffect, useRef, useState } from 'react';
import { newSession } from './browser.ts';
import type { Data, Item } from '../model.ts';

export type Draft = {
  id: number;
  name: string;
  parentId: number | null;
  js?: boolean;
  baseVersion: number;
  baseData: Data;
  data: Data;
  updatedAt: number;
};
type Collection = Record<number, Draft>;
type Entry = { workspaceId: number; id: number; revision: string; iv: Uint8Array; cipher: Uint8Array };
const encode = (s: string) => new TextEncoder().encode(s);
const random = (size: number) => crypto.getRandomValues(new Uint8Array(size));
let connection: Promise<IDBDatabase> | undefined;
function database() {
  return (connection ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('bruno-web-drafts', 1);
    request.onupgradeneeded = () => {
      const db = request.result;
      db.createObjectStore('keys');
      db.createObjectStore('drafts', { keyPath: ['workspaceId', 'id'] }).createIndex(
        'workspace',
        'workspaceId',
      );
    };
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(Error('请关闭其他标签页后重试'));
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => {
        db.close();
        connection = undefined;
      };
      resolve(db);
    };
  }).catch((e) => {
    connection = undefined;
    throw e;
  }));
}

class LocalStore {
  db?: IDBDatabase;
  key?: Uint8Array;
  revisions = new Map<number, string>();
  workspaceId: number;
  constructor(id: number) {
    this.workspaceId = id;
  }
  aad(id: number) {
    return encode('bruno-draft-v1:' + this.workspaceId + ':' + id);
  }
  async load(onInvalid: () => void) {
    const db = await database();
    const ws = this.workspaceId;
    return new Promise<Collection>((resolve, reject) => {
      const tx = db.transaction(['keys', 'drafts'], 'readwrite');
      const keys = tx.objectStore('keys');
      const key = keys.get('local');
      let secret: Uint8Array;
      key.onsuccess = () => {
        secret = key.result ?? random(32);
        if (!key.result) keys.add(secret, 'local');
      };
      const rows = tx.objectStore('drafts').index('workspace').getAll(ws);
      tx.onabort = () => reject(tx.error);
      tx.oncomplete = () => {
        try {
          const result: Collection = {};
          for (const row of rows.result as Entry[]) {
            try {
              const bytes = gcm(secret, row.iv, this.aad(row.id)).decrypt(row.cipher);
              result[row.id] = JSON.parse(new TextDecoder().decode(bytes));
              this.revisions.set(row.id, row.revision);
            } catch {
              onInvalid();
            }
          }
          this.db = db;
          this.key = secret;
          resolve(result);
        } catch (e) {
          reject(e);
        }
      };
    });
  }
  async put(id: number, draft?: Draft) {
    const db = this.db,
      key = this.key;
    if (!db || !key) throw Error('浏览器存储不可用');
    const workspaceId = this.workspaceId;
    const iv = random(12);
    const revision = newSession();
    const cipher = draft ? gcm(key, iv, this.aad(id)).encrypt(encode(JSON.stringify(draft))) : null;
    return new Promise<void>((resolve, reject) => {
      const tx = db.transaction('drafts', 'readwrite');
      const store = tx.objectStore('drafts');
      const get = store.get([workspaceId, id]);
      let conflict = false;
      get.onsuccess = () => {
        // Compare within the write transaction, including writes from other browser tabs.
        if (get.result?.revision !== this.revisions.get(id)) {
          conflict = true;
          tx.abort();
          return;
        }
        if (cipher) store.put({ workspaceId, id, revision, iv, cipher });
        else store.delete([workspaceId, id]);
      };
      tx.oncomplete = () => {
        if (cipher) this.revisions.set(id, revision);
        else this.revisions.delete(id);
        resolve();
      };
      tx.onabort = () =>
        reject(conflict ? new Error('其他标签页已修改草稿，请先另存为或导出，再刷新页面') : tx.error);
    });
  }
}

export function useDrafts(workspaceId: number) {
  const [store] = useState(() => new LocalStore(workspaceId));
  const [drafts, setDrafts] = useState<Collection>({});
  const latest = useRef<Collection>({});
  const [errors, setErrors] = useState<Record<number, string>>({});
  const timers = useRef(new Map<number, number>());
  const writes = useRef(new Map<number, Promise<void>>());
  const [saving, setSaving] = useState(false);
  const [ready, loaded] = useState(false);
  const failed = useRef(new Set<number>());
  function failure(id: number, e: unknown) {
    failed.current.add(id);
    const reason =
      e instanceof DOMException && e.name === 'QuotaExceededError'
        ? '浏览器存储空间不足'
        : e instanceof Error && !(e instanceof DOMException)
          ? e.message
          : '本地存储不可用';
    setErrors((old) => ({ ...old, [id]: reason }));
  }
  function persist(id: number) {
    clearTimeout(timers.current.get(id));
    timers.current.delete(id);
    const job = store
      .put(id, latest.current[id])
      .then(() => {
        failed.current.delete(id);
        setErrors((old) => {
          const next = { ...old };
          delete next[id];
          return next;
        });
      })
      .catch((e) => failure(id, e))
      .finally(() => {
        if (writes.current.get(id) === job) writes.current.delete(id);
        setSaving(!!(timers.current.size || writes.current.size));
      });
    writes.current.set(id, job);
  }
  function flush() {
    for (const id of timers.current.keys()) persist(id);
  }
  function update(id: number, next?: Draft, now = false) {
    const copy = { ...latest.current };
    if (next) copy[id] = next;
    else delete copy[id];
    latest.current = copy;
    setDrafts(copy);
    setSaving(true);
    clearTimeout(timers.current.get(id));
    if (now || !next) persist(id);
    else
      timers.current.set(
        id,
        window.setTimeout(() => persist(id), 500),
      );
  }
  function change(item: Item, data: Data) {
    const old = latest.current[item.id];
    const base = old ?? {
      id: item.id,
      name: item.name,
      js: item.kind === 'js',
      parentId: item.parent_id,
      baseData: item.data,
      baseVersion: item.version,
    };
    update(item.id, { ...base, data, updatedAt: Date.now() });
  }
  function discard(d: Draft) {
    if (latest.current[d.id] !== d) return false;
    update(d.id);
    return true;
  }
  function saved(item: Item, sent: Data) {
    const old = latest.current[item.id];
    if (!old) return;
    // Edits during the PUT belong to a new draft on top of the saved revision.
    if (old.data === sent) update(item.id);
    else update(item.id, { ...old, baseData: item.data, baseVersion: item.version }, true);
  }
  async function canLeave() {
    flush();
    await Promise.all(writes.current.values());
    return !failed.current.size || confirm('本地草稿写入失败，离开可能丢失修改。仍要继续？');
  }
  useEffect(() => {
    let alive = true;
    store
      .load(() => {
        if (alive) failure(0, Error('部分草稿无法解密，已保留原记录'));
      })
      .then((rows) => {
        if (alive) {
          latest.current = rows;
          setDrafts(rows);
        }
      })
      .catch(() => {
        if (alive) failure(0, Error('无法读取本地草稿，请检查浏览器存储权限'));
      })
      .finally(() => {
        if (alive) loaded(true);
      });
    function hidden() {
      if (document.hidden) flush();
    }
    function unload(e: BeforeUnloadEvent) {
      flush();
      if (writes.current.size || (failed.current.size && Object.keys(latest.current).length))
        e.preventDefault();
    }
    document.addEventListener('visibilitychange', hidden);
    window.addEventListener('beforeunload', unload);
    window.addEventListener('pagehide', flush);
    return () => {
      alive = false;
      flush();
      document.removeEventListener('visibilitychange', hidden);
      window.removeEventListener('beforeunload', unload);
      window.removeEventListener('pagehide', flush);
    };
  }, [store]);
  return {
    drafts,
    ready,
    saving,
    error: Object.values(errors)[0],
    change,
    update,
    discard,
    saved,
    canLeave,
    flush,
  };
}
