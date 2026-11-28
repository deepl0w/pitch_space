import { useEffect, useRef, useState } from 'react';
import { scaleType } from '../../theory/scale';
import { pitchName } from '../../theory/pitch';
import { useCountdown } from '../countdown';
import { namePlayed, steadyNotes } from '../played';
import type { PromptProps } from '../types';
import {
  DIRECTION_LABELS, sameAnswer, scaleAnswerVoices, scalePlayed, scaleVoices,
  type ScaleExercise, type ScaleResponse, type ScaleSettings,
} from './scales';
import { SoundBox } from '../SoundBox';

/**
 * How long the microphone is open for a played scale: eight notes found
 * without a metronome. The take is analysed only once it ends.
 */
const TAKE_SECONDS = 8;

/**
 * How long a continuously-open microphone waits for a scale. A ceiling: the
 * take ends as soon as a complete scale is heard.
 */
const OPEN_SECONDS = 30;

/** What to say when there was no take at all, by the two reasons there are. */
const REFUSALS: Record<'refused' | 'unavailable', string> = {
  refused:
    'The microphone was not allowed, so I could not hear you play. '
    + 'You can still answer with the buttons.',
  unavailable:
    'No microphone was available. You can still answer with the buttons.',
};

/** Out of the component, so the clock is not read where a render could. */
function latencySince(firstHeardAt: number | null): { latencyMs?: number } {
  return firstHeardAt === null ? {} : { latencyMs: Date.now() - firstHeardAt };
}

export function ScalePrompt({
  exercise, result, onRespond, audio, audioIn, capture, moveOn, answerStaff,
}: PromptProps<ScaleSettings, ScaleExercise, ScaleResponse>) {
  const firstHeardAt = useRef<number | null>(null);
  const autoplayed = useRef(false);
  const [chosen, setChosen] = useState<string | null>(null);
  const [listening, setListening] = useState(false);
  const secondsLeft = useCountdown(listening, TAKE_SECONDS);
  const [aside, setAside] = useState<string | null>(null);
  const reading = exercise.presentation === 'read';

  // Moved on every play, so the box's wave follows the sound.
  const [playedAt, setPlayedAt] = useState(0);

  function play() {
    setPlayedAt(Date.now());
    audio.play(scaleVoices(exercise));
  // From the first hearing, so replays do not make the answer look fast.
    firstHeardAt.current ??= Date.now();
  }

  useEffect(() => {
    if (reading) return;
    if (autoplayed.current) return;
    autoplayed.current = true;
    play();
    // Mount only; the exercise cannot change without a remount (ADR 0015).
    // oxlint-disable-next-line exhaustive-deps
  }, []);

  function answer(typeId: string) {
    // Guarded on `chosen` as well as `result`, which arrives a render later.
    if (result || chosen !== null) return;
    setChosen(typeId);
    onRespond({ typeId, ...latencySince(firstHeardAt.current) });
  }

  /**
   * Take the answer from the instrument: play the scale back.
   * A refused mic or a take with no readable octave is reported, not graded.
   */
  async function playAnswer() {
    if (result || chosen !== null || listening) return;
    setListening(true);
    setAside(null);
    try {
      // A continuous take ends once `scalePlayed` itself finds a whole scale,
      // so a run still climbing is not mistaken for a finished one.
      const take = capture === 'continuous'
        ? await audioIn.listenUntil(
          (notes) => scalePlayed(notes, exercise.choices) !== null,
          OPEN_SECONDS,
        )
        : await audioIn.listen(TAKE_SECONDS);
      if (!take.heard) {
        setAside(REFUSALS[take.reason]);
        return;
      }
      const typeId = scalePlayed(take.notes, exercise.choices);
      if (typeId === null) {
        const heard = steadyNotes(take.notes);
        setAside(
          // Name what was heard: it is the only evidence of what the app understood.
          `${heard.length > 0 ? `I heard ${namePlayed(heard)}, and could` : 'I could'}`
          + ' not read a scale in that. Play it one note at a time, up to the'
          + ' octave, without repeating a note.',
        );
        return;
      }
      setAside(`Heard ${scaleType(typeId).name}.`);
      answer(typeId);
    } finally {
      // In a `finally` so a thrown adapter cannot leave the control dead.
      setListening(false);
    }
  }

  const answered = result !== null;

  return (
    <div className="prompt">
      <p className="question">
        {reading
          ? <>Which scale is written here?</>
          : <>A scale, from <strong>{pitchName(exercise.root, false)}</strong>. Which one?</>}
      </p>

      {/* A reading question has no sound box, but still needs its answer stave. */}
      {reading && answerStaff}
      {!reading && (
        <SoundBox
          voices={scaleVoices(exercise)}
          onPlay={play}
          onStop={() => { audio.stopAll(); }}
          playedAt={playedAt}
          staff={answerStaff}
          listening={listening}
          listenSpectrum={audioIn.spectrum?.bind(audioIn)}
          spectrum={audio.spectrum?.bind(audio)}
          label="Play it again"
          note={DIRECTION_LABELS[exercise.direction].toLowerCase()}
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
      </div>

      {aside && <p className="played-aside" role="status">{aside}</p>}

      {/*
        Afterwards only the answer and the chosen chip play, so the chips do
        not become a keyboard for working it out. A name that sounds the same
        (natural minor for a falling melodic minor) is marked right.
      */}
      <div className="choices" role="group" aria-label="Which scale was that?">
        {exercise.choices.map((id) => {
          const isChosen = id === chosen;
          const right = answered
            && (id === exercise.typeId || (isChosen && sameAnswer(exercise, id, exercise.typeId)));
          const wrong = answered && isChosen && !right;
          const playable = answered && !reading && (right || wrong);
          return (
            <button
              key={id}
              type="button"
              className={`choice${right ? ' right' : ''}${wrong ? ' wrong' : ''}`
                + (playable ? ' playable' : '')}
              disabled={answered && !playable}
              aria-label={playable ? `Hear ${scaleType(id).name}` : undefined}
              onClick={() => {
                if (!answered) { answer(id); return; }
                audio.play(scaleAnswerVoices(exercise, id));
              }}
            >
              {scaleType(id).name}
            </button>
          );
        })}
      </div>

      {answered && (
        <p className={`verdict ${result.correct ? 'right' : 'wrong'}`}>{result.feedback}</p>
      )}
      <div className="actions">{moveOn}</div>
    </div>
  );
}
