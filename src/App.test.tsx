// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import App from './App';
import { installAudioContext, resetAudio } from './testing/audioContext';
import { resizeTo } from './testing/resizeObserver';

/**
 * Settings open as a layer over a running exercise, so the round survives.
 * A refactor to a settings page would undo that and leave other tests green.
 */

declare global {
  // oxlint-disable-next-line no-var
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let container: HTMLDivElement;

beforeEach(() => {
  resetAudio();
  installAudioContext();
  container = document.createElement('div');
  document.body.append(container);
});

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  container.remove();
  window.location.hash = '';
  resetAudio();
});

/** The app on a route, mounted the way `main.tsx` mounts it. */
function appAt(route: string) {
  window.location.hash = route === '' ? '' : `#/${route}`;
  root = createRoot(container);
  act(() => root!.render(<App />));

  const buttons = () => [...container.querySelectorAll('button')] as HTMLButtonElement[];
  const press = (label: string) => act(() => {
    buttons().find((b) => b.textContent?.trim() === label)?.click();
  });
  return {
    buttons,
    press,
    cog: () => container.querySelector('.app-cog') as HTMLButtonElement | null,
    layer: () => container.querySelector('[role="dialog"]'),
    /**
     * What is on screen, in a form that differs between rounds: the drawn
     * stave, since a listening `.prompt` renders the same markup for any
     * question. VexFlow's ids come from a never-reset counter, so they are
     * normalised.
     */
    question: () => {
      const host = container.querySelector('.score-host');
      if (host) act(() => { resizeTo(host, 760); });
      return container.querySelector('.score-host svg')?.outerHTML
        .replace(/vf-auto\d+/g, 'vf-auto') ?? null;
    },
    openSettings: () => act(() => {
      const cog = container.querySelector('.app-cog') as HTMLButtonElement | null;
      if (cog === null) throw new Error('no cog to open settings with');
      cog.click();
    }),
  };
}

describe('settings over a running exercise', () => {
  it('keeps the question that was on screen, with the layer actually open', () => {
    // Opening the layer is asserted first, or a dead cog would pass; the next
    // case proves the compared markup actually moves.
    const app = appAt('interval-id');
    app.press('Reading');
    app.press('Start');
    const before = app.question();
    expect(before, 'no question was on screen to keep').not.toBeNull();
    expect(app.layer(), 'the layer was open before it was opened').toBeNull();

    app.openSettings();
    expect(app.layer(), 'the cog did not open the layer').not.toBeNull();
    expect(app.question(), 'the round did not survive the layer opening').toBe(before);

    app.press('Done');
    expect(app.layer(), 'the layer did not close').toBeNull();
    expect(app.question(), 'the round did not survive the layer closing').toBe(before);
  });

  it('is asked of a handle that moves when the round really changes', () => {
    // The sensitivity control for the case above. Retried up to a bound
    // because two fresh seeds can draw identical rounds; eight identical in a
    // row is the defect.
    const app = appAt('interval-id');
    app.press('Reading');
    app.press('Start');
    const first = app.question();
    expect(first, 'nothing was drawn, so nothing is being compared').not.toBeNull();

    const TRIES = 8;
    let moved = false;
    for (let i = 0; i < TRIES && !moved; i += 1) {
      app.press('Skip');
      moved = app.question() !== first;
    }

    expect(moved, `${TRIES} rounds in a row drew the same markup, so this is not a `
      + 'handle that moves when the round changes').toBe(true);
  });

  it('opens a layer rather than navigating, everywhere it is offered', () => {
    // One control doing one thing everywhere: navigating over an exercise
    // would discard the round.
    for (const route of ['', 'interval-id', 'circle', 'calibration']) {
      const app = appAt(route);
      const before = window.location.hash;

      expect(app.cog(), `no cog on ${route || 'the home screen'}`).not.toBeNull();
      app.openSettings();

      expect(app.layer(), `the cog on ${route || 'home'} opened nothing`).not.toBeNull();
      expect(window.location.hash, `the cog on ${route || 'home'} navigated`).toBe(before);

      act(() => root?.unmount());
      root = null;
    }
  });

  it('shows no cog on the settings page itself, and none while the layer is up', () => {
    // Hiding the cog under the layer and the layer opening must be one
    // condition, or the cog vanishes and opens nothing.
    expect(appAt('settings').cog(), 'the settings page offers a cog to itself').toBeNull();

    act(() => root?.unmount());
    root = null;

    const app = appAt('circle');
    app.openSettings();
    expect(app.layer()).not.toBeNull();
    expect(app.cog(), 'the cog is still there under the layer it opened').toBeNull();
  });

  // The backdrop beside the panel must not scroll the page beneath. jsdom
  // cannot scroll, so this checks the lock is applied and, more importantly,
  // given back: a leaked lock leaves the whole app unscrollable.
  it('holds the page still while the layer is up, and gives it back', () => {
    const root = document.documentElement;
    root.style.overflow = 'scroll';           // a value of its own to restore

    const app = appAt('interval-id');
    expect(root.style.overflow, 'locked before it was opened').toBe('scroll');

    app.openSettings();
    expect(app.layer()).not.toBeNull();
    expect(root.style.overflow, 'the page can still scroll behind the layer').toBe('hidden');

    app.press('Done');
    expect(app.layer(), 'the layer did not close').toBeNull();
    expect(root.style.overflow, 'the lock outlived the layer').toBe('scroll');

    root.style.overflow = '';
  });

  it('closes before it navigates, so nothing floats over the next screen', () => {
    // Calibration is reachable from the layer, which must not stay over the
    // next screen.
    const app = appAt('interval-id');
    app.press('Reading');
    app.press('Start');
    app.openSettings();
    expect(app.layer()).not.toBeNull();

    app.press('Measure it');
    expect(window.location.hash, 'it did not navigate at all').not.toBe('#/interval-id');
    expect(app.layer(), 'the layer is still over the screen it navigated to').toBeNull();
  });
});
