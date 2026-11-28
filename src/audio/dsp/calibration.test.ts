import { describe, expect, it } from 'vitest';
import {
  RECORDER_BUFFER_FRAMES, estimateInputLatency, type CalibrationTrial,
} from './calibration';
import { detectOnsets } from './onsetDetector';
import { concat, noiseFloor, pluckedString, silence } from '../testing/signals';

// The estimator against recordings built with a known latency. Proves the
// arithmetic and the refusals, nothing about a real device. Clicks are
// plucked strings, not impulses, which an onset detector finds too easily (ADR 0008).

const RATE = 44_100;

/** A click: short, bright, and gone before the next one. */
function click(): Float32Array {
  return pluckedString({ frequencyHz: 1760, seconds: 0.08, sampleRate: RATE, seed: 7 });
}

/** A recording of `count` clicks, each arriving `latency` after it was emitted. */
function recording(options: {
  count: number;
  latencySeconds: number;
  gapSeconds?: number;
  /** Per-click jitter, in seconds, applied in order. */
  jitter?: readonly number[];
  noiseDbfs?: number;
}): { samples: Float32Array; trials: CalibrationTrial[] } {
  const gap = options.gapSeconds ?? 1;
  const trials: CalibrationTrial[] = [];
  const parts: Float32Array[] = [];
  let writtenSeconds = 0;

  for (let i = 0; i < options.count; i++) {
    const emittedAtSeconds = 0.25 + i * gap;
    const jitter = options.jitter?.[i] ?? 0;
    const arrivesAt = emittedAtSeconds + options.latencySeconds + jitter;
    parts.push(silence(arrivesAt - writtenSeconds, RATE));
    const c = click();
    parts.push(c);
    writtenSeconds = arrivesAt + c.length / RATE;
    trials.push({ emittedAtSeconds });
  }
  parts.push(silence(0.5, RATE));

  let samples = concat(...parts);
  if (options.noiseDbfs !== undefined) {
    const floor = noiseFloor({
      seconds: samples.length / RATE, sampleRate: RATE, levelDbfs: options.noiseDbfs, seed: 11,
    });
    const mixed = new Float32Array(samples.length);
    for (let i = 0; i < samples.length; i++) mixed[i] = samples[i] + floor[i];
    samples = mixed;
  }
  return { samples, trials };
}

describe('measuring the round trip', () => {
  it('recovers a latency it was given', () => {
    for (const latencySeconds of [0.02, 0.05, 0.12, 0.2]) {
      const { samples, trials } = recording({ count: 5, latencySeconds });
      const out = estimateInputLatency({ samples, sampleRate: RATE, trials });

      expect(out.ok, `${latencySeconds}s was refused`).toBe(true);
      if (!out.ok) continue;
      // Within an onset frame's resolution, the precision the method has.
      expect(out.latencySeconds).toBeCloseTo(latencySeconds, 2);
      expect(out.heard).toBe(5);
      expect(out.sent).toBe(5);
    }
  });

  it('is unbothered by a noise floor a room would have', () => {
    const { samples, trials } = recording({ count: 5, latencySeconds: 0.08, noiseDbfs: -50 });
    const out = estimateInputLatency({ samples, sampleRate: RATE, trials });
    expect(out.ok).toBe(true);
    if (out.ok) expect(out.latencySeconds).toBeCloseTo(0.08, 2);
  });

  // The middle, not the mean: one late click must barely move the answer.
  it('ignores one trial that went wrong', () => {
    const { samples, trials } = recording({
      count: 5, latencySeconds: 0.06, jitter: [0, 0, 0.25, 0, 0],
    });
    const out = estimateInputLatency({ samples, sampleRate: RATE, trials });
    expect(out.ok).toBe(true);
    if (out.ok) expect(out.latencySeconds).toBeCloseTo(0.06, 2);
  });

  it('reports a spread that narrows when the trials agree', () => {
    const tight = recording({ count: 7, latencySeconds: 0.08 });
    const loose = recording({
      count: 7, latencySeconds: 0.08, jitter: [0, 0.006, -0.005, 0.007, -0.006, 0.005, 0],
    });
    const a = estimateInputLatency({ ...tight, sampleRate: RATE });
    const b = estimateInputLatency({ ...loose, sampleRate: RATE });

    expect(a.ok && b.ok).toBe(true);
    if (!a.ok || !b.ok) return;
    expect(a.spreadSeconds).toBeLessThan(b.spreadSeconds);
  });
});

describe('refusing to answer', () => {
  // Refusals matter more than the measurement: a wrong offset is applied
  // silently to every later attempt; a missing one is visibly absent.
  it('says nothing was heard when the recording is empty', () => {
    const out = estimateInputLatency({
      samples: silence(3, RATE), sampleRate: RATE,
      trials: [{ emittedAtSeconds: 0.25 }, { emittedAtSeconds: 1.25 }, { emittedAtSeconds: 2.25 }],
    });
    expect(out.ok).toBe(false);
    if (!out.ok) expect(out.reason).toBe('nothing-heard');
  });

  it('says too few when most of the clicks did not come back', () => {
    // Five sent, one heard: the recording holds a single click.
    const { samples } = recording({ count: 1, latencySeconds: 0.05 });
    const trials = Array.from({ length: 5 }, (_, i) => ({ emittedAtSeconds: 0.25 + i }));
    const out = estimateInputLatency({ samples, sampleRate: RATE, trials });
    expect(out.ok).toBe(false);
    if (!out.ok) {
      expect(out.reason).toBe('too-few');
      expect(out.sent).toBe(5);
    }
  });

  it('says inconsistent when the trials disagree by more than the answer is worth', () => {
    const { samples, trials } = recording({
      count: 6, latencySeconds: 0.08,
      jitter: [-0.05, 0.05, -0.04, 0.045, -0.05, 0.05],
    });
    const out = estimateInputLatency({ samples, sampleRate: RATE, trials });
    expect(out.ok).toBe(false);
    if (!out.ok) expect(out.reason).toBe('inconsistent');
  });

  it('says implausible rather than reporting a delay no device has', () => {
    const { samples, trials } = recording({ count: 4, latencySeconds: 0.55, gapSeconds: 2 });
    const out = estimateInputLatency({ samples, sampleRate: RATE, trials });
    expect(out.ok).toBe(false);
    if (!out.ok) expect(out.reason).toBe('implausible');
  });

  // One click is not a measurement; a lowered bar would return `ok` with zero spread.
  it('refuses a run too short to have a middle, however few were sent', () => {
    for (const count of [1, 2]) {
      const { samples, trials } = recording({ count, latencySeconds: 0.075 });
      const out = estimateInputLatency({ samples, sampleRate: RATE, trials });
      expect(out.ok, `${count} trial(s) was accepted`).toBe(false);
      if (!out.ok) expect(out.reason).toBe('too-few');
    }
  });

  it('refuses an empty run rather than dividing by nothing', () => {
    const out = estimateInputLatency({ samples: silence(1, RATE), sampleRate: RATE, trials: [] });
    expect(out.ok).toBe(false);
    if (!out.ok) expect(out.reason).toBe('too-few');
  });
});

describe('matching clicks to what came back', () => {
  // ADR 0009's rejected mistake in calibration form: one loud noise must
  // not answer every trial.
  it('never counts more clicks than there were sounds to hear', () => {
    // Counted against detected onsets, not clicks played: a plucked string
    // can yield more than one onset. The invariant is that no onset answers twice.
    const { samples } = recording({ count: 1, latencySeconds: 0.05 });
    const { onsets } = detectOnsets(samples, { sampleRate: RATE });
    const trials = Array.from({ length: 8 }, (_, i) => ({ emittedAtSeconds: 0.25 + i * 0.05 }));

    // Pins that premise, and stops the assertions below passing on nothing found.
    expect(onsets.length).toBeGreaterThan(1);

    const out = estimateInputLatency({ samples, sampleRate: RATE, trials });
    expect(out.heard).toBeLessThanOrEqual(onsets.length);
    expect(out.heard).toBeLessThan(trials.length);
  });

  it('does not credit a click with a noise that arrived before it', () => {
    // The sound is at ~0.3 s and the click is emitted at 2 s, so there is
    // nothing after it: a matcher ignoring direction would report -1.7 s.
    const { samples } = recording({ count: 1, latencySeconds: 0.05 });
    const out = estimateInputLatency({
      samples, sampleRate: RATE, trials: [{ emittedAtSeconds: 2 }],
    });
    expect(out.ok).toBe(false);
    if (!out.ok) expect(out.heard).toBe(0);
  });
});

/**
 * ADR 0025's lead: if the recording's true zero is one recorder buffer away
 * from the assumed one, every delta in the run shifts by the same amount.
 * Checked here as arithmetic: one recording read with the zero right and wrong.
 */
const PROCESSOR_FRAMES = RECORDER_BUFFER_FRAMES;
const ONE_BUFFER_SECONDS = PROCESSOR_FRAMES / RATE;

/** The same run, told its first sample is `frames` later than it is. */
function zeroLateBy(samples: Float32Array, frames: number): Float32Array {
  return samples.slice(frames);
}

describe('a recording whose zero is one buffer out', () => {
  // One recording read twice is the claim. Built once at describe scope for cost.
  const { samples, trials } = recording({
    count: 6,
    latencySeconds: 0.16,
    jitter: [0, 0.002, -0.001, 0.003, -0.002, 0.001],
  });
  const honest = estimateInputLatency({ samples, sampleRate: RATE, trials });
  const late = estimateInputLatency({
    samples: zeroLateBy(samples, PROCESSOR_FRAMES), sampleRate: RATE, trials,
  });

  it('moves the whole answer by exactly one buffer', () => {
    expect(honest.ok && late.ok).toBe(true);
    if (!honest.ok || !late.ok) return;

    // Quantised, not scattered: the shift is the buffer.
    expect(honest.latencySeconds - late.latencySeconds).toBeCloseTo(ONE_BUFFER_SECONDS, 2);
  });

  it('reports the same confidence either way, because every trial moved together', () => {
    // The finding: the spread is an interquartile measure within a run, and
    // a constant shift leaves it identical. It cannot see this error in principle.
    if (!honest.ok || !late.ok) throw new Error('both should answer');

    expect(late.spreadSeconds).toBeCloseTo(honest.spreadSeconds, 6);
    expect(late.heard).toBe(honest.heard);
  });

  it('answers confidently in both cases, so nothing refuses the wrong one', () => {
    // Both pass the plausibility and spread checks, so the user sees an
    // error bar that is not about the error.
    for (const frames of [0, PROCESSOR_FRAMES]) {
      const out = estimateInputLatency({
        samples: zeroLateBy(samples, frames), sampleRate: RATE, trials,
      });
      expect(out.ok, `frames ${frames}`).toBe(true);
    }
  });

  it('is wrong by far more than the ± it prints', () => {
    // An error bar claims how wrong the answer might be; this is out by over ten times.
    if (!honest.ok || !late.ok) throw new Error('both should answer');

    const error = Math.abs(honest.latencySeconds - late.latencySeconds);
    expect(error / late.spreadSeconds).toBeGreaterThan(10);
  });
});

describe('an error every trial shares', () => {
  it('is invisible to the spread at any size, which is the general shape', () => {
    // ADRs 0019 and 0025: a shared error is invisible to the spread. Swept
    // over offsets, since the claim is that size does not matter.
    const { samples, trials } = recording({
      count: 6,
      latencySeconds: 0.2,
      jitter: [0, 0.002, -0.001, 0.003, -0.002, 0.001],
    });
    const honest = estimateInputLatency({ samples, sampleRate: RATE, trials });
    if (!honest.ok) throw new Error('the undisturbed run should answer');

    for (const frames of [512, 1024, 2048, 4096, 8192]) {
      const out = estimateInputLatency({
        samples: zeroLateBy(samples, frames), sampleRate: RATE, trials,
      });
      expect(out.ok, `frames ${frames}`).toBe(true);
      if (!out.ok) continue;
      // The answer moves by the offset...
      expect(honest.latencySeconds - out.latencySeconds).toBeCloseTo(frames / RATE, 2);
      // ...and the confidence does not move at all.
      expect(out.spreadSeconds).toBeCloseTo(honest.spreadSeconds, 6);
    }
  });
});
