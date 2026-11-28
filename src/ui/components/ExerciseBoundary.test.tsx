// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ExerciseBoundary } from './ExerciseBoundary';

// Containing one exercise's failure (ADR 0015). The boundary must report as
// well as display, so a contained crash does not become a silent one.

declare global {
  // oxlint-disable-next-line no-var
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

function Boom({ message = 'no voices for this chord' }: { message?: string }): never {
  throw new Error(message);
}

let container: HTMLDivElement;
let root: Root;
/** React reports a caught error through console.error too, so this is spied rather than silenced. */
let reported: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  reported = vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.restoreAllMocks();
});

const text = () => container.textContent ?? '';
const said = () =>
  (reported.mock.calls as unknown[][]).map((c) => c.map(String).join(' ')).join('\n');

describe('an exercise that throws while rendering', () => {
  it('is contained rather than taking the page', () => {
    act(() => root.render(
      <ExerciseBoundary seed={123456}><Boom /></ExerciseBoundary>,
    ));

    expect(container.querySelector('[role="alert"]')).not.toBeNull();
    expect(text()).toContain('could not be shown');
  });

  it('names the seed, so the failure is reproducible rather than a story', () => {
    act(() => root.render(
      <ExerciseBoundary seed={987654}><Boom /></ExerciseBoundary>,
    ));

    // Generation is reproducible from (seed, settings), ADR 0002 and ADR 0005.
    expect(text()).toContain('987654');
  });

  it('reports to the console as well as to the screen', () => {
    act(() => root.render(
      <ExerciseBoundary seed={424242}><Boom message="tritone had no spelling" /></ExerciseBoundary>,
    ));

    // A boundary that only drew a message would make this class of bug quieter.
    expect(said()).toContain('424242');
    expect(said()).toContain('tritone had no spelling');
  });

  it('still says something useful when nothing had been generated yet', () => {
    act(() => root.render(<ExerciseBoundary><Boom /></ExerciseBoundary>));

    expect(text()).toContain('could not be shown');
    // No seed to quote, and no "seed undefined" either.
    expect(text()).not.toContain('undefined');
  });
});

describe('an exercise that renders normally', () => {
  it('is left entirely alone', () => {
    act(() => root.render(
      <ExerciseBoundary seed={1}><p>Which interval was that?</p></ExerciseBoundary>,
    ));

    expect(text()).toBe('Which interval was that?');
    expect(container.querySelector('[role="alert"]')).toBeNull();
    expect(said()).toBe('');
  });
});
