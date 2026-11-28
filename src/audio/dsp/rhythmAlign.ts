/**
 * What the player played, set against what the exercise asked for: which
 * attack answers which written note, which notes were missed, and which
 * attacks were extra. Pure arithmetic over arrays (ADR 0001).
 *
 * Sequence alignment (Needleman–Wunsch) rather than nearest neighbour,
 * because nearest neighbour lets one attack answer two notes and so hides
 * exactly the missing notes the exercise exists to catch. See ADR 0009.
 */

/**
 * Half-width of the window a played attack may land in, as a fraction of the
 * beat: half the distance to the neighbouring eighth. Sized for eighths, so
 * it is loose for fast sixteenths.
 */
const TOLERANCE_BEATS = 0.25;

/** …but never wider than this, however slow the music. */
const TOLERANCE_CEILING_SECONDS = 0.1;

/**
 * What an unmatched note costs, on a scale where a perfect match costs 0 and
 * one at the window's edge costs 1. Any value in the open interval (0.5, 1)
 * reports a lone wild attack as that note played badly, but re-aligns as
 * soon as two notes in a row would need that. See ADR 0009.
 */
const GAP_COST = 0.75;

export interface RhythmAlignOptions {
  /** Seconds per beat at the exercise's tempo; required because it sets the window. */
  beatSeconds: number;
  /** Overrides the window the tempo would give. Seconds, half-width. */
  toleranceSeconds?: number;
}

export interface MatchedOnset {
  /** Index into the expected grid. */
  expectedIndex: number;
  /** Index into the played attacks. */
  playedIndex: number;
  expectedSeconds: number;
  playedSeconds: number;
  /** Played minus expected, so positive is late and negative is early. */
  errorSeconds: number;
  /** 1 dead on the beat, falling smoothly to 0 at the window's edge. */
  score: number;
}

export interface RhythmAlignment {
  matched: MatchedOnset[];
  /** Indices into `expected` that no attack answered: notes not played. */
  missed: number[];
  /** Indices into `played` that answered no written note: notes not written. */
  extra: number[];
  /** The window actually used, whether derived or passed in. */
  toleranceSeconds: number;
  /** Mean signed error over matched notes, separating lag from scatter; 0 when none matched. */
  meanErrorSeconds: number;
}

/**
 * The window for a tempo: a quarter of a beat, never more than 100 ms,
 * because timing perception does not loosen when the music is slow.
 */
export function toleranceFor(beatSeconds: number): number {
  if (!Number.isFinite(beatSeconds) || beatSeconds <= 0) {
    throw new Error(`Beat must be a positive number of seconds, got ${beatSeconds}`);
  }
  return Math.min(TOLERANCE_CEILING_SECONDS, TOLERANCE_BEATS * beatSeconds);
}

/** 1 dead on, 0 at the edge of the window and beyond it. */
function scoreFor(errorSeconds: number, toleranceSeconds: number): number {
  return Math.max(0, 1 - Math.abs(errorSeconds) / toleranceSeconds);
}

function assertAscending(times: readonly number[], what: string): void {
  for (let i = 0; i < times.length; i++) {
    if (!Number.isFinite(times[i])) {
      throw new Error(`${what}[${i}] is not a time: ${times[i]}`);
    }
    if (i > 0 && times[i] < times[i - 1]) {
      throw new Error(`${what} must be in ascending order, but [${i}] is ${times[i]} after ${times[i - 1]}`);
    }
  }
}

/** Which of the three predecessors a cell took, kept for the traceback. */
const STEP_MATCH = 0;
const STEP_MISSED = 1;
const STEP_EXTRA = 2;

/**
 * The cheapest one-to-one, order-preserving correspondence between a written
 * grid and played attacks. Both in ascending seconds; either may be empty.
 */
export function alignRhythm(
  expected: readonly number[],
  played: readonly number[],
  options: RhythmAlignOptions,
): RhythmAlignment {
  assertAscending(expected, 'expected');
  assertAscending(played, 'played');
  const toleranceSeconds = options.toleranceSeconds ?? toleranceFor(options.beatSeconds);
  if (!Number.isFinite(toleranceSeconds) || toleranceSeconds <= 0) {
    throw new Error(`Tolerance must be a positive number of seconds, got ${toleranceSeconds}`);
  }

  const n = expected.length;
  const m = played.length;
  const width = m + 1;
  // 0 dead on, capped at 1 past the window's edge.
  const pairCost = (i: number, j: number) =>
    Math.min(1, Math.abs(played[j] - expected[i]) / toleranceSeconds);

  const cost = new Float64Array((n + 1) * width);
  const from = new Uint8Array((n + 1) * width);
  for (let i = 1; i <= n; i++) {
    cost[i * width] = i * GAP_COST;
    from[i * width] = STEP_MISSED;
  }
  for (let j = 1; j <= m; j++) {
    cost[j] = j * GAP_COST;
    from[j] = STEP_EXTRA;
  }
  for (let i = 1; i <= n; i++) {
    for (let j = 1; j <= m; j++) {
      const match = cost[(i - 1) * width + (j - 1)] + pairCost(i - 1, j - 1);
      const missed = cost[(i - 1) * width + j] + GAP_COST;
      const extra = cost[i * width + (j - 1)] + GAP_COST;
      // Ties resolve match, missed, extra, so the result is deterministic.
      let best = match;
      let step = STEP_MATCH;
      if (missed < best) { best = missed; step = STEP_MISSED; }
      if (extra < best) { best = extra; step = STEP_EXTRA; }
      cost[i * width + j] = best;
      from[i * width + j] = step;
    }
  }

  const matched: MatchedOnset[] = [];
  const missed: number[] = [];
  const extra: number[] = [];
  let i = n;
  let j = m;
  while (i > 0 || j > 0) {
    const step = i === 0 ? STEP_EXTRA : j === 0 ? STEP_MISSED : from[i * width + j];
    if (step === STEP_MATCH) {
      i--; j--;
      const errorSeconds = played[j] - expected[i];
      matched.push({
        expectedIndex: i,
        playedIndex: j,
        expectedSeconds: expected[i],
        playedSeconds: played[j],
        errorSeconds,
        score: scoreFor(errorSeconds, toleranceSeconds),
      });
    } else if (step === STEP_MISSED) {
      missed.push(--i);
    } else {
      extra.push(--j);
    }
  }
  matched.reverse();
  missed.reverse();
  extra.reverse();

  let errorTotal = 0;
  for (const match of matched) errorTotal += match.errorSeconds;

  return {
    matched,
    missed,
    extra,
    toleranceSeconds,
    meanErrorSeconds: matched.length === 0 ? 0 : errorTotal / matched.length,
  };
}
