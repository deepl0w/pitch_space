import { useEffect, useRef, useState } from 'react';
import { SoundBox } from '../SoundBox';
import { keyName } from '../../theory/key';
import type { PromptProps } from '../types';
import {
  keyFor, progressionVoices,
  type ProgressionExercise, type ProgressionResponse, type ProgressionSettings,
} from './progressions';

/** Out of the component, so the clock is not read where a render could. */
function latencySince(firstHeardAt: number | null): { latencyMs?: number } {
  return firstHeardAt === null ? {} : { latencyMs: Date.now() - firstHeardAt };
}

/**
 * Answers a progression a chord at a time. Slots fill left to right, in the
 * order heard; tapping a filled slot rewinds to it. Remounted per exercise,
 * so there is no reset.
 */
export function ProgressionPrompt({
  exercise, result, onRespond, audio, moveOn, answerStaff,
}: PromptProps<ProgressionSettings, ProgressionExercise, ProgressionResponse>) {
  const firstHeardAt = useRef<number | null>(null);
  const autoplayed = useRef(false);
  const [filled, setFilled] = useState<string[]>([]);
  // Every play, including the automatic one, so the box knows it is sounding. See `SoundBox`.
  const [playedAt, setPlayedAt] = useState(0);
  const reading = exercise.presentation === 'read';
  const key = keyFor(exercise);
  const answered = result !== null;

  function play() {
    audio.play(progressionVoices(exercise));
    setPlayedAt(Date.now());
    // From the first hearing, so repeated listens do not reset the clock.
    firstHeardAt.current ??= Date.now();
  }

  useEffect(() => {
    if (reading) return;
    if (autoplayed.current) return;
    autoplayed.current = true;
    play();
    // Mount only; the exercise cannot change without a remount.
    // oxlint-disable-next-line exhaustive-deps
  }, []);

  const complete = filled.length === exercise.numerals.length;

  function choose(numeral: string) {
    if (answered || complete) return;
    setFilled([...filled, numeral]);
  }

  function clearFrom(index: number) {
    if (answered) return;
    setFilled(filled.slice(0, index));
  }

  function submit() {
    if (answered || !complete) return;
    onRespond({ numerals: filled, ...latencySince(firstHeardAt.current) });
  }

  return (
    <div className="prompt">
      <p className="question">
        {reading
          ? <>Name what each chord is doing in <strong>{keyName(key)}</strong>.</>
          : <>The key is established, then the progression. Name each chord.</>}
      </p>

      {/* A reading question has no sound box, but still shows its stave. */}
      {reading && answerStaff}
      {!reading && (
        <SoundBox
          voices={progressionVoices(exercise)}
          onPlay={play}
          onStop={() => { audio.stopAll(); }}
          playedAt={playedAt}
          staff={answerStaff}
          spectrum={audio.spectrum?.bind(audio)}
          label="Play it again"
          note={`cadence in ${keyName(key)}, then ${exercise.numerals.length} chords`}
        />
      )}

      {/* One slot per chord; the count is audible anyway, so showing it gives nothing away. */}
      <ol className="slots" aria-label="Your answer, chord by chord">
        {exercise.numerals.map((want, i) => {
          const said = answered ? exercise.numerals[i] : filled[i];
          const mine = filled[i];
          const right = answered && mine === want;
          const wrong = answered && mine !== want;
          return (
            <li key={i}>
              <button
                type="button"
                className={`slot${mine ? ' filled' : ''}`
                  + `${right ? ' right' : ''}${wrong ? ' wrong' : ''}`}
                disabled={answered || i >= filled.length}
                aria-label={`Chord ${i + 1}${mine ? `, ${mine}` : ', not yet named'}`}
                onClick={() => clearFrom(i)}
              >
                {answered && wrong
                  // Both, so the learner sees what they thought it was.
                  ? <><s>{mine || '–'}</s> {said}</>
                  : (mine || said || '·')}
              </button>
            </li>
          );
        })}
      </ol>

      <div className="choices palette" role="group" aria-label="Chords available in this key">
        {exercise.palette.map((numeral) => (
          <button
            key={numeral}
            className="choice"
            disabled={answered || complete}
            onClick={() => choose(numeral)}
          >
            {numeral}
          </button>
        ))}
      </div>

      {!answered && (
        <div className="actions">
          {/* The remaining count is a description, not a disabled button. */}
          {complete
            ? <button type="button" onClick={submit}>Check</button>
            : (
              <span className="secondary">
                {exercise.numerals.length - filled.length} to go
              </span>
            )}
        </div>
      )}

      {answered && (
        <p className={`verdict ${result.correct ? 'right' : 'wrong'}`}>{result.feedback}</p>
      )}
      <div className="actions">{moveOn}</div>
    </div>
  );
}
