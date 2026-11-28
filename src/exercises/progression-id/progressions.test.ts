import { describe, expect, it } from 'vitest';
import {
  BAR_CHOICES, PROGRESSION_DEFAULTS, STYLE_CHOICES, generateProgression, gradeProgression, paletteFor, progressionScoreSpec, progressionVoices, type ProgressionSettings,
} from './progressions';
import { ALL_KEYS, keyId } from '../../theory/key';

// What the progression exercise owes beyond the contract in
// `registry.test.ts`.

const SEEDS = Array.from({ length: 300 }, (_, i) => i * 7919 + 1);

// The seed budget for the sweep that crosses every control. Breadth over
// depth: the defect this catches is an uncovered configuration, not a rare
// seed within one.
const SWEEP_SEEDS = SEEDS.slice(0, 25);

/** Both palette-widening switches off, which is the default shape. */
const OFF = { appliedDominants: false, borrowed: false, diminished: false } as const;

/** Every chord-vocabulary switch on at once: the furthest the panel reaches. */
const EVERYTHING_ON = {
  sevenths: true, diminished: true, picardy: true, neapolitan: true,
} as const;

/** Nothing on, and everything on: the two corners the sweeps cross. */
const VOCABULARIES: Array<Partial<ProgressionSettings>> = [
  { sevenths: false, diminished: false, picardy: false, neapolitan: false },
  { ...EVERYTHING_ON },
];

function settings(over: Partial<ProgressionSettings> = {}): ProgressionSettings {
  return { ...PROGRESSION_DEFAULTS, ...over };
}

describe('the palette contains every answer', () => {
  // Every generated numeral must be on the fixed palette, or the question has
  // no right answer on screen. Swept over every setting a user can reach, not
  // just seeds; a new control is a new dimension of this sweep. Styles are
  // crossed one at a time, the narrowest case; `[]` covers them all.
  it('over every seed, mode and setting a user can reach', () => {
    for (const mode of ['major', 'minor'] as const) {
      for (const vocabulary of VOCABULARIES) {
        for (const applied of [false, true]) for (const varyCadence of [false, true]) {
          for (const borrowed of [false, true]) for (const bars of BAR_CHOICES) {
            for (const styles of [[], ...STYLE_CHOICES.map((t) => [t])]) {
            const s = settings({
              modes: [mode], ...vocabulary, bars, styles, varyCadence,
              borrowed, appliedDominants: applied,
            });
            const palette = new Set(paletteFor(mode, { appliedDominants: applied, borrowed, diminished: vocabulary.diminished === true }));
            for (const seed of SWEEP_SEEDS) {
              const exercise = generateProgression({ seed, settings: s });
              for (const numeral of exercise.numerals) {
                expect(
                  palette.has(numeral),
                  `${mode} ${bars}b ${styles.join('+') || 'any style'} `
                  + `applied=${applied} vary=${varyCadence} borrowed=${borrowed}: `
                  + `${numeral} is not offered`,
                ).toBe(true);
              }
            }
            }
          }
        }
      }
    }
    // A sweep's cost is the point of it, so the timeout is raised rather than
    // the seed count cut; the default fails on slower runners.
  }, 30_000);

  // The palette must come from the mode alone; one built from this seed's
  // numerals would pass containment and give the answer away.
  it('without depending on what this seed produced', () => {
    const s = settings({ ...EVERYTHING_ON });
    const palettes = SEEDS.slice(0, 50)
      .map((seed) => generateProgression({ seed, settings: s }).palette.join(','));
    expect(new Set(palettes).size).toBe(1);
  });

  it('opens with the mode\'s own triads, in degree order', () => {
    expect(paletteFor('major', OFF).slice(0, 6))
      .toEqual(['I', 'ii', 'iii', 'IV', 'V', 'vi']);
    expect(paletteFor('minor', OFF).slice(0, 4)).toEqual(['i', 'III', 'iv', 'V']);

    // The diminished ones keep their place in degree order when switched on.
    const on = { ...OFF, diminished: true } as const;
    expect(paletteFor('major', on)).toContain('viio');
    expect(paletteFor('minor', on)).toContain('iio');
  });

  it('adds the applied dominants when they are asked for', () => {
    const off = paletteFor('major', OFF);
    const on = paletteFor('major', { ...OFF, appliedDominants: true });
    expect(on.length).toBeGreaterThan(off.length);
    expect(on).toContain('V/V');
    // V/I is V, and V/vii would tonicise a diminished triad.
    expect(on).not.toContain('V/I');
    expect(on).not.toContain('V/viio');
  });

  // Per ADR 0017 the flags exclude template chords too, so with nothing on
  // the palette is the six plain diatonic triads; vii° belongs to the
  // diminished switch.
  it('offers only the mode\'s own chords when nothing is switched on', () => {
    expect(paletteFor('major', OFF)).toEqual(['I', 'ii', 'iii', 'IV', 'V', 'vi']);
  });

  it('offers nothing that can never be right', () => {
    // The modal minor v is a style flag this exercise never sets; a button that
    // cannot be the answer misleads (cf. ADR 0011).
    expect(paletteFor('minor', OFF)).not.toContain('v');
  });
});

// ADR 0011 applied to the palette: every button can be the right answer to
// something. The converse of containment.
describe('every chord on the palette is reachable', () => {
  it('with every switch turned on', () => {
    for (const mode of ['major', 'minor'] as const) {
      for (const applied of [false, true]) for (const borrowed of [false, true]) {
        // Every length, matching the containment sweep: reach depends on bars (the
        // minor `V/VII` appears at sixteen, not eight), and converse tests must ask
        // over the same ground.
        const produced = new Set(BAR_CHOICES.flatMap((bars) => [true, false].flatMap((vary) => {
          const s = settings({
            modes: [mode], ...EVERYTHING_ON, bars, borrowed,
            varyCadence: vary, appliedDominants: applied,
          });
          return SWEEP_SEEDS.flatMap((seed) => generateProgression({ seed, settings: s }).numerals);
        })));
        // Every switch on, matching the sweep above.
        const palette = paletteFor(mode, {
          appliedDominants: applied, borrowed, diminished: EVERYTHING_ON.diminished,
        });
        for (const numeral of palette) {
          expect(produced.has(numeral), `${mode}: nothing ever produces ${numeral}`).toBe(true);
        }
      }
    }
  });
});

describe('what the exercise hands the rest of the app', () => {
  const s = settings(EVERYTHING_ON);

  it('has a chord, a voicing and an item for every slot', () => {
    for (const seed of SEEDS.slice(0, 60)) {
      const e = generateProgression({ seed, settings: s });
      expect(e.numerals.length).toBeGreaterThan(0);
      expect(e.voicings).toHaveLength(e.numerals.length);
      for (const voicing of e.voicings) expect(voicing.length).toBeGreaterThanOrEqual(3);
      // Items may exceed the slots by the cadence; never fall short of them.
      expect(e.items.length).toBeGreaterThanOrEqual(e.numerals.length);
    }
  });

  it('names a key the theory layer knows', () => {
    for (const seed of SEEDS.slice(0, 60)) {
      const e = generateProgression({ seed, settings: s });
      expect(ALL_KEYS.some((k) => keyId(k) === e.keyId)).toBe(true);
    }
  });

  it('engraves one chord per slot, and sounds the context before them', () => {
    const e = generateProgression({ seed: 7919, settings: s });
    expect(progressionScoreSpec(e).notes).toHaveLength(e.numerals.length);

    const voices = progressionVoices(e);
    // Counted in voices, not chords: the context is four chords of three notes.
    const contextVoices = e.context.flat().length;
    const contextEnds = Math.max(
      ...voices.slice(0, contextVoices).map((v) => v.start + v.duration),
    );
    const bodyStarts = Math.min(...voices.slice(contextVoices).map((v) => v.start));
    // The progression must begin after the establishing cadence finishes, or it
    // is heard as one passage.
    expect(bodyStarts).toBeGreaterThan(contextEnds);
  });
});

describe('grading a progression', () => {
  const e = generateProgression({ seed: 7919, settings: settings(EVERYTHING_ON) });

  it('credits a right answer whole', () => {
    const result = gradeProgression(e, { numerals: [...e.numerals] });
    expect(result.correct).toBe(true);
    expect(result.outcomes.every((o) => o.correct)).toBe(true);
  });

  /** Graded per chord (ADR 0007), so a near miss still credits what was right. */
  it('credits the chords that were right in an answer that was not', () => {
    const wrong = [...e.numerals];
    wrong[wrong.length - 1] = wrong[wrong.length - 1] === 'I' ? 'vi' : 'I';
    const result = gradeProgression(e, { numerals: wrong });

    expect(result.correct).toBe(false);
    expect(result.outcomes.filter((o) => o.correct)).toHaveLength(e.numerals.length - 1);
    expect(result.outcomes[result.outcomes.length - 1].correct).toBe(false);
  });

  it('counts an unanswered slot as wrong rather than throwing', () => {
    const result = gradeProgression(e, { numerals: [] });
    expect(result.correct).toBe(false);
    expect(result.outcomes.every((o) => !o.correct)).toBe(true);
  });

  it('keys an outcome on the numeral and the mode, not on the key', () => {
    // Keyed by numeral, not chord: a V in any key is the same skill.
    const result = gradeProgression(e, { numerals: [...e.numerals] });
    for (const outcome of result.outcomes) {
      expect(outcome.item).toMatch(/^progression:(major|minor):/);
    }
  });
});

// ADR 0011's three unreachable templates (`leading-tone-close`, `axis-iv`,
// `plagal`), reached by letting the exercise ask for other cadences.
describe('varying the close', () => {
  function closes(vary: boolean): Set<string> {
    const s = settings({ ...EVERYTHING_ON, varyCadence: vary });
    return new Set(
      SEEDS.map((seed) => generateProgression({ seed, settings: s }).cadence ?? 'none'),
    );
  }

  it('reaches cadences the default path does not', () => {
    const fixed = closes(false);
    const varied = closes(true);
    for (const cadence of fixed) expect(varied).toContain(cadence);
    expect(varied.size).toBeGreaterThan(fixed.size);
  });

  it('reaches the deceptive and plagal closes specifically', () => {
    // Named rather than counted, so a third kind cannot mask a missing one.
    const varied = closes(true);
    expect(varied).toContain('DC');
    expect(varied).toContain('PC');
  });
});

// A progression lasts as long as its bars, not its chord count: a template
// may put two chords in one bar.
describe('the length of a progression', () => {
  const fourBars: ProgressionSettings = { ...PROGRESSION_DEFAULTS, bars: 4 };

  // A progression holding a chord shorter than a bar. Longer-than-a-bar chords
  // still draw as whole notes, so `b !== 1` would test a different limitation.
  const withSubBar = () => {
    for (let seed = 0; seed < 200; seed += 1) {
      const ex = generateProgression({ seed, settings: fourBars });
      if (ex.barsPer.some((b) => b < 1)) return ex;
    }
    return undefined;
  };

  it('sounds for its bars, whatever its chord count', () => {
    // Asserted against the declared bars, not a figure, so the tempo can be
    // retuned.
    for (let seed = 0; seed < 40; seed += 1) {
      const e = generateProgression({ seed, settings: fourBars });
      const sounded = e.barsPer.reduce((a, b) => a + b, 0);
      expect(sounded, `seed ${seed}: chords do not fill the bars asked for`).toBeCloseTo(4, 6);
    }
  });

  it('gives a half-bar chord half the time of a whole-bar one', () => {
    const ex = withSubBar();
    expect(ex, 'no sub-bar progression was generated, so nothing below is asserted')
      .toBeDefined();

    const starts = [...new Set(progressionVoices(ex!).map((v) => +v.start.toFixed(4)))]
      .sort((a, b) => a - b)
      .slice(-ex!.numerals.length);
    const gaps = starts.slice(1).map((v, i) => v - starts[i]);

    // Each gap is proportional to the bars of the chord that opened it.
    for (const [i, gap] of gaps.entries()) {
      expect(gap / ex!.barsPer[i], `chord ${i} is not timed by its length`)
        .toBeCloseTo(gaps[0] / ex!.barsPer[0], 6);
    }
    // Control: at least two lengths, or the loop compares a constant with itself.
    expect(new Set(ex!.barsPer).size, 'every chord is the same length here').toBeGreaterThan(1);
  });

  it('draws a half-bar chord shorter than a whole-bar one', () => {
    // The same fault in notation: five whole notes for four bars.
    const ex = withSubBar()!;
    // By note base: `NoteValue` is `{base, dots}` and has no `ticks` field.
    const spec = progressionScoreSpec(ex);
    const bases = spec.notes.map((n) => n.value.base);
    expect(new Set(bases).size, 'every chord drawn the same length').toBeGreaterThan(1);
    for (const [i, base] of bases.entries()) {
      expect(base, `chord ${i} is drawn the wrong length`)
        .toBe(ex.barsPer[i] < 1 ? 'h' : 'w');
    }
  });
});
