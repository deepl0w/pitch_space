import { useStore } from 'zustand';
import { createStore, type StoreApi } from 'zustand/vanilla';
import type { ItemId } from '../exercises/types';
import { lineKey, type ProgressLine } from './line';
import { memoryLog, type Log } from './persistence';
import { indexedDbAvailable, indexedDbLog } from './indexedDbLog';
import { migrate } from './migrate';
import {
  ATTEMPT_MIGRATIONS, ATTEMPT_SCHEMA, attemptRow, coerceAttempt,
  type Attempt, type AttemptRow,
} from './schema';

/**
 * Attempt history, in IndexedDB because it grows without bound (ADR 0006).
 * Hydrates after first paint and reports which state it is in. Records only;
 * it is not a scheduler (ADR 0007).
 */

export type ProgressStatus = 'loading' | 'ready' | 'unavailable';

export interface ProgressState {
  status: ProgressStatus;
  /** Oldest first. */
  attempts: readonly Attempt[];
  /** Rows stored but unreadable; surfaced because a non-zero count is the first sign of a bad migration. */
  unreadable: number;
  /**
   * Rows written by a later release. Counted apart from {@link unreadable}
   * because they are intact, and calling them corrupt invites the user to clear them.
   */
  fromNewerRelease: number;
  load(): Promise<void>;
  record(attempt: Attempt): Promise<void>;
  clear(): Promise<void>;
}

export type ProgressStore = StoreApi<ProgressState>;

/** IndexedDB where there is one, otherwise a volatile in-memory log for the session. */
export function defaultAttemptLog(): Log<AttemptRow> {
  return indexedDbAvailable()
    ? indexedDbLog<AttemptRow>()
    : memoryLog<AttemptRow>([], { durable: false });
}

export function createProgressStore(log: Log<AttemptRow> = defaultAttemptLog()): ProgressStore {
  return createStore<ProgressState>((set, get) => ({
    status: 'loading',
    attempts: [],
    unreadable: 0,
    fromNewerRelease: 0,

    async load() {
      try {
        const rows = await log.all();
        const attempts: Attempt[] = [];
        let unreadable = 0;
        let fromNewerRelease = 0;
        for (const row of rows) {
          // Per row, so one bad record does not mark the whole history unavailable.
          try {
            const outcome = migrate<Attempt>(row, {
              current: ATTEMPT_SCHEMA,
              steps: ATTEMPT_MIGRATIONS,
              validate: coerceAttempt,
            });
            if (outcome.ok) attempts.push(outcome.value);
            else if (outcome.reason === 'from-the-future') fromNewerRelease++;
            else unreadable++;
          } catch {
            unreadable++;
          }
        }
        // Sorted here, since a row from another release may come back out of order.
        attempts.sort((a, b) => a.answeredAt - b.answeredAt);
        // A volatile log reads as `unavailable`, not as an empty history,
        // so blocked storage never looks like a brand-new profile.
        if (!log.durable) {
          set({ status: 'unavailable', attempts: [], unreadable: 0, fromNewerRelease: 0 });
          return;
        }
        set({ status: 'ready', attempts, unreadable, fromNewerRelease });
      } catch {
        set({ status: 'unavailable', attempts: [], unreadable: 0, fromNewerRelease: 0 });
      }
    },

    async record(attempt) {
      // Kept in memory whatever storage does, so a quota error loses no answers.
      set({ attempts: [...get().attempts, attempt] });
      try {
        await log.append(attemptRow(attempt));
      } catch {
        set({ status: 'unavailable' });
      }
    },

    async clear() {
      await log.clear();
      set({ attempts: [], unreadable: 0, fromNewerRelease: 0 });
    },
  }));
}

export const progressStore = createProgressStore();

export function useProgress<T>(selector: (state: ProgressState) => T): T {
  return useStore(progressStore, selector);
}

/* -- reading the record --------------------------------------------------- */

export interface ItemTally {
  seen: number;
  correct: number;
  /** Epoch milliseconds of the most recent attempt that tested this item. */
  lastSeenAt: number;
  /**
   * Consecutive correct answers ending at the most recent attempt; what
   * {@link dueAt} reads. Fractional: each right answer adds `1 - chance`.
   */
  streak: number;
}

/**
 * The key a tally is kept under: a progression line and an item in it. A
 * separate pair rather than a richer ItemId (ADR 0010); the line separates
 * answer spaces as well as presentations (ADR 0039).
 */
export type TallyKey = `${string}::${ItemId}`;

/** Two colons, because every item id already contains one. */
export function tallyKey(line: ProgressLine, item: ItemId): TallyKey {
  return `${lineKey(line)}::${item}`;
}

/**
 * The line an attempt belongs to, or `undefined` when it carries no askable
 * set: untracked practice (ADR 0041) or history older than lines (ADR 0042).
 */
export function lineOf(attempt: Attempt): ProgressLine | undefined {
  if (attempt.askable === undefined) return undefined;
  return {
    exercise: attempt.exerciseType,
    askable: attempt.askable,
    presentation: attempt.presentation,
  };
}

/**
 * The line a learner last practised among a set of exercise types, if any.
 * The home screen shows one figure per card, so it must pick a presentation
 * rather than sum across them (ADR 0037).
 */
export function lastLineAmong(
  attempts: readonly Attempt[],
  types: ReadonlySet<string>,
): ProgressLine | undefined {
  for (let i = attempts.length - 1; i >= 0; i -= 1) {
    const attempt = attempts[i];
    if (!types.has(attempt.exerciseType)) continue;
    const line = lineOf(attempt);
    if (line !== undefined) return line;
  }
  return undefined;
}

/** Per-item tallies, keyed by line, so reading and hearing are never blended. */
export function tallyItems(attempts: readonly Attempt[]): Map<TallyKey, ItemTally> {
  const tally = new Map<TallyKey, ItemTally>();
  // Sorted here because `streak` depends on order.
  const inOrder = [...attempts].sort((a, b) => a.answeredAt - b.answeredAt);
  for (const attempt of inOrder) {
    // An attempt outside every line contributes nothing, not even `lastSeenAt` (ADR 0041).
    const line = lineOf(attempt);
    if (line === undefined) continue;
    for (const outcome of attempt.outcomes) {
      const key = tallyKey(line, outcome.item);
      const entry = tally.get(key) ?? { seen: 0, correct: 0, lastSeenAt: 0, streak: 0 };
      entry.seen++;
      if (outcome.correct) entry.correct++;
      // A right answer advances by `1 - chance`; no chance recorded counts in full.
      entry.streak = outcome.correct ? entry.streak + (1 - (outcome.chance ?? 0)) : 0;
      entry.lastSeenAt = Math.max(entry.lastSeenAt, attempt.answeredAt);
      tally.set(key, entry);
    }
  }
  return tally;
}
