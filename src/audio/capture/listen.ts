import { PitchDetector, frameSizeFor, type PitchEstimate } from '../dsp/pitchDetector';
import { detectOnsets, type Onset } from '../dsp/onsetDetector';
import type { CaptureFrame, CaptureSource } from './source';

/**
 * Turns captured frames into when each note started and what it was.
 *
 * Onsets are found over the whole take, not frame by frame: `detectOnsets`
 * adapts its threshold to recent flux and needs context on both sides. That
 * makes this right for grading a take and wrong for a live tuner, which
 * should be a separate function.
 */

/** A note heard: when it began, how long it sounded, and its pitch. */
export interface HeardNote {
  /** Seconds from the start of capture. */
  startSeconds: number;
  /** Until the next onset, or the end of the take. */
  durationSeconds: number;
  /**
   * Median of the stable frames inside the note, or null when none were.
   * Median over the sustain, because a struck string's attack frames are inharmonic.
   */
  frequencyHz: number | null;
  /** The best clarity seen inside the note, so a caller can discard a guess. */
  clarity: number;
}

export interface ListenResult {
  notes: readonly HeardNote[];
  /** Every onset, including any whose pitch could not be read. */
  onsets: readonly Onset[];
  /** Total captured length, from the frames rather than from a clock. */
  durationSeconds: number;
  sampleRate: number;
}

export interface ListenOptions {
  /**
   * Below this clarity a frame is not evidence about pitch. A little under
   * the detector's own 0.8, since a real room costs clarity.
   */
  minClarity?: number;
  /** Frames quieter than this are silence rather than a quiet note. */
  silenceDbfs?: number;
  /**
   * Two attacks closer than this are one attack. The detector sees a
   * spectrum, not a tempo, so the caller decides; see
   * {@link separationForOnsets} and `exercises/rhythm-id/heard.test.ts`.
   */
  minSeparationSeconds?: number;
}

/**
 * The separation window for a piece: a third of the shortest written gap.
 *
 * A window of `f·g` merges two real notes played `j·g` off time when
 * `f ≥ 1 − 2j`, so a third tolerates a third of a gap of timing error.
 * Derived from the onsets rather than the tempo, because tuplet gaps are not
 * simple fractions of the beat. Too narrow a window is note assembly's
 * problem under ADR 0035. Undefined for fewer than two notes.
 */
export function separationForOnsets(onsets: readonly number[]): number | undefined {
  if (onsets.length < 2) return undefined;
  let shortest = Infinity;
  for (let i = 1; i < onsets.length; i += 1) {
    shortest = Math.min(shortest, onsets[i] - onsets[i - 1]);
  }
  return Number.isFinite(shortest) && shortest > 0 ? shortest / 3 : undefined;
}

const DEFAULT_MIN_CLARITY = 0.7;

// Inherited from the tuner, measured on Android hardware; not re-measured in a browser.
const DEFAULT_SILENCE_DBFS = -75;

/** Collect a whole take from a source, then analyse it. */
export async function listen(
  source: CaptureSource, options: ListenOptions = {},
): Promise<ListenResult> {
  const chunks: Float32Array[] = [];
  // Copied, because the source reuses `CaptureFrame.samples`.
  await source.start((frame: CaptureFrame) => { chunks.push(new Float32Array(frame.samples)); });
  const samples = concat(chunks);
  return analyse(samples, source.sampleRate, options);
}

/**
 * A take of a fixed length, for a live source.
 *
 * `CaptureSource.start` resolves when the source has begun, not finished, so
 * `listen` returns an empty take for a microphone. `wait` is injectable so
 * tests need not sleep.
 */
export async function listenFor(
  source: CaptureSource, seconds: number, options: ListenForOptions = {},
): Promise<ListenResult> {
  const chunks: Float32Array[] = [];
  try {
    await source.start((frame: CaptureFrame) => {
      chunks.push(new Float32Array(frame.samples));
    });
    await (options.wait ?? sleep)(seconds);
  } finally {
    // Start is inside the try: it can fail after the stream is granted, and a
    // source left running keeps the recording indicator on. `stop` is null-safe.
    source.stop();
  }
  return analyse(concat(chunks), source.sampleRate, options);
}

/**
 * A take that ends when `enough` says the answer is complete, or at the limit.
 *
 * Re-analysed from the start on each poll rather than incrementally, because
 * onset detection needs context either side and must give the same answer
 * for the same audio.
 */
export async function listenUntil(
  source: CaptureSource,
  enough: (heard: ListenResult) => boolean,
  limitSeconds: number,
  options: ListenUntilOptions = {},
): Promise<ListenResult> {
  const chunks: Float32Array[] = [];
  const poll = options.pollSeconds ?? POLL_SECONDS;
  const wait = options.wait ?? sleep;
  try {
    await source.start((frame: CaptureFrame) => {
      chunks.push(new Float32Array(frame.samples));
    });
    for (let waited = 0; waited < limitSeconds; waited += poll) {
      await wait(Math.min(poll, limitSeconds - waited));
      const heard = analyse(concat(chunks), source.sampleRate, options);
      if (enough(heard)) return heard;
    }
  } finally {
    source.stop();
  }
  // Still a take: hearing nothing is different from a device that would not open.
  return analyse(concat(chunks), source.sampleRate, options);
}

export interface ListenUntilOptions extends ListenForOptions {
  /** How often to ask whether there is enough. Defaults to {@link POLL_SECONDS}. */
  pollSeconds?: number;
}

/** How often a continuous take is examined: short enough to feel immediate. */
const POLL_SECONDS = 0.25;

export interface ListenForOptions extends ListenOptions {
  /** How to pass the time. Defaults to a real timer. */
  wait?: (seconds: number) => Promise<void>;
}

function sleep(seconds: number): Promise<void> {
  return new Promise((resolve) => { setTimeout(resolve, seconds * 1000); });
}

/** The analysis on its own, for a caller that already has the samples. */
export function analyse(
  samples: Float32Array, sampleRate: number, options: ListenOptions = {},
): ListenResult {
  const minClarity = options.minClarity ?? DEFAULT_MIN_CLARITY;
  const silenceDbfs = options.silenceDbfs ?? DEFAULT_SILENCE_DBFS;
  const durationSeconds = samples.length / sampleRate;

  const { onsets } = detectOnsets(samples, {
    sampleRate, minSeparationSeconds: options.minSeparationSeconds,
  });

  const frameSize = frameSizeFor(sampleRate);
  const detector = new PitchDetector({ sampleRate, frameSize });
  // A quarter-frame hop, matching the onset detector's.
  const hop = Math.max(1, Math.round(frameSize / 4));

  const notes: HeardNote[] = onsets.map((onset, i) => {
    const endSeconds = i + 1 < onsets.length ? onsets[i + 1].timeSeconds : durationSeconds;
    return {
      startSeconds: onset.timeSeconds,
      durationSeconds: Math.max(0, endSeconds - onset.timeSeconds),
      ...pitchOver(samples, sampleRate, detector, frameSize, hop, {
        from: onset.timeSeconds, to: endSeconds, minClarity, silenceDbfs,
      }),
    };
  });

  return {
    notes: assemble(notes, samples, sampleRate), onsets, durationSeconds, sampleRate,
  };
}

/**
 * Two attacks are the same note when they agree about pitch and the second
 * did not get louder (ADR 0035).
 *
 * Pitch alone cannot tell a cluster from a repeated note; a new note is an
 * attack and rises, a flux peak in a decaying tail does not. The rise is a
 * scale-free ratio, so a quiet repeat after a loud note still counts. An
 * instrument that does not decay between repeats defeats this.
 */
const MERGE_CENTS = 60;

/**
 * Below this, the attack did not rise and is part of the sound before it.
 *
 * Played unisons in `intervalPlayed` depend on this not merging them; the
 * margin is measured in `src/exercises/captureSeam.test.ts` and reasoned in
 * [ADR 0047](../../../docs/adr/0047-hearing-nothing-and-not-hearing-are-different-answers.md).
 */
const NEW_NOTE_RISE = 2;

/** How long before and after an attack the rise is measured over. */
const RISE_BEFORE_SECONDS = 0.08;
const RISE_AFTER_SECONDS = 0.03;

function assemble(
  notes: readonly HeardNote[], samples: Float32Array, sampleRate: number,
): HeardNote[] {
  const out: HeardNote[] = [];
  for (const note of notes) {
    const previous = out[out.length - 1];
    if (previous && sameSound(previous, note, samples, sampleRate)) {
      // The attack is the first one's; the sound runs to the end of this.
      previous.durationSeconds = note.startSeconds + note.durationSeconds
        - previous.startSeconds;
      previous.clarity = Math.max(previous.clarity, note.clarity);
      continue;
    }
    out.push({ ...note });
  }
  return out;
}

function sameSound(
  a: HeardNote, b: HeardNote, samples: Float32Array, sampleRate: number,
): boolean {
  if (a.frequencyHz === null || b.frequencyHz === null) return false;
  if (Math.abs(1200 * Math.log2(b.frequencyHz / a.frequencyHz)) > MERGE_CENTS) return false;

  const before = peakOver(
    samples, b.startSeconds - RISE_BEFORE_SECONDS, b.startSeconds - 0.005, sampleRate,
  );
  // Nothing before it at all is a first attack, not a continuation.
  if (before <= 0) return false;
  const after = peakOver(
    samples, b.startSeconds, b.startSeconds + RISE_AFTER_SECONDS, sampleRate,
  );
  return after / before < NEW_NOTE_RISE;
}

function peakOver(
  samples: Float32Array, fromSeconds: number, toSeconds: number, sampleRate: number,
): number {
  const from = Math.max(0, Math.floor(fromSeconds * sampleRate));
  const to = Math.min(samples.length, Math.floor(toSeconds * sampleRate));
  let peak = 0;
  for (let i = from; i < to; i += 1) peak = Math.max(peak, Math.abs(samples[i]));
  return peak;
}

/**
 * The share of a note skipped as its attack transient, so a sixteenth is not
 * skipped whole. Unverified on synthetic plucks, where it changes nothing;
 * kept for real piano attacks, which recorded samples should settle.
 */
const ATTACK_FRACTION = 0.25;
/** A struck string's inharmonic opening. */
const ATTACK_SECONDS = 0.05;

function pitchOver(
  samples: Float32Array, sampleRate: number, detector: PitchDetector,
  frameSize: number, hop: number,
  span: { from: number; to: number; minClarity: number; silenceDbfs: number },
): { frequencyHz: number | null; clarity: number } {
  const length = span.to - span.from;
  /*
    The skip is capped at the attack's length, so the last note (whose span
    runs to the end of the take) does not skip past its own decay.
    The window is at least one analysis frame, so a segment shorter than a
    frame still gets a pitch; reading past `span.to` treats it as part of the
    same sound. Both corrections, measured, are in ADR 0035's 28 November
    addendum.
  */
  const skipSeconds = Math.min(length * ATTACK_FRACTION, ATTACK_SECONDS);
  const minimum = Math.floor((span.from + skipSeconds) * sampleRate) + frameSize;
  const to = Math.min(samples.length, Math.max(Math.floor(span.to * sampleRate), minimum));

  const read = (fromSeconds: number) => {
    const readings: number[] = [];
    let best = 0;
    for (let at = Math.floor(fromSeconds * sampleRate); at + frameSize <= to; at += hop) {
      const estimate: PitchEstimate = detector.analyse(samples.subarray(at, at + frameSize));
      if (estimate.levelDbfs < span.silenceDbfs) continue;
      if (estimate.clarity > best) best = estimate.clarity;
      if (estimate.frequencyHz !== null && estimate.clarity >= span.minClarity) {
        readings.push(estimate.frequencyHz);
      }
    }
    return { readings, best };
  };

  let { readings, best } = read(span.from + skipSeconds);
  if (readings.length === 0) {
    // Nothing fit after the skip: a reading across the attack beats none.
    ({ readings, best } = read(span.from));
  }
  if (readings.length === 0) return { frequencyHz: null, clarity: best };
  readings.sort((a, b) => a - b);
  return { frequencyHz: readings[Math.floor(readings.length / 2)], clarity: best };
}

function concat(chunks: readonly Float32Array[]): Float32Array {
  const total = chunks.reduce((n, c) => n + c.length, 0);
  const out = new Float32Array(total);
  let at = 0;
  for (const chunk of chunks) { out.set(chunk, at); at += chunk.length; }
  return out;
}
