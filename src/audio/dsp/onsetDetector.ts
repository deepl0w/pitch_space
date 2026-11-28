/**
 * Where the notes started.
 *
 * Half-wave rectified spectral flux: a note ending is a fall, not an onset.
 * Flux rather than a level envelope because a new pluck over a ringing note
 * barely moves the level but adds new partials.
 *
 * These constants were tuned only against synthesised plucks, not
 * recordings (see the tuner's ADR 0008 on what that is worth); re-measure
 * them, the threshold first, before trusting them on real playing.
 */

import { Fft, type Samples, hannWindow, nearestPow2 } from './fft';

export interface Onset {
  /** Seconds from the start of the signal. */
  timeSeconds: number;
  /** Height of the flux peak over its local threshold; bigger is clearer. */
  strength: number;
}

export interface OnsetOptions {
  /** Measured, not assumed: whatever the capture layer reports. */
  sampleRate: number;
  frameSize?: number;
  hopSize?: number;
  /** Half-width of the window the adaptive threshold takes its median over. */
  medianSpanSeconds?: number;
  /** How far above the local median a peak has to stand. */
  thresholdFactor?: number;
  /** How far above the whole signal's average flux a peak has to stand. */
  thresholdFloor?: number;
  /**
   * What fraction of the frame's own spectrum has to be new. The only term
   * not computed from the flux curve, so the only one that can tell a steady tone from an attack.
   */
  spectralFloor?: number;
  /** Two peaks closer than this are one attack seen twice. */
  minSeparationSeconds?: number;
}

export interface OnsetAnalysis {
  onsets: Onset[];
  /** The novelty curve itself, one value per frame, for tests and tuning. */
  flux: Float64Array;
  threshold: Float64Array;
  frameSize: number;
  hopSize: number;
  /** Time of frame `i`, which is its centre. See `onsetTime` below. */
  frameTimeSeconds: (frame: number) => number;
}

/**
 * The analysis frame, as a duration: short, because this asks *when*, and
 * a longer frame smears the attack. In seconds because the browser picks the
 * rate; `nearestPow2` keeps the realised frame within √2 of it (see
 * `onsetDetector.test.ts`).
 */
export const ONSET_FRAME_SECONDS = 1024 / 44_100;

// A quarter of the frame.
const ONSET_HOP_FRACTION = 4;

/**
 * Two attacks closer together than this are the same attack, which stops a
 * plectrum double-triggering.
 *
 * It does swallow the shortest tuplets the rhythm generator writes (see
 * `heard.test.ts` in `exercises/rhythm-id/`). Lowering it is not the fix,
 * since a piano's attack cluster wants a wider window; callers that know the
 * tempo can pass `minSeparationSeconds`.
 */
export const MIN_SEPARATION_SECONDS = 0.05;

/**
 * Half-width of the median window: wide enough for the threshold to follow
 * the music, narrow enough not to follow a single note.
 */
const MEDIAN_SPAN_SECONDS = 0.1;

/** A peak must stand this far above the local median to count. */
const THRESHOLD_FACTOR = 1.5;

/**
 * …and this far above the average flux of the whole signal, so a noise floor
 * in near-silence does not clear `factor × 0`. Relative rather than absolute,
 * so gain does not change the answer (the tuner's ADR 0002).
 */
const THRESHOLD_FLOOR = 1;

/**
 * …and this much of the frame's own spectrum has to be *new*.
 *
 * On a steady tone the other two terms compare wobble with wobble and
 * invent attacks. This compares the flux with the L1 norm of the frame's
 * own spectrum, which is gain-invariant. Set nearer the held-tone side of
 * the gap, because the attack side has only synthetic evidence. An attack
 * inside the very first frame is not reported. See docs/adr/0008.
 */
const THRESHOLD_SPECTRAL_FLOOR = 0.01;

export function frameSizeFor(sampleRate: number): number {
  return nearestPow2(ONSET_FRAME_SECONDS * sampleRate);
}

function median(values: Float64Array, from: number, to: number, scratch: Float64Array): number {
  const count = to - from;
  for (let i = 0; i < count; i++) scratch[i] = values[from + i];
  const slice = scratch.subarray(0, count).sort();
  const middle = count >> 1;
  return count % 2 === 1 ? slice[middle] : (slice[middle - 1] + slice[middle]) / 2;
}

/**
 * Half-wave rectified spectral flux, frame by frame, with an adaptive
 * threshold and peak picking.
 *
 * The time reported is the *centre* of the frame: a Hann window weights its
 * middle, so the frame start would put every onset half a frame early.
 */
export function detectOnsets(samples: Samples, options: OnsetOptions): OnsetAnalysis {
  const { sampleRate } = options;
  if (!Number.isFinite(sampleRate) || sampleRate <= 0) {
    throw new Error(`Sample rate must be positive, got ${sampleRate}`);
  }
  const frameSize = options.frameSize ?? frameSizeFor(sampleRate);
  const hopSize = options.hopSize ?? Math.max(1, Math.round(frameSize / ONSET_HOP_FRACTION));
  const medianSpanSeconds = options.medianSpanSeconds ?? MEDIAN_SPAN_SECONDS;
  const thresholdFactor = options.thresholdFactor ?? THRESHOLD_FACTOR;
  const thresholdFloor = options.thresholdFloor ?? THRESHOLD_FLOOR;
  const spectralFloor = options.spectralFloor ?? THRESHOLD_SPECTRAL_FLOOR;
  const minSeparationSeconds = options.minSeparationSeconds ?? MIN_SEPARATION_SECONDS;

  const frameTimeSeconds = (frame: number) => (frame * hopSize + frameSize / 2) / sampleRate;

  const frames = samples.length < frameSize
    ? 0
    : Math.floor((samples.length - frameSize) / hopSize) + 1;
  const flux = new Float64Array(Math.max(0, frames));
  const threshold = new Float64Array(flux.length);
  // L1 norm of each frame's spectrum, the total the flux is a fraction of.
  const spectralSum = new Float64Array(flux.length);
  const empty: OnsetAnalysis = {
    onsets: [], flux, threshold, frameSize, hopSize, frameTimeSeconds,
  };
  if (frames < 3) return empty;

  const fft = new Fft(frameSize);
  const window = hannWindow(frameSize);
  const windowed = new Float64Array(frameSize);
  const bins = frameSize / 2 + 1;
  let previous = new Float64Array(bins);
  let current = new Float64Array(bins);

  for (let t = 0; t < frames; t++) {
    const start = t * hopSize;
    for (let i = 0; i < frameSize; i++) windowed[i] = samples[start + i] * window[i];
    fft.magnitudes(windowed, current);

    let magnitude = 0;
    for (let k = 0; k < bins; k++) magnitude += current[k];
    spectralSum[t] = magnitude;

    if (t > 0) {
      let rise = 0;
      for (let k = 0; k < bins; k++) {
        const change = current[k] - previous[k];
        if (change > 0) rise += change;
      }
      flux[t] = rise;
    }
    const swap = previous;
    previous = current;
    current = swap;
  }

  let total = 0;
  for (let t = 0; t < frames; t++) total += flux[t];
  const average = total / frames;
  if (average === 0) return empty;

  const span = Math.max(1, Math.round((medianSpanSeconds * sampleRate) / hopSize));
  const scratch = new Float64Array(2 * span + 1);
  for (let t = 0; t < frames; t++) {
    const from = Math.max(0, t - span);
    const to = Math.min(frames, t + span + 1);
    threshold[t] = thresholdFactor * median(flux, from, to, scratch)
      + thresholdFloor * average
      + spectralFloor * spectralSum[t];
  }

  // A peak, not merely a crossing, or one attack reports once per frame
  // while it stays above the threshold.
  const onsets: Onset[] = [];
  for (let t = 1; t < frames - 1; t++) {
    if (flux[t] <= threshold[t]) continue;
    if (flux[t] < flux[t - 1] || flux[t] < flux[t + 1]) continue;
    const last = onsets[onsets.length - 1];
    const strength = flux[t] - threshold[t];
    if (last !== undefined && frameTimeSeconds(t) - last.timeSeconds < minSeparationSeconds) {
      // Keep the clearer of the two peaks.
      if (strength > last.strength) {
        onsets[onsets.length - 1] = { timeSeconds: frameTimeSeconds(t), strength };
      }
      continue;
    }
    onsets.push({ timeSeconds: frameTimeSeconds(t), strength });
  }

  return { onsets, flux, threshold, frameSize, hopSize, frameTimeSeconds };
}
