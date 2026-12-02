// Thin IndexedDB wrapper. Stores: kv (program, settings) and sessions (keyPath id).
const DB_NAME = 'workout-tracker';
let dbp;

function open() {
  if (!dbp) {
    dbp = new Promise((res, rej) => {
      const r = indexedDB.open(DB_NAME, 1);
      r.onupgradeneeded = () => {
        const db = r.result;
        if (!db.objectStoreNames.contains('kv')) db.createObjectStore('kv');
        if (!db.objectStoreNames.contains('sessions')) db.createObjectStore('sessions', { keyPath: 'id' });
      };
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
  }
  return dbp;
}

async function tx(stores, mode, fn) {
  const db = await open();
  return new Promise((res, rej) => {
    const t = db.transaction(stores, mode);
    const req = fn(t);
    t.oncomplete = () => res(req ? req.result : undefined);
    t.onerror = () => rej(t.error);
    t.onabort = () => rej(t.error);
  });
}

export const kvGet = (k) => tx('kv', 'readonly', (t) => t.objectStore('kv').get(k));
export const kvSet = (k, v) => tx('kv', 'readwrite', (t) => void t.objectStore('kv').put(v, k));
export const allSessions = () => tx('sessions', 'readonly', (t) => t.objectStore('sessions').getAll());
export const putSession = (s) => tx('sessions', 'readwrite', (t) => void t.objectStore('sessions').put(s));
export const deleteSession = (id) => tx('sessions', 'readwrite', (t) => void t.objectStore('sessions').delete(id));

/** Replace everything (used by backup restore). kv = {program, settings}. */
export const replaceAll = (kv, sessions) =>
  tx(['kv', 'sessions'], 'readwrite', (t) => {
    const k = t.objectStore('kv');
    const s = t.objectStore('sessions');
    k.clear();
    s.clear();
    for (const [key, v] of Object.entries(kv)) k.put(v, key);
    for (const x of sessions) s.put(x);
  });
