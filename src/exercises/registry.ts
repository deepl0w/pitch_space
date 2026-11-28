import { intervalIdentification } from './interval-id';
import { keyIdentification } from './key-id';
import { scaleIdentification } from './scale-id';
import { chordIdentification } from './chord-id';
import { rhythmIdentification } from './rhythm-id';
import { degreeIdentification } from './degree-id';
import { progressionIdentification } from './progression-id';
import type { AnyExerciseDefinition } from './types';

/**
 * Every exercise type the app has, listed once and grouped into families.
 * Adding a type is one import and one entry here.
 *
 * A family is one kind of practice; a type is one way of asking it, with its
 * own settings, answers and grading. Each type keeps its own id, which the
 * attempt log is keyed by, so regrouping costs no history.
 */
export interface ExerciseFamily {
  /** The route, and a compatibility commitment once a link exists. */
  id: string;
  /** The card title and the screen heading. */
  name: string;
  members: readonly AnyExerciseDefinition[];
}

/**
 * Listed explicitly rather than globbed, so the menu order and the shipped
 * set do not depend on the filesystem.
 */
export const EXERCISE_FAMILIES: readonly ExerciseFamily[] = [
  {
    id: 'note-id',
    name: 'Note identification',
    members: [intervalIdentification, degreeIdentification],
  },
  {
    id: 'progression-id',
    name: progressionIdentification.name,
    members: [progressionIdentification],
  },
  {
    id: 'key-id',
    name: keyIdentification.name,
    members: [keyIdentification],
  },
  {
    id: 'chord-id',
    name: chordIdentification.name,
    members: [chordIdentification],
  },
  {
    id: 'scale-id',
    name: scaleIdentification.name,
    members: [scaleIdentification],
  },
  {
    id: 'rhythm',
    name: rhythmIdentification.name,
    members: [rhythmIdentification],
  },
];

/** Every type, flattened, for the callers that genuinely want all of them. */
export const EXERCISE_TYPES: readonly AnyExerciseDefinition[] =
  EXERCISE_FAMILIES.flatMap((family) => family.members);

export function findExerciseType(id: string): AnyExerciseDefinition | undefined {
  return EXERCISE_TYPES.find((type) => type.id === id);
}

/**
 * The family a route names, by its own id or a member's. Member ids were
 * routes before families existed, so old links still work.
 */
export function findFamily(route: string): ExerciseFamily | undefined {
  return EXERCISE_FAMILIES.find(
    (family) => family.id === route || family.members.some((m) => m.id === route),
  );
}

/**
 * The type to open on within a family. Falls back to the first member for an
 * unknown or foreign id.
 */
export function memberOr(family: ExerciseFamily, id: string | null): AnyExerciseDefinition {
  return family.members.find((m) => m.id === id) ?? family.members[0];
}

/** The type to open on, falling back when the stored id no longer exists. */
export function exerciseTypeOr(id: string | null, fallback = EXERCISE_TYPES[0]): AnyExerciseDefinition {
  return (id === null ? undefined : findExerciseType(id)) ?? fallback;
}
