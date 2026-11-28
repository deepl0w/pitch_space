import { defineExercise } from '../types';
import { RhythmPrompt } from './RhythmPrompt';
import {
  RHYTHM_EXERCISE_ID, coerceRhythmSettings, generateRhythmExercise, gradeRhythm, rhythmItems,
  rhythmQuestionSpec, rhythmScoreSpec, rhythmSettingsSchema,
  type RhythmExercise, type RhythmResponse, type RhythmSettings,
} from './rhythms';

/**
 * Read or hear a rhythm, then play it back in time. The answer is a
 * performance, graded by `alignRhythm` whether the attacks are taps or
 * microphone onsets.
 */
export const rhythmIdentification = defineExercise<
  RhythmSettings, RhythmExercise, RhythmResponse
>({
  id: RHYTHM_EXERCISE_ID,
  name: 'Rhythm',
  description: 'Read or hear a rhythm, then play it back in time.',
  presentations: ['read'],
  // Rhythm cells are outcomes of generation, not inputs it can aim at, so a
  // wish is ignored; the schedule reconciles against exercise.items.
  aims: 'none',
  // The stave carries a moving cursor, so the component with the clock draws
  // it. See PromptDrawnScores.
  staves: 'prompt',
  settings: rhythmSettingsSchema,
  generate: generateRhythmExercise,
  items: rhythmItems,
  grade: gradeRhythm,
  Prompt: RhythmPrompt,
  questionScore: rhythmQuestionSpec,
  answerScore: rhythmScoreSpec,
});

export { RHYTHM_EXERCISE_ID, coerceRhythmSettings };
