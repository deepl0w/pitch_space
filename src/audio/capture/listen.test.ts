import { describe, expect, it } from 'vitest';
import { analyse, listen, listenFor } from './listen';
import { RecordedSource } from './recorded';
import { framesOf, type CaptureFrame, type CaptureSource } from './source';
import { mix, pluckSequence, pluckedString, silence, startingAt } from '../testing/signals';
import { frameSizeFor } from '../dsp/pitchDetector';

// What the capture path owes, off-device: the stream of frames and the join
// between an onset and its pitch. Plucked strings rather than sines, for
// ADR 0008's reason: a pluck has an attack and a decay.

const RATE = 44_100;
const FRAME = 1024;

// A4, C5 and E5 struck at 0.2s, 1.0s and 1.8s, mixed at absolute positions
// because concatenation would stack the offsets.
function threeNotes(): Float32Array {
  const note = (hz: number, at: number, seed: number) => startingAt(
    // A fixed seed per note, so a tolerance failure is reproducible.
    pluckedString({ frequencyHz: hz, seconds: 0.7, sampleRate: RATE, amplitude: 0.5, seed }),
    at, RATE,
  );
  return mix(
    note(440, 0.2, 1), note(523.25, 1.0, 2), note(659.25, 1.8, 3),
    silence(2.8, RATE),
  );
}

describe('framing a signal the way a device would', () => {
  it('reconstructs the signal exactly, with no gap and no overlap', () => {
    // A gap or overlap would read downstream as the player being early or
    // late, not as a bug here.
    const signal = pluckedString({ frequencyHz: 220, seconds: 0.5, sampleRate: RATE, seed: 7 });
    const frames = [...framesOf(signal, FRAME, RATE)];
    const rejoined = new Float32Array(frames.length * FRAME);
    frames.forEach((f, i) => rejoined.set(f.samples, i * FRAME));
    expect(rejoined.subarray(0, signal.length)).toEqual(signal);
  });

  it('pads the last frame rather than dropping the tail', () => {
    // Dropping it would silently shorten every take.
    const odd = pluckedString({ frequencyHz: 220, seconds: 0.3, sampleRate: RATE, seed: 7 })
      .subarray(0, FRAME * 2 + 7);
    const frames = [...framesOf(odd, FRAME, RATE)];
    expect(frames).toHaveLength(3);
    expect(frames[2].samples).toHaveLength(FRAME);
    expect(frames[2].samples.subarray(0, 7)).toEqual(odd.subarray(FRAME * 2));
    expect([...frames[2].samples.subarray(7)].every((s) => s === 0)).toBe(true);
  });

  it('times each frame from the samples, not from a clock', () => {
    // Grading measures differences between onsets, so spacing must be exact.
    const frames = [...framesOf(new Float32Array(FRAME * 4), FRAME, RATE)];
    frames.forEach((f, i) => expect(f.startSeconds).toBeCloseTo((i * FRAME) / RATE, 10));
  });
});

describe('hearing a take', () => {
  it('reports one note per attack, not one per frame it spans', () => {
    // A note spans many frames; it must be reported once.
    const heard = analyse(threeNotes(), RATE);
    expect(heard.notes.length, `heard ${heard.notes.length} notes`).toBe(3);
  });

  it('names what was played, within a quarter tone', () => {
    // Far wider than the detector's accuracy and narrower than a semitone, so
    // this fails on a wrong note and not on a real room.
    const heard = analyse(threeNotes(), RATE);
    for (const [i, expected] of [440, 523.25, 659.25].entries()) {
      const got = heard.notes[i]?.frequencyHz;
      expect(got, `note ${i} had no pitch`).not.toBeNull();
      expect(Math.abs(1200 * Math.log2(got! / expected)), `note ${i}`).toBeLessThan(50);
    }
  });

  it('puts each attack where it was played', () => {
    const heard = analyse(threeNotes(), RATE);
    for (const [i, at] of [0.2, 1.0, 1.8].entries()) {
      expect(heard.notes[i].startSeconds, `note ${i}`).toBeCloseTo(at, 1);
    }
  });

  it('hears the same thing through a source as from the samples', () => {
    // The analysis must not depend on whether audio arrived whole or in
    // frames. Unaligned: the pitch window is bounded by the attack, so the
    // source's padded last frame does not matter.
    const signal = threeNotes();
    const direct = analyse(signal, RATE);
    return listen(new RecordedSource({ samples: signal, sampleRate: RATE, frameSize: FRAME }))
      .then((streamed) => {
        expect(streamed.notes.map((n) => n.frequencyHz))
          .toEqual(direct.notes.map((n) => n.frequencyHz));
      });
  });

  it('finds nothing in silence rather than inventing a note', () => {
    const heard = analyse(silence(1.5, RATE), RATE);
    expect(heard.notes).toEqual([]);
  });

  it('stops delivering when told to, mid-take', () => {
    // Delivering the rest afterwards would be stopping eventually, not stopping.
    const source = new RecordedSource({
      samples: threeNotes(), sampleRate: RATE, frameSize: FRAME,
    });
    let seen = 0;
    return source.start(() => { seen += 1; if (seen === 5) source.stop(); })
      .then(() => expect(seen).toBe(5));
  });
});

// The last note of a take must read the same however long recording runs on
// after it, since the player does not control that.
describe('a note at the end of a take', () => {
  /** One pitch struck three times, with the take running on afterwards. */
  const withRunOn = (trailing: number, decaySeconds: number) => pluckSequence({
    atSeconds: [0.2, 0.6, 1.0], frequencyHz: 220, seed: 1301,
    seconds: 1.0 + trailing, sampleRate: RATE, decaySeconds,
  });

  it('is read the same however long the recording runs on', () => {
    for (const decaySeconds of [0.3, 1.5, 3]) {
      const readings = [0.3, 0.5, 0.8, 1.2, 2].map((trailing) => {
        const heard = analyse(withRunOn(trailing, decaySeconds), RATE);
        return heard.notes[heard.notes.length - 1].frequencyHz;
      });
      for (const reading of readings) {
        expect(reading, `decay ${decaySeconds}: run-on changed the reading`)
          .toBeCloseTo(220, 0);
      }
    }
  });

  it('is read at all when the take stops promptly, while the note still sounds', () => {
    // Just above one analysis frame, the capped skip leaves nothing after the
    // attack, so the reading falls back to one across it.
    const heard = analyse(withRunOn(0.19, 1.5), RATE);
    const last = heard.notes[heard.notes.length - 1];
    expect(last.frequencyHz, 'a note that is still sounding went unread').not.toBeNull();
    expect(last.frequencyHz!).toBeCloseTo(220, 0);
  });

  it('has no pitch when the take leaves less audio than one analysis frame', () => {
    // Not a defect. YIN needs `frameSizeFor` samples, so `null` is the honest
    // answer; shrinking the frame would cost every low note its accuracy.
    const frameSeconds = frameSizeFor(RATE) / RATE;
    const heard = analyse(withRunOn(frameSeconds * 0.8, 3), RATE);
    const last = heard.notes[heard.notes.length - 1];
    expect(last.durationSeconds).toBeLessThan(frameSeconds);
    expect(last.frequencyHz).toBeNull();
    // Clarity 0 means no frame was examined, not frames found unconvincing.
    expect(last.clarity).toBe(0);
  });
});

// What a wrong sample rate costs. `MicrophoneSource` reports the context's
// rate, not the track's, because they can disagree; analysing at the wrong
// one shifts every frequency and time by the same ratio.
describe('the rate the analysis is told', () => {
  const TRUE_RATE = 44_100;
  /** A context rate that differs from the track's for the same stream. */
  const CONTEXT_RATE = 48_000;

  const played = () => pluckSequence({
    atSeconds: [0.3, 0.9, 1.5], frequencyHz: 440, seed: 11,
    seconds: 2.4, sampleRate: TRUE_RATE, decaySeconds: 1.2,
  });

  it('is what every reported frequency is measured against', () => {
    const right = analyse(played(), TRUE_RATE).notes[0];
    expect(right.frequencyHz!).toBeCloseTo(440, 0);

    const wrong = analyse(played(), CONTEXT_RATE).notes[0];
    const cents = 1200 * Math.log2(wrong.frequencyHz! / 440);
    // A range, not a figure, so retuning the detector cannot fail this. Over
    // a semitone is naming a different note rather than a tuning quibble.
    expect(Math.abs(cents), 'a rate error this size is more than a tuning quibble')
      .toBeGreaterThan(100);
    expect(Math.abs(cents)).toBeLessThan(200);
  });

  it('is what every reported time is counted in', () => {
    // The same mistake as rhythm: every attack arrives early.
    const right = analyse(played(), TRUE_RATE);
    const wrong = analyse(played(), CONTEXT_RATE);
    expect(wrong.durationSeconds / right.durationSeconds)
      .toBeCloseTo(TRUE_RATE / CONTEXT_RATE, 3);
    const drift = right.onsets[2].timeSeconds - wrong.onsets[2].timeSeconds;
    expect(drift, 'the last attack of a bar barely moved').toBeGreaterThan(0.1);
  });
});

// A take bounded by seconds. A live source resolves `start` when it begins,
// not when it ends, so `listen` would return an empty take.
describe('a take of a fixed length', () => {
  const FRAME = 1024;

  /** A microphone-shaped source: `start` resolves, and frames arrive afterwards. */
  function live(samples: Float32Array) {
    let onFrame: ((frame: { samples: Float32Array; startSeconds: number }) => void) | null = null;
    let stopped = 0;
    return {
      stopped: () => stopped,
      /** What passes while the device streams. Stands in for the clock. */
      stream() {
        for (const frame of framesOf(samples, FRAME, RATE)) onFrame?.(frame);
      },
      source: {
        sampleRate: RATE,
        frameSize: FRAME,
        start(handler: (frame: { samples: Float32Array; startSeconds: number }) => void) {
          onFrame = handler;
          return Promise.resolve();
        },
        stop() {
          stopped += 1;
          onFrame = null;
        },
      },
    };
  }

  it('hears a source whose frames arrive after its start resolves', async () => {
    const device = live(threeNotes());

    const result = await listenFor(device.source, 2, {
      // The injected clock is where the device's time goes.
      wait: async () => { device.stream(); },
    });

    // The route the audio took must not change what was heard.
    expect(result.notes.length, 'a live-shaped source gave an empty take')
      .toBe(analyse(threeNotes(), RATE).notes.length);
  });

  it('is the case `listen` cannot serve, which is why this exists', async () => {
    // The control: `listen` treats `start` resolving as the end of the take,
    // which is why `listenFor` exists.
    const device = live(threeNotes());

    expect((await listen(device.source)).notes, 'listen now handles a live source')
      .toEqual([]);
  });

  it('releases the device when the take ends', async () => {
    const device = live(threeNotes());

    await listenFor(device.source, 2, { wait: async () => { device.stream(); } });

    expect(device.stopped(), 'the device was left open').toBe(1);
  });

  it('releases the device even when the wait goes wrong', async () => {
    const device = live(threeNotes());

    await expect(listenFor(device.source, 2, {
      wait: () => Promise.reject(new Error('interrupted')),
    })).rejects.toThrow('interrupted');
    expect(device.stopped(), 'a failed take held the microphone open').toBe(1);
  });

  it('waits the length it was given', async () => {
    const device = live(threeNotes());
    const asked: number[] = [];

    await listenFor(device.source, 3.5, {
      wait: (seconds) => { asked.push(seconds); device.stream(); return Promise.resolve(); },
    });

    expect(asked, 'the take did not wait, or waited for something else').toEqual([3.5]);
  });
});

// `listenFor` must release the device even when `start` fails after
// acquiring the stream, or the recording indicator stays on. `stop()` is
// null-safe for a half-started source.
describe('a take that cannot be finished', () => {
  /** A source that hands over a frame and then fails, as a device can. */
  function failing(): CaptureSource & { stopped: number } {
    const self = {
      sampleRate: 44_100,
      stopped: 0,
      async start(onFrame: (frame: CaptureFrame) => void) {
        onFrame({ samples: new Float32Array(8192), startSeconds: 0 });
        throw new Error('device went away');
      },
      stop() { self.stopped += 1; },
    };
    return self as unknown as CaptureSource & { stopped: number };
  }

  /** A source that starts cleanly and never delivers anything. */
  function silent(): CaptureSource & { stopped: number } {
    const self = { sampleRate: 44_100, stopped: 0, async start() {}, stop() { self.stopped += 1; } };
    return self as unknown as CaptureSource & { stopped: number };
  }

  it('releases the device when starting fails part-way through', async () => {
    const source = failing();
    await expect(listenFor(source, 0.01, { wait: async () => {} }))
      .rejects.toThrow(/device went away/);
    expect(source.stopped, 'the microphone was left open after a failed start').toBe(1);
  });

  it('still reports the failure rather than swallowing it', async () => {
    // An empty take is an answer; a device that fell over is not.
    const source = failing();
    await expect(listenFor(source, 0.01, { wait: async () => {} })).rejects.toThrow();
  });

  it('analyses a take that produced no frames at all, rather than throwing', async () => {
    // The wait can finish before any frame arrives, and zero samples must
    // reach `analyse` safely on the path meant to fail softly.
    const source = silent();
    const result = await listenFor(source, 0.01, { wait: async () => {} });

    expect(result.notes).toEqual([]);
    expect(result.durationSeconds).toBe(0);
    expect(result.sampleRate).toBe(44_100);
    expect(source.stopped, 'the device was not released after an empty take').toBe(1);
  });
});
