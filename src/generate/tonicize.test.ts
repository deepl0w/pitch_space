import { describe, expect, it } from 'vitest';
import { establishingCadence } from './tonicize';
import { ALL_KEYS, keyId, keyPitchClasses } from '../theory/key';
import { midiOf, pitchClass } from '../theory/pitch';

// The cadence `degree-id` and `progression-id` both play to establish a key.
// Asserted as properties over every key rather than as a fixed progression,
// so the progression can be retuned without breaking these.
describe('the cadence that puts a key in the ear', () => {
  const cadence = (k: typeof ALL_KEYS[number]) => establishingCadence(k);

  it('starts and ends on the tonic, so the ear has somewhere to land', () => {
    for (const key of ALL_KEYS) {
      const chords = cadence(key);
      for (const [where, chord] of [['first', chords[0]], ['last', chords.at(-1)!]] as const) {
        expect(chord[0].letter, `${keyId(key)}: the ${where} chord is not spelt on the tonic`)
          .toBe(key.tonic.letter);
        expect(pitchClass(chord[0]), `${keyId(key)}: the ${where} chord is not on the tonic`)
          .toBe(pitchClass(key.tonic));
      }
    }
  });

  it('opens and closes in the mode it claims to be in', () => {
    for (const key of ALL_KEYS) {
      const want = key.mode === 'major' ? 4 : 3;
      for (const chord of [cadence(key)[0], cadence(key).at(-1)!]) {
        expect(midiOf(chord[1]) - midiOf(chord[0]),
          `${keyId(key)}: the tonic triad's third does not match the mode`).toBe(want);
      }
    }
  });

  // In minor the dominant is major: the raised leading tone is what tells the
  // listener the mode. Stated as a semitone below the tonic and, in minor, a
  // note outside the key's own scale, so a natural-minor cadence fails it.
  it('sounds the leading tone, raised out of the scale where minor needs it', () => {
    for (const key of ALL_KEYS) {
      const lead = (pitchClass(key.tonic) + 11) % 12;
      const sounded = cadence(key).flat().some((p) => pitchClass(p) === lead);
      expect(sounded, `${keyId(key)}: nothing a semitone below the tonic is sounded`).toBe(true);

      const diatonic = keyPitchClasses(key).has(lead);
      expect(diatonic, `${keyId(key)}: the leading tone is ${key.mode === 'minor'
        ? 'already in the scale, so nothing was raised'
        : 'not in the scale, which a major key cannot be'}`)
        .toBe(key.mode === 'major');
    }
  });

  // G# minor's leading tone is F##, not G. An enharmonic substitution would
  // pass every pitch-class check above and still misspell the stave.
  it('spells the leading tone as the key’s own seventh degree', () => {
    for (const key of ALL_KEYS) {
      const lead = (pitchClass(key.tonic) + 11) % 12;
      const letters = new Set(cadence(key).flat()
        .filter((p) => pitchClass(p) === lead).map((p) => p.letter));
      expect([...letters], `${keyId(key)}: the leading tone is not spelt on the seventh degree`)
        .toEqual([(key.tonic.letter + 6) % 7]);
    }
  });

  it('moves by an octave when it is asked to', () => {
    for (const key of ALL_KEYS) {
      const low = establishingCadence(key, 3).flat().map(midiOf);
      const high = establishingCadence(key, 4).flat().map(midiOf);
      expect(high, `${keyId(key)}: an octave up is not an octave up`)
        .toEqual(low.map((m) => m + 12));
    }
  });
});
