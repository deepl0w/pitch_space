// @vitest-environment jsdom
import { act, useLayoutEffect } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { useCountdown } from './countdown';

/**
 * The count a waiting control shows, and when it shows it.
 *
 * `useCountdown` adjusts during render rather than in an effect, which is
 * invisible to a test that only reads the DOM after `act` — effects have
 * flushed by then and both shapes agree. What separates them is the frame
 * in between, so these cases record every committed value rather than the
 * final one.
 */
describe('the seconds left of a take', () => {
  let root: Root;
  let host: HTMLDivElement;
  /** Every value committed, in order: a layout effect runs before paint. */
  let committed: number[];

  function Probe({ running, seconds }: { running: boolean; seconds: number }) {
    const left = useCountdown(running, seconds);
    useLayoutEffect(() => { committed.push(left); });
    return <span>{left}</span>;
  }

  const show = (running: boolean, seconds: number) =>
    act(() => root.render(<Probe running={running} seconds={seconds} />));

  beforeEach(() => {
    host = document.createElement('div');
    document.body.append(host);
    root = createRoot(host);
    committed = [];
  });

  afterEach(() => {
    act(() => root.unmount());
    host.remove();
  });

  it('starts at the full count', () => {
    show(false, 5);
    expect(host.textContent).toBe('5');
  });

  it('never shows the last take’s count on the first frame of the next', () => {
    /*
      A 9-second take started while a 5-second one is on screen. Reset from
      an effect, the 5 is committed and then corrected, so the learner sees
      a wrong count for a frame at the one moment they are looking at it.
    */
    show(false, 5);
    committed = [];
    show(true, 9);

    expect(committed, 'a count from the previous take reached the screen').toEqual([9]);
    expect(host.textContent).toBe('9');
  });

  it('goes back to the full count when the take stops', () => {
    show(true, 5);
    committed = [];
    show(false, 5);
    // Nothing is committed at all when neither input moved and no tick ran:
    // the point is only that what stands is the full count, not a remainder.
    expect(host.textContent).toBe('5');
  });

  it('reports a take of a different length, not the one before it', () => {
    show(true, 5);
    show(true, 30);
    expect(host.textContent).toBe('30');
  });
});
