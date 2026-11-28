import { useEffect, useRef, useState } from 'react';
import { SIMPLE_INTERVAL_NAMES } from '../../theory/interval';
import { SoundBox } from '../SoundBox';
import { useCountdown } from '../countdown';
import { namePlayed } from '../played';
import type { PlayedNote, PromptProps } from '../types';
import {
  answerVoices, intervalPlayed, intervalVoices, readableNotes,
  type IntervalExercise, type IntervalResponse, type IntervalSettings,
} from './intervals';

/**
 * The interaction for interval identification; generation and grading are
 * pure functions next door. Remounted per exercise (`key`), so there is no
 * reset logic.
 */
export function IntervalPrompt({
  exercise, result, onRespond, audio, audioIn, capture, moveOn, answerStaff,
}: PromptProps<IntervalSettings, IntervalExercise, IntervalResponse>) {
  const [chosen, setChosen] = useState<number | null>(null);
  const [listening, setListening] = useState(false);
  const secondsLeft = useCountdown(listening, TAKE_SECONDS);
  const [aside, setAside] = useState<string | null>(null);
  const firstHeardAt = useRef<number | null>(null);
  const autoplayed = useRef(false);

  // Bumped on every play so the box's wave follows the sound.
  const [playedAt, setPlayedAt] = useState(0);

  function play() {
    setPlayedAt(Date.now());
    audio.play(intervalVoices(exercise));
    // From the first hearing, so replays count as hesitation for the scheduler.
    firstHeardAt.current ??= Date.now();
  }

  const reading = exercise.presentation === 'read';

  useEffect(() => {
    // Playing a read question would answer it.
    if (reading) return;
    // StrictMode double-mounts; don't play twice.
    if (autoplayed.current) return;
    autoplayed.current = true;
    play();
    // Mount only: a new exercise remounts the component.
    // oxlint-disable-next-line exhaustive-deps
  }, []);

  function answer(semitones: number) {
    // `chosen` too: the result arrives a render after the tap.
    if (result || chosen !== null) return;
    setChosen(semitones);
    onRespond({ semitones, ...latencySince(firstHeardAt.current) });
  }

  /**
   * Take an answer from the instrument instead of the buttons. A refused
   * microphone or an unreadable take leaves the question open; only a real
   * reading is graded.
   */
  async function playAnswer() {
    if (result || chosen !== null || listening) return;
    setListening(true);
    setAside(null);
    try {
      // Continuous capture ends the take once two notes arrive; whether they
      // form a gradeable answer is still `intervalPlayed`'s call.
      const take = capture === 'continuous'
        ? await audioIn.listenUntil(
          (notes) => readableNotes(notes).length >= 2,
          OPEN_SECONDS,
        )
        : await audioIn.listen(TAKE_SECONDS);
      if (!take.heard) {
        setAside(REFUSALS[take.reason]);
        return;
      }
      const semitones = intervalPlayed(take.notes);
      if (semitones === null) {
        setAside(unreadable(readableNotes(take.notes)));
        return;
      }
      setAside(`Heard ${nameOf(semitones)}.`);
      answer(semitones);
    } finally {
      // `finally` so a thrown adapter cannot leave the button dead.
      setListening(false);
    }
  }

  const answered = result !== null;

  return (
    <div className="prompt">
      {/* A reading question has no sound box, but its stave must still show. */}
      {reading && answerStaff}
      {!reading && (
        <SoundBox
          voices={intervalVoices(exercise)}
          onPlay={play}
          onStop={() => { audio.stopAll(); }}
          playedAt={playedAt}
          staff={answerStaff}
          listening={listening}
          listenSpectrum={audioIn.spectrum?.bind(audioIn)}
          spectrum={audio.spectrum?.bind(audio)}
          label="Play it again"
          note={PRESENTATION[exercise.direction]}
        />
      )}

      <div className="actions">
        <button
          type="button"
          onClick={() => { void playAnswer(); }}
          disabled={answered || listening}
        >
          {listening ? `Listening… ${secondsLeft}s` : 'Play your answer'}
        </button>
        {reading && <span className="secondary">{PRESENTATION[exercise.direction]}</span>}
      </div>

      {aside && <p className="played-aside" role="status">{aside}</p>}

      {/* After answering, only the right and chosen chips play, so the learner
          compares the two. Reading questions stay silent. */}
      <div className="choices" role="group" aria-label="Which interval was that?">
        {exercise.choices.map((semitones) => {
          const marked = semitones === exercise.semitones || semitones === chosen;
          const playable = answered && !reading && marked;
          return (
            <button
              key={semitones}
              type="button"
              className={choiceClass(semitones, exercise.semitones, chosen, answered)
                + (playable ? ' playable' : '')}
              disabled={answered && !playable}
              aria-label={playable
                ? `Hear ${SIMPLE_INTERVAL_NAMES[semitones]}`
                : undefined}
              onClick={() => {
                if (!answered) { answer(semitones); return; }
                audio.play(answerVoices(exercise, semitones));
              }}
            >
              {SIMPLE_INTERVAL_NAMES[semitones]}
            </button>
          );
        })}
      </div>

      {result && (
        <p className={result.correct ? 'verdict right' : 'verdict wrong'}>{result.feedback}</p>
      )}
      <div className="actions">{moveOn}</div>
    </div>
  );
}

/**
 * How long the microphone is open for an answer. The take is analysed only
 * when it ends, so this is also how long the answer takes to arrive.
 */
const TAKE_SECONDS = 4;

/**
 * How long a continuously-open microphone waits before giving up. A ceiling:
 * the take ends as soon as two notes arrive.
 */
const OPEN_SECONDS = 20;

/** What to say when there was no take, with a remedy for each reason. */
const REFUSALS: Record<'refused' | 'unavailable', string> = {
  refused:
    'The microphone was not allowed, so I could not hear you play. '
    + 'You can still answer with the buttons.',
  unavailable:
    'No microphone was available. You can still answer with the buttons.',
};

/**
 * Why a take could not be read. Hearing three notes is reported as such, not
 * as a miss, so the player knows the ambiguity is the machine's. Not scored.
 */
function unreadable(heard: readonly PlayedNote[]): string {
  if (heard.length > 2) {
    return `I heard ${heard.length} notes — ${namePlayed(heard)} — so I cannot tell `
      + 'which two were the answer. Play just the two, or answer with the buttons.';
  }
  return 'I did not hear two notes. Play them one after the other, '
    + 'and leave the second ringing.';
}

/**
 * Compound intervals have no name in the table; `intervalPlayed` does not fold
 * them into an octave.
 */
function nameOf(semitones: number): string {
  return SIMPLE_INTERVAL_NAMES[semitones] ?? `${semitones} semitones`;
}

/**
 * Omitted rather than zero when never heard: the scheduler reads latency as
 * hesitation, and zero would claim the opposite.
 */
function latencySince(firstHeardAt: number | null): { latencyMs?: number } {
  return firstHeardAt === null ? {} : { latencyMs: Date.now() - firstHeardAt };
}

const PRESENTATION: Record<IntervalExercise['direction'], string> = {
  up: 'ascending', down: 'descending', harmonic: 'both notes together',
};

/** After an answer the right choice is marked, and a wrong choice too. */
function choiceClass(
  semitones: number, correct: number, chosen: number | null, answered: boolean,
): string {
  if (!answered) return 'choice';
  if (semitones === correct) return 'choice right';
  return semitones === chosen ? 'choice wrong' : 'choice';
}
