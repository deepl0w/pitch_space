import {
  RECORDER_BUFFER_FRAMES, estimateInputLatency, type CalibrationOutcome,
} from '../dsp/calibration';
import type { Synth } from '../output/synth';

/**
 * The device half of calibration: play clicks, record, and hand both to the
 * pure `dsp/calibration.ts`. Kept thin because it cannot be tested without a
 * real audio device (ADR 0008). Raw samples and a rate are the capture seam (ADR 0012).
 */

/** How many clicks, and how far apart. */
const CLICKS = 6;
const GAP_SECONDS = 0.7;
/** A beat of headroom before the first click, so the graph is awake. */
const LEAD_SECONDS = 0.35;
/** Long enough for the last click's echo to arrive however slow the device. */
const TAIL_SECONDS = 0.8;

/** A ceiling on the whole run, so a stalled audio graph still yields a way out. */
const DEADLINE_SECONDS = 20;

/** A bright, short click. High, because a room's noise is mostly low. */
const CLICK_MIDI = 93;

export type MeasureFailure =
  /** The user said no, or the browser refused without asking. */
  | 'no-permission'
  /** No microphone at all, or it was taken by something else. */
  | 'no-device'
  /** The browser has no capture API — an old WebView, or an insecure origin. */
  | 'unsupported'
  /** The audio graph never finished, however long it was given. */
  | 'timed-out';

export type MeasureOutcome = CalibrationOutcome | { ok: false; reason: MeasureFailure };

export interface MeasureDeps {
  /** The app's one synth, so the clicks and the clock are the same ones. */
  synth: Synth;
  /** Injected so a test can supply a stream; the browser's by default. */
  getMedia?: (constraints: MediaStreamConstraints) => Promise<MediaStream>;
}

/**
 * All three processors off: echo cancellation would remove the very signal
 * being measured, and processing changes the level drastically.
 */
const CONSTRAINTS: MediaStreamConstraints = {
  audio: {
    echoCancellation: false,
    noiseSuppression: false,
    autoGainControl: false,
  },
};

/**
 * Play clicks, record them coming back, and say what the round trip cost.
 * Resolves with a refusal rather than rejecting, so every failure reaches the user.
 */
export async function measureInputLatency(deps: MeasureDeps): Promise<MeasureOutcome> {
  const getMedia = deps.getMedia
    ?? (typeof navigator !== 'undefined' && navigator.mediaDevices
      ? (c: MediaStreamConstraints) => navigator.mediaDevices.getUserMedia(c)
      : undefined);
  if (!getMedia) return { ok: false, reason: 'unsupported' };

  let stream: MediaStream;
  try {
    stream = await getMedia(CONSTRAINTS);
  } catch (error) {
    return { ok: false, reason: permissionReason(error) };
  }

  try {
    return await Promise.race([
      run(deps.synth, stream),
      // Resolves rather than rejects, like every other failure here.
      new Promise<MeasureOutcome>((resolve) => {
        setTimeout(
          () => resolve({ ok: false, reason: 'timed-out' }),
          DEADLINE_SECONDS * 1000,
        );
      }),
    ]);
  } finally {
    // Always release the microphone, including when the estimate throws.
    for (const track of stream.getTracks()) track.stop();
  }
}

async function run(synth: Synth, stream: MediaStream): Promise<MeasureOutcome> {
  // `prepare`, not `audioContext`, which is null until something has played.
  let context: AudioContext;
  try {
    context = await synth.prepare();
  } catch {
    return { ok: false, reason: 'unsupported' };
  }

  const source = context.createMediaStreamSource(stream);
  const recorder = context.createScriptProcessor?.(RECORDER_BUFFER_FRAMES, 1, 1);
  if (!recorder) return { ok: false, reason: 'unsupported' };

  const chunks: Float32Array[] = [];
  // The recording's own zero, so trial times and samples share one timeline.
  const startedAt = context.currentTime;
  recorder.onaudioprocess = (event) => {
    chunks.push(new Float32Array(event.inputBuffer.getChannelData(0)));
  };
  source.connect(recorder);
  // A silent sink: ScriptProcessor needs pulling, and the speakers would feed back.
  const sink = context.createGain();
  sink.gain.value = 0;
  recorder.connect(sink);
  sink.connect(context.destination);

  const trials = Array.from({ length: CLICKS }, (_, i) => ({
    emittedAtSeconds: LEAD_SECONDS + i * GAP_SECONDS,
  }));
  synth.play(trials.map((t) => ({
    midi: CLICK_MIDI, start: t.emittedAtSeconds, duration: 0.08,
  })));

  const total = LEAD_SECONDS + CLICKS * GAP_SECONDS + TAIL_SECONDS;
  await waitUntil(context, startedAt + total);

  recorder.disconnect();
  source.disconnect();
  sink.disconnect();
  recorder.onaudioprocess = null;

  return estimateInputLatency({
    samples: join(chunks),
    sampleRate: context.sampleRate,
    trials,
  });
}

/** Against the audio clock rather than the wall clock, which can drift from it. */
function waitUntil(context: BaseAudioContext, when: number): Promise<void> {
  const remainingMs = Math.max(0, (when - context.currentTime) * 1000);
  return new Promise((resolve) => setTimeout(resolve, remainingMs + 50));
}

function join(chunks: readonly Float32Array[]): Float32Array {
  let length = 0;
  for (const c of chunks) length += c.length;
  const out = new Float32Array(length);
  let at = 0;
  for (const c of chunks) { out.set(c, at); at += c.length; }
  return out;
}

/** Tells "you said no" from "there is nothing to record with", since the remedies differ. */
function permissionReason(error: unknown): MeasureFailure {
  const name = (error as { name?: string } | null)?.name;
  if (name === 'NotAllowedError' || name === 'SecurityError') return 'no-permission';
  if (name === 'NotFoundError' || name === 'OverconstrainedError') return 'no-device';
  return 'no-device';
}

export const MEASURE_MESSAGES: Record<MeasureFailure, string> = {
  'no-permission':
    'The microphone was not allowed. Calibration needs to hear the clicks '
    + 'come back; you can set the delay by hand instead.',
  'no-device':
    'No microphone was available. Plug one in, or set the delay by hand.',
  unsupported:
    'This browser will not let the app record. You can set the delay by hand.',
  'timed-out':
    'The measurement did not finish. Try turning the volume up, or set the '
    + 'delay by hand.',
};
