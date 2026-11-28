import { describe, expect, it } from 'vitest';
import { makeRng } from '../theory/rng';
import { timeSignature } from '../theory/meter';
import { baseOf, formFor, planMotifs } from './motif';
import { CELLS } from './cells';

// What a motif plan owes: bars repeat. Legality is `rhythm.test.ts`'s; the
// contour steps and form table are tuning, so only "a restatement restates"
// is asserted.

const TS = timeSignature('4/4');
const base = { timeSignature: TS, bars: 4 } as const;

const onsetsOf = (bar: { events: readonly { isRest: boolean; tiedFromPrevious: boolean }[] }) =>
  bar.events.filter((e) => !e.isRest && !e.tiedFromPrevious).length;

describe('a motif plan', () => {
  it('restates: a repeated label is the same rhythm, bar for bar', () => {
    // `A` and `A'` differ in shape, not rhythm, so bars sharing a base label
    // must have identical cells.
    for (let seed = 0; seed < 40; seed += 1) {
      const plan = planMotifs(makeRng(seed), base);
      const byLabel = new Map<string, string[]>();
      for (const [i, label] of plan.form.entries()) {
        const want = byLabel.get(baseOf(label));
        const got = [...plan.bars[i].cellIds];
        if (want) expect(got, `seed ${seed}, bar ${i} (${label})`).toEqual(want);
        else byLabel.set(baseOf(label), got);
      }
    }
  });

  it('is not four independent bars, which is what it is here to avoid', () => {
    // Independent bars would sometimes coincide, so assert repetition over many
    // seeds rather than one match.
    let identical = 0;
    for (let seed = 0; seed < 60; seed += 1) {
      const plan = planMotifs(makeRng(seed), base);
      if (plan.bars[0].cellIds.join() === plan.bars[1].cellIds.join()) identical += 1;
    }
    expect(identical, 'bar 2 should restate bar 1 every time').toBe(60);
  });

  it('departs as well as repeats, or the form is one idea said four times', () => {
    // `B` must actually differ, or the plan is a loop rather than a phrase.
    // Over seeds, because two independent rhythms can coincide.
    let departed = 0;
    for (let seed = 0; seed < 60; seed += 1) {
      const plan = planMotifs(makeRng(seed), base);
      const a = plan.bars[0].cellIds.join();
      const b = plan.bars[2].cellIds.join();
      if (a !== b) departed += 1;
    }
    expect(departed, 'B never differed from A over sixty seeds').toBeGreaterThan(40);
  });

  it('gives every onset a place in the shape, and only the onsets', () => {
    // A length disagreement is an off-by-one in every bar after the first.
    for (let seed = 0; seed < 30; seed += 1) {
      const plan = planMotifs(makeRng(seed), { ...base, bars: 8 });
      const onsets = plan.bars.reduce((n, bar) => n + onsetsOf(bar), 0);
      expect(plan.shape, `seed ${seed}`).toHaveLength(onsets);
    }
  });

  it('places its bars end to end, each filling the meter', () => {
    for (let seed = 0; seed < 30; seed += 1) {
      const plan = planMotifs(makeRng(seed), base);
      for (const [i, bar] of plan.bars.entries()) {
        expect(bar.index, `seed ${seed}`).toBe(i);
        expect(bar.startTick).toBe(i * TS.barTicks);
        const sum = bar.events.reduce((n, e) => n + e.durationTicks, 0);
        expect(sum, `seed ${seed} bar ${i}`).toBe(TS.barTicks);
      }
    }
  });

  it('builds only from figures the rhythm generator would place', () => {
    // An unknown cell id would leave a bar unfilled; `barFromCells` throws, and
    // this is the positive half.
    const known = new Set(CELLS.map((c) => c.id));
    for (let seed = 0; seed < 20; seed += 1) {
      for (const bar of planMotifs(makeRng(seed), base).bars) {
        for (const id of bar.cellIds) expect(known, `seed ${seed}`).toContain(id);
      }
    }
  });

  it('reproduces exactly from a seed, like everything else in generate/', () => {
    // ADR 0005. The tiling re-lays each bar rather than cloning it, which is
    // where a module-level tuplet counter can creep in.
    for (const seed of [1, 7919, 104729]) {
      const a = planMotifs(makeRng(seed), { ...base, bars: 8, allowTuplets: true });
      const b = planMotifs(makeRng(seed), { ...base, bars: 8, allowTuplets: true });
      expect(JSON.stringify(a)).toEqual(JSON.stringify(b));
    }
  });

  it('answers a bar count it has no form for, rather than refusing', () => {
    // An unlisted bar count should cost the shape, not the exercise.
    expect(formFor(5)).toHaveLength(5);
    expect(() => planMotifs(makeRng(3), { ...base, bars: 5 })).not.toThrow();
  });
});
