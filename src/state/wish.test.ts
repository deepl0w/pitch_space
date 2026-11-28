import { describe, expect, it } from 'vitest';
import { nextWish } from './wish';
import { INTERVALS_MS, schedule } from './schedule';
import { tallyKey, type ItemTally, type TallyKey } from './progressStore';
import type { ProgressLine } from './line';
import type { ItemId } from '../exercises/types';

const NOW = 1_000_000_000_000;
const line: ProgressLine = {
  exercise: 'interval-id',
  askable: ['interval:m2:up', 'interval:M2:up', 'interval:m3:up'] as ItemId[],
  presentation: 'listen',
};

/** Seen and resting: right four times running, last asked just now. */
const resting: ItemTally = { seen: 4, correct: 4, lastSeenAt: NOW, streak: 4 };
/** Seen and wrong last time, which the ladder makes due at once. */
const missed: ItemTally = { seen: 1, correct: 0, lastSeenAt: NOW - 1000, streak: 0 };

const tallies = (entries: [string, ItemTally][]): Map<TallyKey, ItemTally> =>
  new Map(entries.map(([item, t]) => [tallyKey(line, item as ItemId), t]));

describe('which item the next question aims at', () => {
  it('starts a new learner at the top of the catalogue, not anywhere', () => {
    expect(nextWish(line, new Map(), NOW)).toBe('interval:m2:up');
  });

  it('meets what has never been asked before reviewing what has', () => {
    const history = tallies([['interval:m2:up', missed]]);
    expect(nextWish(line, history, NOW)).toBe('interval:M2:up');
  });

  it('comes back to a miss, but not as the very next question while anything else is due', () => {
    const history = tallies([
      ['interval:m2:up', missed],
      ['interval:M2:up', { ...missed, lastSeenAt: NOW - 500 }],
      ['interval:m3:up', resting],
    ]);
    const first = nextWish(line, history, NOW);
    expect(first).toBeDefined();
    const second = nextWish(line, history, NOW, first);
    expect(second).toBeDefined();
    expect(second, 'the same item twice running, with another one due').not.toBe(first);
  });

  it('asks the miss again when it is the only thing due', () => {
    const history = tallies([
      ['interval:m2:up', missed],
      ['interval:M2:up', resting],
      ['interval:m3:up', resting],
    ]);
    expect(nextWish(line, history, NOW, 'interval:m2:up' as ItemId)).toBe('interval:m2:up');
  });

  it('aims at nothing when nothing is due, leaving the draw its own', () => {
    const history = tallies(line.askable.map((item) => [item, resting]));
    expect(nextWish(line, history, NOW)).toBeUndefined();
    // Once the shortest rest at that rung runs out, it aims again.
    expect(nextWish(line, history, NOW + INTERVALS_MS[4])).toBeDefined();
  });

  it('never aims outside what the settings can ask', () => {
    // History for an item the pool no longer holds is a different line's.
    const narrowed: ProgressLine = { ...line, askable: ['interval:m3:up'] as ItemId[] };
    const history = new Map([[tallyKey(narrowed, 'interval:m3:up' as ItemId), resting]]);
    expect(nextWish(narrowed, history, NOW)).toBeUndefined();
    expect(nextWish(narrowed, new Map(), NOW)).toBe('interval:m3:up');
  });

  it('works through every miss in turn, not the first two in the catalogue', () => {
      // A miss is infinitely overdue, and tied infinities fell to catalogue
      // order. Asked over a whole rotation: each miss once before any twice.
    const wide: ProgressLine = {
      ...line,
      askable: ['interval:m2:up', 'interval:M2:up', 'interval:m3:up', 'interval:M3:up', 'interval:P4:up'] as ItemId[],
    };
    const seen = new Map<string, number>(wide.askable.map((item, i) => [item, NOW - 10_000 + i]));
    const asked: (ItemId | undefined)[] = [];
    let now = NOW;
    let previous: ItemId | undefined;
    for (let round = 0; round < wide.askable.length; round += 1) {
      const history = new Map([...seen].map(([item, at]) => [
        tallyKey(wide, item as ItemId), { ...missed, lastSeenAt: at },
      ]));
      const next = nextWish(wide, history, now, previous);
      asked.push(next);
      now += 1000;
      seen.set(next!, now);
      previous = next;
    }
    expect(new Set(asked).size, `asked ${asked.join(', ')}`).toBe(wide.askable.length);
  });
});

// The queue as an order, over generated histories. A comparator returning
// `NaN` on `Infinity − Infinity` is invisible at the boundary except in the
// sequence it produces: an inconsistent order cannot rotate through a pool.
describe('the queue over histories nobody chose', () => {
  /** A small deterministic generator, so any failure reproduces exactly. */
  function rng(seed: number): () => number {
    let s = (seed * 2654435761) >>> 0;
    return () => {
      s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
      return s / 2 ** 32;
    };
  }

  const poolOf = (n: number): ProgressLine => ({
    exercise: 'interval-id',
    askable: Array.from({ length: n }, (_, i) => `interval:p${i}:up` as ItemId),
    presentation: 'listen',
  });

  /**
   * Practise the queue as a session does: ask, record the miss, move the clock.
   * Recording matters, or any comparator ping-pongs and this passes against the defect.
   */
  function askedOver(line: ProgressLine, start: Map<TallyKey, ItemTally>, rounds: number) {
    const history = new Map(start);
    const asked: { item: ItemId; dueNow: number }[] = [];
    let now = NOW;
    let previous: ItemId | undefined;

    for (let i = 0; i < rounds; i += 1) {
      // How much choice the schedule had, which decides whether a repeat was justified.
      const dueNow = schedule(line, history, now).filter((row) => row.due).length;
      const wish = nextWish(line, history, now, previous);
      if (wish === undefined) break;
      asked.push({ item: wish, dueNow });
      history.set(tallyKey(line, wish), { seen: 2, correct: 0, lastSeenAt: now, streak: 0 });
      previous = wish;
      now += 60_000;
    }
    return asked;
  }

  it('works through every miss, over every pool size a line can have', () => {
    for (const size of [2, 3, 5, 8, 11, 20]) {
      const line = poolOf(size);
      const everythingMissed = new Map<TallyKey, ItemTally>(line.askable.map((item) => [
        tallyKey(line, item), { seen: 1, correct: 0, lastSeenAt: NOW - 1000, streak: 0 },
      ]));

      // Three times round is room enough.
      const asked = askedOver(line, everythingMissed, size * 3).map((step) => step.item);
      const reached = new Set(asked).size;
      expect(reached, `a pool of ${size} never got past ${reached} of them`).toBe(size);
    }
  });

  /**
   * One generated history: a pool and a tally for most of its items.
   * Weighted towards misses, since only several streak-0 tallies can tie (ADR 0037).
   */
  function generated(seed: number) {
    const next = rng(seed);
    const line = poolOf(2 + Math.floor(next() * 10));
    const history = new Map<TallyKey, ItemTally>();
    for (const item of line.askable) {
      if (next() < 0.2) continue; // never asked
      const streak = next() < 0.45 ? 0 : 1 + Math.floor(next() * 4);
      history.set(tallyKey(line, item), {
        seen: streak + 1,
        correct: streak,
        lastSeenAt: NOW - Math.floor(next() * INTERVALS_MS[INTERVALS_MS.length - 1] * 2),
        streak,
      });
    }
    return { line, history };
  }

  const missesIn = (history: Map<TallyKey, ItemTally>) =>
    [...history.values()].filter((t) => t.streak === 0).length;

  const SEEDS = Array.from({ length: 40 }, (_, i) => i + 1);

  it('generates the shape that can actually fail', () => {
    // A pool with at most one miss cannot tie, so the corpus must have plenty.
    const withTwo = SEEDS.filter((seed) => missesIn(generated(seed).history) >= 2).length;
    expect(withTwo, 'almost no generated history has two items missed at once')
      .toBeGreaterThan(SEEDS.length / 2);
  });

  it('never asks the same item twice running while another is due', () => {
    for (const seed of SEEDS) {
      const { line, history } = generated(seed);

      const asked = askedOver(line, history, 12);
      // A repeat is allowed only where nothing else was due, counted at that
      // moment rather than from pool size, since each recorded miss is due again at once.
      const unjustified = asked.filter((step, i) =>
        i > 0 && step.item === asked[i - 1].item && step.dueNow > 1);

      expect(unjustified, `seed ${seed}: ${JSON.stringify(asked.map((a) => a.item))}`)
        .toEqual([]);
    }
  });
});
