import { describe, expect, it } from 'vitest';
import { measureInputLatency } from './measureLatency';
import type { Synth } from '../output/synth';

// The recording itself needs a device. These cover what the user is told when
// calibration fails, and that the microphone is released afterwards.

/**
 * A synth on a device with no audio at all: `prepare` rejects, as under node.
 * Not the same as a synth that has never sounded; see `freshSynth`.
 */
const deadSynth = { prepare: () => Promise.reject(new Error('no AudioContext')) } as unknown as Synth;

/** A synth that has never sounded — what every first calibration meets. */
function freshSynth(): { synth: Synth; prepared: () => number } {
  let calls = 0;
  // A running clock that advances fast enough that `waitUntil` is already
  // past its target on the second read, so the test does not actually sleep.
  let now = 0;
  const context = {
    sampleRate: 44_100,
    get currentTime() { now += 10; return now; },
    // Just enough graph for `run` to get past construction.
    createMediaStreamSource: () => ({ connect() {}, disconnect() {} }),
    createScriptProcessor: () => ({ connect() {}, disconnect() {}, onaudioprocess: null }),
    createGain: () => ({ gain: { value: 0 }, connect() {}, disconnect() {} }),
    destination: {},
  };
  const synth = {
    prepare: () => { calls += 1; return Promise.resolve(context as unknown as AudioContext); },
    play: () => {},
  } as unknown as Synth;
  return { synth, prepared: () => calls };
}

/** A stream whose tracks remember whether anybody stopped them. */
function fakeStream(): { stream: MediaStream; stopped: () => number } {
  let stops = 0;
  const track = { stop: () => { stops += 1; }, kind: 'audio' };
  const stream = { getTracks: () => [track] } as unknown as MediaStream;
  return { stream, stopped: () => stops };
}

function rejecting(name: string) {
  return () => Promise.reject(Object.assign(new Error(name), { name }));
}

describe('what the user is told when calibration cannot run', () => {
  // Each refusal names a different remedy, and the wrong one sends the user
  // to fix something that is not broken.
  it('says unsupported when there is no capture API at all', async () => {
    const out = await measureInputLatency({ synth: deadSynth, getMedia: undefined });
    // Relies on node having no navigator.mediaDevices either.
    expect(out.ok).toBe(false);
    if (!out.ok) expect(out.reason).toBe('unsupported');
  });

  it('tells a refusal from a missing device', async () => {
    const cases: Array<[string, string]> = [
      ['NotAllowedError', 'no-permission'],
      ['SecurityError', 'no-permission'],
      ['NotFoundError', 'no-device'],
      ['OverconstrainedError', 'no-device'],
    ];
    for (const [thrown, expected] of cases) {
      const out = await measureInputLatency({
        synth: deadSynth, getMedia: rejecting(thrown),
      });
      expect(out.ok, thrown).toBe(false);
      if (!out.ok) expect(out.reason, thrown).toBe(expected);
    }
  });

  // Pinned because it is a guess, so changing it is a deliberate decision.
  it('guesses no-device for an error it does not recognise', async () => {
    const out = await measureInputLatency({
      synth: deadSynth, getMedia: rejecting('SomeFutureError'),
    });
    expect(out.ok).toBe(false);
    if (!out.ok) expect(out.reason).toBe('no-device');
  });
});

describe('a page where nothing has played yet', () => {
  // On a first calibration the synth has never sounded, so its lazily created
  // context must be woken rather than read as absent.
  it('wakes the audio graph instead of declaring the browser incapable', async () => {
    const { synth, prepared } = freshSynth();
    const { stream } = fakeStream();
    const out = await measureInputLatency({
      synth, getMedia: () => Promise.resolve(stream),
    });

    expect(prepared(), 'the synth was never asked to wake').toBe(1);
    // There is no device here, so it fails, but not as `unsupported`.
    expect(out.ok).toBe(false);
    if (!out.ok) expect(out.reason).not.toBe('unsupported');
  });
});

describe('letting go of the microphone', () => {
  // The `finally` that releases the microphone is easy to lose to an early return.
  it('stops every track even when the measurement never starts', async () => {
    const { stream, stopped } = fakeStream();
    const out = await measureInputLatency({
      synth: deadSynth, getMedia: () => Promise.resolve(stream),
    });

    // It bailed and still cleaned up.
    expect(out.ok).toBe(false);
    expect(stopped()).toBe(1);
  });

  it('does not leave a stream open when permission was refused', async () => {
    // Nothing to stop here, but the call must not throw on the way out.
    const out = await measureInputLatency({
      synth: deadSynth, getMedia: rejecting('NotAllowedError'),
    });
    expect(out.ok).toBe(false);
  });
});
