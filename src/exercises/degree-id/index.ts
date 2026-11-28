import { defineExercise } from '../types';
import { DegreePrompt } from './DegreePrompt';
import {
  DEGREE_EXERCISE_ID, degreeItems, degreeQuestionSpec, degreeScoreSpec, degreeSettingsSchema, generateDegree, gradeDegree, type DegreeExercise, type DegreeResponse, type DegreeSettings,
} from './degrees';

/** Functional ear training: hear a key, then name what a note is doing in it. */
export const degreeIdentification = defineExercise<
  DegreeSettings, DegreeExercise, DegreeResponse
>({
  id: DEGREE_EXERCISE_ID,
  name: 'Scale degrees',
  description: 'Hear a key established, then name what a note is doing in it.',
  presentations: ['listen', 'read'],
  // See ExerciseSpec.prefer.
  aims: 'exact',
  settings: degreeSettingsSchema,
  generate: generateDegree,
  items: degreeItems,
  grade: (exercise, response) => gradeDegree(exercise, response),
  Prompt: DegreePrompt,
  questionScore: degreeQuestionSpec,
  // The answer's stave goes inside the sound box, in place of the wave.
  staves: 'answer-in-prompt',
  answerScore: degreeScoreSpec,
});

export { DEGREE_EXERCISE_ID };
