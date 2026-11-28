// @vitest-environment jsdom
import { StrictMode, act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { IntervalPrompt } from './IntervalPrompt';
import {
  generateInterval, gradeInterval, INTERVAL_DEFAULTS, intervalSettingsSchema,
  type IntervalExercise, type IntervalResponse, type IntervalSettings,
} from './intervals';
import type { AudioIn, AudioOut, CaptureStyle, Result } from '../types';
import type { Voice } from '../../audio/output/synth';
import { SIMPLE_INTERVAL_NAMES } from '../../theory/interval';
import { alwaysHears, hearsOverTime, noMicrophone } from '../testing/audioIn';

// The hand-written part of the exercise, so what can go wrong is interaction:
// how often it sounds, which answer is recorded, when the clock starts.

declare global {
  // oxlint-disable-next-line no-var
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

// No microphone, never `{ heard: true, notes: [] }`: a silent room is an
// answer the exercise may grade (ADR 0047).
const deaf: AudioIn = noMicrophone;

/** An audio out that records rather than sounds. */
function recordingAudio(): AudioOut & { plays: Voice[][] } {
  const plays: Voice[][] = [];
  return { plays, play: (voices) => { plays.push([...voices]); }, stopAll: () => {} };
}

let container: HTMLDivElement;
let root: Root;
let audio: ReturnType<typeof recordingAudio>;
let responses: IntervalResponse[];

beforeEach(() => {
  // Faked so `afterItHasPlayed` costs nothing.
  vi.useFakeTimers({ shouldAdvanceTime: true });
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

/** A seed whose exercise is an ascending interval the defaults can offer. */
const exercise = (over: Partial<IntervalExercise> = {}): IntervalExercise => ({
  ...generateInterval({ seed: 7919, settings: INTERVAL_DEFAULTS }),
  ...over,
});

function render(
  ex: IntervalExercise,
  {
    result = null, settings = INTERVAL_DEFAULTS, strict = false,
    audioIn = deaf, capture = 'press' as CaptureStyle,
    answerStaff,
  }: {
    result?: Result | null;
    settings?: IntervalSettings;
    strict?: boolean;
    audioIn?: AudioIn;
    capture?: CaptureStyle;
    /** Stands in for the drawn stave; a sentinel keeps vexflow out of jsdom. */
    answerStaff?: ReactNode;
  } = {},
) {
  const prompt = (
    <IntervalPrompt
      exercise={ex}
      settings={settings}
      result={result}
      onRespond={(r) => responses.push(r)}
      audio={audio}
      audioIn={audioIn}
      capture={capture}
      // Only once graded, as the screen does: `answerScore` is null until then.
      answerStaff={answerStaff ?? (result ? <div data-testid="staff" /> : undefined)}
    />
  );
  act(() => root.render(strict ? <StrictMode>{prompt}</StrictMode> : prompt));
}

const choices = () => [...container.querySelectorAll('.choices button')] as HTMLButtonElement[];
/** The button offering a given semitone distance, named as the user sees it. */
const choiceFor = (semitones: number) =>
  choices().find((b) => b.textContent === SIMPLE_INTERVAL_NAMES[semitones])!;

/** The two classes that say how a chip was marked, and the only two. */
const VERDICTS = ['right', 'wrong'];

/** Everything else a chip is known to carry, each a question of its own. */
const NOT_A_VERDICT = ['choice', 'playable'];

/**
 * What a chip is marked as, verdict classes only.
 * Lists what to keep rather than what to drop so new classes do not break
 * these cases; the "carries no chip class" case catches a new verdict.
 */
const marking = (button: HTMLButtonElement) =>
  [...button.classList].filter((c) => VERDICTS.includes(c)).join(' ');
// Found anywhere by accessible name, not by position or text: the control
// is an icon, and losing its name would make it unusable without looking broken.
const replay = () => ([...container.querySelectorAll('button')]
  .find((b) => /play it again|^stop$/i.test(b.getAttribute('aria-label') ?? b.textContent ?? ''))
  ?? null) as HTMLButtonElement;

/** Let the passage sounded on mount finish, since the box's control is a stop while it plays. */
const afterItHasPlayed = () => {
  act(() => { vi.advanceTimersByTime(PASSAGE_MS); });
};

/** Longer than any passage this exercise sounds. */
const PASSAGE_MS = 10_000;
const click = (button: HTMLElement) => act(() => { button.click(); });

describe('sounding the interval', () => {
  it('plays it once, unasked, as soon as it is shown', () => {
    render(exercise());
    expect(audio.plays).toHaveLength(1);
    expect(audio.plays[0].length).toBeGreaterThan(0);
  });

  it('plays it once under a double mount, not twice over itself', () => {
    // StrictMode remounts deliberately; without the guard the notes overlap.
    render(exercise(), { strict: true });
    expect(audio.plays).toHaveLength(1);
  });

  it('plays it again when asked, and no more often than asked', () => {
    render(exercise());
    // Each replay has to be waited out before the control is a play again.
    afterItHasPlayed();
    click(replay());
    afterItHasPlayed();
    click(replay());
    expect(audio.plays).toHaveLength(3);
  });

  it('sounds the two notes apart when melodic and together when harmonic', () => {
    render(exercise({ direction: 'up' }));
    const melodic = audio.plays[0];
    expect(new Set(melodic.map((v) => v.start)).size).toBe(2);

    act(() => root.unmount());
    root = createRoot(container);
    audio.plays.length = 0;
    render(exercise({ direction: 'harmonic' }));
    expect(new Set(audio.plays[0].map((v) => v.start)).size).toBe(1);
  });

  it('sounds nothing, and offers no replay, when the interval is to be read', () => {
    // The notes are on the staff; playing them would answer the question.
    render(exercise({ presentation: 'read' }));
    expect(audio.plays).toEqual([]);
    expect(replay()).toBeNull();
  });

  it('still takes an answer when the interval is read rather than heard', () => {
    const ex = exercise({ presentation: 'read', semitones: 7 });
    render(ex, { settings: { ...INTERVAL_DEFAULTS, semitones: [3, 7] } });
    click(choiceFor(7));
    // No latency: there was no hearing to start the clock. Omitted rather
    // than zero, which would claim an instant answer.
    expect(responses).toEqual([{ semitones: 7 }]);
  });

  it('says how the interval was presented', () => {
    for (const [direction, caption] of [
      ['up', 'ascending'], ['down', 'descending'], ['harmonic', 'both notes together'],
    ] as const) {
      act(() => root.unmount());
      root = createRoot(container);
      render(exercise({ direction }));
      expect(container.textContent, `no caption for ${direction}`).toContain(caption);
    }
  });
});

describe('the answers on offer', () => {
  it('offers exactly the intervals the generator was allowed to draw from', () => {
    // Read off the exercise rather than the live settings, so narrowing the
    // pool mid-question cannot take the right answer off the screen.
    const settings: IntervalSettings = { ...INTERVAL_DEFAULTS, semitones: [3, 4, 7] };
    const asked = generateInterval({ seed: 7919, settings });
    render(asked, { settings });
    expect(choices().map((b) => b.textContent))
      .toEqual([3, 4, 7].map((s) => SIMPLE_INTERVAL_NAMES[s]));
  });

  it('keeps offering them after the panel is narrowed under it', () => {
    // The exercise was generated before the pool was narrowed; the buttons
    // must be the ones it was asked with (ADR 0007).
    const asked = generateInterval({
      seed: 7919,
      settings: { ...INTERVAL_DEFAULTS, semitones: [0, 12] },
    });
    render(asked, { settings: { ...INTERVAL_DEFAULTS, semitones: [12] } });

    expect(choices().map((b) => b.textContent))
      .toEqual([0, 12].map((s) => SIMPLE_INTERVAL_NAMES[s]));
    expect(
      choices().map((b) => b.textContent),
      'the answer to this question is not on the screen',
    ).toContain(SIMPLE_INTERVAL_NAMES[asked.semitones]);
  });

  it('is unmarked and live before an answer is given', () => {
    render(exercise());
    for (const button of choices()) {
      expect(button.className).toBe('choice');
      expect(button.disabled).toBe(false);
    }
  });
});

describe('answering', () => {
  it('hands up the interval that was tapped, not the one that was right', () => {
    const ex = exercise({ semitones: 7 });
    render(ex, { settings: { ...INTERVAL_DEFAULTS, semitones: [3, 7] } });
    click(choiceFor(3));
    expect(responses).toEqual([{ semitones: 3, latencyMs: expect.any(Number) }]);
  });

  it('measures from the first hearing, not from the last replay', () => {
    // A user who needs three listens has not answered quickly, and
    // Restarting the clock on each replay would record a slow answer as quick.
    let now = 10_000;
    vi.spyOn(Date, 'now').mockImplementation(() => now);

    render(exercise());
    now = 11_000;
    click(replay());
    now = 11_500;
    click(choices()[0]);

    expect(responses[0].latencyMs).toBe(1_500);
  });

  it('carries no chip class these cases do not know about', () => {
      // Keeps `marking` honest: a new verdict class would otherwise be dropped
      // silently. Swept over every chip state since the classes differ; the
      // reading state adds nothing today and guards a future class.
    const ex = exercise({ semitones: 7 });
    const settings: IntervalSettings = { ...INTERVAL_DEFAULTS, semitones: [3, 4, 7] };
    const read: IntervalSettings = { ...settings, presentation: 'read' };
    const result = gradeInterval(ex, { semitones: 3 });

    const seen = new Set<string>();
    const collect = () => {
      for (const chip of choices()) for (const c of chip.classList) seen.add(c);
    };

    render(ex, { settings });
    collect();
    // `wrong` needs a chip the user actually chose, which is component state.
    click(choiceFor(3));
    render(ex, { settings, result });
    collect();
    render(ex, { settings: read, result });
    collect();

    const known = [...VERDICTS, ...NOT_A_VERDICT];
    expect([...seen].filter((c) => !known.includes(c)).sort(),
      'a chip grew a class: if it is a verdict add it to VERDICTS, else to NOT_A_VERDICT')
      .toEqual([]);
    // The sweep must reach the states it names, or it proves nothing.
    expect([...seen].sort(), 'the sweep never produced a marked, playable chip')
      .toEqual(known.sort());
  });

  it('marks the right answer and the wrong one the user chose', () => {
    const ex = exercise({ semitones: 7 });
    const settings: IntervalSettings = { ...INTERVAL_DEFAULTS, semitones: [3, 4, 7] };
    render(ex, { settings });
    click(choiceFor(3));
    render(ex, { settings, result: gradeInterval(ex, { semitones: 3 }) });

    expect(marking(choiceFor(7))).toBe('right');
    expect(marking(choiceFor(3))).toBe('wrong');
    expect(marking(choiceFor(4))).toBe('');
  });

  it('marks nothing wrong when the user was right', () => {
    const ex = exercise({ semitones: 7 });
    const settings: IntervalSettings = { ...INTERVAL_DEFAULTS, semitones: [3, 7] };
    render(ex, { settings });
    click(choiceFor(7));
    render(ex, { settings, result: gradeInterval(ex, { semitones: 7 }) });

    expect(marking(choiceFor(7))).toBe('right');
    expect(choices().filter((b) => b.className.includes('wrong'))).toEqual([]);
  });

  it('shows the verdict the grader phrased, and says which it was in words', () => {
    // A verdict carried only by colour is none to a colour-blind user.
    const ex = exercise({ semitones: 7 });
    const wrong = gradeInterval(ex, { semitones: 3 });
    render(ex, { result: wrong });
    const verdict = container.querySelector('.verdict');
    expect(verdict?.textContent).toBe(wrong.feedback);
    expect(verdict?.className).toBe('verdict wrong');

    act(() => root.unmount());
    root = createRoot(container);
    render(ex, { result: gradeInterval(ex, { semitones: 7 }) });
    expect(container.querySelector('.verdict')?.className).toBe('verdict right');
  });

  it('takes one answer and no more', () => {
    // A second response would record a second attempt at an answered question.
    const ex = exercise({ semitones: 7 });
    const settings: IntervalSettings = { ...INTERVAL_DEFAULTS, semitones: [3, 7] };
    render(ex, { settings });
    click(choiceFor(3));
    click(choiceFor(7));
    expect(responses).toHaveLength(1);

    render(ex, { settings, result: gradeInterval(ex, { semitones: 3 }) });
    // The marked chips play their interval now, so this is about what is
    // recorded, not what is disabled.
    click(choiceFor(7));
    expect(responses, 'hearing a chip was recorded as an answer').toHaveLength(1);
    click(choiceFor(3));
    expect(responses).toHaveLength(1);
  });

  it('can still be heard again after it has been answered', () => {
      // Once answered the box holds the stave, so the interval is heard again
      // by pressing its chip; the capability is the claim, not the control.
    const ex = exercise();
    render(ex, { result: gradeInterval(ex, { semitones: 0 }) });
    afterItHasPlayed();
    expect(replay(), 'the box kept a replay it no longer has room for').toBeFalsy();

    const before = audio.plays.length;
    click(choiceFor(ex.semitones));
    expect(audio.plays, 'no way left to hear the interval again')
      .toHaveLength(before + 1);
    const heard = audio.plays.at(-1)!.map((v) => v.midi);
    expect(heard[1] - heard[0], 'what sounded was not the interval asked about')
      .toBe(ex.semitones);
  });
});

/**
 * Hearing a wrong answer against the right one via the marked chips: the
 * claim is that they sound different intervals from the same note.
 */
describe('comparing a wrong answer with the right one', () => {
  /** The chips that play something: the right answer and the one chosen. */
  const compareButtons = () => choices().filter((b) => b.classList.contains('playable'));

  function answerWrongly(ex: IntervalExercise) {
    render(ex);
    const wrong = ex.choices.find((c) => c !== ex.semitones)!;
    click(choiceFor(wrong));
    render(ex, { result: gradeInterval(ex, { semitones: wrong }) });
    return wrong;
  }

  it('offers both after a wrong answer', () => {
    answerWrongly(exercise());
    expect(compareButtons(), 'no way to compare the two').toHaveLength(2);
  });

  it('offers only the one after a right answer', () => {
    const ex = exercise();
    render(ex);
    click(choiceFor(ex.semitones));
    render(ex, { result: gradeInterval(ex, { semitones: ex.semitones }) });
    expect(compareButtons().map((b) => b.textContent)).toEqual([
      SIMPLE_INTERVAL_NAMES[ex.semitones],
    ]);
  });

  it('leaves the chips that mean nothing unpressable', () => {
      // Only the two meaningful chips play; making every chip playable would
      // invite working the answer out by ear afterwards.
    const ex = exercise();
    const wrong = answerWrongly(ex);
    for (const button of choices()) {
      const marked = button.textContent === SIMPLE_INTERVAL_NAMES[ex.semitones]
        || button.textContent === SIMPLE_INTERVAL_NAMES[wrong];
      expect(button.disabled, `${button.textContent} should ${marked ? 'play' : 'not play'}`)
        .toBe(!marked);
    }
  });

  // Generated rather than overridden: `semitones` and `pitches` are two
  // views of one fact, and setting one alone makes an impossible fixture.
  const ascending = () => {
    for (let seed = 1; seed < 400; seed += 1) {
      const drawn = generateInterval({ seed, settings: INTERVAL_DEFAULTS });
      if (drawn.direction === 'up' && drawn.choices.length > 1) return drawn;
    }
    throw new Error('no seed in range gave an ascending interval');
  };

  it('sounds the two from the same note, differing only in the distance', () => {
    const ex = ascending();
    const wrong = answerWrongly(ex);
    audio.plays.length = 0;

    for (const button of compareButtons()) click(button);
    expect(audio.plays, 'one of the two did not sound').toHaveLength(2);

    const [mine, theirs] = audio.plays.map((voices) => voices.map((v) => v.midi));
    expect(mine[0], 'the two started from different notes').toBe(theirs[0]);
    expect(mine[1] - mine[0], 'mine was not the interval I answered').toBe(wrong);
    expect(theirs[1] - theirs[0], 'theirs was not the interval asked about')
      .toBe(ex.semitones);
    expect(wrong, 'the fixture answered correctly, so nothing was compared')
      .not.toBe(ex.semitones);
  });

  it('keeps the contour when the question descended', () => {
    // The comparison is about distance, so a falling question stays falling.
    const settings = intervalSettingsSchema.coerce({
      presentation: 'listen', directions: ['down'],
    });
    let descending = generateInterval({ seed: 1, settings });
    for (let seed = 1; seed < 400 && descending.direction !== 'down'; seed += 1) {
      descending = generateInterval({ seed, settings });
    }
    expect(descending.direction, 'no descending fixture').toBe('down');

    const wrong = answerWrongly(descending);
    audio.plays.length = 0;
    click(compareButtons()[0]);
    const mine = audio.plays[0].map((v) => v.midi);
    expect(mine[1] - mine[0], 'answered downwards and sounded upwards').toBe(-wrong);
  });
});

// A refusal, a missing device and an unreadable take are not wrong answers
// (ADR 0047), so those cases assert nothing was responded.
describe('answering by playing', () => {
  const note = (frequencyHz: number | null, startSeconds = 0) => (
    { startSeconds, durationSeconds: 0.5, frequencyHz }
  );
  /** A microphone that hears exactly these notes. */
  const hearing = (...notes: { startSeconds: number; durationSeconds: number; frequencyHz: number | null }[]): AudioIn =>
    alwaysHears({ heard: true, notes });

  const playAnswer = () => [...container.querySelectorAll('.actions button')]
    .find((b) => /play your answer|listening/i.test(b.textContent ?? '')) as HTMLButtonElement;

  /** Press it and let the promise it started settle. */
  const answerByPlaying = async () => {
    await act(async () => { playAnswer().click(); });
  };

  it('offers the control at all', () => {
    // Guards every case below, which would pass vacuously with no such button.
    render(exercise());
    expect(playAnswer(), 'no control for answering by playing').toBeTruthy();
  });

  it('answers with the interval that was played', async () => {
    // A4 then C#5: a major third, whatever the exercise was asking.
    render(exercise({ semitones: 4 }), { audioIn: hearing(note(440), note(554.365, 1)) });
    await answerByPlaying();

    expect(responses).toHaveLength(1);
    expect(responses[0].semitones).toBe(4);
  });

  it('answers wrongly when the wrong interval was played, rather than helpfully', async () => {
    render(exercise({ semitones: 4 }), { audioIn: hearing(note(440), note(659.255, 1)) });
    await answerByPlaying();

    expect(responses).toHaveLength(1);
    expect(responses[0].semitones).toBe(7);
  });

  it.each([
    ['refused', { heard: false as const, reason: 'refused' as const }],
    ['unavailable', { heard: false as const, reason: 'unavailable' as const }],
  ])('does not answer at all when the microphone was %s', async (_name, take) => {
    render(exercise(), { audioIn: alwaysHears(take) });
    await answerByPlaying();

    expect(responses, 'a refusal was graded as an answer').toEqual([]);
  });

  it('does not answer when the take held no notes', async () => {
    render(exercise(), { audioIn: hearing() });
    await answerByPlaying();

    expect(responses, 'a silent take was graded as an answer').toEqual([]);
  });

  // A re-struck note must not be scored, and the message must say three
  // notes were heard rather than fewer than two.
  it('does not answer a take with a third note in it', async () => {
    render(exercise({ semitones: 4 }), {
      audioIn: hearing(note(440), note(440, 1), note(554.365, 2)),
    });
    await answerByPlaying();

    expect(responses, 'a hesitation was graded as a unison').toEqual([]);
  });

  it('says it heard three notes rather than that it heard fewer than two', async () => {
    render(exercise(), { audioIn: hearing(note(440), note(440, 1), note(554.365, 2)) });
    await answerByPlaying();

    expect(container.textContent).toMatch(/3 notes/);
    expect(container.textContent, 'told a player who played three that it heard under two')
      .not.toMatch(/did not hear two notes/);
  });

  it('does not answer when only one note could be read', async () => {
    render(exercise(), { audioIn: hearing(note(440), note(null, 1)) });
    await answerByPlaying();

    expect(responses, 'half a take was graded as an answer').toEqual([]);
  });

  it('says what happened, so a silent refusal is not the only sign', async () => {
    render(exercise(), { audioIn: alwaysHears({ heard: false, reason: 'refused' }) });
    await answerByPlaying();

    expect(container.textContent).toMatch(/microphone/i);
  });

  it('leaves the question answerable after a take that said nothing', async () => {
    render(exercise({ semitones: 4 }), { audioIn: hearing() });
    await answerByPlaying();
    click(choiceFor(4));

    expect(responses, 'the buttons stopped working after a failed take')
      .toEqual([{ semitones: 4, latencyMs: expect.any(Number) }]);
  });

  it('says what it heard, so a wrong reading is visible rather than mysterious', async () => {
    render(exercise({ semitones: 2 }), { audioIn: hearing(note(440), note(987.767, 1)) });
    await answerByPlaying();

    // A major ninth, deliberately not folded into the second it contains.
    expect(container.textContent).toMatch(/14 semitones/);
  });

  // The take ends when the second note arrives, not when a window closes.
  // Polls are counted because the right answer alone does not show when it stopped.
  it('answers as soon as the second note arrives, rather than waiting the take out', async () => {
    const microphone = hearsOverTime([note(440), note(554.365, 1), note(659.255, 2)]);
    render(exercise({ semitones: 4 }), { audioIn: microphone, capture: 'continuous' });
    await answerByPlaying();

    expect(responses).toHaveLength(1);
    expect(responses[0].semitones, 'the third note reached the reading').toBe(4);
    expect(microphone.polls(), 'kept listening past the answer').toBe(2);
  });

  it('presses for a fixed take when that is what was asked for', async () => {
    // The control: with `press` the whole take arrives, so three notes are read and refused.
    const microphone = hearsOverTime([note(440), note(554.365, 1), note(659.255, 2)]);
    render(exercise({ semitones: 4 }), { audioIn: microphone, capture: 'press' });
    await answerByPlaying();

    expect(responses, 'a pressed take stopped early').toEqual([]);
  });

  it('takes one answer, not one per press', async () => {
    render(exercise({ semitones: 4 }), { audioIn: hearing(note(440), note(554.365, 1)) });
    await answerByPlaying();
    await answerByPlaying();

    expect(responses, 'a second take answered the same question again').toHaveLength(1);
  });
});


// Where the revealed stave lands differs by mode. Both are asserted, and the
// listening case asserts containment: a stave in the wrong box is still "present".
describe('the revealed stave', () => {
  const staff = () => container.querySelector('[data-testid="staff"]');

  it('is inside the sound box when the question was heard', () => {
    const ex = exercise();
    render(ex, { result: gradeInterval(ex, { semitones: ex.semitones }) });
    expect(staff(), 'no stave at all').not.toBeNull();
    expect(container.querySelector('.sound [data-testid="staff"]'),
      'the stave is on the page but not in the box the question lives in')
      .not.toBeNull();
  });

  it('is still shown when the question was read', () => {
      // A reading question has no sound box, so the stave must not depend on one.
    const read = { ...INTERVAL_DEFAULTS, presentation: 'read' as const };
    const ex = generateInterval({ seed: 1, settings: read });
    render(ex, { settings: read, result: gradeInterval(ex, { semitones: ex.semitones }) });
    expect(staff(), 'answering a reading question took its stave away').not.toBeNull();
  });
});
