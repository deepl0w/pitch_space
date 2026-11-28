import { describe, expect, it } from 'vitest';
import { TONICS, signatureKey, tonicOptions } from './options';
import { SCALE_TYPES, spellScale } from '../../theory/scale';
import { keyScaleType } from '../../theory/key';
import { pitchName } from '../../theory/pitch';

// A signature is drawn only when it is the signature of the notes on the
// stave; `undefined` is a real answer, since most scales have none.

const scaleIds = SCALE_TYPES.map((s) => s.id);

describe('the tonics a scale can be built on', () => {
  it('lists each spelling once', () => {
    const names = TONICS.map((t) => pitchName(t, false));
    expect(names).toHaveLength(new Set(names).size);
  });

  it('is shorter than the key list it replaced, which is the point', () => {
    // Thirty keys listed twelve tonics twice, and each pair drew the same notes.
    expect(TONICS.length).toBeLessThan(30);
    expect(TONICS.length).toBeGreaterThan(11);
  });
});

describe('the signature a scale is written in', () => {
  it('is only ever the one the notes are actually in', () => {
    // Where a key is offered, the scale must be that key's own scale, note for
    // note and spelling included.
    for (const tonic of TONICS) {
      for (const id of scaleIds) {
        const key = signatureKey(tonic, id);
        if (key === undefined) continue;

        const type = SCALE_TYPES.find((s) => s.id === id)!;
        const shown = spellScale({ ...tonic, octave: 4 }, type).map((p) => pitchName(p, false));
        const implied = spellScale({ ...key.tonic, octave: 4 }, keyScaleType(key))
          .map((p) => pitchName(p, false));

        expect(shown).toEqual(implied);
      }
    }
  });

  it('is offered for the two scales that have one, and withheld for the rest', () => {
    // C has a key in both modes, so this measures the scale, not the tonic.
    const c = TONICS.find((t) => pitchName(t, false) === 'C')!;
    const withSignature = scaleIds.filter((id) => signatureKey(c, id) !== undefined);

    // Named rather than counted, so a new scale with a signature is a deliberate edit.
    expect(withSignature).toEqual(['major', 'natural_minor']);
  });

  it('withholds one where the tonic has no key in that mode', () => {
    // C♭ minor does not exist; the lookup must not fall through to another key.
    const cFlat = TONICS.find((t) => pitchName(t, false) === 'Cb');
    expect(cFlat).toBeDefined();
    expect(signatureKey(cFlat!, 'major')).toBeDefined();
    expect(signatureKey(cFlat!, 'natural_minor')).toBeUndefined();
  });
});

describe('the tonic picker labels', () => {
  it('quotes the signature this scale actually gives, not a fixed one', () => {
    // The label must move with the scale, since the signature does.
    const under = (scaleId: string) =>
      tonicOptions(scaleId).find((o) => o.value === 'Ab')!.label;

    expect(under('major')).toBe('Ab (4 flats)');
    expect(under('natural_minor')).toBe('Ab (7 flats)');
    expect(under('blues')).toBe('Ab');
  });

  it('offers one entry per tonic, whatever the scale', () => {
    for (const id of scaleIds) {
      const values = tonicOptions(id).map((o) => o.value);
      expect(values).toHaveLength(TONICS.length);
      expect(new Set(values).size).toBe(TONICS.length);
    }
  });
});
