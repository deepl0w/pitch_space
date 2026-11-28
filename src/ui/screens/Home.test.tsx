import { describe, expect, it } from 'vitest';
import { GREENEST, standingHue, standingWord } from '../standing';

// A card's standing reads as a colour from red to green with no completion:
// the scale runs the right way and never reaches an end.
describe('how a line reads on its card', () => {
  it('runs from red at nothing towards green', () => {
    expect(standingHue(0), 'a line at nothing was not red').toBe(0);
    const hues = [0, 0.1, 0.25, 0.5, 0.75, 0.9, 1].map(standingHue);
    for (const [i, hue] of hues.slice(1).entries()) {
      expect(hue, `hue fell between ${i} and ${i + 1}`).toBeGreaterThan(hues[i]);
    }
  });

  // Pure green reads as finished, so the best a line shows stays visibly short of it.
  it('never arrives, however well a line has gone', () => {
    const PURE_GREEN = 120;
    expect(standingHue(1), 'the best a line can do is pure green').toBeLessThan(PURE_GREEN);
    expect(GREENEST).toBeLessThan(PURE_GREEN);
    // `completion` is a ratio that a later change could push over 1.
    expect(standingHue(5)).toBeLessThan(PURE_GREEN);
  });

  it('says how it is going in words as well, for a reader who sees no colour', () => {
    // WCAG 1.4.1: colour may not be the only channel.
    const words = new Set([0, 0.3, 0.6, 0.95].map(standingWord));
    expect(words.size, 'two readings share a word').toBe(4);
  });

  // Reordered bands would pass every case above while the word contradicted
  // the colour, which is worse than no word for a reader who cannot see it.
  it('never lets the word and the colour disagree about direction', () => {
    const order: string[] = [];
    let previousHue = -1;
    for (let step = 0; step <= 100; step += 1) {
      const fraction = step / 100;
      const word = standingWord(fraction);
      const hue = standingHue(fraction);

      expect(hue, `hue fell at ${fraction}`).toBeGreaterThanOrEqual(previousHue);
      previousHue = hue;

      if (order[order.length - 1] !== word) order.push(word);
    }

    expect(order.length, 'a word was returned to after the scale moved on')
      .toBe(new Set(order).size);
    expect(order.length, 'the whole scale reads as one word').toBeGreaterThan(1);

    // No structural check can tell a reversed order from the right one, so the
    // words are pinned; renaming a band means editing this line.
    expect(order, 'the words do not climb the way they mean')
      .toEqual(['shaky', 'coming along', 'steady', 'strong']);
  });

  // The word must agree with `standingHue`'s clamp at both ends.
  it('reads a fraction off either end as that end', () => {
    expect(standingHue(-1), 'below the scale was not red').toBe(0);
    expect(standingWord(-1), 'below the scale was not the lowest word')
      .toBe(standingWord(0));
    expect(standingWord(5), 'above the scale was not the highest word')
      .toBe(standingWord(1));
  });

  it('says nothing that means finished', () => {
    const forbidden = /done|complete|finished|mastered|100/i;
    for (const fraction of [0, 0.2, 0.5, 0.8, 1]) {
      expect(standingWord(fraction), `band at ${fraction}`).not.toMatch(forbidden);
    }
  });
});
