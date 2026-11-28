import { defineExercise } from '../types';
import { ScalePrompt } from './ScalePrompt';
import {
  SCALE_EXERCISE_ID, generateScale, gradeScale, scaleItems, scaleQuestionSpec,
  scaleScoreSpec, scaleSettingsSchema,
  type ScaleExercise, type ScaleResponse, type ScaleSettings,
} from './scales';

/** Name the scale type, on a moving root. */
export const scaleIdentification = defineExercise<
  ScaleSettings, ScaleExercise, ScaleResponse
>({
  id: SCALE_EXERCISE_ID,
  name: 'Scale identification',
  description: 'Hear or read a scale and name which one it is.',
  presentations: ['listen', 'read'],
  // Exact: an item is a projection of a setting. See ExerciseSpec.prefer.
  aims: 'exact',
  settings: scaleSettingsSchema,
  generate: generateScale,
  items: scaleItems,
  grade: gradeScale,
  Prompt: ScalePrompt,
  questionScore: scaleQuestionSpec,
  staves: 'answer-in-prompt',
  answerScore: scaleScoreSpec,
});

export { SCALE_EXERCISE_ID };
