import { defineExercise } from '../types';
import { IntervalPrompt } from './IntervalPrompt';
import {
  INTERVAL_EXERCISE_ID, generateInterval, gradeInterval, intervalItems, intervalQuestionScore, intervalScoreNotes, intervalSettingsSchema, type IntervalExercise, type IntervalResponse, type IntervalSettings,
} from './intervals';

/**
 * Interval identification: naming the distance between two notes. Separate
 * from note identification because the two skills are learned independently.
 */
export const intervalIdentification = defineExercise<
  IntervalSettings, IntervalExercise, IntervalResponse
>({
  id: INTERVAL_EXERCISE_ID,
  name: 'Intervals',
  // Reading and hearing an interval are different skills.
  presentations: ['listen', 'read'],
  // An item is a projection of a setting. See ExerciseSpec.prefer.
  aims: 'exact',
  description: 'Say how far apart two notes are, by ear or from the staff — or play it.',
  settings: intervalSettingsSchema,
  generate: generateInterval,
  items: intervalItems,
  grade: gradeInterval,
  Prompt: IntervalPrompt,
  questionScore: intervalQuestionScore,
  // The answer's stave goes inside the sound box, in place of the wave.
  staves: 'answer-in-prompt',
  answerScore: (exercise) => ({ notes: intervalScoreNotes(exercise), clef: exercise.clef }),
});

export * from './intervals';
