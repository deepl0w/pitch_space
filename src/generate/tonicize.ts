import type { Key } from '../theory/key';
import type { Pitch } from '../theory/pitch';
import { spellChord } from '../theory/chord';
import { type Degree, numeral, realizeNumeral } from '../theory/roman';

// Shared so two exercises cannot disagree about how a key is established.

/**
 * I–IV–V–I rather than a scale: a cadence puts the tonic where the ear cannot
 * miss it. In minor the dominant is major, since the leading tone is most of
 * what tells the mode.
 */
export function establishingCadence(key: Key, octave = 4): Pitch[][] {
  const tonic = { ...key.tonic, octave };
  const quality = key.mode === 'major'
    ? ['maj', 'maj', 'maj', 'maj']
    : ['min', 'min', 'maj', 'min'];
  const degrees: Degree[] = [1, 4, 5, 1];
  return degrees.map((degree, i) =>
    spellChord(realizeNumeral({ ...key, tonic }, numeral(degree, quality[i]))));
}
