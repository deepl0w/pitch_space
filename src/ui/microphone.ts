import { listenFor, listenUntil } from '../audio/capture/listen';
import { MicrophoneSource } from '../audio/capture/microphone';
import type { CaptureSource } from '../audio/capture/source';
import type { AudioIn, Heard, PlayedNote } from '../exercises/types';

/**
 * The app's microphone, as an exercise is allowed to see it: where the
 * `AudioIn` interface from `exercises/types.ts` meets a real device, so
 * prompts still render under jsdom.
 *
 * A fresh source per take, so the browser's recording indicator is not lit
 * between questions.
 */

/**
 * The ceiling on a take's length. Takes are held in memory, and onset
 * detection over a long, mostly silent buffer reads worse.
 */
export const LONGEST_TAKE_SECONDS = 30;

/**
 * An `AudioIn` over whatever source is handed to it. The factory is a
 * parameter so tests can reach the refused and missing-device branches.
 */
export function microphoneIn(options: MicrophoneInOptions = {}): AudioIn {
  // The device currently open, so its level can be read during a take.
  let open: CaptureSource | null = null;
  const track = (source: CaptureSource | null) => { open = source; };
  return {
    listen: (seconds: number) => take(options, seconds, undefined, track),
    listenUntil: (enough, limitSeconds) => take(options, limitSeconds, enough, track),
    spectrum: (into) => open?.spectrum?.(into) ?? false,
  };
}

export interface MicrophoneInOptions {
  /** Where a take's device comes from. Defaults to a real microphone. */
  source?: () => CaptureSource;
  /**
  /** How a take passes its length. Defaults to a real timer; injected so tests do not wait. */
  wait?: (seconds: number) => Promise<void>;
  /** How often a continuous take is examined. Defaults to the capture layer's. */
  pollSeconds?: number;
}

/** Opens a microphone, records for `seconds`, and reports what it heard. */
export const appMicrophone: AudioIn = microphoneIn();

async function take(
  options: MicrophoneInOptions,
  seconds: number,
  enough?: (notes: readonly PlayedNote[]) => boolean,
  track: (source: CaptureSource | null) => void = () => {},
): Promise<Heard> {
  try {
    const source = (options.source ?? (() => new MicrophoneSource()))();
    track(source);
    const bounded = Math.min(seconds, LONGEST_TAKE_SECONDS);
    const result = enough === undefined
      ? await listenFor(source, bounded, { wait: options.wait })
      : await listenUntil(source, (heard) => enough(heard.notes), bounded, {
        wait: options.wait,
        pollSeconds: options.pollSeconds,
      });
    // Spread, not converted, so `ListenResult` reaches the exercise unchanged
    // (pinned by `captureSeam.test.ts`).
    return { heard: true, ...result };
  } catch (error) {
    // Every failure is an outcome, never an exception: a refused microphone
    // must not read as a silent room and a wrong answer (ADR 0047).
    return { heard: false, reason: refused(error) ? 'refused' : 'unavailable' };
  } finally {
    // `listenFor` has released the device; stop anything reading from it.
    track(null);
  }
}

/**
 * Tells "you said no" from "there was nothing to listen with", as
 * `measureLatency.ts` does. Every non-refusal means the same to the player.
 */
function refused(error: unknown): boolean {
  const name = (error as { name?: string } | null)?.name;
  return name === 'NotAllowedError' || name === 'SecurityError';
}
