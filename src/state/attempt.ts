import type { ExerciseBase, ItemId, Result } from '../exercises/types';
import type { Attempt } from './schema';

/**
 * What a finished round becomes, in the shape the log stores. A pure function
 * so it can be tested against the tally and scheduler; `answeredAt` is passed
 * in rather than read from the clock.
 */
export function attemptFrom(
  round: {
    /** Also the attempt's id, so a recorded attempt is the round it came from. */
    readonly id: string;
    readonly exercise: ExerciseBase;
    /** Frozen at generation — what was actually used, not what is set now. */
    readonly settings: unknown;
    readonly startedAt: number;
    /** The item the schedule asked the generator for, if it asked. */
    readonly wished?: ItemId;
  },
  exerciseType: string,
  result: Result,
  answeredAt: number,
  /**
   * Everything the round's settings could have asked, from
   * `definition.items(settings)`; passed in so this module need not reach the
   * registry. Omitted means the attempt joins no line
   * ([0041](../../docs/adr/0041-practice-that-counts-towards-nothing.md)).
   */
  askable?: readonly ItemId[],
): Attempt {
  return {
    id: round.id,
    exerciseType,
    seed: round.exercise.seed,
    settings: round.settings,
    // From the exercise, not the live settings, which may have changed since.
    presentation: round.exercise.presentation,
    startedAt: round.startedAt,
    answeredAt,
    // Copied: the attempt outlives the round.
    items: [...round.exercise.items],
    outcomes: result.outcomes.map((o) => ({ ...o })),
    correct: result.correct,
    // Absent rather than empty: `[]` is a real (empty) line, not "no line".
    ...(askable === undefined ? {} : { askable: [...askable] }),
    // Absent when nothing was wished, for the same reason as `askable`.
    ...(round.wished === undefined ? {} : { wished: round.wished }),
  };
}
