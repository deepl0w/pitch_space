import { describe, expect, it } from 'vitest';
import {
  SCALE_DEFAULTS, allowedTypes, coerceScaleSettings, generateScale, gradeScale,
  scaleItems, scalePlayed, scaleScoreSpec, scaleVoices, type ScaleSettings,
} from './scales';
import { SCALE_TYPES, scaleType, spellScale } from '../../theory/scale';
import { midiOf, parsePitch, pitchName } from '../../theory/pitch';
import type { PlayedNote } from '../types';

/**
 * What this exercise owes beyond the registry contract: what sounds is what
 * is written, and the spelling is the scale's own.
 */

const SEEDS = Array.from({ length: 200 }, (_, i) => i * 7919 + 1);
const ALL = SCALE_TYPES.map((t) => t.id);

function settings(over: Partial<ScaleSettings> = {}): ScaleSettings {
  return { ...SCALE_DEFAULTS, ...over };
}

describe('the scale a question is built from', () => {
  it('is spelled the way the type requires, in every root it offers', () => {
    // A C blues wants G♭ and G, not F♯ and G: they are different degrees, and
    // the same staff step twice would be unreadable.
    for (const seed of SEEDS) {
      const e = generateScale({ seed, settings: settings({ types: ALL }) });
      const type = scaleType(e.typeId);
      expect(e.pitches).toEqual(spellScale(e.root, type));

      // A seven-note scale uses each letter once; pentatonics and octatonics
      // cannot, so the claim is scoped to the scales it is true of.
      if (type.steps.length === 7 && new Set(type.steps).size === 7) {
        const letters = e.pitches.map((p) => p.letter);
        expect(new Set(letters).size, `${type.name} on ${pitchName(e.root, false)} reuses a letter`)
          .toBe(7);
      }
    }
  });

  it('sounds exactly what it draws, and closes on the octave', () => {
    for (const seed of SEEDS.slice(0, 40)) {
      const e = generateScale({ seed, settings: settings({ types: ALL, direction: 'up' }) });
      const drawn = scaleScoreSpec(e).notes.flatMap((n) => n.pitches.map(midiOf));
      const heard = scaleVoices(e).map((v) => v.midi);
      expect(heard).toEqual(drawn);
      expect(drawn[drawn.length - 1] - drawn[0]).toBe(12);
    }
  });

  it('turns around without sounding the top note twice', () => {
    const e = generateScale({ seed: 7, settings: settings({ direction: 'updown' }) });
    const heard = scaleVoices(e).map((v) => v.midi);
    const up = scaleVoices({ ...e, direction: 'up' }).map((v) => v.midi);
    expect(heard).toEqual([...up, ...[...up].reverse().slice(1)]);
    expect(heard.filter((m) => m === Math.max(...heard))).toHaveLength(1);
  });

  it('plays the notes in the other order when asked to descend', () => {
    const e = generateScale({ seed: 11, settings: settings({ direction: 'down' }) });
    const down = scaleVoices(e).map((v) => v.midi);
    const up = scaleVoices({ ...e, direction: 'up' }).map((v) => v.midi);
    expect(down).toEqual([...up].reverse());
    const starts = scaleVoices(e).map((v) => v.start);
    expect([...starts].sort((a, b) => a - b)).toEqual(starts);
  });
});

describe('what the exercise asks about', () => {
  it('asks the type and never the root', () => {
    for (const seed of SEEDS.slice(0, 60)) {
      const e = generateScale({ seed, settings: settings({ types: ALL }) });
      expect(e.items).toEqual([`scale:${e.typeId}`]);
      expect(gradeScale(e, { typeId: e.typeId }).outcomes.map((o) => o.item))
        .toEqual([`scale:${e.typeId}`]);
    }
  });

  it('moves the root unless told not to', () => {
    // Asserted both ways: "it transposes" and "the switch turns it off" are
    // different claims.
    const moving = new Set(SEEDS.map(
      (seed) => pitchName(generateScale({ seed, settings: settings() }).root, false),
    ));
    expect(moving.size).toBeGreaterThan(6);

    const fixed = new Set(SEEDS.map(
      (seed) => pitchName(generateScale({ seed, settings: settings({ transpose: false }) }).root, false),
    ));
    expect([...fixed]).toEqual(['C']);
  });

  it('offers every type it might ask, and no type it will not', () => {
    for (const types of [['dorian'], ['major', 'blues', 'altered'], ALL]) {
      const s = settings({ types });
      const asked = new Set(SEEDS.map((seed) => generateScale({ seed, settings: s }).typeId));
      const offered = new Set(generateScale({ seed: 1, settings: s }).choices);
      expect([...offered].sort()).toEqual([...types].sort());
      for (const id of asked) expect(offered.has(id), `${id} asked, not offered`).toBe(true);
      expect(scaleItems(s).map(String).sort())
        .toEqual([...types].map((t) => `scale:${t}`).sort());
    }
  });

  it('keeps the catalogue order rather than the order a setting was stored in', () => {
    const backwards = settings({ types: [...ALL].reverse() });
    expect(allowedTypes(backwards).map((t) => t.id)).toEqual(ALL);
  });
});

describe('settings arriving from storage', () => {
  it('drops a type this build has never heard of and keeps the rest', () => {
    const got = coerceScaleSettings({ types: ['dorian', 'bebop-something', 'blues'] });
    expect(got.types).toEqual(['dorian', 'blues']);
  });

  it('falls back rather than leaving the generator with nothing to pick', () => {
    for (const stored of [{}, { types: [] }, { types: ['nope'] }, { types: 'dorian' }, null, 7]) {
      const got = coerceScaleSettings(stored);
      expect(got.types.length, JSON.stringify(stored)).toBeGreaterThan(0);
      expect(() => generateScale({ seed: 1, settings: got })).not.toThrow();
    }
  });

  it('refuses to be left with no scales by the panel either', () => {
    const field = SCALE_DEFAULTS.types;
    const types = SCALE_TYPES.map((t) => t.id);
    expect(field.every((id) => types.includes(id))).toBe(true);
  });
});

describe('what the answer says', () => {
  it('names the scale and the note it started on, right or wrong', () => {
    const e = generateScale({ seed: 3, settings: settings({ types: ['dorian'] }) });
    const root = pitchName(e.root, false);
    expect(gradeScale(e, { typeId: 'dorian' }).feedback).toContain('Dorian');
    expect(gradeScale(e, { typeId: 'dorian' }).feedback).toContain(root);
    const wrong = gradeScale(e, { typeId: 'major' });
    expect(wrong.correct).toBe(false);
    expect(wrong.feedback).toContain('Dorian');
  });

  it('credits the item it asked about whether the answer was right or not', () => {
    const e = generateScale({ seed: 3, settings: settings({ types: ['dorian', 'major'] }) });
    for (const typeId of ['dorian', 'major']) {
      const r = gradeScale(e, { typeId });
      expect(r.outcomes).toHaveLength(1);
      expect(r.outcomes[0].item).toBe(`scale:${e.typeId}`);
      expect(r.outcomes[0].correct).toBe(typeId === e.typeId);
    }
  });
});

describe('the staff the answer is drawn on', () => {
  it('carries no key signature, because the signature would be the answer', () => {
    const e = generateScale({ seed: 5, settings: settings({ types: ALL }) });
    expect(scaleScoreSpec(e).key).toBeUndefined();
  });

  it('draws one note per degree, plus the octave', () => {
    for (const id of SCALE_TYPES.map((t) => t.id)) {
      const e = generateScale({ seed: 2, settings: settings({ types: [id] }) });
      expect(scaleScoreSpec(e).notes, id).toHaveLength(scaleType(id).semitones.length + 1);
    }
  });

  it('starts the drawn scale on the root it says it started on', () => {
    const e = generateScale({ seed: 9, settings: settings({ types: ALL }) });
    expect(scaleScoreSpec(e).notes[0].pitches[0]).toEqual(e.root);
    expect(midiOf(e.root)).toBe(midiOf(parsePitch(pitchName(e.root, false) + e.root.octave)));
  });
});

// Reading a scale off what somebody played, by the pattern between notes.
// A `null` means unanswered, and a grade must never come back for one of
// those (ADR 0047).
describe('the scale someone played', () => {
  const RATE = 440;
  /** A sequence of semitone offsets, as frequencies a detector would report. */
  const played = (...semitones: number[]): PlayedNote[] =>
    semitones.map((semitone, i) => ({
      startSeconds: i * 0.4,
      durationSeconds: 0.35,
      frequencyHz: RATE * 2 ** (semitone / 12),
    }));

  const MAJOR = [0, 2, 4, 5, 7, 9, 11, 12];
  const ALL = SCALE_TYPES.map((t) => t.id);

  it('names the type from the pattern between the notes', () => {
    expect(scalePlayed(played(...MAJOR), ALL)).toBe('major');
  });

  it('does not care which root it was played from', () => {
    const fromAnywhere = MAJOR.map((s) => s + 7);
    expect(scalePlayed(played(...fromAnywhere), ALL)).toBe('major');
  });

  it('does not care which octave it was played in', () => {
    expect(scalePlayed(played(...MAJOR.map((s) => s - 24)), ALL)).toBe('major');
  });

  // A major scale read downwards from the top has Phrygian's semitones: a real
  // scale and the wrong answer, which grades rather than refuses.
  it('reads a descending scale as the same scale', () => {
    expect(scalePlayed(played(...[...MAJOR].reverse()), ALL)).toBe('major');
  });

  // Readings are relative to the lowest note, so the tolerance is half a
  // semitone on the interval: a quarter tone each way, not per note.
  it('is tolerant of an instrument that is not quite in tune', () => {
    const wobbly = MAJOR.map((s) => s + (s % 2 === 0 ? 0.2 : -0.2));
    expect(scalePlayed(played(...wobbly), ALL)).toBe('major');
  });

  // Past that limit it refuses rather than naming a neighbour; nothing
  // guarantees a mangled pattern matches no real type.
  it('refuses a pattern tuning has mangled, rather than naming its neighbour', () => {
    const flattened = [0, 2, 3, 5, 7, 9, 11, 12];
    // That pattern is melodic minor, so this is a refusal only if melodic minor
    // is not offered.
    const offered = ALL.filter((id) => scaleType(id).semitones.join(',') !== flattened.slice(0, -1).join(','));
    expect(scalePlayed(played(...flattened), offered)).toBeNull();
  });

  it.each([
    ['nothing at all', [] as number[]],
    ['one note', [0]],
    ['a run that stops short of the octave', [0, 2, 4, 5]],
    ['a run that overshoots it', [0, 2, 4, 5, 7, 9, 11, 12, 14]],
  ])('refuses to read a scale from %s', (_name, semitones) => {
    expect(scalePlayed(played(...semitones), ALL)).toBeNull();
  });

  // Isolated: the pattern below the final note is major, so only the
  // stop-at-twelve requirement refuses it.
  it('refuses a run that carries on past the octave', () => {
    expect(scalePlayed(played(0, 2, 4, 5, 7, 9, 11, 13), ALL)).toBeNull();
  });

  // The run ends at the octave, so striking the top note again is still the
  // scale. A check that merely tolerated repeats would fail this.
  it('answers a scale whose last note was struck twice', () => {
    expect(scalePlayed(played(0, 2, 4, 5, 7, 9, 11, 12, 12), ALL)).toBe('major');
  });

  // The user's ruling: a complete octave followed by something else is
  // accepted; a bad note within the scale degrees is refused.
  it('accepts a complete octave that something follows', () => {
    expect(scalePlayed(played(0, 2, 4, 5, 7, 9, 11, 12, 4), ALL)).toBe('major');
  });

  it('refuses a wrong note inside the run, however it ends', () => {
    // F sharp where F belongs reads as Lydian, which is not offered here.
    expect(scalePlayed(played(0, 2, 4, 6, 7, 9, 11, 12), ['major'])).toBeNull();
  });

  it('refuses a re-struck note rather than guessing past it', () => {
    // As `intervalPlayed`: two attacks on one pitch do not say which was meant.
    expect(scalePlayed(played(0, 0, 2, 4, 5, 7, 9, 11, 12), ALL)).toBeNull();
  });

  // Two octaves are refused while a fumble after the octave is forgiven:
  // opposite answers to notes beyond what was asked, pinned as the behaviour
  // that exists rather than a decision.
  // The two-octave refusal is over-determined: accepting it needs both the
  // octave check loosened and only the first octave of the run read.
  it('refuses a scale played through two octaves', () => {
    const twoOctaves = [...MAJOR, ...MAJOR.slice(1).map((s) => s + 12)];
    expect(twoOctaves[twoOctaves.length - 1], 'the fixture does not reach the second octave')
      .toBe(24);
    expect(scalePlayed(played(...twoOctaves), ALL)).toBeNull();
  });

  it('answers a scale that was complete before the player fumbled', () => {
    expect(scalePlayed(played(...MAJOR, 0), ALL)).toBe('major');
    expect(scalePlayed(played(...MAJOR, 7), ALL)).toBe('major');
  });

  it('refuses a pattern no offered type has', () => {
    expect(scalePlayed(played(0, 1, 2, 3, 4, 5, 6, 12), ALL)).toBeNull();
  });

  it('refuses a type that was not offered, rather than answering off the menu', () => {
    const offered = ALL.filter((id) => id !== 'major');
    expect(scalePlayed(played(...MAJOR), offered)).toBeNull();
  });

  it('reads every type in the catalogue that spans an octave', () => {
    const read = SCALE_TYPES
      .map((type) => [type.id, scalePlayed(played(...type.semitones, 12), ALL)] as const)
      .filter(([id, got]) => got !== id);
    expect(read, 'types that did not read back as themselves').toEqual([]);
  });
});
