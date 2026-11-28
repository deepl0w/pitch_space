import type { Log } from './persistence';

/**
 * A {@link Log} over IndexedDB, written against the raw API rather than `idb`,
 * which is only a transitive dependency.
 *
 * {@link DB_VERSION} changes only when stores or indexes change. The record
 * schema version is separate and migrated on read (`src/state/migrate.ts`), so
 * an upgrade never rewrites every row.
 */

// Still `music-practice` after the rename: the name addresses existing history,
// and changing it would open an empty database. See ADR 0007.
const DB_NAME = 'music-practice';
export const DB_VERSION = 1;
export const ATTEMPTS_STORE = 'attempts';
/** Reading oldest-first without sorting in memory, and what "recent" will key on. */
const BY_TIME = 'by-answered-at';

function request<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('IndexedDB request failed'));
  });
}

export function indexedDbAvailable(): boolean {
  try {
    return typeof indexedDB !== 'undefined' && indexedDB !== null;
  } catch {
    // Some locked-down contexts throw on reading the global.
    return false;
  }
}

/** Keyed by `id`, so appending the same attempt twice stores it once. */
export interface Keyed {
  id: string;
  answeredAt: number;
}

export function indexedDbLog<T extends Keyed>(storeName = ATTEMPTS_STORE): Log<T> {
  let opening: Promise<IDBDatabase> | null = null;

  function open(): Promise<IDBDatabase> {
    if (opening) return opening;
    opening = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(storeName)) {
          const store = db.createObjectStore(storeName, { keyPath: 'id' });
          store.createIndex(BY_TIME, 'answeredAt');
        }
      };
      req.onsuccess = () => {
        const db = req.result;
        // A newer tab waiting to upgrade is blocked while this stays open.
        db.onversionchange = () => db.close();
        resolve(db);
      };
      req.onerror = () => reject(req.error ?? new Error('Could not open IndexedDB'));
      req.onblocked = () => reject(new Error('IndexedDB upgrade blocked by another tab'));
    });
    // Don't cache a failed open; it may have been a one-off.
    opening.catch(() => { opening = null; });
    return opening;
  }

  async function transact<R>(mode: IDBTransactionMode, run: (store: IDBObjectStore) => Promise<R>): Promise<R> {
    const db = await open();
    const tx = db.transaction(storeName, mode);
    const result = await run(tx.objectStore(storeName));
    // Resolve on the transaction, not the request: a put can still roll back.
    await new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('IndexedDB transaction failed'));
      tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted'));
    });
    return result;
  }

  return {
    durable: true,
    async append(record) {
      await transact('readwrite', async (store) => { await request(store.put(record)); });
    },
    async all() {
      return transact('readonly', (store) => request(store.index(BY_TIME).getAll() as IDBRequest<T[]>));
    },
    async count() {
      return transact('readonly', (store) => request(store.count()));
    },
    async clear() {
      await transact('readwrite', async (store) => { await request(store.clear()); });
    },
  };
}
