import { useCallback, useEffect, useRef, useState } from 'react';
import type { ScoreLayout } from '../../exercises/render/toVexflow';
import type { Voice } from '../../audio/output/synth';

/**
 * Following the music on the staff while it plays: which note is lit, and
 * where the cursor is.
 *
 * Time is read from the audio clock (`Synth.playhead`), never counted in
 * frames, so the cursor tracks the sound rather than a timer from the click.
 */

/**
 * Which event is sounding `seconds` into a passage: the last to have begun.
 * Null before the first.
 */
export function soundingAt(seconds: number, starts: readonly number[]): number | null {
  let at: number | null = null;
  for (let i = 0; i < starts.length; i += 1) {
    if (starts[i] <= seconds) at = i;
    else break;
  }
  return at;
}

/**
 * Where the cursor stands: on the sounding note, moving towards the next.
 * `indices` maps each event to its stave note, since the two need not run in
 * the same order (a descending scale, an arpeggio).
 */
export function cursorFor(
  seconds: number,
  starts: readonly number[],
  indices: readonly number[],
  layout: ScoreLayout,
): number | null {
  const at = soundingAt(seconds, starts);
  const xOf = (event: number) => layout.notes[indices[event]]?.x;
  if (at === null) return null;
  const here = xOf(at);
  if (here === undefined) return null;
  const next = at + 1 < starts.length ? xOf(at + 1) : undefined;
  if (next === undefined) return here;
  const through = (seconds - starts[at]) / (starts[at + 1] - starts[at]);
  return here + (next - here) * Math.min(1, Math.max(0, through));
}

/** How long to wait for a passage to begin before deciding it never will. */
const WAKE_GRACE_MS = 2500;

/** The events in a set of voices: what starts together is one event. */
export function eventsOf(voices: readonly Voice[]): { starts: number[]; midis: number[][] } {
  const byStart = new Map<number, number[]>();
  for (const voice of voices) {
    const key = Math.round(voice.start * 1e6) / 1e6;
    byStart.set(key, [...(byStart.get(key) ?? []), voice.midi]);
  }
  const starts = [...byStart.keys()].sort((a, b) => a - b);
  return { starts, midis: starts.map((s) => byStart.get(s)!) };
}

/**
 * Which stave note each event sounds, or null if any event is not on it.
 *
 * Matched by pitch, nearest the previous note. Strict on purpose: a cursor on
 * the wrong note teaches the wrong thing.
 */
export function eventsOnStave(
  events: readonly (readonly number[])[],
  notes: readonly (readonly number[])[],
): number[] | null {
  const out: number[] = [];
  const holds = (note: readonly number[] | undefined, event: readonly number[]) =>
    note !== undefined && event.every((m) => note.includes(m));
  let last = 0;
  let previous: readonly number[] | null = null;
  for (const event of events) {
    let best = -1;
    notes.forEach((note, i) => {
      if (!holds(note, event)) return;
      if (best < 0 || Math.abs(i - last) <= Math.abs(best - last)) best = i;
    });
    if (best < 0) return null;
    // A repeat of the event just played moves on if the next note holds it
    // too (a melodic unison); otherwise "nearest" would stay on the first.
    const repeat = previous !== null && previous.length === event.length
      && previous.every((m, k) => m === event[k]);
    if (repeat && out.length > 0 && holds(notes[last + 1], event)) best = last + 1;
    out.push(best);
    last = best;
    previous = event;
  }
  return out;
}

/**
 * Play something and follow it on a stave.
 *
 * `playhead` is passed in so the player and the clock cannot be two different
 * synths, and so a test can drive it. The loop stops when the clock reports
 * nothing sounding, including when another play cut the passage short.
 */
export function usePlayAlong(playhead: () => number | null) {
  const [seconds, setSeconds] = useState<number | null>(null);
  const [plan, setPlan] = useState<{ starts: number[]; indices: number[] } | null>(null);
  const [layout, setLayout] = useState<ScoreLayout | null>(null);
  const frame = useRef(0);
  // A ref, so an inline function does not restart the loop every render.
  const clock = useRef(playhead);
  useEffect(() => { clock.current = playhead; }, [playhead]);

  useEffect(() => () => cancelAnimationFrame(frame.current), []);

  const along = useCallback((starts: number[], indices: readonly number[]) => {
    cancelAnimationFrame(frame.current);
    setPlan({ starts, indices: [...indices] });
    const began = performance.now();
    let heard = false;
    const step = () => {
      const now = clock.current();
      if (now === null) {
        // Not begun yet (a cold device is still opening) or already over.
        if (heard || performance.now() - began > WAKE_GRACE_MS) {
          setSeconds(null);
          return;
        }
      } else {
        heard = true;
        setSeconds(now);
      }
      frame.current = requestAnimationFrame(step);
    };
    frame.current = requestAnimationFrame(step);
  }, []);

  // For a passage that will not be followed; otherwise the old loop reads the
  // new passage's clock against the old notes.
  const stop = useCallback(() => {
    cancelAnimationFrame(frame.current);
    setSeconds(null);
    setPlan(null);
  }, []);

  const lit = seconds !== null && plan ? soundingAt(seconds, plan.starts) : null;
  return {
    /** Stop following, for a passage that is played but not on the stave. */
    stop,
    /** Call with what `play` returned and the stave note each event sounds. */
    along,
    /** The stave note sounding now, for `Score`'s `lit`. */
    lit: lit === null || !plan ? null : plan.indices[lit] ?? null,
    cursorX: seconds !== null && plan && layout
      ? cursorFor(seconds, plan.starts, plan.indices, layout) : null,
    onLayout: setLayout,
  };
}
