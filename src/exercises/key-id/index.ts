import { defineExercise } from '../types';
import { KeyPrompt } from './KeyPrompt';
import {
  KEY_EXERCISE_ID, coerceKeySettings, generateKey, gradeKey, keyItems, keyQuestionSpec, keyScoreSpec, keySettingsSchema, type KeyExercise, type KeyResponse, type KeySettings,
} from './keys';

/** Key identification by sight: read a signature, name the key. The one exercise with no sound. */
export const keyIdentification = defineExercise<KeySettings, KeyExercise, KeyResponse>({
  id: KEY_EXERCISE_ID,
  name: 'Key identification',
  description: 'Read a key signature and name the key it belongs to.',
  // Reading only: naming a key by ear needs absolute pitch (ADR 0028).
  presentations: ['read'],
  // See ExerciseSpec.prefer.
  aims: 'exact',
  settings: keySettingsSchema,
  generate: generateKey,
  items: keyItems,
  grade: gradeKey,
  Prompt: KeyPrompt,
  staves: 'screen',
  questionScore: keyQuestionSpec,
  // The signature is the question, so the same stave serves as the answer.
  answerScore: keyScoreSpec,
});

export { KEY_EXERCISE_ID, coerceKeySettings, keyScoreSpec };
