import { describe, expect, it } from 'vitest';
import {
  INTERVALS_MS, MAX_INTERVAL_MS, completion, dueAt, dueCount, overdueRatio, schedule,
} from './schedule';
import { tallyItems, tallyKey, type ItemTally, type TallyKey } from './progressStore';
import type { ProgressLine } from './line';
import type { Attempt } from './schema';
import type { ItemId, Presentation } from '../exercises/types';

/**
 * The schedule's structure: spacing expands, a wrong answer costs it, the
 * order is total, and the settings bound what is proposed. The intervals
 * themselves are unvalidated tuning and deliberately not asserted.
 */

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

function tally(over: Partial<ItemTally> = {}): ItemTally {
  return { seen: 1, correct: 1, lastSeenAt: 0, streak: 1, ...over };
}

/** A line, which is what a tally hangs from (ADR 0039). */
const lineOver = (
  askable: readonly ItemId[],
  presentation: Presentation = 'listen',
  exercise = 'interval-id',
): ProgressLine => ({ exercise, askable, presentation });

/**
 * Tallies keyed for one line. Takes the line explicitly: a map built for
 * another line silently misses every lookup (see `finds a tally it was
 * given`).
 */
const map = (line: ProgressLine, entries: [ItemId, ItemTally][]): Map<TallyKey, ItemTally> =>
  new Map(entries.map(([item, t]) => [tallyKey(line, item), t]));

describe('when an item comes back', () => {
  it('rests longer after each consecutive correct answer', () => {
    const gaps = INTERVALS_MS.map((_, streak) => dueAt(tally({ streak })) - 0);
    for (let i = 1; i < gaps.length; i += 1) {
      expect(gaps[i], `streak ${i} rests no longer than streak ${i - 1}`)
        .toBeGreaterThan(gaps[i - 1]);
    }
  });

  it('comes back immediately after a wrong answer, however long the streak was', () => {
    // Why the tally carries a streak, not a ratio: nine old successes must not
    // buy a just-forgotten item a rest.
    const longStreak = tally({ seen: 10, correct: 9, streak: 9, lastSeenAt: 1000 });
    const justWrong = tally({ seen: 10, correct: 9, streak: 0, lastSeenAt: 1000 });

    expect(dueAt(longStreak)).toBeGreaterThan(1000 + DAY);
    expect(dueAt(justWrong)).toBe(1000);
  });

  it('stops growing rather than running away past the cap', () => {
    const capped = dueAt(tally({ streak: INTERVALS_MS.length - 1 }));
    expect(dueAt(tally({ streak: 500 }))).toBe(capped);
  });

  it('rests no item longer than the cap the records name', () => {
    // ADRs 0037 and 0040 cite `MAX_INTERVAL_MS` as the cap.
    for (const streak of [0, 3, INTERVALS_MS.length - 1, INTERVALS_MS.length, 500]) {
      const t = tally({ streak, lastSeenAt: 0 });
      expect(dueAt(t), `streak ${streak}`).toBeLessThanOrEqual(MAX_INTERVAL_MS);
    }
    expect(dueAt(tally({ streak: 500, lastSeenAt: 0 }))).toBe(MAX_INTERVAL_MS);
  });
});

describe('ordering what is worth asking', () => {
  const ITEMS = ['interval:M3:up', 'interval:P5:up', 'interval:m2:up'] as ItemId[];

  it('puts what has never been asked ahead of what is merely overdue', () => {
    // An unseen item is unmeasured, not overdue by any amount, so it goes
    // first rather than being sorted on an invented number.
    const line = lineOver(ITEMS);
    const tallies = map(line, [
      // A year overdue, and still behind a question never asked.
      ['interval:M3:up' as ItemId, tally({ streak: 1, lastSeenAt: 0 })],
    ]);
    const order = schedule(line, tallies, 365 * DAY).map((r) => r.item);

    expect(order[0]).not.toBe('interval:M3:up');
    expect(order[order.length - 1]).toBe('interval:M3:up');
  });

  it('ranks by how far past its own schedule an item is, not by raw lateness', () => {
    // Ratio, not `now - dueAt`: a solid item on a long rest is later in
    // milliseconds than a shaky one far past its short schedule.
    const now = 30 * DAY;
    const shaky = tally({ streak: 1, lastSeenAt: now - HOUR });
    const solid = tally({ streak: INTERVALS_MS.length - 1, lastSeenAt: now - 20 * DAY });

    expect(now - dueAt(solid), 'the solid item is later in raw milliseconds')
      .toBeGreaterThan(now - dueAt(shaky));
    expect(overdueRatio(shaky, now)).toBeGreaterThan(overdueRatio(solid, now));

    const pair = lineOver(['solid', 'shaky'] as ItemId[]);
    const order = schedule(
      pair,
      map(pair, [['solid' as ItemId, solid], ['shaky' as ItemId, shaky]]),
      now,
    ).map((r) => r.item);
    expect(order).toEqual(['shaky', 'solid']);
  });

  it('gives the same history the same order every time', () => {
    // Equal dueness is common at session start, so the tie-break must be total.
    const line = lineOver(ITEMS);
    const tallies = map(line, ITEMS.map((i) => [i, tally({ lastSeenAt: 0 })]));
    const once = schedule(line, tallies, DAY).map((r) => r.item);
    const again = schedule(line, tallies, DAY).map((r) => r.item);
    expect(again).toEqual(once);
  });

  it('introduces unseen items in the order the exercise lists them', () => {
    // Unseen items keep the catalogue's deliberate order (common before rare),
    // not id order. The fixture is one that alphabetical gets wrong.
    const catalogue = ['chord:maj', 'chord:min', 'chord:dim', 'chord:aug'] as ItemId[];
    expect(schedule(lineOver(catalogue), new Map(), DAY).map((r) => r.item))
      .toEqual(catalogue);
    expect([...catalogue].sort(), 'alphabetical would give a different answer')
      .not.toEqual(catalogue);
  });

  it('still prefers a forgotten item to an unmet one it lists earlier', () => {
    // Introduction order only decides between items with no history.
    const catalogue = ['chord:maj', 'chord:min'] as ItemId[];
    const line = lineOver(catalogue, 'listen', 'chord-id');
    const seen = map(line, [['chord:maj' as ItemId, tally({ streak: 1, lastSeenAt: 0 })]]);
    expect(schedule(line, seen, 365 * DAY).map((r) => r.item))
      .toEqual(['chord:min', 'chord:maj']);
  });

  it('proposes only what the settings allow, and reads no other line\'s history', () => {
    // Under ADR 0039 the askable set is the line's identity, so narrowing it
    // starts a new line with no history. Deliberate, and easily mistaken for
    // a bug.
    const wide = lineOver(ITEMS);
    const tallies = map(wide, ITEMS.map((i) => [i, tally({ streak: 4, lastSeenAt: 0 })]));

    const narrow = lineOver(['interval:m2:up'] as ItemId[]);
    const proposed = schedule(narrow, tallies, DAY);

    expect(proposed.map((r) => r.item)).toEqual(['interval:m2:up']);
    expect(proposed[0].tally, 'the narrowed line inherited the wider line\'s history')
      .toBeNull();
    // The control: the history is findable under its own line.
    expect(schedule(wide, tallies, DAY)[0].tally).not.toBeNull();
  });

  it('keeps the two presentations apart', () => {
    // ADR 0010: hearing and reading are different skills, scheduled apart.
    const only = ['interval:M3:up'] as ItemId[];
    const byEar = lineOver(only, 'listen');
    const onPaper = lineOver(only, 'read');
    const heard = map(byEar, [['interval:M3:up' as ItemId, tally({ streak: 5, lastSeenAt: DAY })]]);
    const now = DAY + HOUR;

    expect(dueCount(byEar, heard, now)).toBe(0);
    expect(dueCount(onPaper, heard, now)).toBe(1);
  });
});

describe('counting what is due', () => {
  const ITEMS = ['a', 'b', 'c'] as ItemId[];

  it('counts everything unseen, because unseen is due', () => {
    expect(dueCount(lineOver(ITEMS), new Map(), DAY)).toBe(3);
  });

  it('stops counting an item while it is resting, and resumes when it is not', () => {
    const line = lineOver(['a'] as ItemId[]);
    const rested = map(line, [['a' as ItemId, tally({ streak: 4, lastSeenAt: 0 })]]);
    const interval = INTERVALS_MS[4];
    expect(dueCount(line, rested, interval - 1)).toBe(0);
    expect(dueCount(line, rested, interval)).toBe(1);
  });

  it('finds a tally it was given, which everything above depends on', () => {
    // A map built for another line misses every lookup while most cases here
    // still pass, so this guards the fixtures.
    const line = lineOver(['a'] as ItemId[]);
    const rested = map(line, [['a' as ItemId, tally({ streak: 4, lastSeenAt: 0 })]]);
    expect(schedule(line, rested, 0)[0].tally, 'the map was built under a different line')
      .not.toBeNull();
  });
});

/** The fold the schedule reads, checked for the streak it depends on. */
describe('the streak the schedule reads', () => {
  const attempt = (answeredAt: number, correct: boolean): Attempt => ({
    id: `a${answeredAt}`,
    exerciseType: 'interval-id',
    presentation: 'listen',
    seed: 1,
    settings: {},
    startedAt: answeredAt,
    answeredAt,
    items: ['interval:M3:up'] as ItemId[],
    // The fold skips attempts with no askable set (ADRs 0041, 0042), so
    // omitting it would leave every case asserting over an empty map.
    askable: ['interval:M3:up'] as ItemId[],
    outcomes: [{ item: 'interval:M3:up' as ItemId, correct }],
    correct,
  });

  /** The line those attempts belong to. */
  const line = lineOver(['interval:M3:up'] as ItemId[], 'listen');

  it('counts only the run ending at the most recent attempt', () => {
    const history = [attempt(1, true), attempt(2, true), attempt(3, false), attempt(4, true)];
    const got = tallyItems(history).get(tallyKey(line, 'interval:M3:up' as ItemId))!;
    expect({ seen: got.seen, correct: got.correct, streak: got.streak })
      .toEqual({ seen: 4, correct: 3, streak: 1 });
  });

  it('does not depend on the order the attempts arrive in', () => {
    // The streak depends on order, so `tallyItems` sorts rather than trusting
    // its caller.
    const history = [attempt(1, true), attempt(2, true), attempt(3, false), attempt(4, true)];
    // The shuffle must end on a different answer from the true last one, or
    // the test passes with the sort removed.
    const shuffled = [history[0], history[1], history[3], history[2]];
    const key = tallyKey(line, 'interval:M3:up' as ItemId);
    expect(tallyItems(shuffled).get(key)!.streak).toBe(tallyItems(history).get(key)!.streak);
    expect(tallyItems(history).get(key)!.streak, 'the two orders must differ to discriminate')
      .not.toBe(0);
  });
});

// Reachability kept apart from dueness (ADR 0037): a due item the settings
// exclude must be representable, or it silently never shows.
describe('an item the settings cannot currently ask', () => {
  const NOW = 1_000_000;

  it('is still scheduled, and marked unreachable rather than dropped', () => {
    const rows = schedule(
      lineOver(['a', 'b', 'c'] as ItemId[], 'read'), new Map(), NOW, new Set(['a', 'c'] as ItemId[]),
    );

    expect(rows.map((r) => r.item).sort()).toEqual(['a', 'b', 'c']);
    expect(rows.find((r) => r.item === 'b')?.reachable).toBe(false);
    expect(rows.filter((r) => r.reachable).map((r) => r.item).sort()).toEqual(['a', 'c']);
  });

  it('is due on its own merits, because reachability is not a kind of dueness', () => {
    // If `due` folded in reachability, a due but unaskable item could not be
    // expressed.
    const only = lineOver(['b'] as ItemId[], 'read');
    const seen = new Map([[tallyKey(only, 'b' as ItemId), { seen: 3, correct: 3, lastSeenAt: 0, streak: 1 }]]);
    const [unreachable] = schedule(only, seen, NOW, new Set<ItemId>());

    expect(unreachable.reachable).toBe(false);
    expect(unreachable.tally, 'the history must actually attach').not.toBeNull();
    expect(unreachable.due, 'dueness is about history, not about settings').toBe(true);
  });

  it('treats an absent set as a caller making no claim, not as nothing reachable', () => {
    // Defaulting the other way would mark every existing caller's items
    // unreachable.
    const rows = schedule(lineOver(['a', 'b'] as ItemId[], 'read'), new Map(), NOW);
    expect(rows.every((r) => r.reachable)).toBe(true);
  });
});

// Completion, asserted as relations rather than figures, since the ladder
// is unvalidated tuning.
describe('how far a line has advanced', () => {
  const line = (askable: readonly string[]) => ({
    exercise: 'interval-id', presentation: 'listen' as const, askable,
  } as never as Parameters<typeof completion>[0]);

  const at = (streak: number) => ({
    seen: streak, correct: streak, streak, lastSeenAt: 0,
  } as never as ItemTally);

  const tallies = (line: Parameters<typeof completion>[0], by: Record<string, number>) =>
    new Map(Object.entries(by).map(([item, streak]) =>
      [tallyKey(line, item as never), at(streak)] as const));

  it('is nothing at all for a line that can ask nothing', () => {
    // An empty pool is a fact about the settings, not the learner (ADR 0037).
    expect(completion(line([]), new Map())).toBeNull();
  });

  it('is zero when nothing has been practised, and not null', () => {
    const l = line(['a', 'b']);
    expect(completion(l, new Map())).toBe(0);
  });

  it('rises as items climb the ladder and never passes one', () => {
    const l = line(['a', 'b']);
    const none = completion(l, new Map())!;
    const some = completion(l, tallies(l, { a: 1 }))!;
    const more = completion(l, tallies(l, { a: 3 }))!;
    const full = completion(l, tallies(l, { a: 99, b: 99 }))!;
    expect(some).toBeGreaterThan(none);
    expect(more).toBeGreaterThan(some);
    expect(full).toBe(1);
    // A streak past the top rung is still full.
    expect(completion(l, tallies(l, { a: 999, b: 999 }))).toBe(1);
  });

  // Completion takes no `now`, so a fully practised line reads 1 for ever.
  // ADR 0040's addendum says it should drift back while unpractised; it does
  // not yet. This pins current behaviour so that changing it is deliberate.
  it('reads the same however long ago the line was practised', () => {
    const l = line(['a', 'b']);
    const top = INTERVALS_MS.length - 1;
    const stale = (streak: number, lastSeenAt: number) => new Map(
      ['a', 'b'].map((item) => [
        tallyKey(l, item as never),
        { seen: streak, correct: streak, streak, lastSeenAt } as never as ItemTally,
      ] as const),
    );

    const YEAR = 365 * 24 * 60 * 60 * 1000;
    expect(completion(l, stale(top, Date.now())), 'practised just now').toBe(1);
    expect(completion(l, stale(top, Date.now() - YEAR)), 'practised a year ago').toBe(1);
    // Also at a partial streak, so this is about the clock, not the ceiling.
    expect(completion(l, stale(1, Date.now())))
      .toBe(completion(l, stale(1, Date.now() - YEAR)));
  });

  it('divides by what the line can ask, not by what has been practised', () => {
    // The denominator is the askable set, not the practised items. Narrowing
    // a pool is guarded one level up, by `lineKey`.
    const wide = line(['a', 'b', 'c', 'd', 'e']);
    const practised = tallies(wide, { a: 99 });
    expect(completion(wide, practised)).toBeCloseTo(0.2, 10);
  });

  it('does not count an item practised under another presentation', () => {
    // Different presentations are different lines; completion must not sum
    // across them.
    const heard = line(['a']);
    const read = { ...heard, presentation: 'read' } as typeof heard;
    expect(completion(read, tallies(heard, { a: 99 }))).toBe(0);
  });
});
