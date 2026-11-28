/**
 * An AudioContext that records instead of sounding, since neither node nor
 * jsdom implements Web Audio. Scheduled notes become numbers a test can check.
 *
 * The clock is the test's to move; `resumeCost` reproduces the gap between a
 * suspended clock and started hardware. Only the surface `Synth` uses exists.
 */

export interface RecordedOscillator {
  frequency: number;
  type: string;
  /** Seconds on the context clock, or null if it was never started. */
  startedAt: number | null;
  /** The earliest stop asked for, or null if it was never told to stop. */
  stoppedAt: number | null;
  /** The clock reading when `start` was called, for spotting a stale schedule. */
  scheduledAt: number;
  /** Fires the node's `ended` listeners, as the real one would. */
  end(): void;
}

export interface ParamEvent {
  kind: 'set' | 'linear' | 'exponential' | 'cancel';
  value: number;
  time: number;
}

export interface RecordedGain {
  events: ParamEvent[];
  value: number;
}

/**
 * A note played from a recording rather than synthesised, recorded separately
 * so a test can say which of the two sounded.
 */
export interface RecordedSample {
  /**
   * The MIDI number of the recording played, or null for a buffer the engine
   * made (the warm-up silence). `samples()` filters those out.
   */
  midi: number | null;
  /** The rate it was played at, which is how it reaches another semitone. */
  playbackRate: number;
  startedAt: number | null;
  stoppedAt: number | null;
  end(): void;
}

interface Recording {
  oscillators: RecordedOscillator[];
  samples: RecordedSample[];
  gains: RecordedGain[];
  closed: boolean;
  resumed: number;
}

let recording: Recording = fresh();
let clock = 0;
let contexts = 0;
let startSuspended = false;
let resumeCost = 0;

function fresh(): Recording {
  return { oscillators: [], samples: [], gains: [], closed: false, resumed: 0 };
}

function makeParam(gain: RecordedGain) {
  return {
    get value() { return gain.value; },
    set value(next: number) { gain.value = next; },
    setValueAtTime(value: number, time: number) {
      gain.events.push({ kind: 'set', value, time });
      return this;
    },
    linearRampToValueAtTime(value: number, time: number) {
      gain.events.push({ kind: 'linear', value, time });
      return this;
    },
    exponentialRampToValueAtTime(value: number, time: number) {
      gain.events.push({ kind: 'exponential', value, time });
      return this;
    },
    cancelScheduledValues(time: number) {
      gain.events.push({ kind: 'cancel', value: 0, time });
      return this;
    },
  };
}

function makeGain() {
  const record: RecordedGain = { events: [], value: 1 };
  recording.gains.push(record);
  return { gain: makeParam(record), connect: <T>(destination: T) => destination, record };
}

function makeOscillator() {
  const listeners = new Set<() => void>();
  const record: RecordedOscillator = {
    frequency: 0,
    type: 'sine',
    startedAt: null,
    stoppedAt: null,
    scheduledAt: clock,
    end() { for (const listener of [...listeners]) listener(); },
  };
  recording.oscillators.push(record);
  return {
    get type() { return record.type; },
    set type(next: string) { record.type = next; },
    frequency: {
      get value() { return record.frequency; },
      set value(next: number) { record.frequency = next; },
    },
    connect: <T>(destination: T) => destination,
    start(time: number) {
      record.startedAt = time;
      record.scheduledAt = clock;
    },
    stop(time: number) {
      // A real node keeps the earliest stop it is given.
      record.stoppedAt = record.stoppedAt === null ? time : Math.min(record.stoppedAt, time);
    },
    addEventListener(_type: string, listener: () => void) { listeners.add(listener); },
    removeEventListener(_type: string, listener: () => void) { listeners.delete(listener); },
  };
}

/**
 * A decoded buffer, carrying only what a test needs to recognise it. `midi` is
 * null for a buffer the engine made rather than decoded (the warm-up silence).
 */
interface FakeBuffer {
  midi: number | null; duration: number; sampleRate: number; length: number;
}

/** What the next `getByteFrequencyData` will report, per band; set, not computed. */
let bands: number[] = [];

export function spectrumReads(levels: readonly number[]): void {
  bands = [...levels];
}

/** How many times anything asked the analyser for a frame. */
let framesRead = 0;

export function spectrumFramesRead(): number {
  return framesRead;
}

function makeAnalyser() {
  return {
    fftSize: 2048,
    smoothingTimeConstant: 0,
    get frequencyBinCount() { return this.fftSize / 2; },
    connect: <T>(destination: T) => destination,
    getByteFrequencyData(into: Uint8Array) {
      framesRead += 1;
      for (let i = 0; i < into.length; i += 1) into[i] = bands[i] ?? 0;
    },
  };
}

/** Every buffer the engine asked this context to make, newest last. */
const buffersMade: { channels: number; length: number; sampleRate: number }[] = [];

/** What the engine allocated, for a test of the output warm-up. */
export function buffersAllocated(): readonly { length: number; sampleRate: number }[] {
  return buffersMade;
}

let nextDecodedMidi = 0;

/**
 * The MIDI numbers the next `decodeAudioData` calls will report, in order
 * (`loadPack` decodes in table order).
 */
export function decodeAs(midis: readonly number[]): void {
  decodeQueue = [...midis];
}

let decodeQueue: number[] = [];

function makeBufferSource() {
  const listeners = new Set<() => void>();
  const record: RecordedSample = {
    midi: -1,
    playbackRate: 1,
    startedAt: null,
    stoppedAt: null,
    end() { for (const listener of [...listeners]) listener(); },
  };
  recording.samples.push(record);
  let buffer: FakeBuffer | null = null;
  return {
    get buffer() { return buffer; },
    set buffer(next: FakeBuffer | null) {
      buffer = next;
      // `null` is the engine's warm-up buffer; `-1` means no buffer was given,
      // which stays visible in `samples()` as a fault.
      record.midi = next === null ? -1 : next.midi;
    },
    playbackRate: {
      get value() { return record.playbackRate; },
      set value(next: number) { record.playbackRate = next; },
    },
    connect: <T>(destination: T) => destination,
    start(time: number) { record.startedAt = time; },
    stop(time: number) {
      record.stoppedAt = record.stoppedAt === null ? time : Math.min(record.stoppedAt, time);
    },
    addEventListener(_type: string, listener: () => void) { listeners.add(listener); },
    removeEventListener(_type: string, listener: () => void) { listeners.delete(listener); },
    set onended(listener: () => void) { listeners.add(listener); },
  };
}

class FakeAudioContext {
  state: string;
  destination = { kind: 'destination' };

  constructor() {
    contexts += 1;
    this.state = startSuspended ? 'suspended' : 'running';
  }

  get currentTime() { return clock; }

  // A real rate: the engine computes buffer lengths from it, and a missing one
  // silently yields zero-length buffers.
  readonly sampleRate = 48_000;

  createGain() { return makeGain(); }

  createOscillator() { return makeOscillator(); }

  createBufferSource() { return makeBufferSource(); }

  // Real enough to be wired: the engine sets `fftSize` and reads `frequencyBinCount`.
  createAnalyser() { return makeAnalyser(); }

  // Empty: only that the warm-up buffer was made and started is checked.
  createBuffer(channels: number, length: number, sampleRate: number): FakeBuffer {
    buffersMade.push({ channels, length, sampleRate });
    return { midi: null, duration: length / sampleRate, sampleRate, length };
  }

  // No decoder: the result identifies itself as the next note queued by `decodeAs`.
  decodeAudioData(_bytes: ArrayBuffer): Promise<FakeBuffer> {
    const midi = decodeQueue.length > 0 ? decodeQueue.shift()! : nextDecodedMidi++;
    return Promise.resolve({ midi, duration: 3, sampleRate: 44_100, length: 132_300 });
  }

  resume() {
    recording.resumed += 1;
    // Settled on a later turn, like a real one: a caller that does not await
    // `resume` must read the pre-start clock.
    return Promise.resolve().then(() => {
      this.state = 'running';
      // Starting the hardware takes real time.
      clock += resumeCost;
    });
  }

  close() {
    recording.closed = true;
    return Promise.resolve();
  }
}

export function installAudioContext(): void {
  (globalThis as { AudioContext?: unknown }).AudioContext =
    FakeAudioContext as unknown as typeof AudioContext;
}

export function resetAudio(): void {
  bands = [];
  framesRead = 0;
  decodeQueue = [];
  nextDecodedMidi = 0;
  recording = fresh();
  clock = 0;
  contexts = 0;
  startSuspended = false;
  resumeCost = 0;
  buffersMade.length = 0;
}

/**
 * Make the next context start suspended, as a browser does before a gesture,
 * and charge `cost` seconds of clock to starting it.
 */
export function suspendUntilResumed(cost = 0): void {
  startSuspended = true;
  resumeCost = cost;
}

export function advanceAudioClock(seconds: number): void {
  clock += seconds;
}

export function audioClock(): number {
  return clock;
}

/**
 * The recorded notes that sounded, never the engine's warm-up silence (told
 * apart by having no `midi`).
 */
export function samples(): RecordedSample[] {
  return recording.samples.filter((sample) => sample.midi !== null);
}

/** Including the warm-up, for the one test that is about it. */
export function allBufferSources(): RecordedSample[] {
  return recording.samples;
}

export function oscillators(): RecordedOscillator[] {
  return recording.oscillators;
}

/** Every gain node made, master first and then one envelope per note. */
export function gains(): RecordedGain[] {
  return recording.gains;
}

/** The first gain made is the master; `Synth` creates it before any envelope. */
export function masterGain(): RecordedGain | undefined {
  return recording.gains[0];
}

export function contextCount(): number {
  return contexts;
}

export function audioClosed(): boolean {
  return recording.closed;
}

/**
 * Oscillators still due to sound after `time`. One never told to stop counts:
 * that is the shape of the leak.
 */
export function soundingAfter(time: number): RecordedOscillator[] {
  return recording.oscillators.filter((o) => o.stoppedAt === null || o.stoppedAt > time);
}

/** Distinct attack times, which is what a listener hears as separate notes. */
export function attackTimes(): number[] {
  return [...new Set(recording.oscillators.map((o) => o.startedAt ?? -1))].sort((a, b) => a - b);
}
