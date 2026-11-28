import { defineExercise } from '../types';
import { ProgressionPrompt } from './ProgressionPrompt';
import {
  PROGRESSION_EXERCISE_ID, generateProgression, gradeProgression, progressionItems, progressionQuestionSpec, progressionScoreSpec, progressionSettings, type ProgressionExercise, type ProgressionResponse, type ProgressionSettings,
} from './progressions';

/**
 * Follow a progression and name what each chord is doing. The cadence setting
 * reaches templates the default path cannot (ADR 0011).
 */
export const progressionIdentification = defineExercise<
  ProgressionSettings, ProgressionExercise, ProgressionResponse
>({
  id: PROGRESSION_EXERCISE_ID,
  name: 'Chord progressions',
  description: 'Hear a key established, then a progression. Name each chord by degree.',
  presentations: ['listen', 'read'],
  // Roman numerals are an outcome of generation, not an input it can aim at.
  aims: 'none',
  settings: progressionSettings,
  generate: generateProgression,
  items: progressionItems,
  grade: gradeProgression,
  Prompt: ProgressionPrompt,
  questionScore: progressionQuestionSpec,
  // The answer's stave goes inside the sound box, in place of the wave.
  staves: 'answer-in-prompt',
  answerScore: progressionScoreSpec,
});

export { PROGRESSION_EXERCISE_ID };
