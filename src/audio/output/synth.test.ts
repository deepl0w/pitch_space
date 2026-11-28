import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { DEVICE_OPEN_SECONDS, QUIET_BEFORE_COLD, Synth, type Voice } from './synth';
import {
  advanceAudioClock, audioClock, audioClosed, contextCount, gains, installAudioContext,
  allBufferSources, attackTimes, buffersAllocated, decodeAs, masterGain, oscillators,
  resetAudio, samples, soundingAfter, spectrumFramesRead, spectrumReads, suspendUntilResumed,
} from '../../testing/audioContext';

// The synth, against an AudioContext that records rather than sounds, so
// "is anything still due to sound after this moment" can be asked as numbers.

let synth: Synth;

beforeEach(() => {
  resetAudio();
  installAudioContext();
  synth = new Synth();
});

const notes = (count: number, gap = 0.5): Voice[] =>
  Array.from({ length: count }, (_, i) => ({ midi: 60 + i, start: i * gap, duration: 0.4 }));

describe('playing', () => {
  it('waits for a gesture before it opens an AudioContext', () => {
    // Browsers refuse to start one without a gesture.
    expect(contextCount()).toBe(0);
    expect(synth.currentTime).toBe(0);
    synth.play(notes(1));
    expect(contextCount()).toBe(1);
  });

  it('keeps one context however many times it plays', () => {
    synth.play(notes(1));
    synth.play(notes(1));
    synth.play(notes(1));
    expect(contextCount()).toBe(1);
  });

  it('gives every voice a distinct attack, in the order asked for', () => {
    synth.play(notes(4));
    const attacks = [...new Set(oscillators().map((o) => o.startedAt))];
    expect(attacks).toHaveLength(4);
    expect(attacks).toEqual([...attacks].sort((a, b) => a! - b!));
  });

  it('schedules a chord as one attack, so it does not arpeggiate itself', () => {
    synth.play([
      { midi: 60, start: 0, duration: 1 },
      { midi: 64, start: 0, duration: 1 },
      { midi: 67, start: 0, duration: 1 },
    ]);
    expect(new Set(oscillators().map((o) => o.startedAt)).size).toBe(1);
  });

  it('never schedules a note in the past', () => {
    // A start time already gone is played late or not at all.
    advanceAudioClock(12.5);
    synth.play(notes(6, 0.25));
    for (const oscillator of oscillators()) {
      expect(oscillator.startedAt, 'scheduled behind the clock')
        .toBeGreaterThan(audioClock());
    }
  });

  it('stops each voice after it has had its duration', () => {
    synth.play([{ midi: 60, start: 0, duration: 0.4 }]);
    for (const oscillator of oscillators()) {
      expect(oscillator.stoppedAt!).toBeGreaterThan(oscillator.startedAt! + 0.4);
    }
  });
});

describe('the envelope', () => {
  // Web Audio's automation rules are not type errors: an exponential ramp
  // from or to zero, or two events at one time, silences a single note.
  const envelopes = () => gains().slice(1).filter((g) => g.events.length > 1);

  it('rises, decays and fades, in that order, for every voice', () => {
    synth.play(notes(5, 0.2));
    expect(envelopes().length).toBe(5);
    for (const [i, envelope] of envelopes().entries()) {
      const times = envelope.events.map((e) => e.time);
      expect(times, `voice ${i}: times not strictly increasing`)
        .toEqual([...new Set(times)].sort((a, b) => a - b));
      expect(Math.max(...envelope.events.map((e) => e.value)), `voice ${i}: silent`)
        .toBeGreaterThan(0);
    }
  });

  it('never ramps exponentially from or to zero', () => {
    synth.play(notes(4, 0.2));
    for (const envelope of envelopes()) {
      envelope.events.forEach((event, i) => {
        if (event.kind !== 'exponential') return;
        expect(event.value, 'exponential ramp to zero').toBeGreaterThan(0);
        expect(envelope.events[i - 1]?.value, 'exponential ramp from zero').toBeGreaterThan(0);
      });
    }
  });

  it('shapes the last voice exactly like the first', () => {
    // The last note has nothing after it to mask a fault in its tail.
    synth.play([
      { midi: 60, start: 0, duration: 0.4 },
      { midi: 62, start: 0.4, duration: 0.08 },
    ]);
    const shapes = envelopes().map((g) => g.events.map((e) => e.kind).join(','));
    expect(new Set(shapes).size, `envelopes differ: ${shapes.join(' | ')}`).toBe(1);
  });

  it('gives even the shortest voice an audible tail', () => {
    synth.play([{ midi: 60, start: 0, duration: 0.01 }]);
    const envelope = envelopes()[0];
    const rings = envelope.events[envelope.events.length - 1].time - envelope.events[0].time;
    expect(rings).toBeGreaterThan(0.1);
  });
});

describe('stopAll', () => {
  it('leaves nothing sounding after it is called', () => {
    // Everything already scheduled into the future must be cut, not just
    // what is audible now.
    synth.play(notes(8, 0.5));
    expect(soundingAfter(audioClock() + 0.1).length).toBeGreaterThan(0);

    synth.stopAll();
    expect(soundingAfter(audioClock() + 0.1)).toEqual([]);
  });

  it('cuts a voice that had not started yet', () => {
    synth.play(notes(4, 1));
    const last = oscillators()[oscillators().length - 1];
    expect(last.startedAt!).toBeGreaterThan(audioClock() + 2);

    synth.stopAll();
    expect(last.stoppedAt!).toBeLessThan(last.startedAt!);
  });

  it('ramps the master down before cutting, rather than clipping', () => {
    // Stopping a ringing oscillator dead is an audible click.
    synth.play(notes(2));
    synth.stopAll();
    const events = masterGain()!.events;
    const ramp = events.find((e) => e.kind === 'linear' && e.value === 0);
    const cut = Math.min(...oscillators().map((o) => o.stoppedAt!));
    expect(ramp, 'no ramp to silence').toBeDefined();
    expect(ramp!.time).toBeLessThanOrEqual(cut);
  });

  it('puts the master back, so the next passage is not silent', () => {
    synth.play(notes(2));
    synth.stopAll();
    const events = masterGain()!.events;
    const restore = events[events.length - 1];
    expect(restore.kind).toBe('set');
    expect(restore.value).toBeGreaterThan(0);
  });

  it('is audible again after being stopped', () => {
    synth.play(notes(3));
    synth.stopAll();
    const before = oscillators().length;

    advanceAudioClock(1);
    synth.play(notes(3));
    const fresh = oscillators().slice(before);
    expect(fresh.length).toBeGreaterThan(0);
    for (const oscillator of fresh) {
      expect(oscillator.startedAt!).toBeGreaterThan(audioClock());
      expect(oscillator.stoppedAt!).toBeGreaterThan(oscillator.startedAt!);
    }
  });

  it('does nothing at all before anything has played', () => {
    // Called on every route change, including the ones before a note sounds.
    expect(() => synth.stopAll()).not.toThrow();
    expect(contextCount()).toBe(0);
  });

  it('can be called twice without reopening anything', () => {
    synth.play(notes(2));
    expect(soundingAfter(audioClock() + 0.1).length).toBeGreaterThan(0);

    synth.stopAll();
    synth.stopAll();
    expect(contextCount()).toBe(1);
    expect(soundingAfter(audioClock() + 0.1)).toEqual([]);
  });
});

describe('close', () => {
  it('releases the hardware and forgets the context', () => {
    synth.play(notes(1));
    synth.close();
    expect(audioClosed()).toBe(true);
    synth.play(notes(1));
    expect(contextCount()).toBe(2);
  });
});

// The first play, on a context still waking up. `play` times the passage
// from `currentTime` plus headroom, but a suspended context's clock jumps by
// however long the device takes to open, which can overtake the first notes.
describe('the first play, on a context that is still waking up', () => {
  // Let the context finish starting: a task-queue turn, so the test does not
  // depend on how many microtasks the fix takes.
  const woken = () => new Promise((resolve) => setTimeout(resolve, 0));

  /** A bar of even quavers at about 112bpm, as the Rhythms screen plays one. */
  const bar = (): Voice[] =>
    Array.from({ length: 8 }, (_, i) => ({ midi: 72, start: i * 0.268, duration: 0.24 }));

  // Attacks the clock has passed once the context is running, as notes rather
  // than oscillators. Checked after waking, since nothing is behind at the
  // moment it is scheduled.
  const missed = () => attackTimes().filter((at) => at < audioClock());

  it('keeps every note ahead of the clock when waking is quick', async () => {
    suspendUntilResumed(0.02);
    synth.play(bar());
    await woken();

    // The count first: a double that recorded no attacks would report none missed.
    expect(attackTimes()).toHaveLength(8);
    expect(missed()).toEqual([]);
  });

  it('keeps every note ahead of the clock when waking is slow', async () => {
    // Opening a device can take longer than the warm headroom.
    suspendUntilResumed(0.2);
    synth.play(bar());
    await woken();

    // The front of the bar is what goes, so the defect reads as a missing
    // note rather than broken playback.
    expect(missed()).toEqual([]);
    expect(attackTimes()).toHaveLength(8);
  });

  it('is not charging for a wake-up that never happened', async () => {
    // The control: with no suspension there is no jump, so notes lost for any
    // other reason would show here.
    synth.play(bar());
    await woken();

    expect(audioClock()).toBe(0);
    expect(attackTimes()).toHaveLength(8);
    expect(missed()).toEqual([]);
  });
});

// A deferred first passage must still honour `stopAll` and a second press,
// or it can arrive after the stop that was meant to cancel it.
describe('a passage waiting on a cold context', () => {
  const woken = () => new Promise((resolve) => setTimeout(resolve, 0));
  const bar = (): Voice[] =>
    Array.from({ length: 8 }, (_, i) => ({ midi: 72, start: i * 0.268, duration: 0.24 }));

  it('never arrives if the screen went away while it was waking', async () => {
    // The control is a whole passage: before waking, `oscillators()` is empty
    // whether or not anything was cut.
    suspendUntilResumed(0.2);
    synth.play(bar());
    await woken();
    expect(oscillators().length, 'the bar sounds nothing even when it is left alone')
      .toBeGreaterThan(0);

    resetAudio();
    installAudioContext();
    synth = new Synth();

    suspendUntilResumed(0.2);
    synth.play(bar());
    synth.stopAll(); // the user navigates before a sample has played
    await woken();

    expect(oscillators()).toEqual([]);
  });

  it('is replaced by a second press rather than layered under it', async () => {
    // Calibrated against one bar: two stacked bars share attack times, so the
    // oscillator count is what doubles.
    suspendUntilResumed(0.2);
    synth.play(bar());
    await woken();
    const oneBar = oscillators().length;
    expect(oneBar).toBeGreaterThan(0);

    resetAudio();
    installAudioContext();
    synth = new Synth();

    suspendUntilResumed(0.2);
    synth.play(bar());
    synth.play(bar());
    await woken();

    expect(oscillators()).toHaveLength(oneBar);
    expect(attackTimes()).toHaveLength(8);
  });
});


// Silence handed to the output when it opens, since the first buffers of a
// freshly opened device are where a fade-in or dropped block lives, however
// far ahead the first note was scheduled.
describe('opening the output before anything is played', () => {
  it('hands the device silence to carry, as soon as there is a device', () => {
    synth.play(notes(1));
    const made = buffersAllocated();
    expect(made.length, 'nothing was handed to the output to warm it').toBe(1);
    expect(made[0].length / made[0].sampleRate,
      'the silence is shorter than the device takes to open')
      .toBeGreaterThanOrEqual(DEVICE_OPEN_SECONDS);
  });

  it('starts it, rather than only building it', () => {
    // A buffer nobody plays warms nothing. It has no decoded pitch, which is
    // what `samples()` filters on.
    synth.play(notes(1));
    const warmUp = allBufferSources().filter((sample) => sample.midi === null);
    expect(warmUp, 'the silence was built and never played').toHaveLength(1);
    expect(warmUp[0].startedAt, 'started at no particular time').not.toBeNull();
  });

  it('does it once per context, not once per passage', () => {
    // The stream opens once; one per press would allocate on every note.
    synth.play(notes(1));
    advanceAudioClock(5);
    synth.play(notes(1));
    expect(buffersAllocated()).toHaveLength(1);
  });
});

describe('the first play, before the audio clock has started', () => {
  it('schedules clear of a device that is still opening', () => {
    // A context built in a click is `running` at time 0, so the cold path
    // cannot key on `suspended`. 0.06 is the old headroom that lost the
    // note; the exact new value may be retuned.
    expect(audioClock()).toBe(0);
    synth.play(notes(2));

    const attacks = [...new Set(oscillators().map((o) => o.startedAt))].sort((a, b) => a! - b!);
    expect(attacks, 'nothing was scheduled, so nothing below is asserted').toHaveLength(2);
    expect(attacks[0], 'the first attack lands where an opening device will miss it')
      .toBeGreaterThan(0.06);
  });

  it('keeps the small headroom while the output is still warm', () => {
    // The control: widening the headroom everywhere would add lag to every
    // sound. Warm means recently sounding, not merely a started clock.
    synth.play(notes(1));
    const first = oscillators()[0].startedAt! - audioClock();

    advanceAudioClock(0.2);
    synth.play(notes(1));
    const second = oscillators().at(-1)!.startedAt! - audioClock();

    expect(second).toBeLessThan(first);
    expect(second).toBeCloseTo(0.06, 5);
  });
});

// The cold cost paid again after a pause, since an output stream shuts once
// it has been silent for a while.
describe('a device that has had time to shut again', () => {
  // Behavioural rather than a bound in seconds, which floating-point error
  // can satisfy under a broken build.
  const stillAheadAfterOpening = () => {
    const attack = oscillators().at(-1)!.startedAt!;
    advanceAudioClock(DEVICE_OPEN_SECONDS);
    return attack > audioClock();
  };

  it('schedules clear of it reopening', () => {
    synth.play(notes(1));
    advanceAudioClock(QUIET_BEFORE_COLD + 1);

    synth.play(notes(1));
    expect(stillAheadAfterOpening(),
      'a play after a pause took the warm headroom').toBe(true);
  });

  // The control: a passage still sounding is a device still open. The
  // silence measured is the output's, not the user's.
  it('stays warm while the last passage is still playing', () => {
    synth.play(notes(8, 0.5));
    advanceAudioClock(QUIET_BEFORE_COLD + 1);

    synth.play(notes(1));
    expect(oscillators().at(-1)!.startedAt! - audioClock(),
      'cut into a sounding passage and waited for the device to open')
      .toBeLessThan(DEVICE_OPEN_SECONDS);
  });

  // A passage cut at its first note leaves the device idle from the cut.
  it('counts the silence from where a cut passage stopped', () => {
    synth.play(notes(20, 0.5));
    advanceAudioClock(0.1);
    synth.stopAll();
    advanceAudioClock(QUIET_BEFORE_COLD + 0.2);

    synth.play(notes(1));
    expect(stillAheadAfterOpening(),
      'nine seconds of cancelled passage counted as the output sounding')
      .toBe(true);
  });
});

// The cold-start headroom derives from `DEVICE_OPEN_SECONDS`, asserted
// behaviourally: a device taking the whole budget to open must still find the
// first note ahead of it.
describe('a device that takes the full budget to open', () => {
  it('has not missed the first attack by the time it is ready', () => {
    // Advancing by the budget is the device finishing; the first attack must
    // still be in the future then.
    expect(audioClock()).toBe(0);
    synth.play(notes(2));
    const first = oscillators()[0].startedAt!;

    advanceAudioClock(DEVICE_OPEN_SECONDS);
    expect(first, 'the device finished opening after the first note was due')
      .toBeGreaterThan(audioClock());
  });

  it('is not paying that budget on every sound afterwards', () => {
    // Only a cold device pays the budget; lag on every note would be worse.
    synth.play(notes(1));
    advanceAudioClock(0.2);
    synth.play(notes(1));

    expect(oscillators().at(-1)!.startedAt! - audioClock(),
      'a warm play is waiting out the device-opening budget')
      .toBeLessThan(DEVICE_OPEN_SECONDS);
  });
});

// Pressing play again before the last press has finished: it stops what is
// sounding and starts again rather than layering.
describe('playing again while something is still sounding', () => {
  it('replaces the passage rather than joining it', () => {
    advanceAudioClock(5);
    synth.play(notes(4));
    const first = oscillators().length;
    expect(first, 'nothing was sounding, so nothing below is asserted')
      .toBeGreaterThan(0);

    synth.play(notes(4));

    // "Still due to sound", not "ever created": the old oscillators exist either way.
    const stillDue = soundingAfter(audioClock() + 0.03).length;
    expect(stillDue, 'the first passage is still queued behind the second')
      .toBe(first);
  });

  it('does not silence the passage it just started', () => {
    // The control: `stopAll` ramps the master down and back, so the restart
    // must attack after the level is restored.
    advanceAudioClock(5);
    synth.play(notes(1));
    synth.play(notes(1));

    const events = masterGain()!.events;
    expect(events.length, 'the ramp never ran, so nothing below is asserted')
      .toBeGreaterThan(0);

    const silenced = Math.max(...events.filter((e) => e.value === 0).map((e) => e.time));
    const last = events.reduce((a, b) => (b.time >= a.time ? b : a));
    expect(last.value, 'the master is left silent').toBeGreaterThan(0);
    expect(last.time, 'the level is restored only after it is dropped')
      .toBeGreaterThan(silenced);

    const attack = Math.min(...soundingAfter(audioClock()).map((o) => o.startedAt!));
    expect(attack, 'the new passage attacks while the master is still down')
      .toBeGreaterThan(last.time);
  });
});

// The one note envelope on the graph: the automated gain that is not the
// master, which `stopAll` also automates. Exactly one is required, so a chord
// or second voice fails here rather than being picked silently.
function noteEnvelope(): { time: number; value: number }[] {
  const master = masterGain();
  const automated = gains().filter((g) => g !== master && g.events.length > 0);
  expect(automated, 'not exactly one note envelope on the graph').toHaveLength(1);
  return [...automated[0].events].sort((a, b) => a.time - b.time);
}

describe('choosing an instrument', () => {
  it('changes how many oscillators a note costs', () => {
    // The partial count is the oscillator count, and the organ's stack is
    // shorter than the strings'.
    advanceAudioClock(5);
    synth.setInstrument('organ');
    synth.play(notes(1));
    const organ = oscillators().length;

    resetAudio();
    installAudioContext();
    advanceAudioClock(5);
    const other = new Synth();
    other.setInstrument('strings');
    other.play(notes(1));

    expect(organ, 'no oscillators, so nothing below is asserted').toBeGreaterThan(0);
    expect(oscillators().length).not.toBe(organ);
  });

  it('holds a sustained voice and lets a struck one decay', () => {
    // An organ's note is still near its peak when a piano's has fallen away.
    advanceAudioClock(5);
    synth.setInstrument('piano');
    synth.play([{ midi: 60, start: 0, duration: 1 }]);
    // Partial gains get a plain `.value` and the master is set once, so
    // neither has a curve.
    const envelopeOf = () => gains()
      .reduce((a, b) => (b.events.length > a.events.length ? b : a)).events.map((e) => e.value);
    const struck = envelopeOf();

    resetAudio();
    installAudioContext();
    advanceAudioClock(5);
    const held = new Synth();
    held.setInstrument('organ');
    held.play([{ midi: 60, start: 0, duration: 1 }]);
    const sustained = envelopeOf();

    const floor = (vs: number[]) => Math.min(...vs.filter((v) => v > 0.0002));
    const peak = (vs: number[]) => Math.max(...vs);
    expect(peak(struck), 'the envelope never rose').toBeGreaterThan(0);
    expect(floor(struck) / peak(struck), 'a struck note did not decay')
      .toBeLessThan(floor(sustained) / peak(sustained));
  });

  it('keeps a struck note falling, where a held one stays put', () => {
    // A struck voice must keep falling past its decay level, and a held one
    // stay at it. Compared within each curve, since comparing instruments
    // would pass with both holding.
    advanceAudioClock(5);
    synth.setInstrument('piano');
    synth.play([{ midi: 60, start: 0, duration: 2 }]);
    const struck = noteEnvelope();

    resetAudio();
    installAudioContext();
    advanceAudioClock(5);
    const organ = new Synth();
    organ.setInstrument('organ');
    organ.play([{ midi: 60, start: 0, duration: 2 }]);
    const held = noteEnvelope();

    // The decay level is read off the curve (the value after the peak)
    // rather than a figure, so retuning `decayTo` does not shift the claim.
    const shape = (es: { time: number; value: number }[]) => {
      const peak = Math.max(...es.map((e) => e.value));
      const decayed = es[es.findIndex((e) => e.value === peak) + 1].value;
      return { peak, decayed, atEnd: es[es.length - 2].value };
    };

    const a = shape(struck);
    const b = shape(held);
    expect(a.peak, 'the envelope never rose').toBeGreaterThan(0);
    expect(a.decayed, 'the decay went nowhere, so there is no level to fall below')
      .toBeLessThan(a.peak);

    expect(a.atEnd, 'a struck note stopped falling at its decay level')
      .toBeLessThan(a.decayed);
    expect(b.atEnd, 'a held note fell below the level it decayed to')
      .toBeCloseTo(b.decayed, 6);
  });

  it('trims a held voice down, so switching is not a volume change', () => {
    // Nothing else here reads the trim, so dropping it would pass every other case.
    const peakOf = () => Math.max(...gains()
      .reduce((a, b) => (b.events.length > a.events.length ? b : a))
      .events.map((e) => e.value));

    advanceAudioClock(5);
    synth.setInstrument('piano');
    synth.play(notes(1));
    const struck = peakOf();

    resetAudio();
    installAudioContext();
    advanceAudioClock(5);
    const organ = new Synth();
    organ.setInstrument('organ');
    organ.play(notes(1));

    expect(struck, 'nothing sounded, so nothing below is asserted').toBeGreaterThan(0);
    expect(peakOf(), 'the held voice peaks at or above the struck one')
      .toBeLessThan(struck);
  });

  it('runs a stiff instrument sharp in its upper partials and a pipe true', () => {
    // Inharmonicity keeps a stack of harmonics from sounding like an organ.
    // Against the exact multiple, so the coefficient stays tunable.
    advanceAudioClock(5);
    synth.setInstrument('piano');
    synth.play([{ midi: 69, start: 0, duration: 1 }]);
    const stiff = oscillators().map((o) => o.frequency).sort((a, b) => a - b);

    resetAudio();
    installAudioContext();
    advanceAudioClock(5);
    const pipe = new Synth();
    pipe.setInstrument('organ');
    pipe.play([{ midi: 69, start: 0, duration: 1 }]);
    const true_ = oscillators().map((o) => o.frequency).sort((a, b) => a - b);

    expect(stiff.length, 'nothing sounded, so nothing below is asserted')
      .toBeGreaterThan(2);
    // A440, so the nth partial is exactly 440n if nothing bends it.
    expect(stiff[0]).toBeCloseTo(440, 3);
    expect(stiff[2], 'the piano’s third partial is not sharp').toBeGreaterThan(440 * 3);
    expect(true_[2], 'the organ’s third partial is not true').toBeCloseTo(440 * 3, 3);
  });

  it('falls back to the default rather than throwing on an unknown id', () => {
    // The engine is handed ids by callers and must not take the app down over one.
    advanceAudioClock(5);
    expect(() => synth.setInstrument('tuba')).not.toThrow();
    synth.play(notes(1));
    expect(oscillators().length).toBeGreaterThan(0);
  });
});

// Which voice each note is played in once a pack has loaded: the choice is
// per note, so a passage crossing a pack's range is partly recorded. Driven
// through the real loading path, with `fetch` stubbed by the built pack.
describe('a note the pack cannot reach', () => {
  const FLUTE_NOTES = [60, 64, 69, 72, 76, 81, 84, 88, 93, 96];
  let realFetch: typeof globalThis.fetch;

  beforeEach(async () => {
    realFetch = globalThis.fetch;
    const { readFileSync, readdirSync } = await import('node:fs');
    const { join } = await import('node:path');
    const dir = join(process.cwd(), 'public', 'packs');
    const file = readdirSync(dir).find((name) => name.startsWith('flute'))!;
    const bytes = readFileSync(join(dir, file));
    globalThis.fetch = (() => Promise.resolve({
      ok: true,
      arrayBuffer: () => Promise.resolve(
        bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
      ),
    })) as unknown as typeof globalThis.fetch;
    decodeAs(FLUTE_NOTES);
  });

  afterEach(() => { globalThis.fetch = realFetch; });

  /** The flute, with its pack loaded and nothing played yet. */
  async function withFlute(): Promise<void> {
    synth.setInstrument('flute');
    await synth.readyForPreview();
  }

  it('loads the pack it was given, or every case below is about synthesis', async () => {
    await withFlute();
    synth.play([{ midi: 72, start: 0, duration: 1 }]);
    expect(samples().length, 'no recording played at all — the pack never loaded')
      .toBe(1);
    expect(samples()[0].midi, 'played the wrong recording').toBe(72);
  });

  it('plays a recording for a note inside the pack and a tone for one outside', async () => {
    await withFlute();
    const before = oscillators().length;

    synth.play([{ midi: 72, start: 0, duration: 1 }]);
    expect(samples()).toHaveLength(1);
    expect(oscillators().length, 'synthesised a note the pack holds').toBe(before);

    // One past the reach below the lowest recording.
    synth.play([{ midi: FLUTE_NOTES[0] - 13, start: 0, duration: 1 }]);
    expect(samples(), 'dragged a recording further than an octave').toHaveLength(1);
    expect(oscillators().length, 'nothing was synthesised for the note out of reach')
      .toBeGreaterThan(before);
  });

  // Per note rather than per passage, which `withinReach` alone cannot show.
  it('changes voice within one passage, at the note the pack stops holding', async () => {
    await withFlute();
    const before = oscillators().length;

    synth.play([
      { midi: FLUTE_NOTES[0] - 13, start: 0, duration: 0.5 },
      { midi: 72, start: 0.5, duration: 0.5 },
      { midi: 96, start: 1, duration: 0.5 },
    ]);

    expect(samples().map((s) => s.midi), 'the notes inside the pack were not recorded')
      .toEqual([72, 96]);
    // Grew, not grew by one: a synthesised note is a stack of partials.
    expect(oscillators().length, 'the note outside it was not synthesised')
      .toBeGreaterThan(before);
  });
});


// The tap the visualiser draws from, so a prompt can draw what is sounding
// without touching an `AudioContext`.
describe('the output spectrum', () => {
  it('reports nothing before anything has played', () => {
    // Not zeroes: a caller must tell "silent" from "no output yet".
    expect(synth.spectrum(new Uint8Array(64))).toBe(false);
  });

  it('hands back what the analyser holds, once there is an output', () => {
    spectrumReads([10, 200, 30]);
    synth.play(notes(1));
    const into = new Uint8Array(4);
    expect(synth.spectrum(into)).toBe(true);
    expect([...into]).toEqual([10, 200, 30, 0]);
  });

  it('writes into the caller\'s array rather than returning a new one', () => {
    // Called every frame, so the caller owns the buffer rather than
    // allocating a new one each time.
    spectrumReads([7, 7, 7, 7]);
    synth.play(notes(1));
    const mine = new Uint8Array(4);
    synth.spectrum(mine);
    expect([...mine]).toEqual([7, 7, 7, 7]);
  });

  it('does not change what is scheduled to sound', () => {
    // An analyser in the chain must pass its input through and cost no note.
    synth.play(notes(3));
    const laidDown = oscillators().length + samples().length;
    const before = spectrumFramesRead();

    synth.spectrum(new Uint8Array(64));
    synth.spectrum(new Uint8Array(64));

    expect(spectrumFramesRead() - before, 'the analyser was not read').toBe(2);
    expect(oscillators().length + samples().length, 'reading changed the passage')
      .toBe(laidDown);
  });
});

// Where the passage now sounding is on the audio clock, measured from when
// the notes were scheduled rather than from the call, so a cursor follows the sound.
describe('the playhead', () => {
  it('reads nothing before anything has played', () => {
    expect(synth.playhead()).toBeNull();
  });

  it('counts from the first note, not from the call that laid it', () => {
    synth.play(notes(4));
    // Laid ahead of the clock by the headroom, so the passage has not begun.
    const before = synth.playhead()!;
    expect(before).toBeLessThan(0);
    advanceAudioClock(-before + 1.25);
    expect(synth.playhead()).toBeCloseTo(1.25, 6);
  });

  it('reads nothing once the last note has ended', () => {
    synth.play(notes(2, 0.5));
    advanceAudioClock(DEVICE_OPEN_SECONDS + 5);
    expect(synth.playhead()).toBeNull();
  });

  it('reads nothing once the passage is stopped, so a cursor does not run on over silence', () => {
    synth.play(notes(8));
    advanceAudioClock(DEVICE_OPEN_SECONDS + 0.5);
    expect(synth.playhead()).not.toBeNull();
    synth.stopAll();
    expect(synth.playhead()).toBeNull();
  });

  it('starts again from zero when a new passage replaces the old', () => {
    synth.play(notes(8));
    advanceAudioClock(DEVICE_OPEN_SECONDS + 2);
    synth.play(notes(8));
    expect(synth.playhead()!).toBeLessThan(0.1);
  });
});
