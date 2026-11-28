/**
 * Where persisted state goes, behind two interfaces because the two kinds of
 * state are not alike (ADR 0006): a {@link Slot} is one small document read
 * synchronously before the first paint, and a {@link Log} grows without
 * bound and is read asynchronously. The in-memory implementations stand in
 * for tests and for browsers whose storage is unavailable.
 */

/** A single document, read and written synchronously. */
export interface Slot<T> {
  /** Null when nothing has been stored, or when storage is unreadable. */
  read(): T | null;
  write(value: T): void;
  clear(): void;
}

/** An append-only record log. */
export interface Log<T> {
  append(record: T): Promise<void>;
  /** Oldest first. The whole log: it is bounded by how much a person practises. */
  all(): Promise<T[]>;
  count(): Promise<number>;
  clear(): Promise<void>;
  /**
   * Whether what is written here survives the tab closing. An empty durable
   * log and a working volatile one behave identically, so the log has to say.
   */
  readonly durable: boolean;
}

export function memorySlot<T>(initial: T | null = null): Slot<T> {
  let value = initial;
  return {
    read: () => value,
    write: (next) => { value = next; },
    clear: () => { value = null; },
  };
}

/**
 * A log in memory. Durable as a test double, volatile as the fallback when
 * IndexedDB is refused, so the caller states which.
 */
export function memoryLog<T>(
  initial: readonly T[] = [],
  { durable = true }: { durable?: boolean } = {},
): Log<T> {
  let records = [...initial];
  return {
    durable,
    append: async (record) => { records.push(record); },
    all: async () => [...records],
    count: async () => records.length,
    clear: async () => { records = []; },
  };
}

/**
 * A slot over `localStorage` (ADR 0006). Every access is guarded: the getter
 * itself can throw when storage is blocked, and failing to persist is better
 * than failing to start.
 */
export function localStorageSlot<T>(key: string): Slot<T> {
  function store(): Storage | null {
    try {
      return typeof localStorage === 'undefined' ? null : localStorage;
    } catch {
      return null;
    }
  }
  return {
    read() {
      try {
        const raw = store()?.getItem(key);
        return raw === null || raw === undefined ? null : (JSON.parse(raw) as T);
      } catch {
        // Unparseable counts as absent; the migration runner decides what to overwrite.
        return null;
      }
    },
    write(value) {
      try {
        store()?.setItem(key, JSON.stringify(value));
      } catch { /* quota, or a storage-less context: not worth failing a click over */ }
    },
    clear() {
      try {
        store()?.removeItem(key);
      } catch { /* as above */ }
    },
  };
}
