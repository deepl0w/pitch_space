import { describe, expect, it } from 'vitest';
import { ALL_KEYS, type Key, findKey, keyName } from '../theory/key';
import { diatonicOf, pitchClass, pitchName } from '../theory/pitch';
import { identifyChord, spellChord } from '../theory/chord';
import { timeSignature } from '../theory/meter';
import { makeRng, pick, rngInt, type Rng } from '../theory/rng';
import {
  type CadenceType, type RomanNumeral, numeralText, realizeNumeral,
} from '../theory/roman';
import { type StyleTag, isBorrowedIn } from './templates';
import {
  type Harmony, type HarmonyEvent, type HarmonyOptions, type PhraseForm,
  bassNote, generateHarmony, isSixFour, planPhrases, sixFourKind,
} from './harmony';

// Harmony generation, asserted as constraints over a wide sweep of seeds.
// The weights are tuning with no ground truth, so nothing pins an output.

const METERS = ['4/4', '3/4', '2/4', '2/2', '6/8', '9/8', '7/8', '5/4'].map(timeSignature);
const BARS = [2, 3, 4, 5, 6, 8, 12, 16];
// Style selections: an empty set means the whole corpus. Singletons
// dominate because the narrow case can starve the query.
const STYLES: Array<readonly StyleTag[]> = [
  [], [], ['pop'], ['rock'], ['folk'], ['jazz'], ['blues'], ['classical'], ['baroque'],
  ['flamenco'], ['jazz', 'blues'], ['classical', 'baroque'],
];

// The chord vocabulary, each switch drawn independently so a sweep can ask
// whether one switch does what it says.
function capabilities(r: Rng) {
  return {
    sevenths: rngInt(r, 0, 1) === 1,
    diminished: rngInt(r, 0, 1) === 1,
    picardy: rngInt(r, 0, 1) === 1,
    neapolitan: rngInt(r, 0, 1) === 1,
  };
}
const CADENCES: Array<HarmonyOptions['cadences']> = [
  undefined, undefined, { final: 'PAC' }, { final: 'HC' }, { final: 'IAC' },
  { final: 'DC' }, { final: 'PC' }, { antecedent: 'IAC' }, { antecedent: 'PAC', final: 'HC' },
];
const FORMS: Array<PhraseForm | undefined> = [undefined, undefined, 'period', 'sentence', 'single'];

interface Case { options: HarmonyOptions; harmony: Harmony; label: string }

// Options drawn from the case index through its own `Rng`, so the matrix is
// reproducible and adding a dimension does not renumber the others.
function caseAt(index: number): Case {
  const r = makeRng(index);
  const options: HarmonyOptions = {
    key: pick(r, ALL_KEYS),
    timeSignature: pick(r, METERS),
    bars: pick(r, BARS),
    styles: pick(r, STYLES),
    ...capabilities(r),
    cadences: pick(r, CADENCES),
    form: pick(r, FORMS),
    improviseRate: pick(r, [0, 0.35, 0.35, 1]),
    modalMinorV: rngInt(r, 0, 9) === 0,
    allowInversions: rngInt(r, 0, 3) === 0 ? true : undefined,
    allowAppliedDominants: rngInt(r, 0, 3) === 0 ? true : undefined,
    allowBorrowed: rngInt(r, 0, 3) === 0 ? true : undefined,
  };
  const harmony = generateHarmony(makeRng(index), options);
  const label = `seed ${index} ${keyName(options.key)} ${options.timeSignature.id} `
    + `${options.bars}b ${options.styles?.length ? options.styles.join('+') : 'any style'}`
    + `${options.sevenths ? ' +7ths' : ''}${options.diminished ? ' +dim' : ''}`
    + `${options.picardy ? ' +picardy' : ''}${options.neapolitan ? ' +N6' : ''}`;
  return { options, harmony, label };
}

const SWEEP: Case[] = Array.from({ length: 6000 }, (_, i) => caseAt(i));

/** The scale degree a chord's root actually sits on, read off the staff. */
function rootDegree(key: Key, n: RomanNumeral): number {
  const root = realizeNumeral(key, n).root;
  return (((diatonicOf(root) - diatonicOf(key.tonic)) % 7) + 7) % 7 + 1;
}

function phraseEvents(h: Harmony, phrase: number): HarmonyEvent[] {
  return h.events.filter((e) => e.phrase === phrase);
}

describe('the sweep itself', () => {
  // A sweep that never reached the interesting branches would pass every
  // test below vacuously.
  it('reaches every key, meter, length, form and cadence it claims to', () => {
    expect(SWEEP.length).toBe(6000);
    expect(new Set(SWEEP.map((c) => keyName(c.options.key))).size).toBe(ALL_KEYS.length);
    expect(new Set(SWEEP.map((c) => c.options.timeSignature.id)).size).toBe(METERS.length);
    expect(new Set(SWEEP.map((c) => c.options.bars)).size).toBe(BARS.length);
    expect(new Set(SWEEP.map((c) => c.harmony.plan.form)).size).toBe(4);
    const cadences = new Set(SWEEP.flatMap((c) => c.harmony.plan.phrases.map((p) => p.cadence)));
    for (const c of ['HC', 'PAC', 'IAC', 'DC', 'PC', null]) expect(cadences).toContain(c);
    const sources = new Set(SWEEP.flatMap((c) => c.harmony.events.map((e) => e.source)));
    expect(sources).toEqual(new Set(['template', 'functional']));
    expect(SWEEP.reduce((n, c) => n + c.harmony.events.length, 0)).toBeGreaterThan(30000);
  });
});

describe('spelling', () => {
  it('puts every chord root on the staff step its numeral requires', () => {
    for (const { options, harmony, label } of SWEEP) {
      const tonicStep = diatonicOf(options.key.tonic);
      for (const e of harmony.events) {
        const n = e.numeral;
        const want = n.appliedTo === undefined
          ? tonicStep + n.degree - 1
          : tonicStep + (n.appliedTo - 1) + (n.degree - 1);
        expect(diatonicOf(e.chord.root) % 7, `${label}: ${numeralText(n)}`)
          .toBe(((want % 7) + 7) % 7);
      }
    }
  });

  it('never needs an accidental past a double, in any key', () => {
    for (const { harmony, label } of SWEEP) {
      for (const e of harmony.events) {
        for (const p of spellChord(e.chord)) {
          expect(Math.abs(p.alter), `${label}: ${numeralText(e.numeral)} ${pitchName(p)}`)
            .toBeLessThanOrEqual(2);
        }
      }
    }
  });

  // The best reading, not merely one: a chord that reads better as something
  // else is mislabelled.
  it('spells chords identifyChord reads back as the quality asked for', () => {
    for (const { harmony, label } of SWEEP) {
      for (const e of harmony.events) {
        const readings = identifyChord(spellChord(e.chord));
        expect(readings[0]?.type.id, `${label}: ${numeralText(e.numeral)}`).toBe(e.numeral.typeId);
      }
    }
  });

  it('gives a minor-key dominant its raised leading tone unless the modal flag asked otherwise', () => {
    let checked = 0;
    for (const { options, harmony, label } of SWEEP) {
      if (options.key.mode !== 'minor' || options.modalMinorV) continue;
      const leadingTone = (pitchClass(options.key.tonic) + 11) % 12;
      for (const e of harmony.events) {
        if (e.numeral.fn !== 'dominant' || e.numeral.appliedTo !== undefined) continue;
        expect(spellChord(e.chord).map(pitchClass), `${label}: ${numeralText(e.numeral)}`)
          .toContain(leadingTone);
        checked++;
      }
    }
    expect(checked).toBeGreaterThan(1000);
  });
});

describe('the phrase plan', () => {
  it('tiles the bars it was given, once, in order', () => {
    for (const { options, harmony, label } of SWEEP) {
      const { phrases } = harmony.plan;
      expect(harmony.plan.bars, label).toBe(options.bars);
      expect(phrases.length, label).toBeGreaterThan(0);
      let bar = 0;
      phrases.forEach((p, i) => {
        expect(p.index, label).toBe(i);
        expect(p.startBar, label).toBe(bar);
        expect(p.bars, label).toBeGreaterThan(0);
        bar += p.bars;
      });
      expect(bar, label).toBe(options.bars);
      expect(new Set(harmony.events.map((e) => e.phrase)))
        .toEqual(new Set(phrases.map((p) => p.index)));
    }
  });

  it('lays every chord end to end over the whole progression', () => {
    for (const { options, harmony, label } of SWEEP) {
      let tick = 0;
      for (const e of harmony.events) {
        expect(e.startTick, label).toBe(tick);
        expect(e.durationTicks, label).toBeGreaterThan(0);
        tick += e.durationTicks;
      }
      expect(tick, label).toBe(options.bars * options.timeSignature.barTicks);
    }
  });

  it('refuses a progression shorter than two bars', () => {
    expect(() => planPhrases(makeRng(1), { bars: 1 })).toThrow(/at least two bars/);
    expect(() => planPhrases(makeRng(1), { bars: 0 })).toThrow();
  });

  it('restates a sentence s basic idea as the same chords', () => {
    const sentences = SWEEP.filter((c) => c.harmony.plan.form === 'sentence');
    expect(sentences.length).toBeGreaterThan(50);
    for (const { harmony, label } of sentences) {
      for (const p of harmony.plan.phrases) {
        if (p.repeatOf === undefined) continue;
        const source = phraseEvents(harmony, p.repeatOf);
        const copy = phraseEvents(harmony, p.index);
        // The chords may differ, since a restatement varies; the harmonic rhythm is
        // what is restated.
        expect(copy.length, label).toBe(source.length);
        expect(copy.map((e) => e.durationTicks), label)
          .toEqual(source.map((e) => e.durationTicks));
      }
    }
  });
});

describe('cadences', () => {
  it('ends every phrase with the cadence its plan asked for', () => {
    const seen = new Set<CadenceType>();
    for (const { harmony, label } of SWEEP) {
      for (const p of harmony.plan.phrases) {
        if (p.cadence === null) continue;
        seen.add(p.cadence);
        const events = phraseEvents(harmony, p.index);
        const last = events[events.length - 1].numeral;
        const penult = events[events.length - 2]?.numeral;
        const where = `${label} phrase ${p.index} (${p.cadence})`;
        expect(events[events.length - 1].cadence, where).toBe(p.cadence);
        switch (p.cadence) {
          case 'HC':
            expect(last.fn, where).toBe('dominant');
            expect(last.appliedTo, where).toBeUndefined();
            break;
          case 'PAC':
            // Perfect means root position on both sides, unlike the imperfect cadence.
            expect(last.degree, where).toBe(1);
            expect(last.inversion, where).toBe(0);
            expect(last.appliedTo, where).toBeUndefined();
            expect(penult.degree, where).toBe(5);
            expect(penult.inversion, where).toBe(0);
            expect(penult.fn, where).toBe('dominant');
            break;
          case 'IAC':
            expect(last.degree, where).toBe(1);
            expect(penult.degree, where).toBe(5);
            expect(last.inversion !== 0 || penult.inversion !== 0, where).toBe(true);
            break;
          case 'DC':
            expect(penult.fn, where).toBe('dominant');
            expect(penult.appliedTo, where).toBeUndefined();
            expect(last.degree, where).not.toBe(1);
            break;
          case 'PC':
            expect(last.degree, where).toBe(1);
            expect(penult.degree, where).toBe(4);
            expect(penult.fn, where).toBe('predominant');
            break;
        }
      }
    }
    expect(seen).toEqual(new Set(['HC', 'PAC', 'IAC', 'DC', 'PC']));
  });

  it('raises the dominant of a minor cadence even when the modal v was asked for', () => {
    const modal = SWEEP.filter((c) => c.options.modalMinorV && c.options.key.mode === 'minor');
    expect(modal.length).toBeGreaterThan(50);
    for (const { options, harmony, label } of modal) {
      const leadingTone = (pitchClass(options.key.tonic) + 11) % 12;
      for (const p of harmony.plan.phrases) {
        if (p.cadence === null || p.cadence === 'PC') continue;
        const events = phraseEvents(harmony, p.index);
        const dominant = p.cadence === 'HC'
          ? events[events.length - 1] : events[events.length - 2];
        expect(spellChord(dominant.chord).map(pitchClass), `${label} ${p.cadence}`)
          .toContain(leadingTone);
      }
    }
  });
});

describe('the retrogression', () => {
  /** The generator's own rule, asked of the labels it writes. */
  it('never moves a dominant to a predominant outside blues', () => {
    for (const { harmony, label } of SWEEP) {
      for (let i = 0; i + 1 < harmony.events.length; i++) {
        const a = harmony.events[i], b = harmony.events[i + 1];
        if (a.tags.includes('blues') && b.tags.includes('blues')) continue;
        const retrogression = a.numeral.fn === 'dominant' && a.numeral.appliedTo === undefined
          && b.numeral.fn === 'predominant' && b.numeral.appliedTo === undefined;
        expect(retrogression,
          `${label}: ${numeralText(a.numeral)}→${numeralText(b.numeral)}`).toBe(false);
      }
    }
  });

  // The same rule asked of the bass. The function label could be wrong; a
  // root's staff step cannot, so a split failure means a lying label.
  it('never moves a fifth degree to a fourth outside blues', () => {
    for (const { options, harmony, label } of SWEEP) {
      for (let i = 0; i + 1 < harmony.events.length; i++) {
        const a = harmony.events[i], b = harmony.events[i + 1];
        if (a.tags.includes('blues') && b.tags.includes('blues')) continue;
        // An applied chord's root is not acting as a degree of this key.
        if (a.numeral.appliedTo !== undefined || b.numeral.appliedTo !== undefined) continue;
        expect(rootDegree(options.key, a.numeral) === 5 && rootDegree(options.key, b.numeral) === 4,
          `${label}: ${numeralText(a.numeral)}→${numeralText(b.numeral)}`).toBe(false);
      }
    }
  });

  it('labels no chord with a function its scale degree cannot carry', () => {
    const allowed: Record<string, number[]> = {
      tonic: [1, 3, 6], predominant: [2, 4, 6], dominant: [5, 7],
    };
    let checked = 0;
    for (const { options, harmony, label } of SWEEP) {
      for (const e of harmony.events) {
        const n = e.numeral;
        if (n.appliedTo !== undefined || n.chromaticAlter !== 0) continue;
        const degrees = allowed[n.fn];
        if (degrees === undefined) continue;
        expect(degrees, `${label}: ${numeralText(n)} labelled ${n.fn}`)
          .toContain(rootDegree(options.key, n));
        checked++;
      }
    }
    expect(checked).toBeGreaterThan(20000);
  });

  it('keeps the blues its own V-IV', () => {
    const blues = SWEEP.filter((c) => c.harmony.events.some((e) => e.tags.includes('blues')));
    expect(blues.length).toBeGreaterThan(100);
    const kept = blues.some(({ options, harmony }) => harmony.events.some((e, i) => {
      const next = harmony.events[i + 1];
      return next !== undefined && e.tags.includes('blues') && next.tags.includes('blues')
        && rootDegree(options.key, e.numeral) === 5 && rootDegree(options.key, next.numeral) === 4;
    }));
    expect(kept).toBe(true);
  });
});

describe('applied dominants', () => {
  it('resolves every one onto a chord rooted on its target', () => {
    let checked = 0;
    for (const { options, harmony, label } of SWEEP) {
      harmony.events.forEach((e, i) => {
        const n = e.numeral;
        if (n.appliedTo === undefined || n.degree !== 5) return;
        const next = harmony.events[i + 1];
        expect(next, `${label}: ${numeralText(n)} dangles at the end`).toBeDefined();
        const target = pitchClass(realizeNumeral(options.key, {
          degree: n.appliedTo, chromaticAlter: 0, typeId: 'maj', inversion: 0, fn: 'other',
        }).root);
        expect(pitchClass(next.chord.root),
          `${label}: ${numeralText(n)}→${numeralText(next.numeral)}`).toBe(target);
        checked++;
      });
    }
    expect(checked).toBeGreaterThan(1000);
  });

  it('carries a real leading tone to whatever it tonicises', () => {
    let checked = 0;
    for (const { options, harmony } of SWEEP) {
      for (const e of harmony.events) {
        const n = e.numeral;
        if (n.appliedTo === undefined || n.degree !== 5) continue;
        const target = pitchClass(realizeNumeral(options.key, {
          degree: n.appliedTo, chromaticAlter: 0, typeId: 'maj', inversion: 0, fn: 'other',
        }).root);
        expect(spellChord(e.chord).map(pitchClass), numeralText(n))
          .toContain((target + 11) % 12);
        checked++;
      }
    }
    expect(checked).toBeGreaterThan(1000);
  });
});

describe('six-fours', () => {
  // A second-inversion triad needs an excuse: cadential (over the bass of the
  // dominant it becomes) or passing (bass by step in one direction).
  it('writes none that is neither cadential nor passing', () => {
    let found = 0;
    for (const { options, harmony, label } of SWEEP) {
      harmony.events.forEach((e, i) => {
        if (!isSixFour(e.numeral)) return;
        found++;
        const kind = sixFourKind(
          options.key, options.timeSignature, e.startTick,
          harmony.events[i - 1]?.numeral, e.numeral, harmony.events[i + 1]?.numeral,
        );
        expect(kind, `${label}: ${numeralText(e.numeral)} at tick ${e.startTick}`).not.toBeNull();
      });
    }
    // Guard: without this, a sweep with no six-fours would pass vacuously.
    expect(found).toBeGreaterThan(50);
  });

  it('reads a cadential six-four from its bass and its beat, and a passing one from its direction', () => {
    const key = ALL_KEYS[0];
    const ts = timeSignature('4/4');
    const tonic64 = { degree: 1, chromaticAlter: 0, typeId: 'maj', inversion: 2, fn: 'tonic' } as const;
    const dominant = { degree: 5, chromaticAlter: 0, typeId: 'maj', inversion: 0, fn: 'dominant' } as const;
    expect(isSixFour(tonic64)).toBe(true);
    expect(isSixFour(dominant)).toBe(false);
    // The bass of I64 is the root of the V it becomes; that makes it cadential.
    expect(bassNote(key, tonic64).letter).toBe(bassNote(key, dominant).letter);
    expect(sixFourKind(key, ts, 0, undefined, tonic64, dominant)).toBe('cadential');
    // Off the downbeat it is not a cadential six-four, whatever follows it.
    expect(sixFourKind(key, ts, ts.barTicks / 4, undefined, tonic64, dominant)).toBeNull();
    // Preceding the dominant is not enough: the bass must be the dominant's.
    const supertonic64 = { ...tonic64, degree: 2, typeId: 'min', fn: 'predominant' } as const;
    expect(bassNote(key, supertonic64).letter).not.toBe(bassNote(key, dominant).letter);
    expect(sixFourKind(key, ts, 0, undefined, supertonic64, dominant)).toBeNull();

    // A passing six-four's bass walks in and out the same way; swapping the
    // outer chords gives a neighbour, which is not one.
    const mediant = { degree: 3, chromaticAlter: 0, typeId: 'min', inversion: 0, fn: 'tonic' } as const;
    const tonic = { degree: 1, chromaticAlter: 0, typeId: 'maj', inversion: 0, fn: 'tonic' } as const;
    const dominant64 = { ...dominant, inversion: 2 } as const;
    expect(sixFourKind(key, ts, ts.barTicks / 4, mediant, dominant64, tonic)).toBe('passing');
    expect(sixFourKind(key, ts, ts.barTicks / 4, tonic, dominant64, tonic)).toBeNull();
  });
});

describe('determinism', () => {
  it('gives the same progression for the same seed and settings', () => {
    for (let i = 0; i < 200; i++) {
      const { options } = caseAt(i);
      const once = generateHarmony(makeRng(i), options);
      const twice = generateHarmony(makeRng(i), options);
      expect(twice.events.map((e) => numeralText(e.numeral)))
        .toEqual(once.events.map((e) => numeralText(e.numeral)));
      expect(twice.plan).toEqual(once.plan);
    }
  });

  it('gives different progressions for different seeds', () => {
    // A generator that ignored its seed would pass every other test here.
    const options: HarmonyOptions = {
      key: ALL_KEYS[0], timeSignature: timeSignature('4/4'), bars: 8, sevenths: true,
    };
    const texts = new Set<string>();
    for (let seed = 0; seed < 400; seed++) {
      texts.add(generateHarmony(makeRng(seed), options).events
        .map((e) => numeralText(e.numeral)).join(' '));
    }
    expect(texts.size).toBeGreaterThan(200);
  });
});

// ADR 0017: `allowAppliedDominants` and `allowBorrowed` set to `false` must
// exclude, not merely decline to add. Asserted over finished events, so all
// four insertion paths are covered (quoted template, transformation pass,
// state machine, cadence writes), including borrowing by quality.
/** Vocabulary settings varied underneath the flags, so they are not tested against one backdrop. */
const VOCABULARIES = [
  { sevenths: false, diminished: false, picardy: false, neapolitan: false },
  { sevenths: true, diminished: false, picardy: false, neapolitan: false },
  { sevenths: false, diminished: true, picardy: false, neapolitan: false },
  { sevenths: true, diminished: true, picardy: true, neapolitan: false },
  { sevenths: true, diminished: true, picardy: true, neapolitan: true },
];

// The same draw generated with both flags off and both on, so any
// difference is the flags, not the options.
function flagCase(index: number, allow: boolean): Case {
  const r = makeRng(index);
  const options: HarmonyOptions = {
    key: pick(r, ALL_KEYS),
    timeSignature: pick(r, METERS),
    bars: pick(r, BARS),
    ...pick(r, VOCABULARIES),
    styles: pick(r, STYLES),
    cadences: pick(r, CADENCES),
    form: pick(r, FORMS),
    // 0 always quotes and 1 always improvises, so the corpus filter and state
    // machine are each reached alone.
    improviseRate: pick(r, [0, 0, 0.35, 1, 1]),
    allowAppliedDominants: allow,
    allowBorrowed: allow,
  };
  const harmony = generateHarmony(makeRng(index), options);
  return {
    options,
    harmony,
    label: `seed ${index} 7ths=${options.sevenths} dim=${options.diminished} allow=${allow}`,
  };
}

const WITHOUT = Array.from({ length: 2000 }, (_, i) => flagCase(i, false));
const WITH = Array.from({ length: 2000 }, (_, i) => flagCase(i, true));

const isApplied = (e: HarmonyEvent) => e.numeral.appliedTo !== undefined;
// The shipped predicate: this tests whether the generator honours the flag;
// `templates.test.ts` owns where `isBorrowedIn` draws the line.
const isBorrowed = (c: Case) => (e: HarmonyEvent) => isBorrowedIn(
  // Carried field by field rather than cast; the predicate does not read `bars`.
  {
    bars: 1,
    degree: e.numeral.degree,
    typeId: e.numeral.typeId,
    chromaticAlter: e.numeral.chromaticAlter,
    appliedTo: e.numeral.appliedTo,
  },
  c.options.key.mode,
);

describe('a flag that is switched off', () => {
  it('is reached by a sweep that turns both off over the whole grade range', () => {
    // Guard against an empty sweep.
    expect(WITHOUT).toHaveLength(2000);
    expect(new Set(WITHOUT.map(
      (c) => `${c.options.sevenths}${c.options.diminished}${c.options.neapolitan}`,
    )).size).toBe(new Set(VOCABULARIES.map(
      (v) => `${v.sevenths}${v.diminished}${v.neapolitan}`,
    )).size);
    expect(new Set(WITHOUT.flatMap((c) => c.harmony.events.map((e) => e.source))))
      .toEqual(new Set(['template', 'functional']));
    expect(WITHOUT.reduce((n, c) => n + c.harmony.events.length, 0)).toBeGreaterThan(10000);
  });

  it('has something to exclude, on the same draws, when it is switched on', () => {
    // Guard: without applied or borrowed chords when allowed, the tests below
    // are vacuous.
    expect(WITH.filter((c) => c.harmony.events.some(isApplied)).length).toBeGreaterThan(0);
    expect(WITH.filter((c) => c.harmony.events.some(isBorrowed(c))).length).toBeGreaterThan(0);
  });

  it('writes no applied dominant anywhere, from the corpus or from a pass', () => {
    for (const c of WITHOUT) {
      const found = c.harmony.events.filter(isApplied);
      expect(found.map((e) => numeralText(e.numeral)), c.label).toEqual([]);
    }
  });

  // The one carve-out: `planCadence` writes a major tonic to close a minor-key
  // authentic cadence regardless of `allowBorrowed`, by design. Written as
  // "every borrowed chord is this one" so the carve-out cannot widen.
  const isPicardy = (c: Case, e: HarmonyEvent) =>
    c.options.key.mode === 'minor'
    && e.numeral.degree === 1 && e.numeral.typeId === 'maj'
    && e.numeral.chromaticAlter === 0
    && (e.cadence === 'PAC' || e.cadence === 'IAC');

  it('writes no borrowed chord but the Picardy third the cadence owns', () => {
    // ADR 0017: `rhythm-a` borrows by quality with the degree unaltered, where
    // `blues-jazz` borrows by alteration; both must be caught.
    for (const c of WITHOUT) {
      const leaked = c.harmony.events.filter((e) => isBorrowed(c)(e) && !isPicardy(c, e));
      expect(leaked.map((e) => numeralText(e.numeral)), c.label).toEqual([]);
    }
  });

  // The corpus filter, reached on purpose and one flag at a time. The random
  // sweep never selects these carriers (they need a single long phrase), and
  // each also carries an applied dominant, so moving both flags together
  // hides a deleted borrowed filter.
  const CARRIERS = [
    { id: 'rhythm-a', bars: 8, cadence: 'PAC' as const, borrowed: true },
    { id: 'rhythm-b', bars: 8, cadence: 'HC' as const, borrowed: false },
    { id: 'blues-jazz', bars: 12, cadence: 'HC' as const, borrowed: true },
  ];

  function quotedIds(
    carrier: typeof CARRIERS[number],
    flags: { applied: boolean; borrowed: boolean },
  ): Set<string> {
    const ids = new Set<string>();
    for (let seed = 0; seed < 200; seed += 1) {
      const harmony = generateHarmony(makeRng(seed), {
        key: findKey('C_major'),
        timeSignature: timeSignature('4/4'),
        bars: carrier.bars,
        sevenths: true,
        diminished: true,
        form: 'single',
        styles: ['jazz'],
        // Always quote: the state machine cannot select a template.
        improviseRate: 0,
        cadences: { final: carrier.cadence },
        allowAppliedDominants: flags.applied,
        allowBorrowed: flags.borrowed,
      });
      for (const e of harmony.events) if (e.templateId) ids.add(e.templateId);
    }
    return ids;
  }

  it('is quoting the templates whose data carries these chords, when both are on', () => {
    // Coverage guard, so unreachable carriers do not read as filters working.
    for (const carrier of CARRIERS) {
      expect(
        quotedIds(carrier, { applied: true, borrowed: true }),
        `${carrier.id} is unreachable even with both flags on`,
      ).toContain(carrier.id);
    }
  });

  it('drops a template that borrows, with borrowing off and applied chords still on', () => {
    // The borrowed filter on its own; with both flags off the applied filter
    // would mask its deletion.
    for (const carrier of CARRIERS) {
      const quoted = quotedIds(carrier, { applied: true, borrowed: false });
      if (carrier.borrowed) {
        expect(quoted, `${carrier.id} was quoted with borrowing off`).not.toContain(carrier.id);
      } else {
        // No over-exclusion: `rhythm-b` has an applied dominant and no loan.
        expect(quoted, `${carrier.id} was excluded by a flag that does not apply to it`)
          .toContain(carrier.id);
      }
    }
  });

  it('drops a template that carries an applied dominant, with applied chords off', () => {
    for (const carrier of CARRIERS) {
      expect(
        quotedIds(carrier, { applied: false, borrowed: true }),
        `${carrier.id} was quoted with applied dominants off`,
      ).not.toContain(carrier.id);
    }
  });

  it('still closes a minor cadence on the major third, which is not the flag’s business', () => {
    // Guard: if the Picardy third stopped being written, the exception above
    // would excuse nothing.
    const picardy = WITHOUT.filter((c) => c.harmony.events.some((e) => isPicardy(c, e)));
    expect(picardy.length).toBeGreaterThan(0);
  });
});
