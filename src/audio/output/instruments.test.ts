import { describe, expect, it } from 'vitest';
import {
  DEFAULT_INSTRUMENT_ID, INSTRUMENTS, instrument, isInstrumentId,
} from './instruments';

// The catalogue, asserted as a catalogue rather than a sound: entries are
// playable, ids are stable and distinct, and the voices differ.
describe('the instrument catalogue', () => {
  it('has a default that is in it', () => {
    expect(() => instrument(DEFAULT_INSTRUMENT_ID)).not.toThrow();
  });

  it('gives every instrument a distinct id', () => {
    // Ids are stored on a user's device, so a duplicate makes a voice
    // unreachable.
    const ids = INSTRUMENTS.map((i) => i.id);
    expect(new Set(ids).size, 'nothing to compare, so nothing below is asserted')
      .toBe(ids.length);
    expect(ids.length).toBeGreaterThan(1);
  });

  it('refuses an id it does not have, rather than falling back', () => {
    // Repair belongs at the storage boundary; a silent piano would hide a bug.
    expect(() => instrument('tuba')).toThrow(/tuba/);
    expect(isInstrumentId('tuba')).toBe(false);
    expect(isInstrumentId(DEFAULT_INSTRUMENT_ID)).toBe(true);
  });

  it('can actually be played: every envelope is orderable and audible', () => {
    for (const i of INSTRUMENTS) {
      expect(i.partials.length, `${i.id} has no partials`).toBeGreaterThan(0);
      expect(i.partials[0], `${i.id} has no fundamental`).toBeGreaterThan(0);
      // A zero-length attack cannot ramp; a negative one schedules into the past.
      expect(i.attack, `${i.id} attacks instantly`).toBeGreaterThan(0);
      expect(i.decay, `${i.id} has no decay`).toBeGreaterThan(0);
      expect(i.release, `${i.id} has no release`).toBeGreaterThan(0);
      // Strictly above zero: an exponential ramp cannot reach zero.
      expect(i.decayTo, `${i.id} decays outside 0..1`).toBeGreaterThan(0);
      expect(i.decayTo).toBeLessThanOrEqual(1);
      // A trim of zero is silent, which no other case would notice.
      expect(i.trim, `${i.id} is silent`).toBeGreaterThan(0);
      expect(i.inharmonicity, `${i.id} is sharp in the wrong direction`)
        .toBeGreaterThanOrEqual(0);
    }
  });

  it('offers voices that differ from each other', () => {
    // Otherwise identical voices would pass every case above.
    const shapes = INSTRUMENTS.map(
      (i) => `${i.partials.join()}|${i.attack}|${i.decay}|${i.decayTo}|${i.holds}`,
    );
    expect(new Set(shapes).size).toBe(INSTRUMENTS.length);
  });

  it('includes both a struck voice and a held one', () => {
    // Without both families the `holds` flag carries no weight.
    expect(INSTRUMENTS.some((i) => !i.holds), 'nothing is struck').toBe(true);
    expect(INSTRUMENTS.some((i) => i.holds), 'nothing is held').toBe(true);
  });

  it('trims a held voice below a struck one, because it delivers more', () => {
    // A held voice stays at level while a struck one falls, so it needs the
    // deeper trim. Asserted as an ordering, since the figures are measurements
    // of this synthesis.
    const loudest = (held: boolean) => Math.max(
      ...INSTRUMENTS.filter((i) => i.holds === held).map((i) => i.trim),
    );
    expect(loudest(true), 'a held voice is trimmed no further than a struck one')
      .toBeLessThan(loudest(false));
  });
});
