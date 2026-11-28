/**
 * Where captured sound comes from: frames of mono audio at a stated rate.
 * Nothing downstream knows whether they came from a microphone, a file or a
 * generator, so analysis is testable without a device (ADR 0008).
 */

/** One block of mono samples, with the moment its first sample was captured. */
export interface CaptureFrame {
  /**
   * Mono samples, nominally in [-1, 1] but not clamped by Web Audio.
   * Reused between frames by the source; a consumer that keeps one must copy it.
   */
  readonly samples: Float32Array;
  /**
   * Seconds from the start of capture to this frame's first sample, from the
   * sample count rather than a clock, so the spacing is exact.
   */
  readonly startSeconds: number;
}

export interface CaptureSource {
  /** Measured, not assumed: a device may refuse the rate that was asked for. */
  readonly sampleRate: number;
  /** Samples per frame. Constant for the life of the source. */
  readonly frameSize: number;
  /** Begin, calling `onFrame` for each frame until `stop`. Resolves once started, not finished. */
  start(onFrame: (frame: CaptureFrame) => void): Promise<void>;
  /** Stop and release whatever was held. Safe to call when not started. */
  stop(): void;
  /**
   * Fill `into` with the input's band levels, 0 to 255, and say whether
   * anything was read. Optional: only a live device needs it.
   */
  spectrum?(into: Uint8Array<ArrayBuffer>): boolean;
}

/**
 * Cut a signal into frames the way a device would, with no gaps or overlaps.
 * The last frame is zero-padded rather than dropped, so no tail is lost.
 */
export function* framesOf(
  samples: Float32Array, frameSize: number, sampleRate: number,
): Generator<CaptureFrame> {
  if (frameSize <= 0) throw new Error(`Frame size must be positive, got ${frameSize}`);
  if (sampleRate <= 0) throw new Error(`Sample rate must be positive, got ${sampleRate}`);
  for (let start = 0; start < samples.length; start += frameSize) {
    const frame = new Float32Array(frameSize);
    frame.set(samples.subarray(start, Math.min(start + frameSize, samples.length)));
    yield { samples: frame, startSeconds: start / sampleRate };
  }
}
