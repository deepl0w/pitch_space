import { SPECTRUM_BANDS, SPECTRUM_SMOOTHING } from './spectrum';
import {
  DEFAULT_INSTRUMENT_ID, instrument, isInstrumentId, type Instrument,
} from './instruments';
import { withinReach } from './pack';
import { hasPack, loadPack, playSampled, type SampleBank } from './sampled';
/**
 * The instrument: a recorded pack when one has arrived, synthesis otherwise
 * (ADR 0046). Callers never learn which they got.
 *
 * Notes are scheduled on the AudioContext clock, not setTimeout, because a
 * timer-driven metronome drifts audibly within a few bars.
 */

export interface Voice {
  midi: number;
  /** Seconds from the start of the sequence. */
  start: number;
  duration: number;
  gain?: number;
}

/** The level a chord sits at without clipping; the user's volume scales it. */
const MASTER_GAIN = 0.22;

/** How long a device may take to open before the first sample plays. */
export const DEVICE_OPEN_SECONDS = 0.2;

/** Scheduling headroom when the device may still be opening, with a margin past it. */
const CLOCKLESS_HEADROOM = DEVICE_OPEN_SECONDS + 0.05;

/**
 * Play a short silence before the first note: a freshly opened device
 * swallows its first buffers, which clips a struck note's attack.
 */
function warmUp(context: AudioContext): void {
  try {
    const frames = Math.max(1, Math.ceil(DEVICE_OPEN_SECONDS * context.sampleRate));
    const silence = context.createBuffer(1, frames, context.sampleRate);
    const source = context.createBufferSource();
    source.buffer = silence;
    source.connect(context.destination);
    source.start();
  } catch {
    // Only an optimisation; an environment that cannot do it must still get audio.
  }
}

/**
 * How long the output may be silent before the device is assumed shut. Errs
 * short: too short costs latency, too long clips an attack.
 */
export const QUIET_BEFORE_COLD = 0.5;


/** The floor an exponential ramp fades to, since it cannot reach zero. */
const SILENT = 0.0001;

export class Synth {
  private context: AudioContext | null = null;
  private master: GainNode | null = null;
  /** Everything scheduled and not yet finished, so it can be cut short. */
  private scheduled: (OscillatorNode | AudioBufferSourceNode)[] = [];
  /** Which intention is current; bumped by every play and stop to cancel a waiting passage. */
  private generation = 0;

  /** The audio-clock time the last scheduled passage stops sounding. */
  private soundingUntil = 0;

  /** Where the passage now sounding sits on the audio clock, for a score cursor to follow. */
  private passage: { start: number; end: number } | null = null;

  /**
   * The output's own tap, for drawing what is sounding (ADR 0005, ADR 0029).
   * Null before the first play or where there is no `createAnalyser`.
   */
  private analyser: AnalyserNode | null = null;

  /** The user's level, 0 to 1; pushed in, since this layer may not read the store. */
  private volume = 1;
  /** Which voice to speak in, pushed in like the volume. */
  private voice = instrument(DEFAULT_INSTRUMENT_ID);

  /** Decoded packs by instrument id, and the ids already asked for. */
  private packs = new Map<string, SampleBank>();

  private asked = new Set<string>();

  /** In-flight pack fetches, so a preview can wait for the right voice. */
  private loading = new Map<string, Promise<void>>();

  /** Choose the instrument; takes effect on the next passage. */
  setInstrument(id: string): void {
    this.voice = isInstrumentId(id) ? instrument(id) : instrument(DEFAULT_INSTRUMENT_ID);
    this.wantPack(this.voice.id);
  }

  /**
   * Ask for the recorded instrument and carry on without it. Failures are
   * silent because synthesis is the floor (ADR 0046).
   */
  private wantPack(id: string): void {
    if (!hasPack(id) || this.packs.has(id) || this.asked.has(id)) return;
    const context = this.context;
    if (!context) return;
    this.asked.add(id);
    this.loading.set(id, loadPack(id, context)
      .then((bank) => { this.packs.set(id, bank); })
      .catch(() => { /* synthesis is already playing; there is nothing to say */ }));
  }

  /**
   * Resolve when the current voice's pack has loaded, for previews that must
   * sound like the chosen instrument. Bounded and never rejects.
   */
  async readyForPreview(seconds = 2): Promise<void> {
    this.ensure();
    this.wantPack(this.voice.id);
    const loading = this.loading.get(this.voice.id);
    if (!loading) return;
    await Promise.race([
      loading,
      new Promise<void>((resolve) => { setTimeout(resolve, seconds * 1000); }),
    ]);
  }

  /** The decoded pack for the current voice, if one has arrived. */
  private bank(): SampleBank | null {
    return this.packs.get(this.voice.id) ?? null;
  }

  /** The voice the next note will be scheduled with. */
  private instrument(): Instrument {
    return this.voice;
  }

  /** Set the output level. Takes effect immediately, mid-passage included. */
  setVolume(fraction: number): void {
    this.volume = Math.min(1, Math.max(0, fraction));
    // Set directly: a ramp per slider event queues automation faster than it drains.
    if (this.master) this.master.gain.value = this.level();
  }

  /** The gain actually applied: the engine's level scaled by the user's. */
  private level(): number {
    return MASTER_GAIN * this.volume;
  }

  /** Called from the click that wants sound, since browsers need a gesture to start audio. */
  private ensure(): { context: AudioContext; master: GainNode; waking: Promise<void> | null } {
    if (!this.context) {
      this.context = new AudioContext();
      this.master = this.context.createGain();
      this.master.gain.value = this.level();
      this.analyser = this.tap(this.context);
      if (this.analyser === null) {
        this.master.connect(this.context.destination);
      } else {
        this.master.connect(this.analyser);
        this.analyser.connect(this.context.destination);
      }
      warmUp(this.context);
    }
    /*
      Handed back because `currentTime` jumps when a suspended context
      starts. A context built inside a click reports `running` at time 0, so
      that cold case is handled in `lay` instead.
    */
    const waking = this.context.state === 'suspended'
      ? this.context.resume().catch(() => {})
      : null;
    return { context: this.context, master: this.master!, waking };
  }

  /** An analyser on the output, or null where the platform has none. */
  private tap(context: AudioContext): AnalyserNode | null {
    if (typeof context.createAnalyser !== 'function') return null;
    const analyser = context.createAnalyser();
    // `frequencyBinCount` is half the FFT size, and callers size arrays by it.
    analyser.fftSize = SPECTRUM_BANDS * 2;
    analyser.smoothingTimeConstant = SPECTRUM_SMOOTHING;
    return analyser;
  }

  /** Fill `into` with the output's spectrum; false when there is nothing to read yet. */
  spectrum(into: Uint8Array<ArrayBuffer>): boolean {
    if (this.analyser === null) return false;
    this.analyser.getByteFrequencyData(into);
    return true;
  }

  /**
   * Create and wake the context for callers that need it before anything
   * plays (calibration). Call from a click, or it may never resume.
   */
  async prepare(): Promise<AudioContext> {
    const { context, waking } = this.ensure();
    if (waking) await waking;
    return context;
  }

  /**
   * The output's `AudioContext`. Capture holds its own, at the device's rate
   * (ADR 0049's 18 October correction: there are two contexts).
   */
  get audioContext(): AudioContext | null {
    return this.context;
  }

  get currentTime(): number {
    return this.context?.currentTime ?? 0;
  }

  /** Play a set of voices, all timed from one `now` so a chord stays together. */
  play(voices: readonly Voice[]): void {
    const { context, master, waking } = this.ensure();
    // The context exists only once something plays, so fetch the pack now.
    this.wantPack(this.voice.id);
    // A new passage replaces the one sounding rather than layering on it.
    this.stopAll();
    // A suspended context waits for its clock rather than guessing a larger
    // headroom; warm plays schedule synchronously.
    if (waking) {
      // Ticketed so only the newest intention survives the wait.
      const ticket = ++this.generation;
      void waking.then(() => {
        if (ticket === this.generation) this.lay(context, master, voices);
      });
      return;
    }
    this.generation += 1;
    this.lay(context, master, voices);
  }

  private lay(context: AudioContext, master: GainNode, voices: readonly Voice[]): void {
    /*
      Headroom to schedule into, and the full device-opening budget when the
      device may be cold: a clock still at zero (a context built in a click
      reports `running` at 0), or an output quiet long enough to have shut.
      Late is recoverable; a missing first note is not. The defect and its
      cause are in ADR 0014's 28 November addendum.
    */
    const quiet = context.currentTime - this.soundingUntil;
    const cold = context.currentTime === 0 || quiet > QUIET_BEFORE_COLD;
    const now = context.currentTime + (cold ? CLOCKLESS_HEADROOM : 0.06);
    for (const voice of voices) {
      this.scheduleNote(context, master, voice, now + voice.start);
    }
    this.soundingUntil = voices.reduce(
      (end, voice) => Math.max(end, now + voice.start + voice.duration), now,
    );
    this.passage = { start: now, end: this.soundingUntil };
  }

  /** Seconds into the passage now sounding, or null; negative before the first note. */
  playhead(): number | null {
    if (!this.context || !this.passage) return null;
    const now = this.context.currentTime;
    if (now > this.passage.end) return null;
    return now - this.passage.start;
  }

  /** Cut every scheduled note short, ramping the gain down first to avoid a click. */
  stopAll(): void {
    // Before the early return: a waking context may have a passage queued.
    this.generation += 1;
    this.passage = null;
    if (!this.context || !this.master) return;
    const now = this.context.currentTime;
    this.master.gain.cancelScheduledValues(now);
    this.master.gain.setValueAtTime(this.master.gain.value, now);
    this.master.gain.linearRampToValueAtTime(0, now + 0.012);
    for (const oscillator of this.scheduled) {
      try { oscillator.stop(now + 0.015); } catch { /* already stopped */ }
    }
    this.scheduled = [];
    this.master.gain.setValueAtTime(this.level(), now + 0.02);
    // The device is idle from now, not from where the cut passage would have
    // ended. Earlier only: `play` calls this on every press, so assigning
    // `now` outright would mean no play is ever judged cold.
    this.soundingUntil = Math.min(this.soundingUntil, now);
  }

  /** Release the audio hardware entirely. */
  close(): void {
    if (!this.context) return;
    void this.context.close();
    this.context = null;
    this.master = null;
    this.scheduled = [];
  }

  private scheduleNote(
    context: AudioContext, destination: GainNode, voice: Voice, at: number,
  ): void {
    /*
      Recorded voice when the pack has it, synthesis otherwise. Checked per
      note so a pack landing mid-round is used at once. Notes outside the
      pack's reach synthesise rather than stretch a recording (see
      `FURTHEST_SHIFT`).
    */
    const bank = this.bank();
    if (bank && withinReach(bank.manifest.notes, voice.midi)) {
      const source = playSampled(context, destination, bank, voice, at);
      this.scheduled.push(source);
      source.onended = () => {
        this.scheduled = this.scheduled.filter((n) => n !== source);
      };
      return;
    }

    const voiceOf = this.instrument();
    const frequency = 440 * Math.pow(2, (voice.midi - 69) / 12);
    const envelope = context.createGain();
    envelope.connect(destination);

    // Attack, decay to sustain, release: one shape for struck and held voices.
    const peak = Math.max((voice.gain ?? 1) * voiceOf.trim / voiceOf.partials.length, SILENT);
    const decayed = Math.max(peak * voiceOf.decayTo, SILENT);
    const decayedBy = at + voiceOf.attack + voiceOf.decay;
    const ends = Math.max(at + voice.duration, decayedBy);

    envelope.gain.setValueAtTime(0, at);
    envelope.gain.linearRampToValueAtTime(peak, at + voiceOf.attack);
    envelope.gain.exponentialRampToValueAtTime(decayed, decayedBy);
    if (voiceOf.holds) {
      envelope.gain.setValueAtTime(decayed, ends);
    } else {
      // Struck notes never stop falling; holding them gave the piano a false sustain.
      envelope.gain.exponentialRampToValueAtTime(decayed * 0.25, ends);
    }
    envelope.gain.exponentialRampToValueAtTime(SILENT, ends + voiceOf.release);

    for (const [index, amplitude] of voiceOf.partials.entries()) {
      const partial = index + 1;
      const oscillator = context.createOscillator();
      oscillator.type = 'sine';
      // Upper partials are slightly sharp, as on a real string.
      oscillator.frequency.value = partial === 1
        ? frequency
        : frequency * partial * (1 + voiceOf.inharmonicity * partial * partial);
      const partialGain = context.createGain();
      partialGain.gain.value = amplitude;
      oscillator.connect(partialGain).connect(envelope);
      oscillator.start(at);
      // Past the release: stopping above silence clicks.
      oscillator.stop(ends + voiceOf.release + 0.05);
      this.scheduled.push(oscillator);
      oscillator.addEventListener('ended', () => {
        this.scheduled = this.scheduled.filter((o) => o !== oscillator);
      });
    }
  }
}
