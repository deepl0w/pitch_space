import { describe, expect, it } from 'vitest';
import { rhythmIdentification } from './index';
import {
  TEMPO_CHOICES, beatSeconds, gradeRhythm, leadInSeconds, rhythmVoices,
  type RhythmExercise,
} from './rhythms';
import { detectOnsets, MIN_SEPARATION_SECONDS } from '../../audio/dsp/onsetDetector';
import { separationForOnsets } from '../../audio/capture/listen';
import { alignRhythm, toleranceFor } from '../../audio/dsp/rhythmAlign';
import { pluckSequence, seeded } from '../../audio/testing/signals';
import { applyValue, widestSettings, type AnyField } from '../../testing/settingsSpace';

/**
 * Can the app hear the rhythm it just asked for?
 *
 * The generated rhythm is played perfectly into the detector, so anything
 * lost is lost by the chain rather than the player. `silenceBefore` is a
 * parameter because leading silence, not the count-in, decides whether the
 * first attack is found.
 */

const RATE = 44_100;

/**
 * The exercise at one tempo, every vocabulary switch open and one bar long:
 * enough adjacent gaps without synthesising long audio. Tuplets write the
 * short gaps.
 */
function at(tempo: number): unknown {
  const field = (rhythmIdentification.settings.fields as AnyField[])
    .find((f) => f.id === 'tempo')!;
  return rhythmIdentification.settings.coerce(
    applyValue(field, widestSettings(rhythmIdentification, { bars: 1 }), `${tempo}`),
  );
}

/** Every generated bar's onset times, over a seed sweep. */
function takes(tempo: number, seeds: number): number[][] {
  const settings = at(tempo);
  const out: number[][] = [];
  for (let seed = 0; seed < seeds; seed += 1) {
    const exercise = rhythmIdentification.generate({ seed, settings }) as {
      onsets?: readonly number[];
    };
    if ((exercise.onsets?.length ?? 0) >= 2) out.push([...exercise.onsets!]);
  }
  return out;
}

const shortestGap = (take: readonly number[]) => take
  .slice(1).reduce((m, t, i) => Math.min(m, t - take[i]), Infinity);

describe('the gap between two notes the generator can write', () => {
  it('is shorter than the window the detector merges across', () => {
    // The app's fastest tempo is 160, where tuplets go below the 50 ms
    // `MIN_SEPARATION_SECONDS` window.
    // The bar is named with the failure so a moved floor is diagnosable; the
    // tightest pair can straddle two cells.
    let fastest = Infinity;
    let wrote = '';
    for (const tempo of TEMPO_CHOICES) {
      const settings = at(tempo);
      for (let seed = 0; seed < 200; seed += 1) {
        const exercise = rhythmIdentification.generate({ seed, settings }) as {
          onsets?: readonly number[]; bars?: readonly { cellIds: readonly string[] }[];
        };
        const onsets = exercise.onsets ?? [];
        if (onsets.length < 2) continue;
        const gap = shortestGap(onsets);
        if (gap < fastest) {
          fastest = gap;
          const cells = (exercise.bars ?? []).flatMap((bar) => [...bar.cellIds]);
          wrote = `${tempo} bpm seed ${seed}, from a bar of [${cells.join(' ')}]`;
        }
      }
    }
    // Red in either direction. Lowering the constant is the wrong fix: the same
    // window refuses a hammer's attack cluster. The fix belongs at the call site.
    expect(fastest, `generator floor ${(fastest * 1000).toFixed(1)} ms (${wrote})`
      + ` against the detector's ${MIN_SEPARATION_SECONDS * 1000} ms default window`)
      .toBeLessThan(MIN_SEPARATION_SECONDS);
  });
});

describe('a generated rhythm played back exactly', () => {
  /** Struck at the written times, cleanly, with nothing else in the signal. */
  function heard(take: readonly number[], minSeparationSeconds?: number): number[] {
    const signal = pluckSequence({
      atSeconds: take, frequencyHz: 220, seed: 7,
      seconds: take[take.length - 1] + 1, sampleRate: RATE, decaySeconds: 0.4,
    });
    return detectOnsets(signal, { sampleRate: RATE, minSeparationSeconds })
      .onsets.map((o) => o.timeSeconds);
  }

  /**
   * The first onset is excluded: flux is a rise between frames, so an attack
   * at t=0 cannot be found. A count-in or leading silence avoids it in use.
   */
  const audible = (take: readonly number[]) => take.filter((t) => t > 0.02);

  it('cannot lose one below 160, whatever seed is drawn', () => {
    // The shortest generated gap exceeds the 50 ms merge window at every tempo
    // below 160, so no take there can merge. Asserted rather than sampled.
    const floors = TEMPO_CHOICES.map((tempo) => ({
      tempo,
      floor: Math.min(...takes(tempo, 120).map(shortestGap)),
    }));
    for (const { tempo, floor } of floors.filter((f) => f.tempo <= 132)) {
      expect(floor, `${tempo} bpm writes a gap the detector would merge`)
        .toBeGreaterThan(MIN_SEPARATION_SECONDS);
    }
    // Control: 160 is under the window, so the split is measured, not chosen.
    expect(floors.find((f) => f.tempo === 160)!.floor)
      .toBeLessThan(MIN_SEPARATION_SECONDS);
  });

  it('keeps every note at the tempos a reader can follow', () => {
    // End to end over a few seeds, which also attributes a grading failure to
    // detection or to grading.
    for (const tempo of TEMPO_CHOICES.filter((t) => t <= 132)) {
      for (const take of takes(tempo, 3)) {
        const want = audible(take);
        const got = heard(take);
        const lost = want.filter((w) => !got.some((g) => Math.abs(g - w) < 0.03));
        expect(lost, `${tempo} bpm lost notes at`).toEqual([]);
      }
    }
  });

  /*
    A requirement for a played rhythm, not a live defect. Nothing joins the
    detector to rhythm grading in production: `RhythmPrompt` takes taps, and
    `gradeRhythm` aligns the written onsets against them, so no detected onset
    reaches it. This file makes that join itself.

    Written as the condition rather than as a failure. The default window is
    50 ms and 160 bpm writes tuplets closer than that, so the day a played
    path exists it must pass `minSeparationSeconds` derived from the writing.
    Both halves asserted, because the requirement is a difference: without
    the contrast, a detector that lost nothing anywhere would satisfy it and
    the window would look necessary when it was not.
  */
  it('needs the window derived from the writing, at the fastest tempo it offers', () => {
    let lostWithTheDefault = 0;
    for (const take of takes(160, 24)) {
      const want = audible(take);
      const lost = (got: number[]) => want.filter((w) => !got.some((g) => Math.abs(g - w) < 0.03));
      lostWithTheDefault += lost(heard(take)).length;
      expect(lost(heard(take, separationForOnsets(take))),
        '160 bpm lost notes the written window should have kept').toEqual([]);
    }
    expect(lostWithTheDefault,
      'the default window lost nothing, so nothing here needs deriving one')
      .toBeGreaterThan(0);
  });
});

// How much player error the derived window survives. Two notes `g` apart,
// each off by up to `j·g`, can land `g(1 − 2j)` apart, so a window of `f·g`
// tolerates `j < (1 − f) / 2`. Choosing the fraction is choosing that.
describe('the window derived from the written music', () => {
  /** The written times, played with each note displaced by up to `jitter·gap`. */
  function played(take: readonly number[], jitter: number, seed: number): number[] {
    const rng = seeded(seed);
    const gap = shortestGap(take);
    return take
      .map((t, i) => (i === 0 ? t : t + (rng.next() * 2 - 1) * jitter * gap))
      .map((t) => Math.max(0, t))
      .sort((a, b) => a - b);
  }

  /**
   * Notes lost with the production derivation, so a change to
   * `separationForOnsets` is felt here.
   */
  function lostWithDerivedWindow(tempo: number): number {
    let lost = 0;
    for (const take of takes(tempo, 8)) {
      const signal = pluckSequence({
        atSeconds: take, frequencyHz: 220, seed: 7,
        seconds: take[take.length - 1] + 1, sampleRate: RATE, decaySeconds: 0.4,
      });
      const got = detectOnsets(signal, {
        sampleRate: RATE, minSeparationSeconds: separationForOnsets(take),
      }).onsets.map((o) => o.timeSeconds);
      lost += take.filter((w) => w > 0.02)
        .filter((w) => !got.some((g) => Math.abs(g - w) < 0.03)).length;
    }
    return lost;
  }

  function lostAt(tempo: number, fraction: number, jitter: number): number {
    let lost = 0;
    for (const [i, take] of takes(tempo, 8).entries()) {
      const performance = played(take, jitter, 1000 + i);
      const signal = pluckSequence({
        atSeconds: performance, frequencyHz: 220, seed: 7,
        seconds: performance[performance.length - 1] + 1, sampleRate: RATE, decaySeconds: 0.4,
      });
      const got = detectOnsets(signal, {
        sampleRate: RATE, minSeparationSeconds: shortestGap(take) * fraction,
      }).onsets.map((o) => o.timeSeconds);
      lost += performance.filter((w) => w > 0.02)
        .filter((w) => !got.some((g) => Math.abs(g - w) < 0.03)).length;
    }
    return lost;
  }

  it('recovers the notes the fixed window lost, at the tempo that lost them', () => {
    expect(lostWithDerivedWindow(160)).toBe(0);
  });

  it('is what the written music says rather than a constant', () => {
    // The relation, not the fraction, which is tuning: narrower than the gap and
    // scaling with it.
    const take = takes(160, 1)[0];
    const window = separationForOnsets(take)!;
    expect(window, 'wider than the gap would merge two written notes')
      .toBeLessThan(shortestGap(take));
    expect(window, 'a window of nothing merges nothing').toBeGreaterThan(0);

    const slower = takes(96, 1)[0];
    expect(shortestGap(slower)).toBeGreaterThan(shortestGap(take));
    expect(separationForOnsets(slower)!).toBeGreaterThan(window);

    // Fewer than two attacks is not a gap; the caller must fall back.
    expect(separationForOnsets([1])).toBeUndefined();
    expect(separationForOnsets([])).toBeUndefined();
  });

  it('keeps a window the detector\'s own precision cannot defeat', () => {
    // "Narrower than the gap" admits nine tenths, which loses notes to tiny
    // errors. This requires surviving the detector's own placement precision,
    // as `TOLERANCE_CEILING_SECONDS` assumes, leaving the fraction free to retune.
    const DETECTOR_PRECISION_SECONDS = 0.02;
    const lost = (window: (take: readonly number[]) => number | undefined) => {
      let total = 0;
      for (const [i, take] of takes(160, 8).entries()) {
        const rng = seeded(1000 + i);
        const performance = take
          .map((t, k) => (k === 0 ? t
            : t + (rng.next() * 2 - 1) * DETECTOR_PRECISION_SECONDS))
          .map((t) => Math.max(0, t))
          .sort((a, b) => a - b);
        const signal = pluckSequence({
          atSeconds: performance, frequencyHz: 220, seed: 7,
          seconds: performance[performance.length - 1] + 1,
          sampleRate: RATE, decaySeconds: 0.4,
        });
        const got = detectOnsets(signal, {
          sampleRate: RATE, minSeparationSeconds: window(take),
        }).onsets.map((o) => o.timeSeconds);
        total += performance.filter((w) => w > 0.02)
          .filter((w) => !got.some((g) => Math.abs(g - w) < 0.03)).length;
      }
      return total;
    };

    expect(lost(separationForOnsets),
      'the derived window merges notes the detector itself placed').toBe(0);
    // Control: nine tenths is what the relation permits and this refuses.
    expect(lost((take) => shortestGap(take) * 0.9),
      'the harness cannot register a loss at all').toBeGreaterThan(0);
  });

  it('survives a third of a gap of human error, which is what a third buys', () => {
    // `f = 1/2` holds to `j = 1/4` and loses notes beyond it. If the chain should
    // tolerate more, the fraction has to come down.
    expect(lostAt(160, 0.5, 0.2), 'half, within the error half buys').toBe(0);
    expect(lostAt(160, 1 / 3, 0.5), 'a third, at the widest error simulated').toBe(0);
    // Control: the harness can register a loss at all.
    expect(lostAt(160, 0.9, 0.3), 'the harness cannot register a loss at all')
      .toBeGreaterThan(0);
  });
});

// `toleranceFor` and `separationForOnsets` both judge the distance between
// the same two notes, in different files, so the chain can accept a note it
// has already merged away.
describe('the grading window against the shortest value written', () => {
  it('is wider than the gap it is grading, at the tempos that read fastest', () => {
    // With tuplets the tolerance reaches up to twice the shortest written gap,
    // more than `TOLERANCE_BEATS` reasons about.
    const ratios = [96, 132, 160].map((tempo) => {
      const gap = Math.min(...takes(tempo, 200).map(shortestGap));
      return toleranceFor(beatSeconds(tempo)) / gap;
    });
    for (const ratio of ratios) expect(ratio).toBeGreaterThan(1);
    expect(ratios[2], '160 bpm').toBeGreaterThan(1.9);
  });

  it('scores a note played a whole subdivision late as half right', () => {
    // A note moved onto the next note's written time still aligns one-to-one
    // and scores 0.5: at this scale the score stops meaning anything.
    const take = takes(160, 200).reduce((a, b) => (shortestGap(b) < shortestGap(a) ? b : a));
    const gap = shortestGap(take);
    const at = take.findIndex((t, i) => i > 0 && Math.abs(t - take[i - 1] - gap) < 1e-9);
    const performance = [...take];
    performance[at - 1] += gap;

    const alignment = alignRhythm(take, [...performance].sort((a, b) => a - b), {
      beatSeconds: beatSeconds(160),
    });
    const moved = alignment.matched.find((m) => m.expectedIndex === at - 1);
    expect(moved, 'the displaced note went unmatched, which would be the honest answer')
      .toBeDefined();
    expect(alignment.missed, 'nothing was reported missing').toEqual([]);
    expect(alignment.extra, 'nothing was reported extra').toEqual([]);
    expect(moved!.score, 'a note a whole subdivision out still scores')
      .toBeGreaterThan(0.4);
  });
});

// From what the app writes to what it marks: detector onsets fed to
// `gradeRhythm`.
// No capture is involved; this is the synthetic tier (ADR 0034, ADR 0008).
// The claim is that the written rhythm survives detection and grading, not
// that a real instrument would.
describe('a perfect performance, played and heard', () => {
  /**
   * The exercise's own voices, struck, detected, and offered as taps.
   * `silenceBefore` is the recorded quiet before the take, as real capture has.
   */
  function gradeOf(
    exercise: RhythmExercise,
    options: {
      countIn: boolean; silenceBefore?: number;
      frequencyHz?: number; decaySeconds?: number;
      /** Derive the merge window from what was written, as a played path must. */
      fromTheWriting?: boolean;
    },
  ) {
    const silenceBefore = options.silenceBefore ?? 0.3;
    const voices = rhythmVoices(exercise, { countIn: options.countIn });
    const lead = (options.countIn ? leadInSeconds(exercise) : 0) + silenceBefore;
    const starts = voices.map((v) => v.start + silenceBefore);
    const signal = pluckSequence({
      atSeconds: starts, frequencyHz: options.frequencyHz ?? 220, seed: 7,
      seconds: Math.max(...starts) + 1, sampleRate: RATE,
      decaySeconds: options.decaySeconds ?? 0.4,
    });
    const taps = detectOnsets(signal, {
      sampleRate: RATE,
      minSeparationSeconds: options.fromTheWriting ? separationForOnsets(starts) : undefined,
    }).onsets
      .map((onset) => onset.timeSeconds - lead)
      // The count-in's own clicks are attacks too, and they are not taps.
      .filter((t) => t > -0.05);
    return gradeRhythm(exercise, { taps });
  }

  const exercises = (tempo: number, seeds: number) => Array.from(
    { length: seeds },
    (_, seed) => rhythmIdentification.generate({ seed, settings: at(tempo) }) as RhythmExercise,
  );

  it('is marked correct at the tempos a reader can follow', () => {
    for (const tempo of [60, 96, 132]) {
      for (const [seed, exercise] of exercises(tempo, 5).entries()) {
        expect(gradeOf(exercise, { countIn: true }).correct,
          `${tempo} bpm seed ${seed}: played exactly and marked wrong`).toBe(true);
      }
    }
  });

  /*
    The same requirement where a learner would meet it, for the same future
    path: a bar played exactly as written is marked wrong unless the window
    comes from the writing.
  */
  it('needs that window to mark a bar played exactly as right', () => {
    const sample = exercises(160, 8);
    for (const [seed, exercise] of sample.entries()) {
      expect(gradeOf(exercise, { countIn: true, fromTheWriting: true }).correct,
        `160 bpm seed ${seed}: played exactly and marked wrong`).toBe(true);
    }
    expect(sample.filter((e) => !gradeOf(e, { countIn: true }).correct).length,
      'the default window marked every bar right, so deriving one buys nothing')
      .toBeGreaterThan(0);
  });

  it('fails at 160 for the timing and not for the tone it was played in', () => {
    // The loss is not an artefact of the synthesised tone: the merge compares
    // onset times only, so it is asserted invariant across two far-apart timbres.
    const sample = exercises(160, 8);
    const bright = sample
      .filter((e) => gradeOf(e, { countIn: true, frequencyHz: 440, decaySeconds: 0.15 }).correct)
      .length;
    const dark = sample
      .filter((e) => gradeOf(e, { countIn: true, frequencyHz: 110, decaySeconds: 1.2 }).correct)
      .length;

    expect(bright, 'the tone changed how many bars survived').toBe(dark);
    expect(bright, 'every bar graded, so there is no loss to be invariant about')
      .toBeLessThan(sample.length);
  });

  it('needs audio before the first attack, which is not the count-in\'s doing', () => {
    // The detector needs audio before the first attack; real capture has it
    // (see `onsetDetector.test.ts`). The consequence one layer up: a take
    // trimmed to its first note is graded short.
    const sample = exercises(96, 6);
    const trimmed = sample
      .filter((exercise) => gradeOf(exercise, { countIn: false, silenceBefore: 0 }).correct)
      .length;
    const padded = sample
      .filter((exercise) => gradeOf(exercise, { countIn: false, silenceBefore: 0.3 }).correct)
      .length;

    expect(padded, 'leading silence did not help, so this measures something else')
      .toBe(sample.length);
    expect(trimmed, 'a buffer starting on the attack found it anyway')
      .toBeLessThan(padded);
  });

});
