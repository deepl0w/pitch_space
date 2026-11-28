import { describe, expect, it } from 'vitest';
import { LONGEST_TAKE_SECONDS, microphoneIn } from './microphone';
import { RecordedSource } from '../audio/capture/recorded';
import type { CaptureFrame, CaptureSource } from '../audio/capture/source';
import { concat, silence, sine } from '../audio/testing/signals';

/**
 * The microphone adapter's unhappy paths. A refused microphone must never
 * reach an exercise as an empty take, which would mark it wrong (ADR 0047).
 */

const RATE = 44_100;
const FRAME = 1024;

/** A device that is there and has something in it. */
function recorded(samples: Float32Array): CaptureSource {
  return new RecordedSource({ samples, sampleRate: RATE, frameSize: FRAME });
}

/** A device that refuses, the way a browser refuses one. */
function refusing(name: string): CaptureSource {
  return {
    sampleRate: RATE,
    frameSize: FRAME,
    start: () => {
      const error = new Error('no');
      error.name = name;
      return Promise.reject(error);
    },
    stop: () => {},
  };
}

/** Two notes, so a take that works has something to show for it. */
function twoNotes(): Float32Array {
  return concat(
    sine({ frequencyHz: 440, seconds: 0.6, sampleRate: RATE }),
    silence(0.15, RATE),
    sine({ frequencyHz: 554.37, seconds: 0.6, sampleRate: RATE }),
  );
}

const instantly = () => Promise.resolve();

/** Every case here asks for a take; none of them waits one out. */
const heardFrom = (source: () => CaptureSource, seconds = 2) =>
  microphoneIn({ source, wait: instantly }).listen(seconds);

describe('the microphone, as an exercise sees it', () => {
  it('hands back what it heard, with the bit saying it did', async () => {
    const take = await heardFrom(() => recorded(twoNotes()));

    expect(take.heard, 'a working device reported as no device').toBe(true);
    if (!take.heard) return;
    expect(take.notes.length, 'nothing was heard, so nothing below is asserted')
      .toBeGreaterThanOrEqual(2);
    for (const note of take.notes) {
      expect(note.startSeconds).toBeGreaterThanOrEqual(0);
      expect(note.durationSeconds).toBeGreaterThan(0);
    }
  });

  // The two refusals have different remedies, so they are reported separately.
  it.each([
    ['NotAllowedError', 'refused'],
    ['SecurityError', 'refused'],
    ['NotFoundError', 'unavailable'],
    ['OverconstrainedError', 'unavailable'],
    ['TypeError', 'unavailable'],
  ])('reports %s as %s', async (name, reason) => {
    const take = await heardFrom(() => refusing(name));

    expect(take.heard).toBe(false);
    if (take.heard) return;
    expect(take.reason).toBe(reason);
  });

  // A refusal and a silent room are different events (ADR 0047). The type
  // already forbids this; asserted in case someone casts around it.
  it('never reports a refusal as a take that happened to be empty', async () => {
    const take = await heardFrom(() => refusing('NotAllowedError'));

    expect(take).not.toHaveProperty('notes');
    expect(Object.hasOwn(take, 'heard') && take.heard).toBe(false);
  });

  it('resolves rather than rejecting, whatever the device did', async () => {
    const exploding: CaptureSource = {
      sampleRate: RATE,
      frameSize: FRAME,
      start: () => { throw new Error('the worklet did not load'); },
      stop: () => {},
    };

    await expect(heardFrom(() => exploding)).resolves.toBeTruthy();
  });

  /** A device left running keeps the recording indicator lit. */
  it('releases the device even when the take goes wrong', async () => {
    let stopped = 0;
    const source: CaptureSource = {
      sampleRate: RATE,
      frameSize: FRAME,
      start: (onFrame: (frame: CaptureFrame) => void) => {
        onFrame({ samples: new Float32Array(FRAME), startSeconds: 0 });
        return Promise.resolve();
      },
      stop: () => { stopped += 1; },
    };

    await heardFrom(() => source);
    expect(stopped, 'the device was never released').toBeGreaterThan(0);
  });

  it('will not hold a device open for longer than it has a use for', () => {
    // A ceiling, not a chosen length; raising it should be deliberate.
    expect(LONGEST_TAKE_SECONDS).toBeLessThanOrEqual(60);
    expect(LONGEST_TAKE_SECONDS).toBeGreaterThan(4);
  });

  /** Every case above relies on the injected clock; this checks it is used. */
  it('passes the length of a take without spending it', async () => {
    const started = Date.now();
    await heardFrom(() => recorded(twoNotes()), LONGEST_TAKE_SECONDS);
    expect(Date.now() - started).toBeLessThan(2_000);
  });
});

// The input level is readable exactly while a take holds the device, and
// not before or after. Getting that wrong is silent.
describe('the level of what is coming in', () => {
  /** A source whose take ends only when the test says so. */
  function holding() {
    let release: () => void = () => {};
    const ended = new Promise<void>((resolve) => { release = resolve; });
    const source: CaptureSource = {
      sampleRate: 48_000,
      frameSize: 1024,
      start: () => Promise.resolve(),
      stop: () => {},
      spectrum: (into) => { into.fill(9); return true; },
    };
    return { source, release, wait: () => ended };
  }

  it('reports nothing while no take is open', () => {
    // No take means nobody is listening, which differs from a silent room
    // (ADR 0047).
    expect(microphoneIn().spectrum!(new Uint8Array(4))).toBe(false);
  });

  it('reads the open device during a take, and stops when it ends', async () => {
    const { source, release, wait } = holding();
    const mic = microphoneIn({ source: () => source, wait });
    const into = new Uint8Array(4);

    const take = mic.listen(4);
    // `take` reaches `start` on a later turn; let it get there.
    await Promise.resolve();
    expect(mic.spectrum!(into), 'nothing to read while the device is open').toBe(true);
    expect([...into]).toEqual([9, 9, 9, 9]);

    release();
    await take;
    expect(mic.spectrum!(new Uint8Array(4)), 'still reading after the take ended').toBe(false);
  });

  it('lets go of the device when a take fails, too', async () => {
    // The source refuses but still answers for its level, so a missed release
    // would read `true`; a fake without `spectrum` could not tell.
    const refusesButAnswers: CaptureSource = {
      ...refusing('NotAllowedError'),
      spectrum: (into) => { into.fill(9); return true; },
    };
    const mic = microphoneIn({ source: () => refusesButAnswers, wait: instantly });
    const heard = await mic.listen(2);
    expect(heard.heard).toBe(false);
    expect(mic.spectrum!(new Uint8Array(4)), 'still reading a device that never opened').toBe(false);
  });
});
