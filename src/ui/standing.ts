/** How far a line has come, as a colour and a word for the home screen's cards. */

/**
 * The hue at which a line reads as strong. Deliberately short of pure green,
 * so no colour means "finished": a line's standing is not a completion.
 * Always paired with a word, since colour alone cannot carry meaning
 * (WCAG 1.4.1).
 */
export const GREENEST = 108;

/** Red at nothing, through to {@link GREENEST}. */
export function standingHue(fraction: number): number {
  return Math.max(0, Math.min(1, fraction)) * GREENEST;
}

/**
 * The bands, lowest first, as `[upTo, word]`. None of them means "done".
 */
const BANDS: readonly (readonly [number, string])[] = [
  [0.2, 'shaky'],
  [0.5, 'coming along'],
  [0.8, 'steady'],
  [Infinity, 'strong'],
];

export function standingWord(fraction: number): string {
  return BANDS.find(([upTo]) => fraction < upTo)?.[1] ?? 'strong';
}
