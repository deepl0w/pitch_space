import { framesOf, type CaptureFrame, type CaptureSource } from './source';

/**
 * A capture source fed by a recording rather than a device (ADR 0008).
 * Delivers every frame inside `start`, unpaced: the analysis takes its times
 * from sample counts, not the clock.
 */
export class RecordedSource implements CaptureSource {
  readonly sampleRate: number;
  readonly frameSize: number;

  private readonly samples: Float32Array;
  private stopped = false;

  constructor(options: { samples: Float32Array; sampleRate: number; frameSize: number }) {
    this.samples = options.samples;
    this.sampleRate = options.sampleRate;
    this.frameSize = options.frameSize;
  }

  async start(onFrame: (frame: CaptureFrame) => void): Promise<void> {
    this.stopped = false;
    for (const frame of framesOf(this.samples, this.frameSize, this.sampleRate)) {
      // Checked per frame: a consumer may stop in response to what it heard.
      if (this.stopped) return;
      onFrame(frame);
    }
  }

  stop(): void {
    this.stopped = true;
  }
}
