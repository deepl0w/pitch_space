import { songsFor } from '../songs';
import { describe, expect, it } from 'vitest';
import {
  INTERVAL_DEFAULTS, INTERVAL_DIRECTIONS, INTERVAL_SLUGS, MAX_SEMITONES, WINDOW_CHOICES, generateInterval, gradeInterval, intervalItemId, intervalPlayed, intervalScoreNotes, intervalSettingsSchema, intervalVoices, pitchWindow, type IntervalDirection, type IntervalSettings,
} from './intervals';
import { intervalBetween, intervalName, qualityOf } from '../../theory/interval';
import { midiOf, pitchName } from '../../theory/pitch';
import type { PlayedNote } from '../types';

// Generation and grading checked over a few thousand seeds (ADR 0002). Seeds
// run 0..N so a failure reproduces; nothing is snapshotted.

const SEEDS = 2000;

function settings(over: Partial<IntervalSettings> = {}): IntervalSettings {
  return { ...INTERVAL_DEFAULTS, ...over };
}

const ALL_DIRECTIONS = [...INTERVAL_DIRECTIONS];
const ALL_SEMITONES = Array.from({ length: MAX_SEMITONES + 1 }, (_, i) => i);

describe('interval item ids', () => {
  it('uses the form docs/ROADMAP.md already names', () => {
    expect(intervalItemId(3, 'up')).toBe('interval:m3:up');
    expect(intervalItemId(6, 'down')).toBe('interval:tritone:down');
    expect(intervalItemId(7, 'harmonic')).toBe('interval:P5:harmonic');
  });

  it('collapses the unison, which sounds the same whichever way it is played', () => {
    // One skill must not have three histories the user cannot tell apart.
    for (const direction of ALL_DIRECTIONS) {
      expect(intervalItemId(0, direction)).toBe('interval:unison');
    }
  });

  it('gives every presentable interval an id', () => {
    for (const semitones of ALL_SEMITONES) {
      expect(() => intervalItemId(semitones, 'up')).not.toThrow();
    }
    expect(() => intervalItemId(13, 'up')).toThrow();
  });

  it('names the ear-training interval rather than the spelling', () => {
    // A listener cannot hear whether six semitones was written A4 or d5, so
    // the item is the sound. Changing any of these orphans a user's history.
    expect(INTERVAL_SLUGS).toEqual([
      'unison', 'm2', 'M2', 'm3', 'M3', 'P4', 'tritone', 'P5', 'm6', 'M6', 'm7', 'M7', 'P8',
    ]);
  });
});

describe('generating an interval', () => {
  it('is reproducible from its seed', () => {
    const spec = { seed: 12345, settings: settings({ directions: ALL_DIRECTIONS }) };
    expect(generateInterval(spec)).toEqual(generateInterval(spec));
  });

  it('does not produce the same exercise for every seed', () => {
    const spec = settings({ directions: ALL_DIRECTIONS });
    const seen = new Set<string>();
    for (let seed = 0; seed < 200; seed++) {
      const exercise = generateInterval({ seed, settings: spec });
      seen.add(`${exercise.semitones}:${exercise.direction}:${midiOf(exercise.pitches[0])}`);
    }
    expect(seen.size).toBeGreaterThan(50);
  });

  it('only ever draws from the configured pools', () => {
    const spec = settings({ semitones: [3, 7], directions: ['down', 'harmonic'] });
    for (let seed = 0; seed < SEEDS; seed++) {
      const exercise = generateInterval({ seed, settings: spec });
      expect(spec.semitones).toContain(exercise.semitones);
      expect(spec.directions).toContain(exercise.direction);
    }
  });

  it('sounds the distance it says it does, in the direction it says', () => {
    const spec = settings({ semitones: ALL_SEMITONES, directions: ALL_DIRECTIONS });
    for (let seed = 0; seed < SEEDS; seed++) {
      const { pitches, semitones, direction } = generateInterval({ seed, settings: spec });
      const span = midiOf(pitches[1]) - midiOf(pitches[0]);
      // `|| 0` because a descending unison measures -0, which toBe rejects.
      expect(span).toBe(direction === 'down' ? -semitones || 0 : semitones);
    }
  });

  it('spells the interval the way it is heard', () => {
    // C-D# and C-Eb sound alike; printing the wrong one teaches the wrong thing.
    const spec = settings({ semitones: ALL_SEMITONES, directions: ALL_DIRECTIONS });
    const expected = ['P1', 'm2', 'M2', 'm3', 'M3', 'P4', 'A4', 'P5', 'm6', 'M6', 'm7', 'M7', 'P8'];
    for (let seed = 0; seed < SEEDS; seed++) {
      const exercise = generateInterval({ seed, settings: spec });
      const measured = intervalBetween(exercise.pitches[0], exercise.pitches[1]);
      expect(intervalName(measured)).toBe(expected[exercise.semitones]);
    }
  });

  it('does not tie a sounding note to one spelling, wished or not', () => {
    // A learner who only meets `F#` has not met `Gb`, so the seed must keep
    // choosing the spelling, wish or not. Asked of the first note only: the
    // second is spelled from the interval, so counting it would hide a pinned
    // coin.
    const spec = settings({ semitones: ALL_SEMITONES, directions: ALL_DIRECTIONS });
    const spellingsByNote = (prefer?: string) => {
      const byMidi = new Map<number, Set<string>>();
      for (let seed = 0; seed < 300; seed += 1) {
        const exercise = generateInterval({
          seed, settings: spec, ...(prefer === undefined ? {} : { prefer }),
        } as never);
        const first = exercise.pitches[0];
        const midi = midiOf(first);
        byMidi.set(midi, (byMidi.get(midi) ?? new Set<string>()).add(pitchName(first, false)));
      }
      return [...byMidi.values()].filter((names) => names.size > 1).length;
    };

    // The control: a generator spelling everything one way would make the
    // aimed half true for the wrong reason.
    expect(spellingsByNote(), 'no sounding note is ever written two ways')
      .toBeGreaterThan(0);
    expect(spellingsByNote('interval:m2:up'),
      'honouring a wish tied every note to one spelling').toBeGreaterThan(0);
  });

  it('never needs more than a double accidental, which is all a staff can draw', () => {
    const spec = settings({ semitones: ALL_SEMITONES, directions: ALL_DIRECTIONS });
    for (let seed = 0; seed < SEEDS; seed++) {
      for (const pitch of generateInterval({ seed, settings: spec }).pitches) {
        expect(Math.abs(pitch.alter)).toBeLessThanOrEqual(2);
      }
    }
  });

  it('keeps both notes inside the window the setting allows', () => {
    for (const clef of ['treble', 'bass', 'alto', 'tenor'] as const) {
      for (const window of WINDOW_CHOICES) {
        const spec = settings({
          clef, window, semitones: ALL_SEMITONES, directions: ALL_DIRECTIONS,
        });
        const [low, high] = pitchWindow(spec);
        for (let seed = 0; seed < 300; seed++) {
          for (const pitch of generateInterval({ seed, settings: spec }).pitches) {
            expect(midiOf(pitch)).toBeGreaterThanOrEqual(low);
            expect(midiOf(pitch)).toBeLessThanOrEqual(high);
          }
        }
      }
    }
  });

  it('places an octave even at the narrowest range, rather than refusing', () => {
    // The narrowest window just fits the widest interval, so `rngInt` never
    // gets a backwards range.
    const spec = settings({ window: WINDOW_CHOICES[0], semitones: [12], directions: ALL_DIRECTIONS });
    for (let seed = 0; seed < 200; seed++) {
      const exercise = generateInterval({ seed, settings: spec });
      expect(Math.abs(midiOf(exercise.pitches[1]) - midiOf(exercise.pitches[0]))).toBe(12);
    }
  });

  it('carries the item it exercises, and only that one', () => {
    const spec = settings({ semitones: ALL_SEMITONES, directions: ALL_DIRECTIONS });
    for (let seed = 0; seed < 500; seed++) {
      const exercise = generateInterval({ seed, settings: spec });
      expect(exercise.items).toEqual([intervalItemId(exercise.semitones, exercise.direction)]);
    }
  });

  it('records the seed it was made from', () => {
    expect(generateInterval({ seed: 777, settings: settings() }).seed).toBe(777);
  });

  it('presents a unison as a unison in every mode', () => {
    const spec = settings({ semitones: [0], directions: ALL_DIRECTIONS });
    for (let seed = 0; seed < 100; seed++) {
      const { pitches } = generateInterval({ seed, settings: spec });
      expect(pitches[0]).toEqual(pitches[1]);
      // An altered unison would have direction 0 but non-zero semitones.
      const measured = intervalBetween(pitches[0], pitches[1]);
      expect(measured).toEqual({ number: 1, semitones: 0, direction: 0 });
      expect(qualityOf(measured)).toBe('perf');
    }
  });
});

describe('grading an interval', () => {
  const exercise = (over: Partial<IntervalSettings>, seed = 1) =>
    generateInterval({ seed, settings: settings(over) });

  it('accepts the right distance and refuses the wrong one', () => {
    const ex = exercise({ semitones: [7], directions: ['up'] });
    expect(gradeInterval(ex, { semitones: 7 }).correct).toBe(true);
    expect(gradeInterval(ex, { semitones: 6 }).correct).toBe(false);
  });

  it('grades the sound, not the spelling', () => {
    // Six semitones is engraved as an augmented fourth, and the user is
    // asked for a tritone. Answering 6 is right whatever the staff says.
    const ex = exercise({ semitones: [6], directions: ['up'] });
    expect(intervalName(intervalBetween(ex.pitches[0], ex.pitches[1]))).toBe('A4');
    expect(gradeInterval(ex, { semitones: 6 }).correct).toBe(true);
  });

  it('credits exactly the item the exercise tested', () => {
    const ex = exercise({ semitones: [3], directions: ['down'] });
    const result = gradeInterval(ex, { semitones: 3 });
    // One button offered, so a guess was certain and the chance says so.
    expect(result.outcomes).toEqual([{ item: 'interval:m3:down', correct: true, chance: 1 }]);
    expect(result.outcomes.map((o) => o.item)).toEqual([...ex.items]);
  });

  it('blames the same item when the answer is wrong', () => {
    const ex = exercise({ semitones: [3], directions: ['down'] });
    const result = gradeInterval(ex, { semitones: 4 });
    expect(result.outcomes).toEqual([{ item: 'interval:m3:down', correct: false, chance: 1 }]);
  });

  it('carries latency through when it was measured, and omits it when it was not', () => {
    const ex = exercise({ semitones: [5], directions: ['up'] });
    expect(gradeInterval(ex, { semitones: 5, latencyMs: 1420 }).outcomes[0].latencyMs).toBe(1420);
    // Absent rather than zero: zero is the strongest possible claim of
    // fluency, and it would be made about an exercise nobody heard.
    expect(gradeInterval(ex, { semitones: 5 }).outcomes[0]).not.toHaveProperty('latencyMs');
  });

  it('keeps a latency of zero, which is a measurement and not a missing one', () => {
    const ex = exercise({ semitones: [5], directions: ['up'] });
    expect(gradeInterval(ex, { semitones: 5, latencyMs: 0 }).outcomes[0].latencyMs).toBe(0);
  });

  it('says which way a melodic interval went', () => {
    const up = exercise({ semitones: [4], directions: ['up'] });
    const down = exercise({ semitones: [4], directions: ['down'] });
    expect(gradeInterval(up, { semitones: 4 }).feedback).toContain('M3 up');
    expect(gradeInterval(down, { semitones: 4 }).feedback).toContain('M3 down');
  });

  it('says nothing about direction for a harmonic interval', () => {
    const ex = exercise({ semitones: [4], directions: ['harmonic'] });
    const feedback = gradeInterval(ex, { semitones: 4 }).feedback;
    expect(feedback).toContain('M3');
    expect(feedback).not.toContain('up');
    expect(feedback).not.toContain('down');
  });

  it('names both pitches, so the answer can be checked against the staff', () => {
    const ex = exercise({ semitones: [9], directions: ['up'] });
    const feedback = gradeInterval(ex, { semitones: 9 }).feedback;
    expect(feedback).toContain(pitchName(ex.pitches[0]));
    expect(feedback).toContain(pitchName(ex.pitches[1]));
  });

  it('offers the mnemonic when the answer was wrong, and not when it was right', () => {
    // Whether a hint is there, not which song: the pair turns with the seed.
    const ex = exercise({ semitones: [5], directions: ['up'] });
    expect(gradeInterval(ex, { semitones: 4 }).feedback).toContain('Think of');
    expect(gradeInterval(ex, { semitones: 5 }).feedback).not.toContain('Think of');
  });

  it('has no mnemonic to offer for a unison and does not invent one', () => {
    const ex = exercise({ semitones: [0], directions: ['up'] });
    const feedback = gradeInterval(ex, { semitones: 1 }).feedback;
    expect(feedback).toContain('Unison');
    expect(feedback).not.toContain('undefined');
  });

  it('agrees with itself: the verdict and the item outcome never disagree', () => {
    const spec = settings({ semitones: ALL_SEMITONES, directions: ALL_DIRECTIONS });
    for (let seed = 0; seed < 500; seed++) {
      const ex = generateInterval({ seed, settings: spec });
      for (const answer of ALL_SEMITONES) {
        const result = gradeInterval(ex, { semitones: answer });
        expect(result.outcomes.every((o) => o.correct === result.correct)).toBe(true);
      }
    }
  });
});

describe('the interval settings schema', () => {
  const coerce = intervalSettingsSchema.coerce;

  it('falls back whole when there is nothing stored', () => {
    expect(coerce(undefined)).toEqual(INTERVAL_DEFAULTS);
    expect(coerce(null)).toEqual(INTERVAL_DEFAULTS);
    expect(coerce('nonsense')).toEqual(INTERVAL_DEFAULTS);
  });

  it('keeps what it can read and repairs the rest', () => {
    const coerced = coerce({ clef: 'bass', window: 99, semitones: [3, 7] });
    expect(coerced.clef).toBe('bass');
    expect(coerced.window).toBe(INTERVAL_DEFAULTS.window);
    expect(coerced.semitones).toEqual([3, 7]);
  });

  it('sorts and de-duplicates the interval pool', () => {
    // The pool decides a musical choice, so its order comes from a rule (ADR 0002).
    expect(coerce({ semitones: [7, 3, 7, 3] }).semitones).toEqual([3, 7]);
  });

  it('drops intervals it has no name for', () => {
    expect(coerce({ semitones: [3, 13, -1, 2.5, 'x'] }).semitones).toEqual([3]);
  });

  it('refuses an empty pool rather than handing the generator one', () => {
    expect(coerce({ semitones: [] }).semitones).toEqual(INTERVAL_DEFAULTS.semitones);
    expect(coerce({ directions: [] }).directions).toEqual(INTERVAL_DEFAULTS.directions);
    expect(coerce({ directions: ['sideways'] }).directions).toEqual(INTERVAL_DEFAULTS.directions);
  });

  it('puts directions in their canonical order whatever order they were stored in', () => {
    expect(coerce({ directions: ['harmonic', 'up'] }).directions).toEqual(['up', 'harmonic']);
  });

  it('always coerces to settings the generator can actually use', () => {
    const rubbish: unknown[] = [
      undefined, null, 0, [], {}, { semitones: null }, { directions: 5 },
      { clef: 'percussion', window: '3', semitones: {} },
    ];
    for (const stored of rubbish) {
      const coerced = coerce(stored);
      expect(() => generateInterval({ seed: 1, settings: coerced })).not.toThrow();
    }
  });

  it('round-trips every field through its own control', () => {
    // A field must read back what it wrote, or a control will not stick.
    for (const field of intervalSettingsSchema.fields) {
      if (field.kind === 'choice') {
        for (const option of field.options) {
          expect(field.selected(field.apply(INTERVAL_DEFAULTS, option.id))).toBe(option.id);
        }
      }
      if (field.kind === 'multi') {
        const options = typeof field.options === 'function'
          ? field.options(INTERVAL_DEFAULTS) : field.options;
        const ids = options.slice(0, 2).map((o) => o.id);
        expect([...field.selected(field.apply(INTERVAL_DEFAULTS, ids))]).toEqual(ids);
      }
    }
  });

  it('will not let a multi-choice field be emptied', () => {
    for (const field of intervalSettingsSchema.fields) {
      if (field.kind !== 'multi') continue;
      expect(field.apply(INTERVAL_DEFAULTS, [])).toEqual(INTERVAL_DEFAULTS);
    }
  });
});

describe('presenting an interval', () => {
  it('sounds a harmonic interval as one event', () => {
    const ex = generateInterval({ seed: 4, settings: settings({ directions: ['harmonic'] }) });
    const voices = intervalVoices(ex);
    expect(voices).toHaveLength(2);
    expect(voices[0].start).toBe(0);
    expect(voices[1].start).toBe(0);
  });

  it('sounds a melodic interval as two, in the order they are heard', () => {
    const ex = generateInterval({ seed: 4, settings: settings({ directions: ['down'] }) });
    const voices = intervalVoices(ex);
    expect(voices).toHaveLength(2);
    expect(voices[0].start).toBe(0);
    expect(voices[1].start).toBeGreaterThan(0);
    expect(voices.map((v) => v.midi)).toEqual(ex.pitches.map(midiOf));
  });

  it('engraves a harmonic interval on one stem and a melodic one on two', () => {
    const harmonic = generateInterval({ seed: 4, settings: settings({ directions: ['harmonic'] }) });
    expect(intervalScoreNotes(harmonic)).toHaveLength(1);
    expect(intervalScoreNotes(harmonic)[0].pitches).toHaveLength(2);

    const melodic = generateInterval({ seed: 4, settings: settings({ directions: ['up'] }) });
    expect(intervalScoreNotes(melodic)).toHaveLength(2);
  });

  it('engraves the notes the exercise actually sounded', () => {
    for (const direction of ALL_DIRECTIONS as IntervalDirection[]) {
      const ex = generateInterval({ seed: 9, settings: settings({ directions: [direction] }) });
      const engraved = intervalScoreNotes(ex).flatMap((n) => [...n.pitches]);
      expect(engraved).toEqual([...ex.pitches]);
    }
  });
});

// A question carries the choices it was asked against, and they must contain
// the answer; otherwise unticking a setting mid-question records an attempt
// the learner was never asked (ADR 0007).
describe('the choices a question was asked against', () => {
  it('always contain its own answer, across the settings space', () => {
    const pools: number[][] = [
      [0, 12], [7], [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12], [3, 4, 7], [1, 11],
    ];
    for (const semitones of pools) {
      for (let seed = 0; seed < 60; seed += 1) {
        const settings = intervalSettingsSchema.coerce({ presentation: 'read', semitones });
        const exercise = generateInterval({ seed, settings });
        expect(
          exercise.choices,
          `seed ${seed}, pool ${semitones.join()}: the answer is not offered`,
        ).toContain(exercise.semitones);
      }
    }
  });

  it('is the question\'s own record, not the settings\' array', () => {
    // Frozen at generation by the code, not by convention: two exercises
    // from one settings object must not share an array.
    const settings = intervalSettingsSchema.coerce({ presentation: 'read', semitones: [0, 12] });
    const first = generateInterval({ seed: 5, settings });
    const second = generateInterval({ seed: 6, settings });

    expect(first.choices).not.toBe((settings as { semitones: readonly number[] }).semitones);
    expect(first.choices).not.toBe(second.choices);
    // Still the same pool, so independence was not bought by narrowing.
    expect(first.choices).toEqual([0, 12]);
  });

  it('is the pool the settings gave, not a wider or narrower one', () => {
    // The control: a `choices` holding every interval would also contain the
    // answer, while offering buttons the settings switched off.
    const settings = intervalSettingsSchema.coerce({ presentation: 'read', semitones: [0, 12] });
    expect(generateInterval({ seed: 5, settings }).choices).toEqual([0, 12]);
  });
});

// Reading an interval off what someone played. Every `null` below is an
// unanswered take; a number would be graded and could cost a streak the
// player never got to keep (ADR 0047).
describe('the interval someone played', () => {
  const at = (frequencyHz: number | null, startSeconds = 0): PlayedNote => (
    { startSeconds, durationSeconds: 0.5, frequencyHz }
  );

  it('is the distance between the two notes with a pitch in them', () => {
    // A4 to C#5 is four semitones however the two are spelled.
    expect(intervalPlayed([at(440), at(554.365, 1)])).toBe(4);
  });

  // An arpeggio does not answer with the interval it opened on; the reading
  // is refused rather than guessed.
  it('refuses a take with a third note rather than reading the first two', () => {
    expect(intervalPlayed([at(440), at(554.365, 1), at(659.255, 2)])).toBeNull();
  });

  // A re-struck first note must not read as a confident unison. ADR 0047: the
  // test is enough to grade, which needs unambiguous as well as sufficient.
  it('refuses a re-struck note rather than calling it a unison', () => {
    expect(intervalPlayed([at(440), at(440, 1), at(554.365, 2)])).toBeNull();
  });

  // A genuine unison must stay answerable, since `INTERVAL_DEFAULTS` offers one.
  it('still reads a unison played as two notes', () => {
    expect(intervalPlayed([at(440), at(440, 1)])).toBe(0);
  });

  // `analyse` gives time order today, but a caller that did not would get a
  // wrong answer rather than a refusal.
  it('reads the list in the order it was given', () => {
    const descending = [at(554.365, 1), at(440, 0)];
    expect(intervalPlayed(descending)).toBe(4);
    expect(descending.map((n) => n.startSeconds), 'the fixture is in time order')
      .not.toEqual([...descending.map((n) => n.startSeconds)].sort((a, b) => a - b));
  });

  it('is a distance, so playing it downwards answers the same interval', () => {
    // Direction is asked separately; a sign here would be a second opinion.
    expect(intervalPlayed([at(554.365), at(440, 1)])).toBe(4);
  });

  it.each([
    ['a unison', 440, 440, 0],
    ['a minor second', 440, 466.164, 1],
    ['a tritone', 440, 622.254, 6],
    ['an octave', 440, 880, 12],
    ['a major ninth', 440, 987.767, 14],
  ])('reads %s', (_name, from, to, semitones) => {
    expect(intervalPlayed([at(from), at(to, 1)])).toBe(semitones);
  });

  it('does not fold a compound interval into the octave it fits inside', () => {
    // A major ninth answering a major second is a different interval, and
    // being told it was right is worse than being told it was wrong.
    expect(intervalPlayed([at(440), at(987.767, 1)])).not.toBe(2);
  });

  it('is tolerant of an instrument that is not quite in tune', () => {
    // Audibly sharp is still the same interval.
    expect(intervalPlayed([at(440), at(554.365 * 2 ** (0.3 / 12), 1)])).toBe(4);
  });

  it('steps over a note whose pitch could not be read', () => {
    // A muted string or fret buzz between the real notes must not cost the answer.
    expect(intervalPlayed([at(440), at(null, 0.5), at(554.365, 1)])).toBe(4);
  });

  it.each([
    ['nothing at all', []],
    ['one note', [at(440)]],
    ['two notes, neither with a pitch', [at(null), at(null, 1)]],
    ['two notes, only one with a pitch', [at(440), at(null, 1)]],
  ])('refuses to read an interval from %s', (_name, notes) => {
    expect(intervalPlayed(notes)).toBeNull();
  });

  it('refuses a frequency that cannot be a pitch', () => {
    // A zero frequency would otherwise give `Infinity` semitones, a wrong
    // answer rather than a refusal.
    expect(intervalPlayed([at(0), at(440, 1)])).toBeNull();
    expect(intervalPlayed([at(440), at(0, 1)])).toBeNull();
  });
});

// The hint on a wrong answer. A song offered for the opposite contour points
// the ear the wrong way, which is worse than no hint.
describe('the tune a wrong answer suggests', () => {
  const wrongAnswerTo = (direction: IntervalDirection, semitones: number): string => {
    const settings = intervalSettingsSchema.coerce({
      presentation: 'listen', semitones: [semitones], directions: [direction],
    });
    for (let seed = 1; seed < 500; seed += 1) {
      const exercise = generateInterval({ seed, settings });
      if (exercise.direction !== direction || exercise.semitones !== semitones) continue;
      return gradeInterval(exercise, { semitones: semitones === 1 ? 2 : 1 }).feedback;
    }
    throw new Error(`no seed produced ${semitones} semitones ${direction}`);
  };

  /** Whether a verdict names some song from the given row, in any order. */
  const namesFrom = (feedback: string, item: string): boolean =>
    songsFor(item).some((song) => feedback.includes(song.title));

  it('offers one when the interval rose', () => {
    expect(namesFrom(wrongAnswerTo('up', 9), 'interval:M6:up'),
      'no rising tune offered for an ascending 6th').toBe(true);
  });

  it('offers a falling tune when the interval fell, and never the rising one', () => {
    // A learner who missed a descending major 6th must not be offered a rising tune.
    const feedback = wrongAnswerTo('down', 9);
    expect(feedback, 'a rising tune offered for a falling interval').not.toMatch(/My Bonnie/);
    // That a tune was offered, not which one; which row it came from is
    // checked in `songs.test.ts`.
    expect(feedback, 'no tune at all for a falling interval').toMatch(/Think of /);
  });

  it('still names the interval and the pitches alongside the tune', () => {
    const feedback = wrongAnswerTo('down', 9);
    expect(feedback, 'the interval was not named').toMatch(/Major 6th/);
    // By its shape, since a bare `/to/` would match any "to" in a song title.
    expect(feedback, 'the pitches that were played are not named')
      .toMatch(/[A-G][#b]?\d+ to [A-G][#b]?\d+/);
  });

  it('keeps it for a harmonic interval, which has no contour to contradict', () => {
    expect(namesFrom(wrongAnswerTo('harmonic', 9), 'interval:M6:up')).toBe(true);
  });
});
