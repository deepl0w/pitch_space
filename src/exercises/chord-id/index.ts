import { defineExercise } from '../types';
import { ChordPrompt } from './ChordPrompt';
import {
  CHORD_EXERCISE_ID, chordItems, chordQuestionSpec, chordScoreSpec, chordSettingsSchema,
  generateChord, gradeChord,
  type ChordExercise, type ChordResponse, type ChordSettings,
} from './chords';

/** Name the quality of a chord on any root; progressions ask what a chord does, this asks what it is. */
export const chordIdentification = defineExercise<
  ChordSettings, ChordExercise, ChordResponse
>({
  id: CHORD_EXERCISE_ID,
  name: 'Chord identification',
  description: 'Hear or read a chord and name its quality.',
  presentations: ['listen', 'read'],
  // Exact: an item is a projection of a setting. See ExerciseSpec.prefer.
  aims: 'exact',
  settings: chordSettingsSchema,
  generate: generateChord,
  items: chordItems,
  grade: gradeChord,
  Prompt: ChordPrompt,
  questionScore: chordQuestionSpec,
  staves: 'answer-in-prompt',
  answerScore: chordScoreSpec,
});

export { CHORD_EXERCISE_ID };
