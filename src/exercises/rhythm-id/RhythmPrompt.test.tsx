// @vitest-environment jsdom
import { StrictMode, act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RhythmPrompt } from './RhythmPrompt';
import { cursorAt } from './cursor';
import { midiOf } from '../../theory/pitch';
import {
  RHYTHM_DEFAULTS, RHYTHM_PITCH, beatSeconds, generateRhythmExercise, leadInSeconds,
  rhythmScoreSpec, secondsAt,
  type RhythmExercise, type RhythmResponse, type RhythmSettings,
} from './rhythms';
import { drawScore } from '../render/toVexflow';
import type { AudioIn, AudioOut, Result } from '../types';
import type { Voice } from '../../audio/output/synth';
import type { ScoreLayout } from '../render/toVexflow';
import { noMicrophone } from '../testing/audioIn';

/**
 * The one prompt whose answer is a performance; what it can get wrong is
 * timing or wording.
 *
 * Fake timers move `performance.now()` as well as `setTimeout`. Asserted as
 * differences, not absolute placement: the prompt does not promise
 * millisecond accuracy against a cold audio context.
 */

declare global {
  // oxlint-disable-next-line no-var
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

/**
 * A microphone that is not there. Never `{ heard: true, notes: [] }`, which
 * is a silent room the exercise would grade (ADR 0047).
 */
const deaf: AudioIn = noMicrophone;

function recordingAudio(): AudioOut & { plays: Voice[][] } {
  const plays: Voice[][] = [];
  return { plays, play: (voices) => { plays.push([...voices]); }, stopAll: () => {} };
}

let container: HTMLDivElement;
let root: Root;
let audio: ReturnType<typeof recordingAudio>;
let responses: RhythmResponse[];

beforeEach(() => {
  vi.useFakeTimers();
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  audio = recordingAudio();
  responses = [];
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

/** 84bpm, 4/4, a four-beat count-in and twelve written attacks. */
const exercise = (over: Partial<RhythmExercise> = {}): RhythmExercise => ({
  ...generateRhythmExercise({ seed: 7919, settings: RHYTHM_DEFAULTS }),
  ...over,
});

function render(
  ex: RhythmExercise,
  { result = null, settings = RHYTHM_DEFAULTS, strict = false }: {
    result?: Result | null; settings?: RhythmSettings; strict?: boolean;
  } = {},
) {
  const prompt = (
    <RhythmPrompt
      exercise={ex}
      settings={settings}
      result={result}
      onRespond={(r) => responses.push(r)}
      audio={audio}
      audioIn={deaf}
      capture="press"
    />
  );
  act(() => root.render(strict ? <StrictMode>{prompt}</StrictMode> : prompt));
}

const buttons = () => [...container.querySelectorAll('button')] as HTMLButtonElement[];
const labelled = (text: string) => buttons().find((b) => b.textContent?.trim() === text);
// Found by their words, not their position, so an inserted button cannot
// redirect every case. Both labels per control, since each changes while busy.
const oneOf = (...labels: string[]) =>
  buttons().find((b) => labels.includes(b.textContent?.trim() ?? ''));
const hear = () => oneOf('Hear it', 'Playing…')!;
const answer = () => oneOf('Tap it back', 'Listening for taps…')!;
const pad = () => container.querySelector('.tap-pad') as HTMLButtonElement | null;
const counter = () => [...container.querySelectorAll('.secondary')]
  .map((e) => e.textContent ?? '').find((t) => t.includes('so far'));

const advance = (seconds: number) => act(() => { vi.advanceTimersByTime(seconds * 1000); });
const click = (button: HTMLElement) => act(() => { button.click(); });
const press = (key: string, repeat = false) => act(() => {
  window.dispatchEvent(new KeyboardEvent('keydown', { key, repeat, bubbles: true, cancelable: true }));
});

/** Past the question it plays on arrival, to the point where it takes an answer. */
function arrive(ex: RhythmExercise) {
  render(ex);
  const total = leadInSeconds(ex) + (ex.onsets[ex.onsets.length - 1] ?? 0);
  advance(total + 0.6);
  return { total, lead: leadInSeconds(ex), beat: beatSeconds(ex.tempo) };
}

describe('putting the question', () => {
  it('plays nothing on arrival, because the question is on the staff', () => {
    render(exercise());
    expect(audio.plays).toEqual([]);
  });

  it('still plays nothing under a double mount', () => {
    render(exercise(), { strict: true });
    expect(audio.plays).toEqual([]);
  });

  it('sounds the rhythm when asked, and does not count it in first', () => {
    // Hearing it does not answer the question, which is whether you can play it.
    // No count-in: nothing is measured here. Exact count, so clicks cannot creep in.
    const ex = exercise();
    render(ex);
    click(hear());
    expect(audio.plays).toHaveLength(1);
    expect(audio.plays[0]).toHaveLength(ex.onsets.length);
    expect(ex.countInBeats, 'nothing to be dropped, so this proves nothing')
      .toBeGreaterThan(0);
  });
});

describe('which of the two sounds each control makes', () => {
  // Hearing sounds the rhythm without clicks; answering sounds the clicks
  // without the rhythm. Pinned by pitch, since a length only differs by seed.
  // `rhythms.test.ts` pins the options; this pins that the prompt passes the
  // right one.
  const rhythmNote = midiOf(RHYTHM_PITCH);
  const split = (voices: readonly Voice[]) => ({
    rhythm: voices.filter((v) => v.midi === rhythmNote).length,
    clicks: voices.filter((v) => v.midi !== rhythmNote).length,
  });

  it('never lets one press sound both the rhythm and the counting', () => {
    const ex = exercise();
    expect(ex.onsets.length, 'no rhythm to confuse, so this proves nothing')
      .toBeGreaterThan(0);
    expect(ex.countInBeats, 'no counting to confuse, so this proves nothing')
      .toBeGreaterThan(0);

    render(ex);
    click(hear());
    const heard = split(audio.plays.at(-1)!);
    expect(heard).toEqual({ rhythm: ex.onsets.length, clicks: 0 });

    arrive(ex);
    click(answer());
    const counted = split(audio.plays.at(-1)!);
    expect(counted).toEqual({ rhythm: 0, clicks: ex.countInBeats });

    for (const play of audio.plays) {
      const { rhythm, clicks } = split(play);
      expect(rhythm === 0 || clicks === 0, 'a single press sounded both').toBe(true);
    }
  });
});

describe('what the controls say while they wait', () => {
  it('names what is happening for every instant the controls are disabled', () => {
    // No control may sit disabled with its idle label for the whole wait, which
    // looks like a page that has stopped. Asserted across the whole duration.
    const IDLE = ['Hear it', 'Tap it back'];
    const ex = exercise();
    render(ex);
    click(hear());
    const sounding = ex.onsets[ex.onsets.length - 1];
    for (let elapsed = 0; elapsed < sounding; elapsed += 0.25) {
      const speaks = buttons().some((b) => !IDLE.includes(b.textContent?.trim() ?? ''));
      expect(speaks, `nothing said what was happening at ${elapsed.toFixed(2)}s`).toBe(true);
      advance(0.25);
    }
  });

  it('holds the controls for exactly as long as something is sounding', () => {
    // The label must last as long as the playback it describes. Pinned as the
    // relationship rather than either number.
    const ex = exercise();
    const written = ex.onsets[ex.onsets.length - 1];
    expect(written, 'too short for the two halves of this to be distinguishable')
      .toBeGreaterThan(2);

    render(ex);
    click(hear());
    expect(hear().disabled).toBe(true);

    advance(written / 2);
    expect(hear().disabled, 'released while the rhythm was still sounding').toBe(true);

    advance(written / 2 + 1);
    expect(hear().disabled, 'still held after everything had sounded').toBe(false);
    expect(labelled('Hear it')).toBeDefined();
  });

  it('says it is playing, and offers it again once it has stopped', () => {
    const ex = exercise();
    render(ex);
    click(hear());
    expect(labelled('Playing…')).toBeDefined();
    expect(hear().disabled).toBe(true);
    expect(answer().disabled).toBe(true);

    advance(ex.onsets[ex.onsets.length - 1] + 1);
    expect(labelled('Hear it')).toBeDefined();
    expect(hear().disabled).toBe(false);
    expect(answer().disabled).toBe(false);
  });

  it('says it is listening once the taps are being counted', () => {
    const ex = exercise();
    arrive(ex);
    click(answer());
    expect(labelled('Listening for taps…')).toBeDefined();
  });
});

describe('taking the taps', () => {
  it('counts the beat in before anything is measured', () => {
    const ex = exercise();
    arrive(ex);
    click(answer());
    // Silent: a count-in that played the rhythm would be the answer.
    expect(audio.plays.at(-1)!.length).toBe(ex.countInBeats);
  });

  it('measures a tap from the first written beat, with the count-in taken off once', () => {
    // `onsets` is measured from the first written beat, so a tap on that beat is
    // zero. Subtracting the lead twice, or not at all, misplaces every tap.
    const ex = exercise();
    const { lead, beat } = arrive(ex);
    click(answer());

    advance(lead);
    click(pad()!);
    advance(beat);
    click(pad()!);

    act(() => { vi.advanceTimersByTime(60_000); });
    expect(responses).toHaveLength(1);
    const [first, second] = responses[0].taps;
    expect(first).toBeCloseTo(0, 5);
    expect(second - first).toBeCloseTo(beat, 5);
  });

  it('takes a tap from the keyboard as well as the pad, and ignores a held key', () => {
    // A held key auto-repeats; that is one tap.
    const ex = exercise();
    arrive(ex);
    click(answer());
    press(' ');
    press('Enter');
    press(' ', true);
    expect(counter()).toBe('2 so far');
  });

  it('says how many it has, so a tapper can see it is being heard', () => {
    const ex = exercise();
    arrive(ex);
    click(answer());
    expect(counter()).toBe('0 so far');
    click(pad()!);
    expect(counter()).toBe('1 so far');
  });

  it('starts an attempt from nothing when it is asked for a second time', () => {
    const ex = exercise();
    const { lead } = arrive(ex);
    click(answer());
    click(pad()!);
    expect(counter()).toBe('1 so far');

    act(() => { vi.advanceTimersByTime(60_000); });
    render(ex, { result: null });
    advance(lead);
    expect(responses).toHaveLength(1);
  });
});

describe('closing the window', () => {
  it('closes a beat and a half after the last written note, not a count-in later', () => {
    // `total` already includes the count-in; adding it again kept the window
    // open after the last note. Asserted from both sides of the boundary.
    const ex = exercise();
    const { total, beat, lead } = arrive(ex);
    click(answer());

    advance(total + beat * 1.5 - 0.05);
    expect(responses, 'closed before the window was up').toHaveLength(0);

    advance(0.1);
    expect(responses, 'did not close when the window was up').toHaveLength(1);

    expect(lead).toBeGreaterThan(beat * 1.5);
  });

  it('hands up the taps it collected, once', () => {
    const ex = exercise();
    const { total, beat } = arrive(ex);
    click(answer());
    click(pad()!);
    click(pad()!);

    advance(total + beat * 1.5 + 0.1);
    expect(responses).toHaveLength(1);
    expect(responses[0].taps).toHaveLength(2);

    advance(30);
    expect(responses, 'answered more than once').toHaveLength(1);
  });

  it('is not restarted by tapping, however long the tapping goes on', () => {
    // A window that restarted on each tap would never close for anyone in time.
    const ex = exercise();
    const { total, beat } = arrive(ex);
    click(answer());

    for (let i = 0; i < 8; i += 1) {
      advance(beat);
      click(pad()!);
    }
    advance(total + beat * 1.5 - beat * 8 + 0.1);
    expect(responses).toHaveLength(1);
  });

  it('stops offering a pad once the window has closed', () => {
    const ex = exercise();
    const { total, beat } = arrive(ex);
    click(answer());
    expect(pad()).not.toBeNull();
    advance(total + beat * 1.5 + 0.1);
    expect(pad()).toBeNull();
  });
});

// Where the cursor sits at a given moment. `cursorAt` takes the layout as an
// argument, so these use a stave with legible geometry.
// No pixel the engraver chose is asserted; `toVexflow.test.ts` pins that.
describe('placing the cursor', () => {
  /** Four notes, a second and a hundred pixels apart, on a stave starting at 30. */
  const layout: ScoreLayout = {
    notes: [100, 200, 300, 400].map((x, index) => ({ index, x })),
    stave: { x: 10, top: 40, bottom: 80, width: 700, notesStartX: 30 },
  };
  const times = [0, 1, 2, 3];

  it('waits at the start of the notes before the first one sounds', () => {
    expect(cursorAt(-1, times, layout)).toBe(layout.stave.notesStartX);
    expect(cursorAt(-0.001, times, layout)).toBe(layout.stave.notesStartX);
  });

  it('is on the first note at the instant it sounds, not still in front of it', () => {
    expect(cursorAt(0, times, layout)).toBe(layout.notes[0].x);
  });

  it('lands between two notes for a time between their onsets', () => {
    const x = cursorAt(1.5, times, layout)!;
    expect(x).toBeGreaterThan(200);
    expect(x).toBeLessThan(300);
  });

  it('moves in proportion to the time, not in jumps', () => {
    for (const [through, want] of [[0.25, 225], [0.5, 250], [0.75, 275]] as const) {
      expect(cursorAt(1 + through, times, layout)).toBeCloseTo(want, 6);
    }
  });

  it('never goes backwards as the music runs', () => {
    // Swept, because a non-monotonic step is a jitter spot checks would miss.
    let previous = -Infinity;
    for (let t = -0.5; t <= 4; t += 0.05) {
      const x = cursorAt(t, times, layout)!;
      expect(x, `went backwards at ${t.toFixed(2)}s`).toBeGreaterThanOrEqual(previous);
      previous = x;
    }
  });

  it('stops on the last note once the music is over', () => {
    for (const t of [3, 3.5, 100]) expect(cursorAt(t, times, layout)).toBe(400);
  });

  it('lands on the later of two events written at the same moment', () => {
    // Simultaneous events: the later is right, as the earlier is already behind
    // the playhead. This does not reach the `span > 0` guard, which is
    // unreachable for any input.
    const together = [0, 1, 1, 2];
    const x = cursorAt(1, together, layout)!;
    expect(Number.isFinite(x)).toBe(true);
    expect(x).toBe(300);
  });

  it('says nothing rather than guessing when there is nothing to place against', () => {
    // A score not yet laid out has no x; 0 would be the SVG's left edge.
    expect(cursorAt(1, times, { ...layout, notes: [] })).toBeNull();
    expect(cursorAt(1, [], layout)).toBeNull();
  });

  it('places against the notes it has when the two lists disagree', () => {
    const short: ScoreLayout = { ...layout, notes: layout.notes.slice(0, 2) };
    const x = cursorAt(2.5, times, short);
    expect(Number.isFinite(x)).toBe(true);
    expect(x).toBe(200);
  });
});

// The cursor's two axes over a real exercise. `cursorAt` assumes the times
// and placements are parallel lists (one note per event, rests included);
// if they desynchronised it would silently point at the wrong notehead.
describe('the cursor over an exercise the generator wrote', () => {
  /** The time axis `RhythmPrompt` builds, by the same route. */
  const timesOf = (exercise: RhythmExercise) => exercise.bars
    .flatMap((bar) => bar.events)
    .map((event) => secondsAt(event.startTick, exercise.tempo));

  const drawn = (exercise: RhythmExercise) => {
    const div = document.createElement('div');
    document.body.append(div);
    return drawScore(div, rhythmScoreSpec(exercise), { width: 760 });
  };

  it('has one placement for every written event, in the same order', () => {
    // Several seeds, because rests, beams and tuplets add marks without events.
    for (let seed = 0; seed < 8; seed += 1) {
      const exercise = generateRhythmExercise({ seed, settings: RHYTHM_DEFAULTS });
      const times = timesOf(exercise);
      const layout = drawn(exercise);

      expect(layout.notes, `seed ${seed}: the axes are different lengths`)
        .toHaveLength(times.length);
      expect(layout.notes.map((n) => n.index)).toEqual([...times.keys()]);

      // Both axes strictly increasing, so interpolation is meaningful in either.
      for (let i = 1; i < times.length; i += 1) {
        expect(times[i], `seed ${seed}: event ${i} does not start after ${i - 1}`)
          .toBeGreaterThan(times[i - 1]);
        expect(layout.notes[i].x, `seed ${seed}: note ${i} is not right of ${i - 1}`)
          .toBeGreaterThan(layout.notes[i - 1].x);
      }
    }
  });

  it('lands between the two notes either side of the moment it is given', () => {
    // Halfway between two events the line is strictly between their noteheads,
    // for every adjacent pair of every seed.
    let spans = 0;
    for (let seed = 0; seed < 6; seed += 1) {
      const exercise = generateRhythmExercise({ seed, settings: RHYTHM_DEFAULTS });
      const times = timesOf(exercise);
      const layout = drawn(exercise);

      for (let i = 1; i < times.length; i += 1) {
        const midway = (times[i - 1] + times[i]) / 2;
        const x = cursorAt(midway, times, layout)!;
        expect(x, `seed ${seed} between events ${i - 1} and ${i}`)
          .toBeGreaterThan(layout.notes[i - 1].x);
        expect(x).toBeLessThan(layout.notes[i].x);
        spans += 1;
      }
    }
    expect(spans, 'no pair of events was compared').toBeGreaterThan(40);
  });
});
