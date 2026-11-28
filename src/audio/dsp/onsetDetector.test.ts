import { describe, expect, it } from 'vitest';
import {
  DEFAULT_SAMPLE_RATE, concat, faded, mix, noiseFloor, pluckSequence, pluckedString,
  sawtooth, scaled, silence, sine, startingAt,
} from '../testing/signals';
import { ONSET_FRAME_SECONDS, detectOnsets, frameSizeFor } from './onsetDetector';
import { isPow2 } from './fft';

function timesOf(signal: Float32Array, sampleRate = DEFAULT_SAMPLE_RATE): number[] {
  return detectOnsets(signal, { sampleRate }).onsets.map((o) => o.timeSeconds);
}

/** Largest gap between what was played and the nearest thing detected. */
function worstError(detected: readonly number[], played: readonly number[]): number {
  return Math.max(...played.map((p) =>
    Math.min(...detected.map((d) => Math.abs(d - p)))));
}

describe('sizing the analysis from the rate the hardware gave us', () => {
  it('is the 1024-sample frame at 44.1 kHz, and 2048 once the rate has doubled', () => {
    // Sizes only: the realised duration varies with rate, see the case below.
    expect(frameSizeFor(44_100)).toBe(1024);
    expect(frameSizeFor(48_000)).toBe(1024);
    expect(frameSizeFor(96_000)).toBe(2048);
    expect(ONSET_FRAME_SECONDS * 44_100).toBe(1024);
  });

  /**
   * A frame must be a power of two, so the duration is held only to within
   * √2 of the declared one, and the bound is tight. Swept, because the worst
   * case sits between the rates real hardware uses.
   */
  it('holds the frame within a factor of √2 of the duration it declares', () => {
    let worst = 1;
    let worstAt = 0;
    for (let rate = 8_000; rate <= 192_000; rate++) {
      const size = frameSizeFor(rate);
      expect(isPow2(size), `${rate} Hz gave a frame of ${size}, which no transform can take`)
        .toBe(true);
      const ratio = (size / rate) / ONSET_FRAME_SECONDS;
      const off = ratio > 1 ? ratio : 1 / ratio;
      if (off > worst) { worst = off; worstAt = rate; }
    }
    expect(worst, `${worstAt} Hz is off the declared frame by more than the nearer power of two`)
      .toBeLessThanOrEqual(Math.SQRT2 + 1e-12);
    // The bound is reached, so it measures this rule rather than any rule.
    // The tolerance is only the gap from sweeping whole hertz.
    expect(worst / Math.SQRT2, 'nothing reached the bound, so it says nothing about the rule')
      .toBeGreaterThan(1 - 1e-5);
  });

  it('hops a quarter of the frame, which is the resolution it can place an onset to', () => {
    const { frameSize, hopSize } = detectOnsets(silence(0.5), { sampleRate: DEFAULT_SAMPLE_RATE });
    expect(frameSize).toBe(1024);
    expect(hopSize).toBe(256);
  });
});

describe('finding the attacks in a performance', () => {
  // Nothing is struck at t=0: flux cannot see an attack in the first frame
  // (asserted below), and real capture is running before anyone plays.
  const played = [0.1, 0.35, 0.7, 0.9, 1.4];

  it('finds every pluck and invents none', () => {
    const signal = pluckSequence({
      atSeconds: played, frequencyHz: 196, seed: 601, seconds: 2, decaySeconds: 2,
    });
    expect(timesOf(signal).length).toBe(played.length);
  });

  it('places each attack within a hop or two of where it was struck', () => {
    const signal = pluckSequence({
      atSeconds: played, frequencyHz: 196, seed: 601, seconds: 2, decaySeconds: 2,
    });
    expect(worstError(timesOf(signal), played)).toBeLessThan(0.02);
  });

  // Why spectral flux and not a level envelope: a string struck over a
  // ringing one barely moves the level but adds new partials.
  it('hears a note struck over one that is still ringing', () => {
    const rate = DEFAULT_SAMPLE_RATE;
    const ringing = startingAt(pluckedString({
      frequencyHz: 98, seconds: 2, seed: 603, decaySeconds: 6, amplitude: 0.6,
    }), 0.2, rate);
    const over = startingAt(
      pluckedString({ frequencyHz: 147, seconds: 1, seed: 605, amplitude: 0.25 }), 0.7, rate);
    const detected = timesOf(mix(ringing, over));
    expect(detected.length).toBe(2);
    expect(worstError(detected, [0.2, 0.7])).toBeLessThan(0.02);
  });

  it('reports one onset per attack rather than one per frame it stays loud for', () => {
    const single = startingAt(pluckedString({ frequencyHz: 110, seconds: 1.5, seed: 607 }), 0.2);
    expect(timesOf(single).length).toBe(1);
  });

  it('counts sixteenths at 160 bpm, which is faster than anybody sight-reads', () => {
    const beat = 60 / 160;
    const sixteenths = Array.from({ length: 12 }, (_, i) => 0.1 + (i * beat) / 4);
    const signal = pluckSequence({
      atSeconds: sixteenths, frequencyHz: 294, seed: 611, seconds: 2.5, decaySeconds: 1,
    });
    const detected = timesOf(signal);
    expect(detected.length).toBe(sixteenths.length);
    expect(worstError(detected, sixteenths)).toBeLessThan(0.02);
  });
});

describe('what is not an onset', () => {
  it('finds nothing in silence', () => {
    expect(timesOf(silence(2))).toEqual([]);
  });

  it('finds nothing in a steady room', () => {
    expect(timesOf(noiseFloor({ seconds: 2, seed: 701, levelDbfs: -45 }))).toEqual([]);
  });

  // The flux of a sustained tone is flat, so only its beginning should show.
  it('finds only the start of a tone that is simply held', () => {
    const held = concat(silence(0.3), sine({ frequencyHz: 220, seconds: 1.5 }));
    const detected = timesOf(held);
    expect(detected.length).toBe(1);
    expect(detected[0]).toBeCloseTo(0.3, 1);
  });

  // Flux measures a rise over the previous frame, so an attack in the first
  // frame is invisible; the same pluck slightly later is found. A boundary,
  // not an outage, and one the app does not produce.
  it('cannot find an attack that fell before the first frame, and says so by silence', () => {
    const atZero = pluckSequence({
      atSeconds: [0], frequencyHz: 196, seed: 607, seconds: 1, decaySeconds: 2,
    });
    expect(timesOf(atZero)).toEqual([]);

    const leadIn = pluckSequence({
      atSeconds: [0.2], frequencyHz: 196, seed: 607, seconds: 1.2, decaySeconds: 2,
    });
    const found = timesOf(leadIn);
    expect(found).toHaveLength(1);
    expect(worstError(found, [0.2])).toBeLessThan(0.02);
  });

  /**
   * A threshold built only from the flux curve sits near zero on a steady
   * tone, so numerical wobble clears it. The fixture must contain no event
   * at all: a tone starting after silence lifts the average enough to hide it.
   */
  it('invents nothing inside a tone that is simply sounding', () => {
    expect(timesOf(sine({ frequencyHz: 220, seconds: 1 }))).toEqual([]);
    expect(timesOf(sine({ frequencyHz: 440, seconds: 1 }))).toEqual([]);
    expect(timesOf(sawtooth({ frequencyHz: 196, seconds: 1 }))).toEqual([]);
  });

  it('invents nothing inside a tone over a room it is barely louder than', () => {
    const held = mix(
      sine({ frequencyHz: 220, seconds: 1.5 }),
      noiseFloor({ seconds: 1.5, seed: 705, levelDbfs: -50 }));
    expect(timesOf(held)).toEqual([]);
  });

  // The floor is a ratio: an absolute level would hold at one input gain and
  // fail at the next (the tuner's ADR 0002).
  it('invents nothing inside a steady tone 30 dB quieter either', () => {
    const quiet = scaled(sine({ frequencyHz: 220, seconds: 1 }), 10 ** (-30 / 20));
    expect(timesOf(quiet)).toEqual([]);
  });

  // Asks the detector which term does the work: with the floor off, the
  // steady tone produces onsets again.
  it('is the spectral floor and not the other two terms that silences it', () => {
    const held = sine({ frequencyHz: 220, seconds: 1 });
    const unfloored = detectOnsets(held, {
      sampleRate: DEFAULT_SAMPLE_RATE, spectralFloor: 0,
    });
    expect(unfloored.onsets.length).toBeGreaterThan(0);
  });
});

// Half-wave rectification should keep a fall from reading as an attack.
// Swept over a grid, because a single fixture can land on a cell that passes.
describe('a release, which is not an attack', () => {
  const FREQUENCIES = [110, 294, 440, 880];
  const DURATIONS = [0.9, 1.1, 1.5];

  /** How many of the grid report anything at all for a release this long. */
  function gridHearing(releaseSeconds: number): number {
    let heard = 0;
    for (const frequencyHz of FREQUENCIES) {
      for (const seconds of DURATIONS) {
        const released = faded(sine({ frequencyHz, seconds }), { outSeconds: releaseSeconds });
        if (timesOf(released).length > 0) heard++;
      }
    }
    return heard;
  }
  const gridSize = FREQUENCIES.length * DURATIONS.length;

  it('ignores a release far shorter than the analysis frame', () => {
    for (const fraction of [1 / 8, 1 / 4, 1 / 2]) {
      expect(gridHearing(ONSET_FRAME_SECONDS * fraction)).toBe(0);
    }
  });

  it('ignores a release far longer than the analysis frame', () => {
    for (const multiple of [2, 3, 4]) {
      expect(gridHearing(ONSET_FRAME_SECONDS * multiple)).toBe(0);
    }
  });

  /**
   * KNOWN DEFECT: a release about one analysis frame long is reported as an
   * onset. A raised-cosine release inside one frame smears energy across the
   * spectrum, a genuine rise that rectification cannot filter. Not fixed
   * without a recording of a real instrument release to measure against.
   * Keyed to `ONSET_FRAME_SECONDS` so changing the frame re-asks the question.
   */
  it('hears a release the length of the analysis frame, which it should not', () => {
    expect(gridHearing(ONSET_FRAME_SECONDS)).toBeGreaterThan(gridSize / 2);
  });
});

// A floor that silences a held tone could also silence a soft attack, which
// reads as the player not having played.
describe('what the floor must not cost', () => {
  it('still hears a pluck a fifth of the amplitude of the room it sits in', () => {
    const room = noiseFloor({ seconds: 2, seed: 901, levelDbfs: -60 });
    const faint = startingAt(
      pluckedString({ frequencyHz: 220, seconds: 1.4, seed: 903, amplitude: 0.005 }), 0.5);
    const detected = timesOf(mix(room, faint));
    expect(detected).toHaveLength(1);
    expect(worstError(detected, [0.5])).toBeLessThan(0.02);
  });

  // A bowed or blown note has no strike, only a crescendo, and must still be found.
  it('still hears a note that fades in over 100 ms rather than being struck', () => {
    const bowed = concat(
      silence(0.3), faded(sine({ frequencyHz: 220, seconds: 0.8 }), {
        inSeconds: 0.1, outSeconds: 0.05,
      }),
      silence(0.1), faded(sine({ frequencyHz: 294, seconds: 0.8 }), {
        inSeconds: 0.1, outSeconds: 0.05,
      }));
    expect(timesOf(bowed)).toHaveLength(2);
  });
});

describe('the same performance at a different gain', () => {
  // Everything in the threshold is a ratio, or the detector would need
  // retuning per input source and so per phone.
  it('finds the same attacks 30 dB quieter', () => {
    const played = [0.1, 0.5, 0.8, 1.3];
    const signal = pluckSequence({
      atSeconds: played, frequencyHz: 220, seed: 801, seconds: 2, decaySeconds: 2,
    });
    const loud = timesOf(signal);
    const quiet = timesOf(scaled(signal, 10 ** (-30 / 20)));
    expect(quiet).toEqual(loud);
  });

  it('finds the same attacks at 48 kHz as at 44.1 kHz', () => {
    const played = [0.1, 0.5, 0.8];
    const at = (rate: number) => timesOf(pluckSequence({
      atSeconds: played, frequencyHz: 220, seed: 803, seconds: 1.5, sampleRate: rate,
    }), rate);
    expect(at(48_000).length).toBe(played.length);
    expect(worstError(at(48_000), at(44_100))).toBeLessThan(0.01);
  });
});

describe('signals too short to analyse', () => {
  it('returns nothing rather than throwing when there is barely a frame', () => {
    const analysis = detectOnsets(silence(0.01), { sampleRate: DEFAULT_SAMPLE_RATE });
    expect(analysis.onsets).toEqual([]);
    expect(analysis.flux.length).toBe(0);
  });

  it('refuses a sample rate that cannot be one', () => {
    expect(() => detectOnsets(silence(1), { sampleRate: 0 })).toThrow(/must be positive/);
  });
});
