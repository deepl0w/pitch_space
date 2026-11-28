import { ALL_KEYS, keyId, keyName } from '../../theory/key';
import type { PromptProps } from '../types';
import type { KeyExercise, KeyResponse, KeySettings } from './keys';

/**
 * A signature on a staff, and a row of key names. Nothing sounds: naming a
 * key by ear needs absolute pitch (ADR 0028).
 */
export function KeyPrompt({
  exercise, result, onRespond, moveOn,
}: PromptProps<KeySettings, KeyExercise, KeyResponse>) {
  const answered = result !== null;

  return (
    <div className="prompt">
      <p className="question">
        Which <strong>{exercise.mode}</strong> key has this signature?
      </p>

      <div className="choices">
        {exercise.choices.map((id) => {
          const key = ALL_KEYS.find((k) => keyId(k) === id)!;
          const isAnswer = id === exercise.keyId;
          return (
            <button
              key={id}
              className={`choice${answered && isAnswer ? ' right' : ''}`}
              disabled={answered}
              onClick={() => onRespond({ keyId: id })}
            >
              {keyName(key)}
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
