// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Calibration } from './Calibration';
import { settingsStore } from '../../state/settingsStore';
import { SETUP_MENU, entryFor } from '../menu';

// The calibration screen. ADR 0018: null is not zero, and "not measured" is
// the normal state, so it must never be shown as `0 ms`.

declare global {
  // oxlint-disable-next-line no-var
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

function mount(props: Parameters<typeof Calibration>[0] = {}) {
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  act(() => root.render(<Calibration {...props} />));
  return {
    container,
    text: () => container.textContent ?? '',
    button: (label: string) => [...container.querySelectorAll('button')]
      .find((b) => b.textContent?.trim() === label),
    input: () => container.querySelector('input') as HTMLInputElement,
    unmount: () => { act(() => root.unmount()); container.remove(); },
  };
}

let screen: ReturnType<typeof mount>;

beforeEach(() => { settingsStore.getState().setInputLatency(null, 'manual'); });
afterEach(() => { screen?.unmount(); });

describe('what the screen says about an uncalibrated device', () => {
  it('says not measured, and never a number', () => {
    screen = mount();
    expect(screen.text()).toContain('Not measured');
    // The assertion that fails if anyone renders null as a zero.
    expect(screen.text()).not.toMatch(/\b0 ms\b/);
  });

  it('says plainly that nothing here is required', () => {
    screen = mount();
    expect(screen.text()).toContain('Nothing here is required');
  });

  it('offers no way to forget a setting that does not exist', () => {
    screen = mount();
    expect(screen.button('Forget it')).toBeUndefined();
  });
});

describe('setting it by hand', () => {
  // Type into a controlled input the way a person does. Assigning `.value`
  // alone is skipped by React's value cache; the prototype setter is not.
  function type(value: string) {
    const input = screen.input();
    const setter = Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype, 'value',
    )?.set;
    act(() => {
      setter?.call(input, value);
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
  }

  it('stores the number and says where it came from', () => {
    screen = mount();
    type('65');
    act(() => screen.button('Use this')?.click());

    expect(settingsStore.getState().doc.audio).toMatchObject({
      inputLatencyMs: 65, source: 'manual',
    });
    expect(screen.text()).toContain('65 ms');
    expect(screen.text()).toContain('set by you');
  });

  // A screen that treated 0 as "nothing entered" would discard a deliberate setting.
  it('accepts a typed zero, which is a setting and not an absence', () => {
    screen = mount();
    type('0');
    act(() => screen.button('Use this')?.click());

    expect(settingsStore.getState().doc.audio.inputLatencyMs).toBe(0);
    expect(settingsStore.getState().doc.audio.source).toBe('manual');
    expect(screen.text()).not.toContain('Not measured');
  });

  it('refuses a figure outside what a device can take, rather than storing it', () => {
    for (const bad of ['-20', '9000', 'nonsense']) {
      screen = mount();
      type(bad);
      act(() => screen.button('Use this')?.click());
      expect(settingsStore.getState().doc.audio.inputLatencyMs, bad).toBeNull();
      screen.unmount();
    }
    screen = mount();
  });

  it('will not submit an empty box', () => {
    screen = mount();
    expect(screen.button('Use this')?.disabled).toBe(true);
  });
});

// `measureInputLatency` refuses for every failure it anticipates, but the
// audio graph can still throw; the screen must not hang on "Listening…".
describe('when the measurement goes wrong', () => {
  it('comes back to a button the user can press again', async () => {
    const broken = () => Promise.reject(new Error('the audio graph threw'));
    screen = mount({ measureWith: broken });

    await act(async () => { screen.button('Measure it')?.click(); });

    expect(screen.button('Measure it'), 'still listening').toBeDefined();
    expect(screen.text()).not.toContain('Listening…');
    // And says something, rather than failing silently.
    expect(screen.container.querySelector('.verdict')).not.toBeNull();
  });
});

describe('forgetting a setting', () => {
  it('goes back to not measured rather than to zero', () => {
    // The action a user needs after changing headphones, and the one most
    // likely to be implemented as a reset to 0.
    settingsStore.getState().setInputLatency(70, 'measured');
    screen = mount();
    expect(screen.text()).toContain('70 ms');

    act(() => screen.button('Forget it')?.click());
    expect(settingsStore.getState().doc.audio.inputLatencyMs).toBeNull();
    expect(screen.text()).toContain('Not measured');
  });
});

describe('the menu entry', () => {
  it('is listed under setup rather than among the exercises', () => {
    expect(SETUP_MENU.map((e) => e.route)).toContain('calibration');
    expect(entryFor('calibration').route).toBe('calibration');
  });
});
