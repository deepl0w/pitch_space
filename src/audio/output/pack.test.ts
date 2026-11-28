import { describe, expect, it } from 'vitest';
import {
  COMPASS, FURTHEST_SHIFT, LICENCES, PACK_MAGIC, type PackManifest,
  checkManifest, licenceAllowed, nearestRecorded, parsePack, playbackRate,
  uncovered, withinReach,
} from './pack';

// The refusals in `docs/instrument-pack-format.md`, each of which fails
// quietly if missing: no `source` leaves a licence obligation unmet, a
// licence outside the allowlist claims the MIT app, and an unmeasured `trim`
// defaulted to 1 plays at whatever level the recordings sit at. Loudness
// itself is not checkable here.

/** A manifest that passes, so each case below can break exactly one thing. */
function manifest(over: Partial<PackManifest> = {}): PackManifest {
  return {
    id: 'piano',
    name: 'Upright Piano',
    source: 'https://github.com/sgossner/VCSL',
    licence: 'CC0-1.0',
    attribution: 'Versilian Community Sample Library',
    bytes: 1024,
    file: 'piano-9f3c2a7e.pack',
    notes: [
      { midi: 57, offset: 0, bytes: 512 },
      { midi: 60, offset: 512, bytes: 512 },
    ],
    trim: 0.62,
    ...over,
  };
}

describe('a pack is refused rather than played wrong', () => {
  it('accepts the one that is complete, or every case below is about nothing', () => {
    expect(() => checkManifest(manifest())).not.toThrow();
  });

  it('refuses a pack that credits nobody', () => {
    expect(() => checkManifest(manifest({ source: '' }))).toThrow(/names no source/);
  });

  it('refuses a licence that reaches past the audio file', () => {
    // Share-alike would make a claim on the MIT app around the recordings.
    for (const licence of ['CC-BY-SA-4.0', 'GPL-3.0-only', 'CC-BY-NC-4.0', 'Public domain']) {
      expect(() => checkManifest(manifest({ licence })), licence)
        .toThrow(/is not allowed/);
    }
    // Every allowlisted identifier is accepted.
    for (const licence of LICENCES) {
      expect(() => checkManifest(manifest({ licence })), licence).not.toThrow();
    }
  });

  /** An unmeasured trim must not become 1; a plausible value hides the gap. */
  it('refuses a trim that was never measured, in every shape an absent one takes', () => {
    for (const trim of [undefined, null, 0, -0.5, Number.NaN, '0.62']) {
      expect(() => checkManifest(manifest({ trim: trim as number })), String(trim))
        .toThrow(/no measured trim/);
    }
  });

  it('refuses a pack that records nothing, which no note table can index', () => {
    expect(() => checkManifest(manifest({ notes: [] }))).toThrow(/records no notes/);
  });

  // Only an ordering, never a figure: relative loudness is a listening
  // question. A trim must be positive and finite.
  it('says only that a trim is a real level, not what level it is', () => {
    for (const trim of [0.01, 0.62, 2.52, 100]) {
      expect(() => checkManifest(manifest({ trim }))).not.toThrow();
    }
  });
});

describe('reading a pack', () => {
  /** The container, built here the way the builder writes it. */
  function packed(json: string, audio: readonly number[]): Uint8Array {
    const head = new TextEncoder().encode(PACK_MAGIC);
    const body = new TextEncoder().encode(json);
    const out = new Uint8Array(head.length + 4 + body.length + audio.length);
    out.set(head, 0);
    new DataView(out.buffer).setUint32(head.length, body.length, false);
    out.set(body, head.length + 4);
    out.set(audio, head.length + 4 + body.length);
    return out;
  }

  it('returns the manifest and the audio that followed it', () => {
    const bytes = packed(JSON.stringify(manifest()), [1, 2, 3, 4]);
    const { manifest: read, audio } = parsePack(bytes);
    expect(read.id).toBe('piano');
    expect(read.trim).toBe(0.62);
    expect([...audio]).toEqual([1, 2, 3, 4]);
  });

  // A growing manifest must not take the audio's first bytes. Varying the
  // manifest size avoids just checking the test and parser share arithmetic.
  it('splits them by the length it was given, whatever that length is', () => {
    for (const padding of ['', 'x'.repeat(7), 'y'.repeat(1000)]) {
      const bytes = packed(JSON.stringify(manifest({ name: padding })), [9, 8, 7]);
      expect([...parsePack(bytes).audio], `name of ${padding.length}`).toEqual([9, 8, 7]);
    }
  });

  it('refuses a file that is not a pack rather than reading rubbish as one', () => {
    const notAPack = new TextEncoder().encode('PK\u0003\u0004 a zip, say');
    expect(() => parsePack(notAPack)).toThrow(/not an instrument pack/);
  });

  /** An older reader must refuse a later format version rather than misparse it. */
  it('refuses a later format version, which is what the version byte is for', () => {
    const next = `${PACK_MAGIC.slice(0, -1)}\u0002`;
    const bytes = new TextEncoder().encode(next);
    expect(() => parsePack(bytes)).toThrow(/not an instrument pack/);
  });
});

describe('choosing the recording to play', () => {
  const notes = [57, 60, 63, 66].map((midi) => ({ midi, offset: 0, bytes: 1 }));

  it('takes the nearest recorded semitone', () => {
    expect(nearestRecorded(notes, 60).midi).toBe(60);
    expect(nearestRecorded(notes, 61).midi).toBe(60);
    expect(nearestRecorded(notes, 62).midi).toBe(63);
  });

  // A tie goes down: shifting up thins the sample, and slightly dark is less
  // noticeable than slightly thin. The opposite is one `<=` away.
  it('resolves a tie downwards', () => {
    // A three-semitone table has no ties; a tie needs an even gap.
    const even = [60, 62, 64].map((midi) => ({ midi, offset: 0, bytes: 1 }));
    expect(nearestRecorded(even, 61).midi, 'exactly between 60 and 62').toBe(60);
    expect(nearestRecorded(even, 63).midi, 'exactly between 62 and 64').toBe(62);
    // Near misses still go to the nearer one, so this is about ties, not bias.
    expect(nearestRecorded(even, 60.6).midi).toBe(60);
    expect(nearestRecorded(even, 63.4).midi).toBe(64);
  });

  it('refuses to play a pack with nothing in it', () => {
    expect(() => nearestRecorded([], 60)).toThrow(/no notes/);
  });

  // The search and the rate agree on the same pair, which a wrong nearest
  // note would break silently. `resampling.test.ts` covers the arithmetic.
  it('plays the recording it chose at the rate for the note it was asked for', () => {
    for (let midi = COMPASS.lowest; midi <= COMPASS.highest; midi += 1) {
      const chosen = nearestRecorded(notes, midi);
      const rate = playbackRate(midi, chosen.midi);
      expect(Math.log2(rate) * 12 + chosen.midi, `wanting ${midi}`).toBeCloseTo(midi, 9);
    }
  });
});

describe('what a pack fails to reach', () => {
  const table = (from: number, to: number) => {
    const notes = [];
    for (let midi = from; midi <= to; midi += 3) notes.push({ midi, offset: 0, bytes: 1 });
    return notes;
  };

  it('names both ends separately, because a pack can be short at one', () => {
    const asked = [40, 50, 60, 70, 80];
    expect(uncovered(table(48, 72), asked)).toEqual({ below: [40], above: [80] });
    expect(uncovered(table(21, 108), asked)).toEqual({ below: [], above: [] });
  });

  it('reports each missing note once, in order', () => {
    const asked = [30, 30, 29, 100, 100];
    expect(uncovered(table(48, 72), asked)).toEqual({ below: [29, 30], above: [100] });
  });
});

describe('the licence allowlist', () => {
  it('is identifiers rather than prose, so this is a comparison', () => {
    // SPDX ids have no spaces; "Public domain" describes rather than identifies.
    for (const spdx of LICENCES) expect(spdx).toMatch(/^[\w.-]+$/);
    expect(licenceAllowed('Public domain')).toBe(false);
  });
});

// The `FURTHEST_SHIFT` boundary: an octave reaches, a semitone more does
// not, in both directions. The constant's value is a listening judgement
// and not asserted.
describe('how far a pack will reach for a note', () => {
  const notes = [60, 64, 67].map((midi) => ({ midi, offset: 0, bytes: 1 }));

  it('reaches exactly as far as the constant says, and no further', () => {
    expect(withinReach(notes, 60 - FURTHEST_SHIFT), 'an octave below the lowest').toBe(true);
    expect(withinReach(notes, 60 - FURTHEST_SHIFT - 1), 'one semitone beyond it').toBe(false);
    expect(withinReach(notes, 67 + FURTHEST_SHIFT), 'an octave above the highest').toBe(true);
    expect(withinReach(notes, 67 + FURTHEST_SHIFT + 1), 'one semitone beyond it').toBe(false);
  });

  it('measures from the nearest recording, not from the ends of the table', () => {
    // A hole in the middle is reached from the closer side, which a table-ends
    // reading would get wrong.
    const gapped = [40, 80].map((midi) => ({ midi, offset: 0, bytes: 1 }));
    expect(withinReach(gapped, 52), '12 above 40').toBe(true);
    expect(withinReach(gapped, 68), '12 below 80').toBe(true);
    expect(withinReach(gapped, 60), '20 from either').toBe(false);
  });

  it('refuses a pack with nothing in it rather than reaching infinitely', () => {
    expect(() => withinReach([], 60)).toThrow(/no notes/);
  });
});
