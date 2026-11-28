import { tallyKey, type ItemTally, type TallyKey } from './progressStore';
import type { ProgressLine } from './line';
import type { ItemId } from '../exercises/types';

/**
 * When each thing is worth asking again.
 *
 * Pure, with the clock passed in, so the scheduler can be tested without waiting.
 */

/**
 * How long an item rests after each consecutive correct answer, indexed by
 * streak (index 0 is unused: no streak means due now).
 *
 * A starting point, not a measurement; nothing here is validated against
 * retention data.
 */
export const INTERVALS_MS: readonly number[] = [
  0,
  2 * 60 * 1000,
  30 * 60 * 1000,
  6 * 60 * 60 * 1000,
  24 * 60 * 60 * 1000,
  3 * 24 * 60 * 60 * 1000,
  7 * 24 * 60 * 60 * 1000,
  14 * 24 * 60 * 60 * 1000,
];

/**
 * The longest an item ever rests, whatever its streak; `restFor` clamps to it.
 * Cited by ADRs 0037 and 0040.
 */
export const MAX_INTERVAL_MS = INTERVALS_MS[INTERVALS_MS.length - 1];

/** How long an item rests at this streak: its rung, or the cap past the last. */
function restFor(streak: number): number {
  // A fractional streak (easily guessed answers) earns only completed rungs.
  const rung = Math.floor(streak);
  return rung >= INTERVALS_MS.length - 1 ? MAX_INTERVAL_MS : INTERVALS_MS[rung];
}

/**
 * When this item next wants asking. A wrong answer resets the streak, so the
 * item comes back immediately.
 */
export function dueAt(tally: ItemTally): number {
  const interval = restFor(tally.streak);
  return tally.lastSeenAt + interval;
}

/**
 * How overdue an item is, as a multiple of the rest it was given. Used for
 * ordering: raw overdue times would favour long intervals.
 */
export function overdueRatio(tally: ItemTally, now: number): number {
  const interval = restFor(tally.streak);
  if (interval === 0) return Number.POSITIVE_INFINITY;
  return (now - tally.lastSeenAt) / interval;
}

/** What is known about one askable item at a moment in time. */
export interface ScheduledItem {
  item: ItemId;
  /** Null when the item has never been tested in this presentation. */
  tally: ItemTally | null;
  due: boolean;
  /**
   * Whether the current settings can actually ask this, so a due item the
   * settings exclude can still be shown (ADR 0037). True when `reachable`
   * is not given.
   */
  reachable: boolean;
}

/**
 * Everything askable, in the order it is worth asking.
 *
 * Unseen items come first: they are unmeasured, not overdue. Ties fall back to
 * the catalogue's own order in `askable`, which decides what a new learner
 * meets first (ADR 0027's addendum), and keep the queue deterministic.
 */
export function schedule(
  /** The line being practised, which carries its own askable set (ADR 0039). */
  line: ProgressLine,
  tallies: ReadonlyMap<TallyKey, ItemTally>,
  now: number,
  /**
   * The subset of `askable` the settings can currently ask. Omitted means
   * every askable item is reachable.
   */
  reachable?: ReadonlySet<ItemId>,
): ScheduledItem[] {
  const rows = line.askable.map((item, index): ScheduledItem & { index: number } => {
    const tally = tallies.get(tallyKey(line, item)) ?? null;
    return {
      item,
      tally,
      due: tally === null || dueAt(tally) <= now,
      reachable: reachable === undefined || reachable.has(item),
      index,
    };
  });

  return rows.sort((a, b) => {
    if ((a.tally === null) !== (b.tally === null)) return a.tally === null ? -1 : 1;
    if (a.tally !== null && b.tally !== null) {
      // Compared, not subtracted: misses have infinite ratios and
      // Infinity − Infinity is NaN. Equally overdue, the longest waiting goes
      // first, so ties among misses rotate.
      const ra = overdueRatio(a.tally, now);
      const rb = overdueRatio(b.tally, now);
      if (ra !== rb) return ra > rb ? -1 : 1;
      if (a.tally.lastSeenAt !== b.tally.lastSeenAt) {
        return a.tally.lastSeenAt - b.tally.lastSeenAt;
      }
    }
    return a.index - b.index;
  }).map(({ item, tally, due, reachable: itemReachable }) => ({
    item, tally, due, reachable: itemReachable,
  }));
}

/**
 * How far a line has advanced, from 0 to 1, or `null` if it asks nothing.
 *
 * Reads how far up the ladder each item's streak has climbed, not a score
 * (ADR 0040). Unseen items count as 0. A narrowed pool does not inflate this
 * only because `lineKey` makes it a different line with its own tallies.
 */
export function completion(
  line: ProgressLine,
  tallies: ReadonlyMap<TallyKey, ItemTally>,
): number | null {
  if (line.askable.length === 0) return null;
  const top = INTERVALS_MS.length - 1;
  let climbed = 0;
  for (const item of line.askable) {
    const tally = tallies.get(tallyKey(line, item));
    if (tally !== undefined) climbed += Math.min(tally.streak, top) / top;
  }
  return climbed / line.askable.length;
}

/**
 * How many askable items want asking now. Not meaningful until the log has
 * loaded (check `ProgressState.status`). Takes no `reachable` set: a caller
 * that widened `askable` must pass the narrow line here (ADR 0037).
 */
export function dueCount(
  line: ProgressLine,
  tallies: ReadonlyMap<TallyKey, ItemTally>,
  now: number,
): number {
  let due = 0;
  for (const item of line.askable) {
    const tally = tallies.get(tallyKey(line, item));
    if (tally === undefined || dueAt(tally) <= now) due += 1;
  }
  return due;
}
