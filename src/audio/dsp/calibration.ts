import { detectOnsets, type Onset } from './onsetDetector';
import type { Samples } from './fft';

/**
 * Measuring the input round trip, which the browser does not expose. See ADR 0014.
 *
 * Emit clicks at known moments and see when they come back. Pure, so the
 * estimator is testable against synthesised signals with known offsets.
 */

/** One click, and where the capture says it landed. */
export interface CalibrationTrial {
  /**
   * When the click was scheduled, on the same timeline as the recording's
   * first sample. The estimator cannot check this; an error shifts every
   * trial equally and looks like a plausible latency.
   */
  emittedAtSeconds: number;
}

export interface CalibrationInput {
  samples: Samples;
  /** Measured, not assumed: whatever the capture layer reports. */
  sampleRate: number;
  trials: readonly CalibrationTrial[];
}

export type CalibrationOutcome =
  | {
    ok: true;
    /** What to subtract from a captured attack's time. Always positive. */
    latencySeconds: number;
    /** Half the interquartile range, as an honest ± for the user. */
    spreadSeconds: number;
    /** How many clicks were heard, out of how many were sent. */
    heard: number;
    sent: number;
  }
  | { ok: false; reason: CalibrationFailure; heard: number; sent: number };

export type CalibrationFailure =
  /** Nothing came back loud enough to be an attack. */
  | 'nothing-heard'
  /** Too few clicks landed to trust a median. */
  | 'too-few'
  /** The clicks disagree by more than the thing being measured. */
  | 'inconsistent'
  /** A delay no device has; the detector found something else. */
  | 'implausible';

/**
 * How much trials may disagree before the result is refused. A bad offset is
 * worse than none, since it looks authoritative.
 */
const MAX_SPREAD_SECONDS = 0.025;

/**
 * The longest a real round trip can take; beyond it the detector found
 * something else. No floor: `matchDeltas` drops negative deltas, so a
 * mismatched clock shows up as `nothing-heard` instead.
 */
const MAX_PLAUSIBLE_SECONDS = 0.5;

/** Below this many usable trials a median is one opinion wearing a crowd's hat. */
const MIN_TRIALS = 3;

/**
 * How many frames the capture layer buffers before handing them over.
 *
 * Lives in `dsp/` so `capture/` can import it and the number is written once.
 * A one-buffer error in the trial timeline shifts every delta equally without
 * widening the spread.
 */
export const RECORDER_BUFFER_FRAMES = 4096;

/**
 * How far after its click an onset may be and still be its echo: wider than
 * any plausible latency, narrower than the gap between clicks.
 */
const MATCH_WINDOW_SECONDS = 0.6;

export function estimateInputLatency(input: CalibrationInput): CalibrationOutcome {
  const { samples, sampleRate, trials } = input;
  const sent = trials.length;
  if (sent === 0) return { ok: false, reason: 'too-few', heard: 0, sent: 0 };

  const { onsets } = detectOnsets(samples, { sampleRate });
  if (onsets.length === 0) return { ok: false, reason: 'nothing-heard', heard: 0, sent };

  const deltas = matchDeltas(trials, onsets);
  if (deltas.length === 0) return { ok: false, reason: 'nothing-heard', heard: 0, sent };
  // Not `Math.min(MIN_TRIALS, sent)`: that would let a single click pass with
  // a spread of zero.
  if (deltas.length < MIN_TRIALS) {
    return { ok: false, reason: 'too-few', heard: deltas.length, sent };
  }

  const sorted = [...deltas].sort((a, b) => a - b);
  const latencySeconds = median(sorted);
  // Half the interquartile range rather than a standard deviation: one bad
  // trial should widen the reported uncertainty, not dominate it.
  const spreadSeconds = (quantile(sorted, 0.75) - quantile(sorted, 0.25)) / 2;

  if (latencySeconds > MAX_PLAUSIBLE_SECONDS) {
    return { ok: false, reason: 'implausible', heard: deltas.length, sent };
  }
  if (spreadSeconds > MAX_SPREAD_SECONDS) {
    return { ok: false, reason: 'inconsistent', heard: deltas.length, sent };
  }
  return { ok: true, latencySeconds, spreadSeconds, heard: deltas.length, sent };
}

/**
 * Each click paired with the first onset after it, and each onset used once,
 * so one loud noise cannot satisfy every trial (see ADR 0009).
 */
function matchDeltas(
  trials: readonly CalibrationTrial[], onsets: readonly Onset[],
): number[] {
  const taken = new Set<number>();
  const deltas: number[] = [];
  // In time order, so an earlier click gets first claim on a shared onset.
  const ordered = [...trials].sort((a, b) => a.emittedAtSeconds - b.emittedAtSeconds);

  for (const trial of ordered) {
    for (let i = 0; i < onsets.length; i++) {
      if (taken.has(i)) continue;
      const delta = onsets[i].timeSeconds - trial.emittedAtSeconds;
      if (delta < 0) continue;
      if (delta > MATCH_WINDOW_SECONDS) break;
      taken.add(i);
      deltas.push(delta);
      break;
    }
  }
  return deltas;
}

function median(sorted: readonly number[]): number {
  return quantile(sorted, 0.5);
}

/** Linear interpolation between neighbours, on an already-sorted array. */
function quantile(sorted: readonly number[], q: number): number {
  if (sorted.length === 1) return sorted[0];
  const at = (sorted.length - 1) * q;
  const lo = Math.floor(at);
  const hi = Math.ceil(at);
  return lo === hi ? sorted[lo] : sorted[lo] + (sorted[hi] - sorted[lo]) * (at - lo);
}

/** What to tell the user, which is the only reason the failures are named. */
export const CALIBRATION_MESSAGES: Record<CalibrationFailure, string> = {
  'nothing-heard':
    'Nothing came back. Check the microphone is allowed and that the sound is '
    + 'playing out loud rather than through headphones.',
  'too-few':
    'Only some of the clicks came back. Try again somewhere quieter, or turn '
    + 'the volume up.',
  inconsistent:
    'The clicks came back at different delays, so there is no one number to '
    + 'use. Something else may be making noise nearby.',
  implausible:
    'That measured longer than any device takes, so it probably heard '
    + 'something else. Try again in a quieter room.',
};
