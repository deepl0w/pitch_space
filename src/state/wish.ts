import type { ItemId } from '../exercises/types';
import type { ProgressLine } from './line';
import type { ItemTally, TallyKey } from './progressStore';
import { schedule } from './schedule';

/**
 * The item the next question should aim at, or nothing when nothing is due.
 *
 * Follows the schedule's order, but skips the item just asked while anything
 * else is due, so a miss is not drilled back-to-back.
 */
export function nextWish(
  line: ProgressLine,
  tallies: ReadonlyMap<TallyKey, ItemTally>,
  now: number,
  previous?: ItemId,
): ItemId | undefined {
  const due = schedule(line, tallies, now).filter((row) => row.due).map((row) => row.item);
  return due.find((item) => item !== previous) ?? due[0];
}
