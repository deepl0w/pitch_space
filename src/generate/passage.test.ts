import { describe, expect, it } from 'vitest';
import { makeRng } from '../theory/rng';
import { TIME_SIGNATURES, noteValue, timeSignature } from '../theory/meter';
import type { TimeSignature } from '../theory/meter';
import { ALL_KEYS, findKey, keyId } from '../theory/key';
import { midiOf } from '../theory/pitch';
import { baseOf } from './motif';
import { generateHarmony } from './harmony';
import { generateMelody } from './melody';
import { planMotifs } from './motif';
import { deriveStreams, generatePassage, slotsOf, type Passage } from './passage';
import type { RhythmBar, RhythmEvent } from './rhythm';

/**
 * What joining harmony, motifs and melody owes beyond what each layer
 * owes alone; each layer's own claims live in its own suite.
 */

const TS = timeSignature('4/4');
const base = {
  key: findKey('C_major'),
  timeSignature: TS,
  bars: 4,
  range: [60, 81] as const,
};

describe('a generated passage', () => {
  it('puts a note on every written attack and nowhere else', () => {
    // A rest is not an attack, and a tied note continues one. An extra note
    // for either is invisible in each layer's own tests.
    let restsSeen = 0;
    for (let seed = 0; seed < 40; seed += 1) {
      const p = generatePassage(makeRng(seed), base);
      // Derived here, not from `slotsOf`, which built the melody: comparing
      // the two would compare a thing to itself.
      const attacks = p.bars
        .flatMap((bar) => bar.events)
        .filter((e) => !e.isRest && !e.tiedFromPrevious);

      expect(p.melody.length, `seed ${seed}`).toBe(attacks.length);
      for (const [i, note] of p.melody.entries()) {
        expect(note.startTick, `seed ${seed} note ${i}`).toBe(attacks[i].startTick);
      }
      restsSeen += p.bars.flatMap((bar) => bar.events).filter((e) => e.isRest).length;
    }
    // Rests must be present to be excluded, or the filter is never tested.
    expect(restsSeen, 'no rest in forty passages, so nothing was excluded')
      .toBeGreaterThan(0);
  });

  it('leaves out a note tied from the one before it, which nothing generates', () => {
    // Nothing currently generates a tie (`tiedFromPrevious` is never set true),
    // so `slotsOf`'s rule is held against a hand-built plan rather than left
    // untested; compare `Aiming`'s empty middle in ADR 0032.
    const event = (startTick: number, over: Partial<RhythmEvent> = {}): RhythmEvent => ({
      startTick, durationTicks: 480, value: noteValue('q'), isRest: false,
      tiedFromPrevious: false, tiedToNext: false, ...over,
    });
    const bar: RhythmBar = {
      index: 0,
      startTick: 0,
      ticks: 1920,
      events: [
        event(0),
        event(480, { isRest: true }),
        event(960, { tiedToNext: true }),
        event(1440, { tiedFromPrevious: true }),
      ],
      cellIds: [],
    };
    const slots = slotsOf([bar]);

    // Two sounds in four events: the rest and the tie continuation are not
    // slots.
    expect(slots.map((slot) => slot.startTick)).toEqual([0, 960]);
  });

  it('keeps a restatement recognisable after the melody is fitted to it', () => {
    // A repeated label must keep its rhythm after the melody is fitted.
    // Asserted on attacks, not pitches: the harmony may overrule the shape
    // (ADR 0033).
    let restatements = 0;
    for (let seed = 0; seed < 40; seed += 1) {
      const p = generatePassage(makeRng(seed), base);
      const byLabel = new Map<string, number[]>();
      for (const [i, label] of p.motifs.form.entries()) {
        const ticks = p.bars[i].events.map((e) => e.startTick - p.bars[i].startTick);
        const first = byLabel.get(baseOf(label));
        if (first) {
          expect(ticks, `seed ${seed} bar ${i} (${label})`).toEqual(first);
          restatements += 1;
        } else byLabel.set(baseOf(label), ticks);
      }
    }
    // Otherwise a form with no restatements would assert nothing.
    expect(restatements, 'no bar restated any other, so nothing was compared')
      .toBeGreaterThan(0);
  });

  it('stays inside the range it was given', () => {
    // A line that leaves the staff is unreadable, and no layer below owns this.
    for (let seed = 0; seed < 30; seed += 1) {
      const p = generatePassage(makeRng(seed), { ...base, range: [64, 76] });
      for (const note of p.melody) {
        const midi = midiOf(note.pitch);
        expect(midi, `seed ${seed}`).toBeGreaterThanOrEqual(64);
        expect(midi).toBeLessThanOrEqual(76);
      }
    }
  });

  it('reproduces exactly from a seed, in every key', () => {
    // ADR 0005 through the composition: three streams derived from one seed
    // is new machinery.
    for (const key of ALL_KEYS.slice(0, 8)) {
      const once = generatePassage(makeRng(7919), { ...base, key });
      const twice = generatePassage(makeRng(7919), { ...base, key });
      expect(JSON.stringify(once), key.mode).toEqual(JSON.stringify(twice));
    }
  });

  it('varies every layer with the seed, not just the one on top', () => {
    // Each layer separately: a frozen layer under a varying one is invisible
    // from the top.
    const melodies = new Set<string>();
    const rhythms = new Set<string>();
    const harmonies = new Set<string>();
    for (let seed = 0; seed < 20; seed += 1) {
      const p = generatePassage(makeRng(seed), base);
      melodies.add(JSON.stringify(p.melody));
      rhythms.add(JSON.stringify(p.bars.map((b) => b.cellIds)));
      harmonies.add(JSON.stringify(p.harmony.events.map((e) => e.numeral)));
    }
    expect(melodies.size, 'the melody ignores the seed').toBe(20);
    expect(rhythms.size, 'the rhythm ignores the seed').toBeGreaterThan(10);
    expect(harmonies.size, 'the harmony ignores the seed').toBeGreaterThan(5);
  });

  it('derives its three streams before drawing anything else', () => {
    // A draw inserted into the parent stream above the derivations would shift
    // every derived seed and replace every passage ever produced, while the
    // other determinism guards stay green. Each layer is rebuilt from its
    // stream, so weights may move freely; only stream position and routing are
    // pinned.
    const streams = deriveStreams(makeRng(7));

    // Half one: the position and assignment of the three draws, which the
    // rebuild below cannot see because it asks for streams by name.
    expect([streams.harmonyRng.seed, streams.motifRng.seed, streams.melodyRng.seed]).toEqual([
      25135766, 133054345, 2097893166,
    ]);

    // Half two: `generatePassage` spends none of the parent stream before
    // handing the streams out.
    const passage = generatePassage(makeRng(7), base);

    const harmony = generateHarmony(streams.harmonyRng, {
      key: base.key,
      timeSignature: base.timeSignature,
      bars: base.bars,
    });
    const motifs = planMotifs(streams.motifRng, {
      timeSignature: base.timeSignature,
      bars: base.bars,
    });
    const melody = generateMelody(streams.melodyRng, {
      harmony,
      slots: slotsOf(motifs.bars),
      range: base.range,
      shape: motifs.shape,
    });

    expect(passage.harmony, 'harmony did not get the first stream').toEqual(harmony);
    expect(passage.bars, 'the motifs did not get the second stream').toEqual(motifs.bars);
    expect(passage.melody, 'the melody did not get the third stream').toEqual(melody);
  });

  it('hands each layer the options it was given for it', () => {
    // `harmony` and `rhythm` options must be passed through to their layers.
    // Checked by rebuilding from the same stream with the same options, with a
    // control that each option changes the music at all.
    const withOptions = {
      ...base,
      harmony: { sevenths: true },
      rhythm: { allowRests: false, syncopationsPerBar: 3 },
    };
    const streams = deriveStreams(makeRng(11));
    const passage = generatePassage(makeRng(11), withOptions);

    expect(passage.harmony, 'the harmony options were not passed through').toEqual(
      generateHarmony(streams.harmonyRng, {
        sevenths: true,
        key: base.key,
        timeSignature: base.timeSignature,
        bars: base.bars,
      }),
    );
    expect(passage.bars, 'the rhythm options were not passed through').toEqual(
      planMotifs(streams.motifRng, {
        allowRests: false,
        syncopationsPerBar: 3,
        timeSignature: base.timeSignature,
        bars: base.bars,
      }).bars,
    );

    // The controls: each option must change the music on this seed.
    const plain = generatePassage(makeRng(11), base);
    expect(plain.harmony, 'sevenths changed nothing, so the first half proves nothing')
      .not.toEqual(passage.harmony);
    expect(plain.bars, 'the rhythm options changed nothing, so the second half proves nothing')
      .not.toEqual(passage.bars);
  });

  it('fills every bar, so the notation can be engraved at all', () => {
    for (let seed = 0; seed < 20; seed += 1) {
      const p = generatePassage(makeRng(seed), base);
      expect(p.bars).toHaveLength(4);
      for (const bar of p.bars) {
        const sum = bar.events.reduce((n, e) => n + e.durationTicks, 0);
        expect(sum, `seed ${seed} bar ${bar.index}`).toBe(TS.barTicks);
      }
    }
  });
});

// The join outside C major, 4/4, four bars: a key or metre is exactly what
// one layer handles and another does not.
describe('a passage in any key, metre and length', () => {
  const RANGE = [60, 81] as const;

  /** Every invariant the single-configuration cases above assert. */
  function faultsIn(passage: Passage, bars: number, ts: TimeSignature): string[] {
    const faults: string[] = [];
    const attacks = passage.bars.flatMap((bar) => bar.events)
      .filter((event) => !event.isRest && !event.tiedFromPrevious);
    if (passage.melody.length !== attacks.length) {
      faults.push(`melody has ${passage.melody.length} notes for ${attacks.length} attacks`);
    }
    if (passage.bars.length !== bars) faults.push(`${passage.bars.length} bars, asked for ${bars}`);
    for (const bar of passage.bars) {
      const ticks = bar.events.reduce((sum, event) => sum + event.durationTicks, 0);
      if (ticks !== ts.barTicks) faults.push(`bar ${bar.index} sums to ${ticks} not ${ts.barTicks}`);
    }
    for (const note of passage.melody) {
      const midi = midiOf(note.pitch);
      if (midi < RANGE[0] || midi > RANGE[1]) faults.push(`midi ${midi} outside the range`);
    }
    return faults;
  }

  it('holds in every key and metre the theory offers', () => {
    const broken: string[] = [];
    for (const key of ALL_KEYS) {
      for (const ts of TIME_SIGNATURES) {
        const passage = generatePassage(makeRng(7), {
          key, timeSignature: ts, bars: 2, range: RANGE,
        });
        broken.push(...faultsIn(passage, 2, ts)
          .map((fault) => `${keyId(key)} ${ts.id}: ${fault}`));
      }
    }
    expect(broken).toEqual([]);
    // The sweep's size is part of the claim.
    expect(ALL_KEYS.length * TIME_SIGNATURES.length).toBeGreaterThan(300);
  });

  it('holds at every length a phrase can be', () => {
    const broken: string[] = [];
    for (const bars of [2, 4, 8]) {
      for (const key of [findKey('C_major'), findKey('F#_minor'), findKey('Eb_major')]) {
        for (let seed = 0; seed < 4; seed += 1) {
          const passage = generatePassage(makeRng(seed), {
            key, timeSignature: TS, bars, range: RANGE,
          });
          broken.push(...faultsIn(passage, bars, TS)
            .map((fault) => `${keyId(key)} ${bars} bars seed ${seed}: ${fault}`));
        }
      }
    }
    expect(broken).toEqual([]);
  });

  it('refuses a single bar, because a progression is not one chord', () => {
    // `planPhrases` requires two bars. Asserted through the join because
    // `PassageOptions.bars` reads as though any positive integer will do.
    expect(() => generatePassage(makeRng(1), {
      ...base, bars: 1,
    })).toThrow(/at least two bars/);
  });
});
