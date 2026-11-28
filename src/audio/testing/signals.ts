/**
 * Synthesised audio for the DSP tests. Leads with a plucked string rather
 * than a sine, because a sine has no attack, decay or weakening fundamental
 * and so cannot expose the defects a real note does (tuner ADR 0008).
 * Every randomised signal is seeded, so failures reproduce (ADR 0002).
 */

import { makeRng, type Rng } from '../../theory/rng';

/** Default sample rate; a round number, not a measurement. */
export const DEFAULT_SAMPLE_RATE = 44_100;

export interface ToneSpec {
  frequencyHz: number;
  seconds: number;
  sampleRate?: number;
  /** Peak amplitude after normalisation, in [0, 1]. */
  amplitude?: number;
}

export interface PluckSpec extends ToneSpec {
  /** Spends this seed on the excitation burst. Same seed, same pluck. */
  seed: number;
  /** Nominal time to fall 60 dB; high notes die sooner, as on a real string. */
  decaySeconds?: number;
  /** 1 is a hard plectrum, towards 0 a thumb: which partials are present at the attack. */
  brightness?: number;
  /** How many two-point averages the loop closes through; more stages dull the note faster. */
  damping?: number;
  /** Pick-transient amplitude relative to the string's; the aperiodic part a detector trips over (tuner ADR 0002). */
  pickNoise?: number;
}

function samplesFor(seconds: number, sampleRate: number): number {
  return Math.max(0, Math.round(seconds * sampleRate));
}

/**
 * A plucked string, by Karplus–Strong with a fractionally tuned delay line.
 * Linear interpolation fixes the whole-sample tuning error, and a cascade of
 * averaging stages gives audible damping at bass pitches without moving the pitch.
 */
export function pluckedString(spec: PluckSpec): Float32Array {
  const sampleRate = spec.sampleRate ?? DEFAULT_SAMPLE_RATE;
  const amplitude = spec.amplitude ?? 0.5;
  const brightness = spec.brightness ?? 1;
  const decaySeconds = spec.decaySeconds ?? 2.5;
  const stages = Math.max(1, Math.round(spec.damping ?? 4));
  const total = samplesFor(spec.seconds, sampleRate);

  const loopDelay = sampleRate / spec.frequencyHz - stages / 2;
  if (loopDelay < 2) {
    throw new Error(`${spec.frequencyHz} Hz is too high to pluck at ${sampleRate} Hz`);
  }
  const wholeDelay = Math.floor(loopDelay);
  const fraction = loopDelay - wholeDelay;
  const length = wholeDelay + 2;

  // One loop trip is one period, so 60 dB over `decaySeconds` is spread over
  // `frequencyHz · decaySeconds` trips. Capped below 1 so the loop decays.
  const loopGain = Math.min(0.99999, 1e-3 ** (1 / (spec.frequencyHz * decaySeconds)));

  const rng = makeRng(spec.seed);
  const history = new Float64Array(length);
  let smoothed = 0;
  for (let i = 0; i < length; i++) {
    smoothed = brightness * (rng.next() * 2 - 1) + (1 - brightness) * smoothed;
    history[i] = smoothed;
  }

  const string = new Float64Array(total);
  const previous = new Float64Array(stages);
  let write = 0;
  let peak = 0;
  for (let n = 0; n < total; n++) {
    const near = history[(write - wholeDelay + length) % length];
    const far = history[(write - wholeDelay - 1 + length) % length];
    let value = near * (1 - fraction) + far * fraction;
    for (let s = 0; s < stages; s++) {
      const averaged = 0.5 * (value + previous[s]);
      previous[s] = value;
      value = averaged;
    }
    value *= loopGain;
    history[write] = value;
    write = (write + 1) % length;
    string[n] = value;
    if (Math.abs(value) > peak) peak = Math.abs(value);
  }

  const out = new Float32Array(total);
  const gain = peak > 0 ? amplitude / peak : 0;
  for (let n = 0; n < total; n++) out[n] = string[n] * gain;

  // The pick: a few milliseconds of noise outside the loop, allowed to exceed `amplitude`.
  const pickNoise = spec.pickNoise ?? 0.6;
  if (pickNoise > 0) {
    const transient = Math.min(total, Math.round(0.006 * sampleRate));
    const decay = transient / 3;
    for (let n = 0; n < transient; n++) {
      out[n] += (rng.next() * 2 - 1) * pickNoise * amplitude * Math.exp(-n / decay);
    }
  }
  return out;
}

/** A pure tone. Useful for proving a transform, useless for proving a detector. */
export function sine(spec: ToneSpec & { phase?: number }): Float32Array {
  const sampleRate = spec.sampleRate ?? DEFAULT_SAMPLE_RATE;
  const amplitude = spec.amplitude ?? 0.5;
  const phase = spec.phase ?? 0;
  const out = new Float32Array(samplesFor(spec.seconds, sampleRate));
  const step = (2 * Math.PI * spec.frequencyHz) / sampleRate;
  for (let n = 0; n < out.length; n++) out[n] = amplitude * Math.sin(step * n + phase);
  return out;
}

/** A band-limited sawtooth, summed from harmonics up to Nyquist so it does not alias. */
export function sawtooth(spec: ToneSpec): Float32Array {
  const sampleRate = spec.sampleRate ?? DEFAULT_SAMPLE_RATE;
  const amplitude = spec.amplitude ?? 0.5;
  const out = new Float32Array(samplesFor(spec.seconds, sampleRate));
  const harmonics = Math.max(1, Math.floor(sampleRate / 2 / spec.frequencyHz));
  let peak = 0;
  for (let n = 0; n < out.length; n++) {
    let value = 0;
    for (let k = 1; k <= harmonics; k++) {
      value += Math.sin((2 * Math.PI * k * spec.frequencyHz * n) / sampleRate) / k;
    }
    out[n] = value;
    if (Math.abs(value) > peak) peak = Math.abs(value);
  }
  if (peak > 0) for (let n = 0; n < out.length; n++) out[n] *= amplitude / peak;
  return out;
}

/** Room tone at a level in dBFS RMS, the unit every gate in the chain uses. */
export function noiseFloor(spec: {
  seconds: number;
  seed: number;
  sampleRate?: number;
  levelDbfs?: number;
}): Float32Array {
  const sampleRate = spec.sampleRate ?? DEFAULT_SAMPLE_RATE;
  const targetRms = 10 ** ((spec.levelDbfs ?? -60) / 20);
  const rng = makeRng(spec.seed);
  const out = new Float32Array(samplesFor(spec.seconds, sampleRate));
  for (let n = 0; n < out.length; n++) out[n] = rng.next() * 2 - 1;
  // Scale by the measured RMS, since a short burst misses the nominal 1/sqrt(3).
  const actual = rms(out);
  if (actual > 0) for (let n = 0; n < out.length; n++) out[n] *= targetRms / actual;
  return out;
}

export function silence(seconds: number, sampleRate = DEFAULT_SAMPLE_RATE): Float32Array {
  return new Float32Array(samplesFor(seconds, sampleRate));
}

/** The same signal, delayed by a lead-in of silence. */
export function startingAt(
  signal: Float32Array,
  startSeconds: number,
  sampleRate = DEFAULT_SAMPLE_RATE,
): Float32Array {
  const offset = samplesFor(startSeconds, sampleRate);
  const out = new Float32Array(offset + signal.length);
  out.set(signal, offset);
  return out;
}

/** A raised-cosine fade in, out, or both, so a note ends without a spectral splatter. */
export function faded(
  signal: Float32Array,
  spec: { inSeconds?: number; outSeconds?: number; sampleRate?: number } = {},
): Float32Array {
  const sampleRate = spec.sampleRate ?? DEFAULT_SAMPLE_RATE;
  const rise = Math.min(signal.length, samplesFor(spec.inSeconds ?? 0, sampleRate));
  const fall = Math.min(signal.length - rise, samplesFor(spec.outSeconds ?? 0, sampleRate));
  const out = Float32Array.from(signal);
  for (let n = 0; n < rise; n++) out[n] *= 0.5 * (1 - Math.cos((Math.PI * n) / rise));
  for (let n = 0; n < fall; n++) {
    out[out.length - 1 - n] *= 0.5 * (1 - Math.cos((Math.PI * n) / fall));
  }
  return out;
}

export function scaled(signal: Float32Array, gain: number): Float32Array {
  const out = new Float32Array(signal.length);
  for (let n = 0; n < signal.length; n++) out[n] = signal[n] * gain;
  return out;
}

/** Sums signals, padding shorter ones. Deliberately does not clip or normalise, so levels stay as stated. */
export function mix(...signals: readonly Float32Array[]): Float32Array {
  const length = signals.reduce((longest, s) => Math.max(longest, s.length), 0);
  const out = new Float32Array(length);
  for (const signal of signals) {
    for (let n = 0; n < signal.length; n++) out[n] += signal[n];
  }
  return out;
}

/** One signal after another, in order. */
export function concat(...signals: readonly Float32Array[]): Float32Array {
  const length = signals.reduce((total, s) => total + s.length, 0);
  const out = new Float32Array(length);
  let at = 0;
  for (const signal of signals) {
    out.set(signal, at);
    at += signal.length;
  }
  return out;
}

/** Overlapping plucks of one pitch at given times, as a performance. */
export function pluckSequence(spec: {
  atSeconds: readonly number[];
  frequencyHz: number;
  seed: number;
  seconds: number;
  sampleRate?: number;
  amplitude?: number;
  decaySeconds?: number;
}): Float32Array {
  const sampleRate = spec.sampleRate ?? DEFAULT_SAMPLE_RATE;
  const total = samplesFor(spec.seconds, sampleRate);
  const out = new Float32Array(total);
  spec.atSeconds.forEach((start, index) => {
    // A derived seed per pluck, so notes differ but the whole still reproduces.
    const note = pluckedString({
      frequencyHz: spec.frequencyHz,
      seconds: spec.seconds - start,
      sampleRate,
      amplitude: spec.amplitude,
      decaySeconds: spec.decaySeconds,
      seed: (spec.seed + index * 0x9e3779b1) >>> 0,
    });
    const offset = samplesFor(start, sampleRate);
    for (let n = 0; n < note.length && offset + n < total; n++) out[offset + n] += note[n];
  });
  return out;
}

export function rms(signal: Float32Array): number {
  let energy = 0;
  for (let n = 0; n < signal.length; n++) energy += signal[n] * signal[n];
  return signal.length === 0 ? 0 : Math.sqrt(energy / signal.length);
}

/** Level in dBFS, floored where the tuner's detector floors it. */
export function levelDbfs(signal: Float32Array): number {
  const level = rms(signal);
  return level <= 1e-9 ? -120 : 20 * Math.log10(level);
}

/** Exposed so a test can spend a seed of its own without reaching into theory/. */
export function seeded(seed: number): Rng {
  return makeRng(seed);
}
