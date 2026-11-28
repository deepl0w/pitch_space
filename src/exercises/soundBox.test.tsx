// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SoundBox } from './SoundBox';
import type { Voice } from '../audio/output/synth';
import { SPECTRUM_BANDS } from '../audio/output/spectrum';

/**
 * The box that shows a passage is sounding and draws it. The wave belongs
 * to the sound alone, not to React's render cycle, and falls back to the
 * stylesheet when there is no tap.
 */

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => { root.unmount(); });
  host.remove();
  vi.useRealTimers();
});

/** A fresh array every call, exactly as every prompt builds it. */
const passage = (): Voice[] => [{ midi: 60, start: 0, duration: 0.4 }];

const sounding = () => host.querySelector('.sound')?.className.includes('sound-playing') ?? false;

function show(props: Partial<Parameters<typeof SoundBox>[0]> = {}) {
  act(() => {
    root.render(
      <SoundBox
        voices={passage()}
        onPlay={() => {}}
        onStop={() => {}}
        playedAt={0}
        {...props}
      />,
    );
  });
}

describe('when the wave runs', () => {
  // Prompts pass a new `voices` array every render, so the wave must not
  // restart on a re-render such as pressing an answer. Timers are driven so
  // the passage has finished first.
  it('does not start again because the prompt re-rendered', () => {
    vi.useFakeTimers();
    show({ playedAt: 1 });
    expect(sounding(), 'a play should start the wave').toBe(true);

    act(() => { vi.advanceTimersByTime(2000); });
    expect(sounding(), 'the wave should end with the passage').toBe(false);

    // The same play, a new array: what a click on an answer button does.
    show({ playedAt: 1 });
    expect(sounding(), 'an unrelated re-render restarted the wave').toBe(false);
  });

  it('still starts when the passage is actually played again', () => {
    // Guards against passing the case above by never reacting: a later
    // `playedAt` is a real second play.
    vi.useFakeTimers();
    show({ playedAt: 1 });
    act(() => { vi.advanceTimersByTime(2000); });
    expect(sounding()).toBe(false);

    show({ playedAt: 2 });
    expect(sounding(), 'a second play did not start the wave').toBe(true);
  });

  it('does not end early because an earlier press was still counting down', () => {
    // `AudioOut.play` restarts on a mid-passage press, so the new passage is
    // owed its full length and a stale timer must not end it early.
    vi.useFakeTimers();
    show({ playedAt: 1 });
    act(() => { vi.advanceTimersByTime(300); });
    expect(sounding(), 'the passage should still be sounding at 300ms of 400').toBe(true);

    // Pressed again with 100ms of the first passage left to run.
    show({ playedAt: 2 });
    act(() => { vi.advanceTimersByTime(150); });
    expect(sounding(), 'the first press ended the second passage').toBe(true);

    // And still ends, after the second passage's own length.
    act(() => { vi.advanceTimersByTime(300); });
    expect(sounding(), 'the wave outlived the passage it was drawn for').toBe(false);
  });
});

describe('what the wave is drawn from', () => {
  it('leaves the bars to the stylesheet when there is no tap to read', () => {
    // No analyser (and every test double): still marked as playing, but not
    // claiming to draw a signal it does not have.
    vi.useFakeTimers();
    show({ playedAt: 1 });
    expect(sounding()).toBe(true);
    expect(host.querySelector('.sound-drawn'), 'claimed to draw with no tap').toBeNull();
  });

  it('asks the tap for exactly as many bands as the output reports', () => {
    // The output fills the caller's array in place, and a length mismatch is
    // silently wrong rather than broken.
    let asked = -1;
    // Fake timers also mock `requestAnimationFrame`, so frames are advanced
    // rather than stubbed.
    vi.useFakeTimers();

    show({
      playedAt: 1,
      spectrum: (into) => { asked = into.length; return true; },
    });
    act(() => { vi.advanceTimersByTime(20); });

    expect(asked).toBe(SPECTRUM_BANDS);
  });

  /** Every bar's inline `scaleY`, which is what the drawing writes. */
  const drawnBars = () =>
    [...host.querySelectorAll<HTMLElement>('.sound-wave > span')]
      .map((bar) => bar.style.transform)
      .filter((transform) => transform !== '');

  it('hands the row back to the stylesheet when the passage ends', () => {
    // Both halves of the handover: `.sound-drawn` and each bar's inline
    // `scaleY`. Either left behind freezes a stopped box on its last frame.
    vi.useFakeTimers();
    show({ playedAt: 1, spectrum: (into) => { into.fill(200); return true; } });
    act(() => { vi.advanceTimersByTime(20); });

    expect(host.querySelector('.sound-drawn'), 'a tap that answers should be drawn').not.toBeNull();
    expect(drawnBars().length, 'nothing was drawn, so there is nothing to hand back').toBeGreaterThan(0);

    act(() => { vi.advanceTimersByTime(2000); });

    expect(sounding(), 'the wave should end with the passage').toBe(false);
    expect(host.querySelector('.sound-drawn'), 'still claims to draw a passage that stopped').toBeNull();
    expect(drawnBars(), 'the row froze on the last frame it drew').toEqual([]);
  });

  it('stops claiming to draw when the tap stops answering', () => {
    // Unreachable today (`Synth.spectrum` only returns false before the graph
    // exists), but the prop contract allows it, and left inline `scaleY` would
    // multiply with the restarted keyframe; see the rule in `index.css`.
    vi.useFakeTimers();
    let answering = true;

    show({
      playedAt: 1,
      spectrum: (into) => {
        if (!answering) return false;
        into.fill(200);
        return true;
      },
    });
    act(() => { vi.advanceTimersByTime(20); });
    expect(host.querySelector('.sound-drawn')).not.toBeNull();

    answering = false;
    act(() => { vi.advanceTimersByTime(20); });

    expect(sounding(), 'the passage should still be sounding').toBe(true);
    expect(host.querySelector('.sound-drawn'), 'claimed to draw a signal it stopped getting').toBeNull();
  });
});

// While a take is open the bars come from the input, and the box will not
// sound the question into the open microphone.
describe('while the player is answering', () => {
  it('draws the input, not the output', () => {
    // Two taps that answer differently, so reading the wrong one is visible.
    vi.useFakeTimers();
    let inputReads = 0;
    let outputReads = 0;
    show({
      playedAt: 0,
      listening: true,
      spectrum: () => { outputReads += 1; return true; },
      listenSpectrum: (into) => { inputReads += 1; into.fill(200); return true; },
    });
    act(() => { vi.advanceTimersByTime(50); });

    expect(inputReads, 'the box never read the microphone').toBeGreaterThan(0);
    expect(outputReads, 'the box drew the question while the player was answering').toBe(0);
    expect(host.querySelector('.sound-listening'), 'nothing says this is the player').not.toBeNull();
  });

  it('draws even though nothing has been played', () => {
    // A take can open before anything has played, so drawing cannot depend on
    // `playedAt`.
    vi.useFakeTimers();
    show({ playedAt: 0, listening: true, listenSpectrum: () => true });
    expect(sounding(), 'an open take drew nothing because no passage had played').toBe(true);
  });

  it('will not sound the question into the open microphone', () => {
    // There is no echo cancellation, so anything played during a take is
    // heard as the answer.
    show({ playedAt: 0, listening: true, listenSpectrum: () => true });
    const control = host.querySelector('.sound-play') as HTMLButtonElement;
    expect(control.disabled, 'the question could be played over the answer').toBe(true);
  });

  it('says so to a screen reader, not only to the eye', () => {
    // A disabled control with a stale accessible name still misleads.
    show({ playedAt: 0, listening: true, listenSpectrum: () => true, label: 'Play it again' });
    const control = host.querySelector('.sound-play') as HTMLButtonElement;
    expect(control.getAttribute('aria-label'), 'still offering to play during the take')
      .toBe('Listening to your answer');
  });

  it('gives the control back once the take is over', () => {
    show({ playedAt: 0, listening: true, listenSpectrum: () => true });
    show({ playedAt: 0, listening: false, listenSpectrum: () => true });
    const control = host.querySelector('.sound-play') as HTMLButtonElement;
    expect(control.disabled, 'the box stayed locked after the player finished').toBe(false);
    expect(host.querySelector('.sound-listening')).toBeNull();
  });
});
