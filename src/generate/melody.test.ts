import { describe, expect, it } from 'vitest';
import { generateMelody, type MelodyNote, type MelodySlot } from './melody';
import { generateHarmony, type Harmony } from './harmony';
import { generateRhythm } from './rhythm';
import { baseOf, planMotifs } from './motif';
import { slotsOf } from './passage';
import { ALL_KEYS, type Key } from '../theory/key';
import { spellChord } from '../theory/chord';
import { midiOf } from '../theory/pitch';
import { TICKS_PER_QUARTER, beatLevel, metricWeight, timeSignature } from '../theory/meter';
import { makeRng } from '../theory/rng';

/** The meter the motif planner is exercised in. */
const TS44 = timeSignature('4/4');

// Every note carries the role the generator computed, so these tests check
// that role against its neighbours rather than re-deriving it. A mislabel is
// caught; an odd-sounding line is not, since the weights are a tuning problem.

const METERS = ['4/4', '3/4', '6/8'].map(timeSignature);
const SEEDS = Array.from({ length: 60 }, (_, i) => i * 7919 + 1);
const RANGE = [60, 81] as const;

interface Case {
  harmony: Harmony;
  slots: MelodySlot[];
  notes: MelodyNote[];
  label: string;
}

function caseAt(index: number, key: Key, bars = 4): Case {
  const ts = METERS[index % METERS.length];
  const harmony = generateHarmony(makeRng(index), {
    key, timeSignature: ts, bars, sevenths: index % 3 === 0,
  });
  const rhythm = generateRhythm(makeRng(index + 1), {
    timeSignature: ts, bars, allowRests: true, syncopationsPerBar: index % 2,
  });
  // Through `slotsOf`, not a copy, so the harness cannot drift from the rule
  // about which written events are sounds.
  const slots = slotsOf(rhythm);
  const notes = generateMelody(makeRng(index + 2), { harmony, slots, range: RANGE });
  return { harmony, slots, notes, label: `seed ${index} ${key.tonic.letter} ${ts.id}` };
}

const SWEEP: Case[] = SEEDS.map((_, i) => caseAt(i, ALL_KEYS[i % ALL_KEYS.length]));

const pitchClass = (midi: number) => ((midi % 12) + 12) % 12;
const chordTones = (c: Case, note: MelodyNote) =>
  new Set(spellChord(c.harmony.events[note.chord].chord).map((p) => pitchClass(midiOf(p))));

describe('the sweep itself', () => {
  it('generates something to test', () => {
    // Without this every property below passes on an empty line.
    expect(SWEEP).toHaveLength(SEEDS.length);
    expect(SWEEP.every((c) => c.notes.length > 0)).toBe(true);
    expect(SWEEP.reduce((n, c) => n + c.notes.length, 0)).toBeGreaterThan(600);
  });

  it('produces a note for every attack and no others', () => {
    for (const c of SWEEP) {
      expect(c.notes.map((n) => n.startTick), c.label)
        .toEqual(c.slots.map((s) => s.startTick));
    }
  });

  it('reaches every role it declares, or the checks below are idle', () => {
    // Not all roles are required (some are rare), but more than chord tones,
    // or the non-chord-tone checks are vacuous.
    const roles = new Set(SWEEP.flatMap((c) => c.notes.map((n) => n.role)));
    expect(roles.has('chord-tone')).toBe(true);
    expect([...roles].filter((r) => r !== 'chord-tone').length).toBeGreaterThan(1);
  });
});

describe('every note is accounted for', () => {
  it('is a chord tone exactly when it says it is', () => {
    // Both directions, or calling everything a chord tone would pass.
    for (const c of SWEEP) {
      for (const note of c.notes) {
        const isTone = chordTones(c, note).has(pitchClass(midiOf(note.pitch)));
        expect(note.role === 'chord-tone', `${c.label}: ${note.role} at ${note.startTick}`)
          .toBe(isTone);
      }
    }
  });

  it('steps into and out of a passing note, the same way', () => {
    // The definition, checked against the neighbourhood: a "passing note"
    // that leaps in is the commonest way a naive line goes wrong.
    for (const c of SWEEP) {
      for (const [i, note] of c.notes.entries()) {
        if (note.role !== 'passing') continue;
        const before = midiOf(c.notes[i - 1].pitch);
        const here = midiOf(note.pitch);
        const after = midiOf(c.notes[i + 1].pitch);
        expect(Math.abs(here - before), `${c.label}: passing not stepped into`)
          .toBeLessThanOrEqual(2);
        expect(Math.abs(after - here), `${c.label}: passing not stepped out of`)
          .toBeLessThanOrEqual(2);
        expect(Math.sign(here - before), `${c.label}: passing changes direction`)
          .toBe(Math.sign(after - here));
      }
    }
  });

  it('returns a neighbour note to where it came from', () => {
    for (const c of SWEEP) {
      for (const [i, note] of c.notes.entries()) {
        if (note.role !== 'neighbour') continue;
        const before = midiOf(c.notes[i - 1].pitch);
        const here = midiOf(note.pitch);
        expect(midiOf(c.notes[i + 1].pitch), `${c.label}: neighbour does not return`)
          .toBe(before);
        expect(Math.abs(here - before)).toBeLessThanOrEqual(2);
      }
    }
  });

  it('prepares a suspension and resolves it down by step', () => {
    // The one dissonance licensed on a strong beat: held from the chord
    // before, falling by step into the one it is over.
    for (const c of SWEEP) {
      for (const [i, note] of c.notes.entries()) {
        if (note.role !== 'suspension') continue;
        const before = c.notes[i - 1];
        const after = midiOf(c.notes[i + 1].pitch);
        const here = midiOf(note.pitch);
        expect(midiOf(before.pitch), `${c.label}: suspension not prepared`).toBe(here);
        expect(before.chord, `${c.label}: suspension inside one chord`).not.toBe(note.chord);
        expect(here - after, `${c.label}: suspension does not resolve down by step`)
          .toBeGreaterThan(0);
        expect(here - after).toBeLessThanOrEqual(2);
      }
    }
  });

  it('leaps into an appoggiatura and steps out the other way', () => {
    for (const c of SWEEP) {
      for (const [i, note] of c.notes.entries()) {
        if (note.role !== 'appoggiatura' || i === 0 || i === c.notes.length - 1) continue;
        const before = midiOf(c.notes[i - 1].pitch);
        const here = midiOf(note.pitch);
        const after = midiOf(c.notes[i + 1].pitch);
        expect(Math.abs(here - before), `${c.label}: appoggiatura not leapt into`)
          .toBeGreaterThan(2);
        expect(Math.sign(after - here), `${c.label}: appoggiatura does not resolve back`)
          .toBe(-Math.sign(here - before));
      }
    }
  });
});

describe('what the line does as a line', () => {
  it('puts a chord tone on every strong beat, or a prepared suspension', () => {
    // What makes a line imply its harmony. The only exception is a
    // suspension, which the previous chord prepared.
    for (const c of SWEEP) {
      const ts = c.harmony.timeSignature;
      for (const note of c.notes) {
        const weight = metricWeight(ts, note.startTick % ts.barTicks);
        if (weight < beatLevel(ts)) continue;
        expect(
          note.role === 'chord-tone' || note.role === 'suspension',
          `${c.label}: ${note.role} on a strong beat at ${note.startTick}`,
        ).toBe(true);
      }
    }
  });

  it('stays inside the range it was given', () => {
    for (const c of SWEEP) {
      for (const note of c.notes) {
        expect(midiOf(note.pitch), c.label).toBeGreaterThanOrEqual(RANGE[0]);
        expect(midiOf(note.pitch), c.label).toBeLessThanOrEqual(RANGE[1]);
      }
    }
  });

  it('never leaps further than an octave', () => {
    for (const c of SWEEP) {
      for (let i = 1; i < c.notes.length; i += 1) {
        const leap = Math.abs(midiOf(c.notes[i].pitch) - midiOf(c.notes[i - 1].pitch));
        expect(leap, `${c.label}: leap of ${leap} at note ${i}`).toBeLessThanOrEqual(12);
      }
    }
  });

  it('mostly moves by step, which is what makes it a line and not a list', () => {
    // A loose proportion across the sweep, not a rule: one angular line is allowed.
    const intervals = SWEEP.flatMap((c) => c.notes.slice(1).map(
      (n, i) => Math.abs(midiOf(n.pitch) - midiOf(c.notes[i].pitch)),
    ));
    const steps = intervals.filter((i) => i > 0 && i <= 2).length;
    expect(steps / intervals.length).toBeGreaterThan(0.4);
  });

  it('does not trade two notes back and forth for a phrase', () => {
    // Blandness: two chord tones alternating for a phrase satisfies every
    // hard constraint and the `repeat` penalty. A loose proportion, since
    // A–B–A is a good neighbour figure once.
    const occurrences = SWEEP.flatMap((c) => {
      const midis = c.notes.map((n) => midiOf(n.pitch));
      return midis.slice(2).map((_, i) => midis[i + 2] === midis[i]);
    });
    const rate = occurrences.filter(Boolean).length / occurrences.length;
    expect(rate, `${(rate * 100).toFixed(1)}% of notes return to the one before last`)
      .toBeLessThan(0.15);
  });

  it('has one high point, not a plateau at the top', () => {
    // A proportion of phrases, since a short line over static harmony may
    // legitimately touch its ceiling twice.
    const singlePeaked = SWEEP.filter((c) => {
      const midis = c.notes.map((n) => midiOf(n.pitch));
      const top = Math.max(...midis);
      return midis.filter((m) => m === top).length === 1;
    });
    expect(singlePeaked.length / SWEEP.length).toBeGreaterThan(0.5);
  });
});

describe('determinism', () => {
  it('reproduces exactly from a seed', () => {
    // ADR 0005: an exercise reported by its seed has to come back.
    for (const i of [0, 7, 23]) {
      const a = caseAt(i, ALL_KEYS[i % ALL_KEYS.length]).notes;
      const b = caseAt(i, ALL_KEYS[i % ALL_KEYS.length]).notes;
      expect(a).toEqual(b);
    }
  });

  it('does not ignore the seed', () => {
    // A constant generator would pass the case above.
    const lines = new Set(SWEEP.map((c) => c.notes.map((n) => midiOf(n.pitch)).join(',')));
    expect(lines.size / SWEEP.length).toBeGreaterThan(0.9);
  });
});

describe('the awkward inputs', () => {
  it('returns nothing for no slots rather than throwing', () => {
    const harmony = generateHarmony(makeRng(1), {
      key: ALL_KEYS[0], timeSignature: timeSignature('4/4'), bars: 2,
    });
    expect(generateMelody(makeRng(1), { harmony, slots: [], range: RANGE })).toEqual([]);
  });

  it('refuses a range with no scale notes in it, saying so', () => {
    const harmony = generateHarmony(makeRng(1), {
      key: ALL_KEYS[0], timeSignature: timeSignature('4/4'), bars: 2,
    });
    const slots = [{ startTick: 0, durationTicks: TICKS_PER_QUARTER }];
    expect(() => generateMelody(makeRng(1), { harmony, slots, range: [60, 60] }))
      .toThrow(/scale notes/);
  });

  it('fills a line over a range only a few notes wide', () => {
    // Where the search has least room and relaxation is most likely.
    const harmony = generateHarmony(makeRng(3), {
      key: ALL_KEYS[0], timeSignature: timeSignature('4/4'), bars: 2,
    });
    const slots = Array.from({ length: 8 }, (_, i) => ({
      startTick: i * TICKS_PER_QUARTER, durationTicks: TICKS_PER_QUARTER,
    }));
    const notes = generateMelody(makeRng(3), { harmony, slots, range: [60, 67] });
    expect(notes).toHaveLength(8);
    for (const note of notes) {
      expect(midiOf(note.pitch)).toBeGreaterThanOrEqual(60);
      expect(midiOf(note.pitch)).toBeLessThanOrEqual(67);
    }
  });
});

/**
 * A bar that restates a motif agrees with its original more than an
 * unrelated bar does. Asserted as a relation with a margin well under what
 * was measured, so it fails when the relation breaks, not when the
 * `offShape` weight is retuned.
 */
describe('restating a motif', () => {
  /** Interval agreement between every pair of bars, split by whether they restate. */
  function agreementPairs(seed: number, key: Key, bars: number) {
    const plan = planMotifs(makeRng(seed), { timeSignature: TS44, bars });
    const harmony = generateHarmony(makeRng(seed), { key, timeSignature: TS44, bars });

    const slots = slotsOf(plan.bars);
    // Which bar each slot fell in, read back from its start so the slot rule
    // is not repeated here.
    const barOf = slots.map((slot) => plan.bars
      .findIndex((bar) => slot.startTick >= bar.startTick
        && slot.startTick < bar.startTick + bar.ticks));

    const notes = generateMelody(makeRng(seed), {
      harmony, slots, range: [60, 84], shape: plan.shape,
    });
    // Within a bar only: the step across a barline belongs to neither bar's idea.
    const perBar: number[][] = plan.bars.map(() => []);
    for (let i = 1; i < notes.length; i += 1) {
      if (barOf[i] !== barOf[i - 1]) continue;
      perBar[barOf[i]].push(midiOf(notes[i].pitch) - midiOf(notes[i - 1].pitch));
    }

    const form = plan.form.map(baseOf);
    const out: Array<{ restates: boolean; agreement: number }> = [];
    for (let i = 0; i < form.length; i += 1) {
      for (let j = i + 1; j < form.length; j += 1) {
        const length = Math.min(perBar[i].length, perBar[j].length);
        if (length === 0) continue;
        let same = 0;
        for (let k = 0; k < length; k += 1) if (perBar[i][k] === perBar[j][k]) same += 1;
        out.push({ restates: form[i] === form[j], agreement: same / length });
      }
    }
    return out;
  }

  const sample = (() => {
    const restated: number[] = [];
    const unrelated: number[] = [];
    for (let seed = 0; seed < 120; seed += 1) {
      const key = ALL_KEYS[seed % ALL_KEYS.length];
      for (const pair of agreementPairs(seed, key, seed % 2 === 0 ? 4 : 8)) {
        (pair.restates ? restated : unrelated).push(pair.agreement);
      }
    }
    const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
    return { restated, unrelated, mean };
  })();

  it('compares enough bars of both kinds for the margin to mean anything', () => {
    expect(sample.restated.length).toBeGreaterThan(100);
    expect(sample.unrelated.length).toBeGreaterThan(100);
  });

  it('agrees with its original more than an unrelated bar does', () => {
    const margin = sample.mean(sample.restated) - sample.mean(sample.unrelated);
    expect(margin, `restated ${(100 * sample.mean(sample.restated)).toFixed(0)}% against `
      + `unrelated ${(100 * sample.mean(sample.unrelated)).toFixed(0)}%`).toBeGreaterThan(0.08);
  });

});
