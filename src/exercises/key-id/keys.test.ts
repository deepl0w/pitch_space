import { describe, expect, it } from 'vitest';
import {
  ACCIDENTAL_CHOICES, KEY_DEFAULTS, MAX_ACCIDENTALS, generateKey, gradeKey, keyItems,
  type KeySettings,
} from './keys';
import { keyIdentification } from './index';
import { ALL_KEYS, type Mode, findKey, keyId, keyName } from '../../theory/key';

/**
 * Key identification is reading only (ADR 0028): naming a key from a cadence
 * with no reference pitch needs absolute pitch. Six flats and six sharps are
 * different signatures, and telling them apart is the skill.
 */

/** Every limit the circle has. */
const LIMITS = ACCIDENTAL_CHOICES;
const MODES: Mode[] = ['major', 'minor'];

const read = (over: Partial<KeySettings> = {}): KeySettings =>
  ({ ...KEY_DEFAULTS, presentation: 'read', maxAccidentals: MAX_ACCIDENTALS, ...over });

describe('the mode this exercise does not have', () => {
  // Guards against the ear mode returning by accident. Bringing it back would
  // need a reference pitch first, which makes it a different exercise.
  it('declares reading and nothing else', () => {
    expect(keyIdentification.presentations).toEqual(['read']);
  });

  it('cannot be put into one by a stored setting either', () => {
    // Settings saved by a release that had the ear mode may still be on a device.
    expect(keyIdentification.settings.coerce({ presentation: 'listen' }).presentation)
      .toBe('read');
  });

  it('never generates a question with nothing on the staff', () => {
    // Asserted over the whole settings space rather than the default, because a
    // question about an undrawn signature hid there.
    for (const mode of MODES) {
      for (const maxAccidentals of LIMITS) {
        const settings = read({ modes: [mode], maxAccidentals });
        for (let seed = 0; seed < 40; seed += 1) {
          const exercise = generateKey({ seed, settings });
          expect(
            keyIdentification.questionScore?.(exercise),
            `${mode} ${maxAccidentals} seed ${seed}`,
          ).not.toBeNull();
        }
      }
    }
  });

  it('counts both the key and its signature as askable, in every limit', () => {
    // Both are credited by `gradeKey`, so both belong in the schedule's denominator.
    for (const maxAccidentals of LIMITS) {
      const items = keyItems(read({ maxAccidentals, modes: MODES }));
      expect(items.some((i) => i.startsWith('key:')), `${maxAccidentals}`).toBe(true);
      expect(items.some((i) => i.startsWith('signature:')), `${maxAccidentals}`).toBe(true);
    }
  });
});

describe('a question asked by eye', () => {
  it('still records the signature, which is what it showed', () => {
    const ex = generateKey({ seed: 11, settings: read() });
    const result = gradeKey(ex, { keyId: ex.keyId });
    const key = ALL_KEYS.find((k) => keyId(k) === ex.keyId)!;
    expect(result.outcomes.map((o) => o.item))
      .toEqual([`key:${ex.keyId}`, `signature:${key.accidentals}`]);
  });

  it('still tells the reader what the signature was', () => {
    const ex = generateKey({ seed: 11, settings: read() });
    expect(gradeKey(ex, { keyId: ex.keyId }).feedback).toMatch(/sharp|flat/);
    expect(gradeKey(ex, { keyId: ex.keyId }).feedback).toContain(keyName(findKey(ex.keyId)));
  });
});
