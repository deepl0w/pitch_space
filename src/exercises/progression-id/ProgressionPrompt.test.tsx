// @vitest-environment jsdom
import { StrictMode, act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ProgressionPrompt } from './ProgressionPrompt';
import {
  generateProgression, gradeProgression, PROGRESSION_DEFAULTS,
  type ProgressionExercise, type ProgressionResponse, type ProgressionSettings,
} from './progressions';
import type { AudioIn, AudioOut, Result } from '../types';
import type { Voice } from '../../audio/output/synth';
import { noMicrophone } from '../testing/audioIn';

/**
 * The only prompt whose answer is built up rather than chosen, so it holds a
 * partial answer that can go wrong in ways the pure grader cannot see.
 */

declare global {
  // oxlint-disable-next-line no-var
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

/** An audio out that records rather than sounds. */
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
let responses: ProgressionResponse[];

beforeEach(() => {
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  audio = recordingAudio();
  responses = [];
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.restoreAllMocks();
});

/**
 * A seed whose progression is ii–V–V–I in D major. The repeated V catches a
 * rewind that matches on the numeral rather than the slot.
 */
const exercise = (over: Partial<ProgressionExercise> = {}): ProgressionExercise => ({
  ...generateProgression({ seed: 7919, settings: PROGRESSION_DEFAULTS }),
  ...over,
});

function render(
  ex: ProgressionExercise,
  { result = null, settings = PROGRESSION_DEFAULTS, strict = false }: {
    result?: Result | null; settings?: ProgressionSettings; strict?: boolean;
  } = {},
) {
  const prompt = (
    <ProgressionPrompt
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

const slots = () => [...container.querySelectorAll('.slots button')] as HTMLButtonElement[];
const choices = () => [...container.querySelectorAll('.choices button')] as HTMLButtonElement[];
const choiceFor = (numeral: string) => choices().find((b) => b.textContent === numeral)!;
/** The replay control, found by its accessible name: it is an icon button. */
const replay = () => [...container.querySelectorAll('button')]
  .find((b) => b.getAttribute('aria-label') === 'Play it again') as HTMLButtonElement | undefined;

/**
 * The sound box's control in either state. It is a stop while the passage
 * plays, so a replay means letting the passage end first.
 */
const soundControl = () => container.querySelector('.sound-play') as HTMLButtonElement | null;

/** Let the passage finish, so the control is a play again. */
const passageEnds = () => act(() => { vi.advanceTimersByTime(60_000); });
/**
 * The control that hands the answer up; it is also the "n to go" counter.
 * Matched on its words rather than position, so a new sibling cannot take
 * its place.
 */
const check = () => [...container.querySelectorAll('.actions button')]
  .find((b) => b.textContent?.trim() === 'Check') as HTMLButtonElement | undefined;
/** The Check control, insisted upon so a broken fixture fails clearly. */
const mustCheck = () => {
  const button = check();
  if (button === undefined) throw new Error('no Check control, with every slot filled');
  return button;
};
/** How many slots are left, shown as text rather than a disabled button. */
const toGo = () => [...container.querySelectorAll('.actions .secondary')]
  .find((e) => /\d+ to go/.test(e.textContent ?? ''));
const click = (button: HTMLElement) => act(() => { button.click(); });
const written = () => slots().map((b) => b.textContent);

describe('sounding the progression', () => {
  it('plays it once, unasked, as soon as it is shown', () => {
    render(exercise());
    expect(audio.plays).toHaveLength(1);
    expect(audio.plays[0].length).toBeGreaterThan(0);
  });

  it('plays it once under a double mount, not twice over itself', () => {
    // StrictMode remounts deliberately; without the guard the audio doubles.
    render(exercise(), { strict: true });
    expect(audio.plays).toHaveLength(1);
  });

  it('plays it again when asked, and no more often than asked', () => {
    // The replay control is a stop while anything sounds, so the passage must
    // end between presses.
    vi.useFakeTimers();
    try {
      render(exercise());
      passageEnds();
      click(replay()!);
      passageEnds();
      click(replay()!);
      expect(audio.plays).toHaveLength(3);
    } finally {
      vi.useRealTimers();
    }
  });

  it('offers a stop while the progression is sounding', () => {
    // A passage the learner has heard enough of should stop when they say so.
    vi.useFakeTimers();
    try {
      render(exercise());
      expect(soundControl()?.getAttribute('aria-label'), 'no way to cut it short')
        .toBe('Stop');
      passageEnds();
      expect(soundControl()?.getAttribute('aria-label')).toBe('Play it again');
    } finally {
      vi.useRealTimers();
    }
  });

  it('sounds nothing, and offers no replay, when the progression is to be read', () => {
    // The chords are on the staff; playing them would answer the question.
    render(exercise({ presentation: 'read' }));
    expect(audio.plays).toEqual([]);
    expect(replay()).toBeUndefined();
  });
});

describe('filling the slots', () => {
  it('puts one slot on screen per chord, all of them empty', () => {
    const ex = exercise();
    render(ex);
    expect(slots()).toHaveLength(ex.numerals.length);
    expect(written()).toEqual(ex.numerals.map(() => '·'));
  });

  it('fills left to right, whichever chord is tapped', () => {
    render(exercise());
    click(choiceFor('vi'));
    expect(written()).toEqual(['vi', '·', '·', '·']);
    click(choiceFor('I'));
    expect(written()).toEqual(['vi', 'I', '·', '·']);
  });

  it('counts down what is left, and only offers Check when nothing is', () => {
    const ex = exercise();
    render(ex);
    expect(toGo()?.textContent?.trim()).toBe('4 to go');
    expect(check(), 'offered Check with four slots empty').toBeUndefined();

    for (const numeral of ex.numerals) click(choiceFor(numeral));
    expect(toGo(), 'still counting down with nothing left').toBeUndefined();
    expect(check()?.disabled).toBe(false);
  });

  it('takes no further chord once every slot is filled', () => {
    // Silently dropping it beats overwriting a slot the user cannot see.
    const ex = exercise();
    render(ex);
    for (const numeral of ex.numerals) click(choiceFor(numeral));
    for (const button of choices()) expect(button.disabled).toBe(true);

    click(choiceFor('vi'));
    expect(written()).toEqual([...ex.numerals]);
  });

  it('rewinds to a filled slot that is tapped, dropping it and everything after', () => {
    // Clearing only the tapped slot would leave a gap with no clear meaning.
    render(exercise());
    for (const numeral of ['ii', 'V', 'V', 'I']) click(choiceFor(numeral));
    expect(written()).toEqual(['ii', 'V', 'V', 'I']);

    click(slots()[1]);
    expect(written()).toEqual(['ii', '·', '·', '·']);

    click(choiceFor('IV'));
    expect(written()).toEqual(['ii', 'IV', '·', '·']);
  });

  it('leaves a slot that has not been reached alone', () => {
    // Rewinding to a slot never filled would look like the answer vanishing.
    render(exercise());
    click(choiceFor('ii'));
    expect(slots()[1].disabled).toBe(true);
    click(slots()[1]);
    expect(written()).toEqual(['ii', '·', '·', '·']);
  });
});

describe('answering', () => {
  it('hands up the chords that were tapped, in the order they were tapped', () => {
    render(exercise());
    for (const numeral of ['I', 'IV', 'V', 'I']) click(choiceFor(numeral));
    click(mustCheck());
    expect(responses).toEqual([
      { numerals: ['I', 'IV', 'V', 'I'], latencyMs: expect.any(Number) },
    ]);
  });

  it('measures from the first hearing, not from the last replay', () => {
    // Restarting the clock on each replay would record a slow answer as quick.
    vi.useFakeTimers();
    // After the timers, because `useFakeTimers` installs its own `Date.now`.
    let now = 10_000;
    vi.spyOn(Date, 'now').mockImplementation(() => now);

    try {
      const ex = exercise();
      render(ex);
      // The control is a stop until the opening passage finishes.
      passageEnds();
      now = 11_000;
      click(replay()!);
      now = 11_500;
      for (const numeral of ex.numerals) click(choiceFor(numeral));
      click(mustCheck());

      expect(responses[0].latencyMs).toBe(1_500);
    } finally {
      vi.useRealTimers();
    }
  });

  it('reports no latency at all when the progression was read rather than heard', () => {
    // Omitted rather than zero, which would claim an instant answer.
    const ex = exercise({ presentation: 'read' });
    render(ex);
    for (const numeral of ex.numerals) click(choiceFor(numeral));
    click(mustCheck());
    expect(responses).toEqual([{ numerals: [...ex.numerals] }]);
  });

  it('offers no way to hand up a half-filled answer', () => {
    // There is no Check until the slots are full, so asserting both that it is
    // absent and that nothing was handed up.
    const ex = exercise();
    render(ex);
    click(choiceFor('I'));
    expect(check(), 'a half-filled answer could be submitted').toBeUndefined();
    expect(responses).toEqual([]);
  });

  it('freezes once it has been answered', () => {
    // The right answer is on screen, so a second response would be unearned.
    const ex = exercise();
    render(ex);
    for (const numeral of ex.numerals) click(choiceFor(numeral));
    click(mustCheck());
    render(ex, { result: gradeProgression(ex, { numerals: [...ex.numerals] }) });

    for (const button of [...slots(), ...choices()]) expect(button.disabled).toBe(true);
    click(slots()[0]);
    expect(written()).toEqual([...ex.numerals]);
    expect(responses).toHaveLength(1);
  });

  it('shows what was said struck through beside what was right, where they differ', () => {
    const ex = exercise();
    const said = ['I', 'V', 'V', 'I'];
    render(ex);
    for (const numeral of said) click(choiceFor(numeral));
    click(mustCheck());
    render(ex, { result: gradeProgression(ex, { numerals: said }) });

    // ii was answered I; the other three were right.
    expect(slots()[0].className).toBe('slot filled wrong');
    expect(slots()[0].querySelector('s')?.textContent).toBe('I');
    expect(slots()[0].textContent).toBe('I ii');

    for (const i of [1, 2, 3]) {
      expect(slots()[i].className).toBe('slot filled right');
      expect(slots()[i].querySelector('s')).toBeNull();
      expect(slots()[i].textContent).toBe(ex.numerals[i]);
    }
  });

  it('strikes nothing through when every chord was right', () => {
    const ex = exercise();
    render(ex);
    for (const numeral of ex.numerals) click(choiceFor(numeral));
    click(mustCheck());
    render(ex, { result: gradeProgression(ex, { numerals: [...ex.numerals] }) });

    expect(slots().map((b) => b.className)).toEqual(ex.numerals.map(() => 'slot filled right'));
    expect(container.querySelectorAll('.slots s')).toHaveLength(0);
  });

  it('shows the verdict the grader phrased, and says which it was in words', () => {
    // A verdict carried only by colour fails colour-blind users.
    const ex = exercise();
    const wrong = gradeProgression(ex, { numerals: ['I', 'I', 'I', 'I'] });
    render(ex, { result: wrong });
    expect(container.querySelector('.verdict')?.textContent).toBe(wrong.feedback);
    expect(container.querySelector('.verdict')?.className).toBe('verdict wrong');

    render(ex, { result: gradeProgression(ex, { numerals: [...ex.numerals] }) });
    expect(container.querySelector('.verdict')?.className).toBe('verdict right');
  });
});
