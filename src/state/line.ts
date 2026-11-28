import type { ItemId, Presentation } from '../exercises/types';

/**
 * A progression line: the thing progress belongs to. Identified by the
 * askable set rather than the settings that produced it, since a setting
 * matters only if it changes `items(settings)` (ADR 0039).
 */
export interface ProgressLine {
  /** Which exercise. Two exercises may legitimately share an item id. */
  readonly exercise: string;
  /** Everything these settings can ask, as `items(settings)` returned it; order is irrelevant. */
  readonly askable: readonly ItemId[];
  /** Reading a third and hearing one are two skills (ADR 0010). */
  readonly presentation: Presentation;
}

/** Separates the three parts; not legal inside an item id or a presentation. */
const PART = '|';
/** Separates items within the set, for the same reason. */
const ITEM = ',';

/**
 * A line's stored identity, stable across releases. A readable sorted join
 * rather than a hash; sorting here makes it canonical whatever the input order.
 */
export function lineKey(line: ProgressLine): string {
  const items = [...line.askable].sort();
  return `${line.exercise}${PART}${line.presentation}${PART}${items.join(ITEM)}`;
}

/** Whether two lines are the same line, by the one definition storage uses. */
export function sameLine(a: ProgressLine, b: ProgressLine): boolean {
  return lineKey(a) === lineKey(b);
}

/**
 * The line a round belongs to, before any attempt exists. Must match
 * `lineOf(attempt)`, or the readout looks up a key the fold never wrote.
 */
export function lineOfRound(
  exercise: string,
  round: { readonly askable: readonly ItemId[]; readonly exercise: { readonly presentation: Presentation } },
): ProgressLine {
  return { exercise, askable: round.askable, presentation: round.exercise.presentation };
}
