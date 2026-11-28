import { SPECTRUM_BANDS, SPECTRUM_SMOOTHING } from '../output/spectrum';
import type { CaptureFrame, CaptureSource } from './source';
import workletUrl from './capture.worklet.ts?worker&url';

/**
 * The microphone, as a {@link CaptureSource}: ask for the device, start a
 * worklet, forward its frames. Deliberately minimal, because a browser's
 * fake microphone can only prove the plumbing (ADR 0008); all analysis is
 * in `listen.ts`.
 */
export interface MicrophoneOptions {
  /** Injected so a test can supply a stream; defaults to the real device. */
  getMedia?: (constraints: MediaStreamConstraints) => Promise<MediaStream>;
}

/**
 * All processing off, per the tuner's ADR 0002: it cuts the level and
 * distorts a decaying string's pitch. These are requests; what was applied
 * is read back into `applied`.
 */
const CONSTRAINTS: MediaStreamConstraints = {
  audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
};

export class MicrophoneSource implements CaptureSource {
  /** Not known until the device answers; `start` fills both in. */
  sampleRate = 0;
  readonly frameSize = 1024;

  /**
   * What the browser actually applied, set by `start`. Reported rather than
   * thrown on, since a device that refused a constraint is still usable.
   */
  applied: MediaTrackSettings | null = null;

  private context: AudioContext | null = null;
  private stream: MediaStream | null = null;
  private node: AudioWorkletNode | null = null;
  /**
   * A tap beside the worklet, not in front of it, so a visualiser cannot
   * change what the pitch detector reads.
   */
  private analyser: AnalyserNode | null = null;

  private readonly options: MicrophoneOptions;

  // A plain field because `erasableSyntaxOnly` rules out parameter properties.
  constructor(options: MicrophoneOptions = {}) {
    this.options = options;
  }

  async start(onFrame: (frame: CaptureFrame) => void): Promise<void> {
    const getMedia = this.options.getMedia
      ?? ((c: MediaStreamConstraints) => navigator.mediaDevices.getUserMedia(c));

    this.stream = await getMedia(CONSTRAINTS);
    this.applied = this.stream.getAudioTracks()[0]?.getSettings() ?? null;

    // Its own context rather than the synth's, so capture runs at whatever
    // rate the device gives.
    const context = new AudioContext();
    this.context = context;
    /*
      The context's rate, not the track's: they can disagree, and the worklet
      counts time in the context's. Reading the track's rate would put every
      frequency badly out (see `listen.test.ts`).
    */
    this.sampleRate = context.sampleRate;

    await context.audioWorklet.addModule(workletUrl);
    const node = new AudioWorkletNode(context, 'capture');
    this.node = node;
    node.port.onmessage = (event: MessageEvent<CaptureFrame>) => onFrame(event.data);

    const input = context.createMediaStreamSource(this.stream);
    input.connect(node);
    // Sized like the output's tap so one buffer reads both.
    if (typeof context.createAnalyser === 'function') {
      const analyser = context.createAnalyser();
      analyser.fftSize = SPECTRUM_BANDS * 2;
      analyser.smoothingTimeConstant = SPECTRUM_SMOOTHING;
      input.connect(analyser);
      this.analyser = analyser;
    }
    // A worklet with no sink is not pulled; the silent gain avoids feedback.
    const silent = context.createGain();
    silent.gain.value = 0;
    node.connect(silent).connect(context.destination);
  }

  /** The input's band levels, while the device is open. */
  spectrum(into: Uint8Array<ArrayBuffer>): boolean {
    if (this.analyser === null) return false;
    this.analyser.getByteFrequencyData(into);
    return true;
  }

  stop(): void {
    this.node?.port.close();
    this.node?.disconnect();
    this.node = null;
    // Before the context closes, so a mid-teardown read gets nothing.
    this.analyser?.disconnect();
    this.analyser = null;
    // Tracks first: releasing the device turns the recording indicator off.
    this.stream?.getTracks().forEach((track) => track.stop());
    this.stream = null;
    void this.context?.close();
    this.context = null;
  }
}
