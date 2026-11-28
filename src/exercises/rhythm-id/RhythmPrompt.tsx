import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { PromptProps } from '../types';
import { Score } from '../../ui/notation/Score';
import type { ScoreLayout } from '../render/toVexflow';
import { cursorAt } from './cursor';
import {
  beatSeconds, leadInSeconds, rhythmVoices, secondsAt,
  type RhythmExercise, type RhythmResponse, type RhythmSettings,
} from './rhythms';


/**
 * Tap it back.
 *
 * Timed against `performance.now()` from the call that starts the sound,
 * because the audio clock is not reachable through `AudioOut.play`. Only
 * differences matter, so a constant offset shows up as lag, which the
 * verdict reports separately; a cold context can make a first attempt read late.
 */

/**
 * A moment after the last note before the controls come back. Fixed seconds,
 * not tempo-derived: it is a UI pause, not a musical event.
 */
const SETTLE = 0.6;

/** Space and Enter, because a rhythm is tapped with a thumb or a key. */
const TAP_KEYS = new Set([' ', 'Spacebar', 'Enter']);

type Phase = 'ready' | 'hearing' | 'tapping' | 'done';

export function RhythmPrompt({
  exercise, result, onRespond, audio, scores, moveOn,
}: PromptProps<RhythmSettings, RhythmExercise, RhythmResponse>) {
  const [phase, setPhase] = useState<Phase>('ready');
  const [taps, setTaps] = useState<number[]>([]);
  const startedAt = useRef<number | null>(null);
  const answered = result !== null;

  const lead = leadInSeconds(exercise);
  /** The written rhythm's own length, from its first attack to its last. */
  const written = exercise.onsets[exercise.onsets.length - 1] ?? 0;
  const total = lead + written;

  // Hearing starts on the first written note; tapping starts a count-in earlier.
  const offset = phase === 'hearing' ? 0 : lead;

  const [layout, setLayout] = useState<ScoreLayout | null>(null);
  const [elapsed, setElapsed] = useState<number | null>(null);

  /* The written events' start times, which is the cursor's time axis. */
  const times = useMemo(
    () => exercise.bars.flatMap((b) => b.events)
      .map((e) => secondsAt(e.startTick, exercise.tempo)),
    [exercise],
  );

  /** When each written event stops, so a note is lit for its own length. */
  const ends = useMemo(
    () => exercise.bars.flatMap((b) => b.events)
      .map((e) => secondsAt(e.startTick + e.durationTicks, exercise.tempo)),
    [exercise],
  );

  // Stable, because it is a Score effect dependency and the cursor re-renders every frame.
  const onLayout = useCallback((next: ScoreLayout) => setLayout(next), []);

  const cursorX = layout && elapsed !== null ? cursorAt(elapsed, times, layout) : null;

  // Hear the rhythm with the cursor running over the staff; the wait spans
  // exactly what sounds.
  function hear() {
    setPhase('hearing');
    audio.play(rhythmVoices(exercise, { countIn: false }));
    startedAt.current = performance.now();
    window.setTimeout(() => setPhase('ready'), (written + SETTLE) * 1000);
  }

  /** Count in, then take taps. The count-in is what gives the answer a tempo. */
  function begin() {
    setTaps([]);
    setPhase('tapping');
    audio.play(rhythmVoices(exercise, { silent: true }));
    startedAt.current = performance.now();
  }

  // The cursor uses the same clock as the taps, so it never disagrees with the grade.
  const running = phase === 'hearing' || phase === 'tapping';
  useEffect(() => {
    // oxlint-disable-next-line react/set-state-in-effect
    if (!running) { setElapsed(null); return; }
    let frame = 0;
    const step = () => {
      if (startedAt.current === null) return;
      // The clock is an external system; a render per frame is the intent.
      // oxlint-disable-next-line react/set-state-in-effect
      setElapsed((performance.now() - startedAt.current) / 1000 - offset);
      frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [running, offset]);

  /*
    The written notes coloured by verdict, per `onsetCells`: every attack of a
    cell takes the cell's one verdict, as the grader credits it.
  */
  const markedScore = useMemo(() => {
    const base = scores?.questionScore ?? scores?.answerScore ?? null;
    if (!base || !result) return base;
    const verdict = new Map(result.outcomes.map((o) => [o.item, o.correct]));
    const events = exercise.bars.flatMap((b) => b.events);
    let attack = 0;
    return {
      ...base,
      notes: base.notes.map((note, i) => {
        const event = events[i];
        if (!event || event.isRest || event.tiedFromPrevious) return note;
        const cell = exercise.onsetCells[attack];
        attack += 1;
        const correct = cell === undefined ? undefined : verdict.get(`cell:${cell}`);
        if (correct === undefined) return note;
        return { ...note, colour: correct ? 'var(--right)' : 'var(--wrong)' };
      }),
    };
  }, [scores, result, exercise]);

  // The note sounding now, lit while hearing and not once there is a verdict.
  const sounding = useMemo(() => {
    if (!markedScore || result || phase !== 'hearing' || elapsed === null) return markedScore;
    if (elapsed < 0) return markedScore;
    const events = exercise.bars.flatMap((b) => b.events);
    // Lit for its own written length only; a rest lights nothing.
    const lit = events.findIndex(
      (e, i) => !e.isRest && times[i] <= elapsed && elapsed < ends[i],
    );
    if (lit < 0) return markedScore;
    return {
      ...markedScore,
      notes: markedScore.notes.map(
        (note, i) => (i === lit ? { ...note, colour: 'var(--accent)' } : note),
      ),
    };
  }, [markedScore, result, phase, elapsed, times, ends, exercise]);

  const tap = useCallback(() => {
    if (startedAt.current === null) return;
    // Measured from the first written beat, like `onsets`.
    const at = (performance.now() - startedAt.current) / 1000 - lead;
    setTaps((previous) => [...previous, at]);
  }, [lead]);

  useEffect(() => {
    if (phase !== 'tapping') return;
    const onKey = (e: KeyboardEvent) => {
      if (!TAP_KEYS.has(e.key)) return;
      // Stop Space scrolling and Enter re-pressing the focused button.
      e.preventDefault();
      if (!e.repeat) tap();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [phase, tap]);

  // The window closes a beat and a half after the last note; `total` already
  // includes the count-in.
  useEffect(() => {
    if (phase !== 'tapping') return;
    const ms = (total + beatSeconds(exercise.tempo) * 1.5) * 1000;
    const timer = window.setTimeout(() => {
      setPhase('done');
      setTaps((collected) => {
        onRespond({ taps: collected });
        return collected;
      });
    }, ms);
    return () => window.clearTimeout(timer);
    // Mount of the tapping phase only; a tap must not restart the window.
    // oxlint-disable-next-line exhaustive-deps
  }, [phase]);

  return (
    <div className="prompt">
      <p className="question">
        Read it, then play it back in time.
      </p>

      {sounding && (
        <Score spec={sounding} onLayout={onLayout} cursorX={cursorX} />
      )}

      <div className="actions">
        {/* While the controls are disabled, the active one names what is happening. */}
        <button type="button" onClick={hear} disabled={phase !== 'ready' || answered}>
          {phase === 'hearing' ? 'Playing…' : 'Hear it'}
        </button>
        <button type="button" onClick={begin} disabled={phase !== 'ready' || answered}>
          {phase === 'tapping' ? 'Listening for taps…' : 'Tap it back'}
        </button>
        <span className="secondary">
          {exercise.tempo} bpm, {exercise.meter}
        </span>
      </div>

      {phase === 'tapping' && (
        <>
          <button type="button" className="tap-pad" onClick={tap}>
            Tap — space or click
          </button>
          <p className="secondary">{taps.length} so far</p>
        </>
      )}

      {answered && (
        <p className={`verdict ${result.correct ? 'right' : 'wrong'}`}>{result.feedback}</p>
      )}
      <div className="actions">{moveOn}</div>
    </div>
  );
}
