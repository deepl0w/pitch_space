import type { ScoreLayout } from '../render/toVexflow';

// Its own module so the pure arithmetic can be tested without a browser.

/**
 * Where the cursor sits at a given moment, in the score's own pixels.
 *
 * `times` and `layout.notes` are parallel arrays (one note per event), so this
 * interpolates rather than searches.
 */
export function cursorAt(
  seconds: number, times: readonly number[], layout: ScoreLayout,
): number | null {
  const xs = layout.notes;
  if (xs.length === 0 || times.length === 0) return null;
  // Strictly before: the line belongs on the first note the instant it sounds.
  if (seconds < times[0]) return layout.stave.notesStartX;
  for (let i = 1; i < Math.min(times.length, xs.length); i += 1) {
    if (seconds < times[i]) {
      // The span cannot be zero: reaching `i` means seconds >= times[i - 1],
      // and this branch means seconds < times[i].
      const through = (seconds - times[i - 1]) / (times[i] - times[i - 1]);
      return xs[i - 1].x + (xs[i].x - xs[i - 1].x) * through;
    }
  }
  return xs[xs.length - 1].x;
}
