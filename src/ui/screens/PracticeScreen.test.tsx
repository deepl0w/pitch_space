// @vitest-environment jsdom
import { useEffect, useState, act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PracticeScreen } from './PracticeScreen';
import { EXERCISE_TYPES } from '../../exercises/registry';
import type { AudioOut } from '../../exercises/types';
import { resizeTo } from '../../testing/resizeObserver';
import { ALL_KEYS, keyId, keyName } from '../../theory/key';
import { progressStore, type ProgressState } from '../../state/progressStore';
import { settingsStore } from '../../state/settingsStore';

// Changing which exercise is running while one is on screen. The claim is
// general: arriving at a type by switching is indistinguishable from
// arriving fresh, so state scoped to an exercise type must not outlive it,
// including state a later type adds.

declare global {
  // oxlint-disable-next-line no-var
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

/** Silent, so a round can be started without an AudioContext. */
const silent: AudioOut = { play: () => {}, stopAll: () => {} };

// The route, as `App` holds it. The selector asks the router to change the
// exercise and the id comes back as a prop; the gap between the two is what
// is under test.
function Harness({ from, onRouter }: {
  from: string;
  // Hands out the router's setter so a test can navigate like a menu link.
  // Called in an effect, since writing to a prop during render may be
  // repeated or discarded.
  onRouter: (go: (id: string) => void) => void;
}) {
  const [exerciseId, setExerciseId] = useState(from);
  useEffect(() => { onRouter(setExerciseId); }, [onRouter]);
  return <PracticeScreen exerciseId={exerciseId} onSwitch={setExerciseId} audio={silent} />;
}

/** A mounted screen, with the handful of pokes these tests need. */
function mount(from: string) {
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  const route: { go?: (id: string) => void } = {};
  const onRouter = (go: (id: string) => void) => { route.go = go; };
  act(() => root.render(<Harness from={from} onRouter={onRouter} />));

  const buttons = () => [...container.querySelectorAll('button')];
  const button = (label: string) =>
    buttons().find((b) => b.textContent?.trim() === label);
  const switcher = () => container.querySelector('select') as HTMLSelectElement;

  return {
    container,
    button,
    switcher,
    text: () => container.textContent ?? '',
    start: () => act(() => button('Start')?.click()),
    // Change the running exercise by whichever route the app offers for that
    // pair: the in-page selector within a family, the router across families.
    // Both end with `exerciseId` arriving as a new prop.
    switchTo: (id: string) => act(() => {
      const select = container.querySelector('select');
      const offered = select
        && [...select.options].some((o) => o.value === id);
      if (offered && select) {
        select.value = id;
        select.dispatchEvent(new Event('change', { bubbles: true }));
      } else {
        route.go?.(id);
      }
    }),
    // Answer whatever is on offer, so the tally exists to be carried. Options
    // come last, so pressing in reverse reaches them first; the skip control is
    // excluded by name because it sits at the very end.
    answer: () => {
      // The question's own controls, not the settings panel's; scoped by region
      // rather than relying on source order.
      const asked = container.querySelector('.practice-main') ?? container;
      const offered = [...asked.querySelectorAll('button')].reverse();
      for (const option of offered.filter((b) => !b.classList.contains('move-on'))) {
        act(() => option.click());
        if ((container.textContent ?? '').includes('this session')) return true;
      }
      return false;
    },
    dispose: () => { act(() => root.unmount()); container.remove(); },
  };
}

let open: ReturnType<typeof mount>[] = [];
const screenFor = (from: string) => {
  const s = mount(from);
  open.push(s);
  return s;
};
const screen = screenFor;

beforeEach(() => { open = []; });
afterEach(() => { open.forEach((s) => s.dispose()); });

/** Every ordered pair of distinct types — what a user can actually do. */
const pairs = EXERCISE_TYPES.flatMap((from) =>
  EXERCISE_TYPES.filter((to) => to.id !== from.id).map((to) => ({ from, to })),
);

describe('switching exercise type with a round on screen', () => {
  it.each(pairs)('arrives at $to.id as a fresh visit would, from $from.id', ({ from, to }) => {
    const switched = screen(from.id);
    switched.start();
    switched.answer();
    switched.switchTo(to.id);

    // Covers the round, the tally and anything a later type adds, because it
    // names none of them.
    expect(switched.text()).toBe(screen(to.id).text());
  });

  it.each(pairs)('does not take the page down, $from.id → $to.id', ({ from, to }) => {
    const s = screen(from.id);
    s.start();
    // Precondition: with nothing started there is no stale question to hand on.
    expect(s.button('Start')).toBeUndefined();

    s.switchTo(to.id);

    // A screen that threw leaves an empty container, which a text check alone
    // would pass.
    expect(s.container.querySelector('h1')).not.toBeNull();
    // The heading names the family, so the lede (the definition's own
    // description) is what must change.
    expect(s.container.querySelector('.lede')?.textContent).toBe(to.description);
    // No throwing into the error boundary either, which would otherwise hide a
    // broken seam from every assertion above.
    expect(s.text()).not.toContain('could not be shown');
  });
});

/** Named separately so a regression reads as "the tally blended again". */
describe('the session tally', () => {
  it("does not count one type's answers under another's name", () => {
    const [first, second] = EXERCISE_TYPES;
    if (second === undefined) return;

    const s = screen(first.id);
    s.start();
    expect(s.answer()).toBe(true);
    expect(s.text()).toContain('this session');

    s.switchTo(second.id);
    expect(s.text()).not.toContain('this session');
  });
});

// The readout must show item labels, not storage keys. Asserted through the
// screen, since a correct formatter and the screen calling it are separate
// claims.
describe('the readout under an answered question', () => {
  // Fake timers for the whole block, since rhythm answers on a timer. The
  // progression prompt sees a frozen clock, which nothing here asserts on.
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  // Answer whatever prompt is on screen, however many taps it takes; the
  // progression prompt builds its answer a chord at a time.
  function answerFully(container: HTMLElement): boolean {
    const live = (selector: string) =>
      [...container.querySelectorAll(selector)].find(
        (b) => !(b as HTMLButtonElement).disabled,
      ) as HTMLButtonElement | undefined;

    for (let tap = 0; tap < 40; tap += 1) {
      if ((container.textContent ?? '').includes('this session')) return true;
      const named = (text: string) => [...container.querySelectorAll('.actions button')]
        .find((b) => b.textContent === text) as HTMLButtonElement | undefined;

      // A pad means an attempt is running: tap it and let the window close.
      const pad = container.querySelector('.tap-pad') as HTMLButtonElement | null;
      if (pad) {
        act(() => pad.click());
        act(() => { vi.advanceTimersByTime(30_000); });
        continue;
      }

      const submit = named('Check');
      const perform = named('Tap it back');
      const next = (submit && !submit.disabled) ? submit
        : live('.choices button') ?? (perform && !perform.disabled ? perform : undefined);

      if (next === undefined) {
        // Nothing live to press: the question is sounding or a window is open,
        // both of which end on a timer.
        act(() => { vi.advanceTimersByTime(30_000); });
        continue;
      }
      act(() => next.click());
    }
    return (container.textContent ?? '').includes('this session');
  }

  it('names what was practised instead of showing its storage key', () => {
    for (const type of EXERCISE_TYPES) {
      const s = screen(type.id);
      s.start();
      expect(answerFully(s.container), `${type.id} could not be answered`).toBe(true);

      const readout = s.container.querySelector('.readout');
      expect(readout, `${type.id} showed no readout`).not.toBeNull();
      const named = [...readout!.querySelectorAll('.primary')];
      expect(named.length, `${type.id} listed no items`).toBeGreaterThan(0);
      for (const item of named) {
        // Item ids are colon-joined (see registry.test.ts), so a colon on screen is
        // a slug that escaped.
        expect(item.textContent, `${type.id} readout shows a raw id`).not.toContain(':');
      }

      // One card per thing practised, even when a progression repeats a chord.
      const labels = named.map((n) => n.textContent);
      expect(new Set(labels).size, `${type.id} readout repeats a card`)
        .toBe(labels.length);
    }
  });

  it('opens the reference on an answered item over the question, and gives the question back', () => {
    // A look-up that navigated would unmount the screen and lose the round and
    // tally, so it must not.
    for (const type of EXERCISE_TYPES) {
      const s = screen(type.id);
      s.start();
      expect(answerFully(s.container), `${type.id} could not be answered`).toBe(true);

      const before = s.container.querySelector('.practice-main')?.textContent;
      const lookUp = s.container.querySelector('.readout .look-up') as HTMLButtonElement | null;
      expect(lookUp, `${type.id} offered no way to the reference`).not.toBeNull();
      act(() => lookUp!.click());

      const layer = s.container.querySelector('[role="dialog"]');
      expect(layer, `${type.id} opened nothing`).not.toBeNull();
      expect(layer!.querySelector('h1')?.textContent, `${type.id} opened an untitled page`)
        .toBe(layer!.getAttribute('aria-label'));

      act(() => (layer!.querySelector('.overlay-close') as HTMLButtonElement).click());
      expect(s.container.querySelector('[role="dialog"]')).toBeNull();
      expect(s.container.querySelector('.practice-main')?.textContent,
        `${type.id} came back to something other than the question it left`).toBe(before);
    }
  });

  it('opens the reference on the key the question was asked in', () => {
    // Not redundant with reference.test.ts: that covers the map, and only this
    // sees the screen actually pass `round.exercise.keyId`. Read from the
    // question, since the screen picks its own seed.
    const s = screen('progression-id');
    s.start();

    const note = s.container.querySelector('.sound .secondary')?.textContent ?? '';
    const askedName = /cadence in (.+?), then/.exec(note)?.[1];
    expect(askedName, `the question named no key to check against: "${note}"`).toBeDefined();
    const asked = ALL_KEYS.find((k) => keyName(k) === askedName);
    expect(asked, `"${askedName ?? ''}" is not a key this app knows`).toBeDefined();

    expect(answerFully(s.container), 'the progression could not be answered').toBe(true);
    const lookUp = s.container.querySelector('.readout .look-up') as HTMLButtonElement | null;
    expect(lookUp, 'no way through to the reference').not.toBeNull();
    act(() => lookUp!.click());

    const layer = s.container.querySelector('[role="dialog"]');
    expect(layer, 'the look-up opened nothing').not.toBeNull();
    const opened = [...layer!.querySelectorAll('select')].map((picker) => picker.value);
    expect(opened, `opened somewhere other than ${askedName}, the key just heard`)
      .toContain(keyId(asked!));
  });

  it('lists what was judged, not what was shown', () => {
    // ADR 0024: the readout lists only what was graded, not every item the
    // exercise contained (ADR 0007 keeps both lists). Asserted as the relation
    // across every exercise, not by naming degree-id.
    for (const type of EXERCISE_TYPES) {
      const s = screen(type.id);
      s.start();
      expect(answerFully(s.container), `${type.id} could not be answered`).toBe(true);

      // Through "not recorded yet", the symptom a learner reads: every graded row
      // has a figure, so a figureless row was never judged.
      const rows = [...s.container.querySelectorAll('.readout .items li')];
      expect(rows.length, `${type.id} listed nothing`).toBeGreaterThan(0);
      for (const row of rows) {
        expect(
          row.textContent,
          `${type.id} listed "${row.querySelector('.primary')?.textContent}", `
          + 'which nothing in this attempt judged',
        ).not.toContain('not recorded yet');
      }
    }
  });
});

// A settings change does not invalidate the question (`RoundView` is keyed
// on `definition.id`). Pinned on Mode: a listening question has no stave by
// definition. Regenerating versus "apply next question" is a product call.
describe('changing the mode while a question is on screen', () => {
  /** A started round of intervals in one mode, with the stave given a width. */
  function roundIn(mode: string) {
    const screen = mount('interval-id');
    act(() => { screen.button(mode)?.click(); });
    screen.start();
    const host = screen.container.querySelector('.score-host');
    if (host) act(() => { resizeTo(host, 760); });
    return screen;
  }

  const staveShowing = (screen: { container: HTMLElement }) =>
    screen.container.querySelector('.score-host svg') !== null;

  it('is a mode that shows no stave, or the case below is about nothing', () => {
    // Control: a listening question withholds notation until answered.
    expect(staveShowing(roundIn('Listening')),
      'a cold listening start drew a stave, so a stave proves nothing').toBe(false);
    expect(staveShowing(roundIn('Reading')),
      'a reading start drew none, so the comparison has no two sides').toBe(true);
  });

  it('shows no stave once the panel says the question is by ear', () => {
    // Switching Reading to Listening with a question up must withdraw the stave.
    const screen = roundIn('Reading');
    act(() => { screen.button('Listening')?.click(); });
    const host = screen.container.querySelector('.score-host');
    if (host) act(() => { resizeTo(host, 760); });

    expect(staveShowing(screen), 'the stave outlived the mode that drew it').toBe(false);
  });

  it('leaves an answered question where it is, for the learner to read', () => {
    // Redrawing an unanswered question costs nothing; discarding an answered
    // one takes away the verdict the learner is reading.
    const screen = roundIn('Reading');
    expect(screen.answer()).toBe(true);
    const verdict = screen.container.querySelector('.verdict')?.textContent;
    act(() => { screen.button('Listening')?.click(); });
    expect(screen.container.querySelector('.verdict')?.textContent).toBe(verdict);
  });
});

describe('narrowing the pool while a question is on screen', () => {
  const INTERVALS = [
    'Unison', 'Minor 2nd', 'Major 2nd', 'Minor 3rd', 'Major 3rd', 'Perfect 4th',
    'Tritone', 'Perfect 5th', 'Minor 6th', 'Major 6th', 'Minor 7th', 'Major 7th',
    'Octave',
  ];

  /** Intervals narrowed to a pair, so one untick leaves exactly one button. */
  function twoIntervalRound() {
    const screen = mount('interval-id');
    const panel = () =>
      [...screen.container.querySelectorAll('.practice-settings button')] as HTMLButtonElement[];
    const chip = (label: string) => panel().find((b) => b.textContent?.trim() === label);
    const toggle = (label: string) => act(() => { chip(label)?.click(); });

    if (!chip('Unison')?.className.includes('on')) toggle('Unison');
    for (const name of INTERVALS) {
      if (name === 'Unison' || name === 'Octave') continue;
      if (chip(name)?.className.includes('on')) toggle(name);
    }
    return {
      ...screen,
      toggle,
      choices: () =>
        ([...screen.container.querySelectorAll('.choice')] as HTMLButtonElement[])
          .map((b) => b.textContent?.trim() ?? ''),
      press: (label: string) => act(() => {
        ([...screen.container.querySelectorAll('.choice')] as HTMLButtonElement[])
          .find((b) => b.textContent?.trim() === label)?.click();
      }),
      /** What the verdict says the answer was, and how many attempts stand. */
      verdict: () => {
        const text = screen.container.textContent ?? '';
        return {
          answer: text.match(/(?:Yes — |No: that was )([A-Za-z0-9 ]+?)[,(]/)?.[1]?.trim(),
          // The session line, not the per-item "N of M right", which reads
          // whichever item is listed first.
          recorded: Number(text.match(/(\d+) of (\d+) this session/)?.[2] ?? 0),
        };
      },
    };
  }

  it('cannot be left with no right answer on screen', () => {
    // Unticking the answer mid-question leaves it on screen, and no attempt is
    // stored against an item that was not offered.
    const screen = twoIntervalRound();
    let wouldHaveBeenUnanswerable = 0;
    let answered = 0;

    // The screen mints its own seed, so Unison may not come up in eight rounds.
    // Continue until the control state is reached, up to a bound that fails
    // honestly if the generator stops producing it.
    const ENOUGH = 8;
    const BOUND = 48;
    for (
      let round = 0;
      round < BOUND && (round < ENOUGH || wouldHaveBeenUnanswerable === 0);
      round += 1
    ) {
      act(() => { screen.button(round === 0 ? 'Start' : 'Next')?.click(); });
      screen.toggle('Unison');
      const offered = screen.choices();

      screen.press(offered[0]);
      const after = screen.verdict();

      expect(after.answer, `round ${round}: no verdict was reported`).toBeDefined();
      expect(offered, `round ${round}: the answer was not among the choices`)
        .toContain(after.answer);
      answered += 1;
      if (after.answer === 'Unison') wouldHaveBeenUnanswerable += 1;

      screen.toggle('Unison');
    }

    // Counted over the whole walk: the tally is cleared while a new question is
    // up, so a per-round reading measures the gap.
    expect(screen.verdict().recorded, 'the session counted a different number of attempts')
      .toBe(answered);

    // The control: only rounds whose answer is the unticked interval matter.
    expect(wouldHaveBeenUnanswerable,
      `no round in ${answered} had its own answer unticked, so none of them `
      + 'was the defect — from a pool of two that is the generator, not luck')
      .toBeGreaterThan(0);
    expect(answered, 'the walk ran to its bound without reaching the case')
      .toBeLessThan(BOUND);
  });
});

// Every prompt renders the move-on control. `moveOn` is optional on
// `PromptProps`, so a prompt that forgets it compiles and tests green while
// stranding the learner. Driven per registered exercise.
describe('the way past a question', () => {
  it.each(EXERCISE_TYPES.map((type) => type.id))('is on screen for %s', (id) => {
    // `screen`, not `mount`: only the former registers for the unmounting
    // `afterEach`, and leaked roots cause intermittent "window is not defined".
    const screen = screenFor(id);
    expect(screen.button('Start'), `${id} offered no way to begin`).toBeDefined();
    act(() => { screen.button('Start')?.click(); });

    const moveOn = screen.container.querySelector('.move-on');
    expect(moveOn, `${id} renders no way past its question`).not.toBeNull();
    // Inside the prompt's own action row: the prompt decides where it goes.
    expect(moveOn?.closest('.actions'), `${id} puts it outside an action row`).not.toBeNull();
    expect(moveOn?.textContent?.trim(), `${id} labels it oddly`).toBe('Skip');
  });

  /** Skip before an answer, Next after; a stale label would show the wrong word. */
  it('reads as Next once the question has been answered', () => {
    const screen = screenFor('interval-id');
    act(() => { screen.button('Start')?.click(); });
    const choice = screen.container.querySelector('.choice') as HTMLButtonElement | null;
    expect(choice, 'the interval prompt offered nothing to answer with').not.toBeNull();
    act(() => { choice?.click(); });

    expect(screen.container.querySelector('.move-on')?.textContent?.trim()).toBe('Next');
  });
});

// The way out must come before the question in document order, which Tab
// and screen readers follow at every width. Position is the stylesheet's
// business and differs by width, so it is not what is asserted.
describe('the way out of the practice screen', () => {
  it('comes before the question in the document', () => {
    const screen = screenFor('interval-id');
    const back = screen.container.querySelector('.back');
    const question = screen.container.querySelector('.practice-main');

    expect(back, 'no way out of the screen at all').not.toBeNull();
    expect(question, 'no question to come before').not.toBeNull();

    // The grid may contradict document order visually; Tab may not.
    expect(back!.compareDocumentPosition(question!) & Node.DOCUMENT_POSITION_FOLLOWING,
      'the way out of the screen is reachable only after the whole question')
      .toBeTruthy();
  });
});

// The schedule steering the next question, asked through the screen since
// `nextWish` being right and the screen asking it are separate claims.
describe('the schedule choosing what is asked', () => {
  let saved: ProgressState;
  beforeEach(() => {
    saved = progressStore.getState();
    // Stays loaded: the screen's own `load` finds no IndexedDB under jsdom.
    progressStore.setState({ status: 'ready', attempts: [], load: async () => {} });
  });
  afterEach(() => { progressStore.setState(saved, true); });

  const interval = EXERCISE_TYPES.find((t) => t.id === 'interval-id')!;
  const settings = () => interval.settings.coerce(settingsStore.getState().doc.exercises[interval.id]);
  const last = () => progressStore.getState().attempts.at(-1)!;

  it("aims a new learner's first question at the top of the catalogue, and records that it did", () => {
    const s = screen(interval.id);
    s.start();
    expect(s.answer()).toBe(true);
    const first = interval.items(settings())[0];
    expect(last().wished).toBe(first);
    expect(last().items, 'aimed at one item and asked another').toContain(first);
  });

  it('rebuilds the exact question from what the attempt recorded', () => {
    // ADR 0002, one input wider: with a wish, seed and settings alone no longer
    // determine the question.
    const s = screen(interval.id);
    s.start();
    expect(s.answer()).toBe(true);
    const a = last();
    const rebuilt = interval.generate({ seed: a.seed, settings: a.settings, prefer: a.wished });
    expect(rebuilt.items).toEqual(a.items);
  });

  it('moves on to the next unseen item rather than asking the first again', () => {
    const s = screen(interval.id);
    s.start();
    expect(s.answer()).toBe(true);
    act(() => s.button('Next')?.click());
    expect(s.answer()).toBe(true);
    const asked = progressStore.getState().attempts.map((a) => a.wished);
    expect(asked).toEqual(interval.items(settings()).slice(0, 2));
  });

  it('does not steer while the history cannot be read', () => {
    // With history unavailable every item looks unseen, and steering on that
    // would walk a returning learner through the catalogue from the top.
    progressStore.setState({ status: 'unavailable' });
    const s = screen(interval.id);
    s.start();
    expect(s.answer()).toBe(true);
    expect(last().wished).toBeUndefined();
  });
});

// The answer stave follows what the prompt plays. Only the screen joins the
// prompt's audio to the stave, so this goes through both.
describe('the answer stave, while an answer is replayed', () => {
  it('lights the notes the replay sounds, and nothing for a replay not on the stave', () => {
    // Animation frames faked too, so the follow loop runs only when told.
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'requestAnimationFrame', 'cancelAnimationFrame', 'Date'] });
    try {
      let clock: number | null = null;
      const played: unknown[] = [];
      const timed: AudioOut = {
        play: (voices) => { played.push(voices); clock = 0; },
        stopAll: () => { clock = null; },
        playhead: () => clock,
      };
      // Pinned to the defaults, which hold no unison: a wrong unison replays only
      // the root, which would make the second half ask the wrong thing.
      const interval = EXERCISE_TYPES.find((t) => t.id === 'interval-id')!;
      settingsStore.getState().setExerciseSettings('interval-id', interval.settings.defaults);
      const container = document.createElement('div');
      document.body.append(container);
      const root = createRoot(container);
      act(() => root.render(<PracticeScreen exerciseId="interval-id" audio={timed} />));
      act(() => resizeTo(container.querySelector('.practice-main') ?? container, 900));
      const named = (text: string) => [...container.querySelectorAll('button')]
        .find((b) => b.textContent?.trim() === text);
      act(() => named('Start')?.click());

      const choices = () => [...container.querySelectorAll('.choices button')] as HTMLButtonElement[];
      // Draw until a round is answered wrong, since the case needs a wrong
      // answer's replay.
      for (let tries = 0; tries < 40; tries += 1) {
        act(() => choices()[0].click());
        if (container.querySelector('.choices button.wrong')) break;
        act(() => named('Next')?.click());
      }
      expect(container.querySelector('.choices button.wrong'), 'never answered a round wrong')
        .not.toBeNull();
      for (const host of container.querySelectorAll('.score-host')) {
        act(() => resizeTo(host as HTMLElement, 600));
      }
      const lit = () => [...container.querySelectorAll('.score-host .vf-stavenote')]
        .map((g, i) => (g.classList.contains('score-lit') ? i : -1)).filter((i) => i >= 0);
      const step = (seconds: number) => {
        clock = seconds;
        act(() => { vi.advanceTimersByTime(20); });
      };

      const right = container.querySelector('.choices button.right.playable') as HTMLButtonElement;
      expect(right, 'no replayable right answer').not.toBeNull();
      act(() => right.click());
      step(0.01);
      expect(lit(), 'the first note, as it sounds').toEqual([0]);
      step(1.0);
      expect(lit(), 'the second note, once it has begun').toEqual([1]);
      clock = null;
      act(() => { vi.advanceTimersByTime(20); });
      expect(lit()).toEqual([]);

      const wrong = container.querySelector('.choices button.wrong.playable') as HTMLButtonElement;
      act(() => wrong.click());
      step(0.01);
      step(1.0);
      expect(lit(), 'a replay whose notes are not on the stave lit something').toEqual([]);
      act(() => root.unmount());
      container.remove();
    } finally {
      vi.useRealTimers();
    }
  });
});
