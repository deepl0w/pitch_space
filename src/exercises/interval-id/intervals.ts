import { songHint } from '../songs';
import { makeRng, pick, rngInt, chance } from '../../theory/rng';
import { diatonicOf, midiOf, pitchFromMidi, pitchName, respell, type Pitch } from '../../theory/pitch';
import {
  directedIntervalName, intervalBetween, intervalName,
  SIMPLE_INTERVAL_NAMES,
} from '../../theory/interval';
import { noteValue } from '../../theory/meter';
import { schedule } from '../../audio/output/schedule';
import type { Voice } from '../../audio/output/synth';
import type { Clef, ScoreNote, ScoreSpec } from '../render/toVexflow';
import { steadyNotes } from '../played';
import { coercePresentation, guessChance, presentationField } from '../types';
import type {
  BaseSettings, ExerciseBase, ExerciseSpec, ItemId, PlayedNote, Result, SettingsSchema,
} from '../types';

/** Interval identification: two notes sound, the user says which interval. Pure functions only. */

/** The modes this exercise can serve, for its field and its coercion alike. */
const INTERVAL_MODES = ['listen', 'read'] as const;

export const INTERVAL_EXERCISE_ID = 'interval-id';

export type IntervalDirection = 'up' | 'down' | 'harmonic';

/** Canonical order, so a settings list does not depend on insertion order. */
export const INTERVAL_DIRECTIONS: readonly IntervalDirection[] = ['up', 'down', 'harmonic'];

/** The widest interval this exercise presents, and the widest it has names for. */
export const MAX_SEMITONES = 12;

/**
 * Ear-training names by semitone distance, as item-id slugs. By sound rather
 * than spelling, since an augmented fourth and a diminished fifth cannot be
 * told apart by ear. Part of every item id, so fixed (ADR 0007).
 */
export const INTERVAL_SLUGS: readonly string[] = [
  'unison', 'm2', 'M2', 'm3', 'M3', 'P4', 'tritone', 'P5', 'm6', 'M6', 'm7', 'M7', 'P8',
];

/**
 * The item a presentation of this interval exercises: `interval:m3:up`. A
 * unison has no direction, so it gets one id rather than three.
 */
export function intervalItemId(semitones: number, direction: IntervalDirection): ItemId {
  const slug = INTERVAL_SLUGS[semitones];
  if (slug === undefined) throw new Error(`No interval slug for ${semitones} semitones`);
  return semitones === 0 ? 'interval:unison' : `interval:${slug}:${direction}`;
}

/* -- settings ------------------------------------------------------------- */

export interface IntervalSettings extends BaseSettings {
  /** Semitones either side of the staff's centre that a note may fall in. */
  window: number;
  /** Semitone distances that may be drawn, ascending and distinct. */
  semitones: readonly number[];
  directions: readonly IntervalDirection[];
  clef: Clef;
}

const CLEFS: readonly Clef[] = ['treble', 'bass', 'alto', 'tenor'];

/** Registers on offer, as semitones either side of the staff; never under the six an octave needs. */
export const WINDOW_CHOICES: readonly number[] = [6, 9, 12, 18, 24];

const WINDOW_LABELS: Record<number, string> = {
  6: 'An octave around the staff',
  9: 'A twelfth',
  12: 'Two octaves',
  18: 'Three octaves',
  24: 'Four octaves',
};

export const INTERVAL_DEFAULTS: IntervalSettings = {
  presentation: 'listen',
  window: 9,
  // Every simple interval above the unison; a narrow default would hide most of the exercise.
  semitones: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12],
  directions: ['up'],
  clef: 'treble',
};

function coerceIntervalSettings(stored: unknown): IntervalSettings {
  const raw = (typeof stored === 'object' && stored !== null ? stored : {}) as Partial<IntervalSettings>;

  const presentation = coercePresentation(raw.presentation, INTERVAL_MODES);

  // Sorted and de-duplicated so stored order cannot change the generator's pool.
  const semitones = Array.isArray(raw.semitones)
    ? [...new Set(raw.semitones.filter(
      (s): s is number => Number.isInteger(s) && s >= 0 && s <= MAX_SEMITONES,
    ))].sort((a, b) => a - b)
    : [];

  const directions = Array.isArray(raw.directions)
    ? INTERVAL_DIRECTIONS.filter((d) => (raw.directions as unknown[]).includes(d))
    : [];

  return {
    window: WINDOW_CHOICES.includes(raw.window as number)
      ? raw.window as number
      : INTERVAL_DEFAULTS.window,
    presentation,
    // An empty pool would leave nothing to generate, so fall back to the default.
    semitones: semitones.length > 0 ? semitones : INTERVAL_DEFAULTS.semitones,
    directions: directions.length > 0 ? directions : INTERVAL_DEFAULTS.directions,
    clef: CLEFS.includes(raw.clef as Clef) ? raw.clef as Clef : INTERVAL_DEFAULTS.clef,
  };
}

export const intervalSettingsSchema: SettingsSchema<IntervalSettings> = {
  defaults: INTERVAL_DEFAULTS,
  coerce: coerceIntervalSettings,
  fields: [
    presentationField(INTERVAL_MODES),
    {
      kind: 'choice', id: 'window', label: 'Range',
      options: WINDOW_CHOICES.map((w) => ({ id: String(w), label: WINDOW_LABELS[w] })),
      selected: (s) => String(s.window),
      apply: (s, option) => ({
        ...s,
        window: WINDOW_CHOICES.includes(Number(option))
          ? Number(option)
          : INTERVAL_DEFAULTS.window,
      }),
    },
    {
      kind: 'multi', id: 'semitones', label: 'Intervals',
      options: INTERVAL_SLUGS.map((_, semitones) => ({
        id: String(semitones),
        label: SIMPLE_INTERVAL_NAMES[semitones],
      })),
      selected: (s) => s.semitones.map(String),
      // Refuse the empty set: unticking the last interval is a slip.
      apply: (s, options) => (options.length === 0 ? s : {
        ...s,
        semitones: options.map(Number).sort((a, b) => a - b),
      }),
    },
    {
      kind: 'multi', id: 'directions', label: 'Played',
      options: [
        { id: 'up', label: 'Ascending' },
        { id: 'down', label: 'Descending' },
        { id: 'harmonic', label: 'Together' },
      ],
      selected: (s) => s.directions,
      apply: (s, options) => (options.length === 0 ? s : {
        ...s,
        directions: INTERVAL_DIRECTIONS.filter((d) => options.includes(d)),
      }),
    },
    {
      kind: 'choice', id: 'clef', label: 'Clef',
      options: CLEFS.map((c) => ({ id: c, label: c[0].toUpperCase() + c.slice(1) })),
      selected: (s) => s.clef,
      apply: (s, option) => ({ ...s, clef: option as Clef }),
    },
  ],
};

/* -- generation ----------------------------------------------------------- */

export interface IntervalExercise extends ExerciseBase {
  readonly type: typeof INTERVAL_EXERCISE_ID;
  readonly semitones: number;
  readonly direction: IntervalDirection;
  /** In the order they sound; for a harmonic interval, lower then upper. */
  readonly pitches: readonly [Pitch, Pitch];
  readonly clef: Clef;
  /**
   * The intervals this question was asked against, frozen at generation so a
   * settings change cannot remove the correct answer's button (ADR 0007).
   */
  readonly choices: readonly number[];
}

/**
 * The conventional spelling of each semitone distance, as staff steps. Six is
 * an augmented fourth, fixed so the engraving is stable per seed (ADR 0002).
 */
const DIATONIC_STEPS = [0, 1, 1, 2, 2, 3, 3, 4, 5, 5, 6, 6, 7];

/**
 * The note an interval away from `first`, spelled from the staff step rather
 * than the MIDI number so C-F# never comes out as C-Gb.
 */
export function spellInterval(first: Pitch, semitones: number, direction: IntervalDirection): Pitch {
  const sign = direction === 'down' ? -1 : 1;
  return respell(
    diatonicOf(first) + sign * DIATONIC_STEPS[semitones],
    midiOf(first) + sign * semitones,
  );
}

/** Middle of each staff, so the drawn answer sits on the lines rather than above them. */
const CLEF_CENTRE: Record<Clef, number> = { treble: 71, alto: 60, tenor: 57, bass: 50 };

/** The MIDI range both notes are kept inside, symmetric about the clef's centre. */
export function pitchWindow(settings: IntervalSettings): readonly [number, number] {
  const centre = CLEF_CENTRE[settings.clef];
  return [centre - settings.window, centre + settings.window];
}

/**
 * Every interval-in-a-direction these settings can ask about. Uses
 * `intervalItemId` so the directionless unison is counted once.
 */
export function intervalItems(settings: IntervalSettings): readonly ItemId[] {
  const semitones = settings.semitones.length ? settings.semitones : INTERVAL_DEFAULTS.semitones;
  const directions = settings.directions.length
    ? settings.directions : INTERVAL_DEFAULTS.directions;
  return [...new Set(
    semitones.flatMap((s) => directions.map((d) => intervalItemId(s, d))),
  )];
}

export function generateInterval(spec: ExerciseSpec<IntervalSettings>): IntervalExercise {
  const { settings } = spec;
  const rng = makeRng(spec.seed);

  // Honour the wish only when the settings allow it. A unison matches in
  // every direction, so the direction is still left to the seed.
  const matches = settings.semitones.flatMap(
    (st) => settings.directions.map((dir) => ({ st, dir })),
  ).filter(({ st, dir }) => intervalItemId(st, dir) === spec.prefer);
  const wished = matches.length > 0 ? pick(rng, matches) : undefined;

  const semitones = wished?.st ?? pick(rng, settings.semitones);
  const direction = wished?.dir ?? pick(rng, settings.directions);
  const preferFlats = chance(rng, 0.5);

  const [windowLow, windowHigh] = pitchWindow(settings);
  // Narrow the window by the interval rather than clamping the second note,
  // which would silently change the interval.
  const low = windowLow + (direction === 'down' ? semitones : 0);
  const high = windowHigh - (direction === 'down' ? 0 : semitones);
  const firstMidi = rngInt(rng, low, Math.max(low, high));

  const first = pitchFromMidi(firstMidi, preferFlats);
  const second = spellInterval(first, semitones, direction);

  return {
    type: INTERVAL_EXERCISE_ID,
    seed: spec.seed,
    presentation: spec.settings.presentation,
    semitones,
    direction,
    pitches: [first, second],
    clef: settings.clef,
    // Copied, so the question's record is not the settings' own array.
    choices: [...settings.semitones],
    items: [intervalItemId(semitones, direction)],
  };
}

/* -- answering ------------------------------------------------------------ */

export interface IntervalResponse {
  /** The semitone distance the user chose. */
  semitones: number;
  /** Milliseconds from the first playback to the tap. */
  latencyMs?: number;
}

/** The notes in a take that carry a pitch. Shared so the prompt counts readable notes the same way. */
export function readableNotes(notes: readonly PlayedNote[]): readonly PlayedNote[] {
  return steadyNotes(notes);
}

/**
 * The unsigned semitone distance between the two pitched notes of a take, or
 * null when it does not hold exactly two. Null is not a wrong answer and must
 * not be graded as one (ADR 0047). Not folded into an octave.
 */
export function intervalPlayed(notes: readonly PlayedNote[]): number | null {
  const pitched = readableNotes(notes);
  // Exactly two: with three attacks there is no telling which pair was meant.
  if (pitched.length !== 2) return null;
  const [first, second] = pitched;
  // Non-null by the filter, which TypeScript cannot see through.
  const from = first.frequencyHz as number;
  const to = second.frequencyHz as number;
  if (!(from > 0) || !(to > 0)) return null;
  return Math.abs(Math.round(12 * Math.log2(to / from)));
}

/**
 * Graded on the sound, not on the spelling. The spelled name still goes into
 * the feedback, to link the ear to the page.
 */
export function gradeInterval(exercise: IntervalExercise, response: IntervalResponse): Result {
  const correct = response.semitones === exercise.semitones;
  const [from, to] = exercise.pitches;
  // intervalBetween accepts either order; a unison reports no direction.
  const measured = intervalBetween(from, to);
  const spelled = exercise.direction === 'harmonic'
    ? intervalName(measured)
    : directedIntervalName(measured);

  const heard = SIMPLE_INTERVAL_NAMES[exercise.semitones];
  const played = `${pitchName(from)} to ${pitchName(to)}`;
  // Songs containing the missed interval, keyed by item id so up and down differ.
  const hint = songHint(exercise.items[0], exercise.seed);

  return {
    correct,
    feedback: correct
      ? `Yes — ${heard}, ${played}, spelled ${spelled}.`
      : `No: that was ${heard} (${played}, spelled ${spelled})`
        + `${hint ? `. ${hint}` : ''}.`,
    outcomes: [{
      item: exercise.items[0],
      correct,
      chance: guessChance(exercise.choices.length),
      ...(response.latencyMs === undefined ? {} : { latencyMs: response.latencyMs }),
    }],
  };
}

/* -- presenting ----------------------------------------------------------- */

/** Seconds between the two notes of a melodic interval. */
const MELODIC_GAP = 0.75;

export function intervalVoices(exercise: IntervalExercise): Voice[] {
  const midis = exercise.pitches.map(midiOf);
  if (exercise.direction === 'harmonic') {
    return schedule([{ midis }], { eventGap: 0, rollGap: 0, hold: 2.2 });
  }
  return schedule(midis.map((midi) => ({ midis: [midi] })), {
    eventGap: MELODIC_GAP, rollGap: 0, hold: 1.1,
  });
}

/**
 * The learner's answer, sounded from the same first note and in the same
 * direction, so a wrong answer can be compared with the right one.
 */
export function answerVoices(exercise: IntervalExercise, semitones: number): Voice[] {
  const [from] = exercise.pitches.map(midiOf);
  const to = exercise.direction === 'down' ? from - semitones : from + semitones;
  if (exercise.direction === 'harmonic') {
    return schedule([{ midis: [from, to] }], { eventGap: 0, rollGap: 0, hold: 2.2 });
  }
  return schedule([{ midis: [from] }, { midis: [to] }], {
    eventGap: MELODIC_GAP, rollGap: 0, hold: 1.1,
  });
}

/** The answer, engraved. Shown only once the user has committed to one. */
export function intervalScoreNotes(exercise: IntervalExercise): ScoreNote[] {
  if (exercise.direction === 'harmonic') {
    return [{ pitches: exercise.pitches, value: noteValue('w') }];
  }
  return exercise.pitches.map((pitch) => ({ pitches: [pitch], value: noteValue('h') }));
}

/** The two notes engraved for reading; null when listening, as it would give the answer away. */
export function intervalQuestionScore(exercise: IntervalExercise): ScoreSpec | null {
  if (exercise.presentation !== 'read') return null;
  const [low, high] = exercise.pitches;
  const notes: ScoreNote[] = exercise.direction === 'harmonic'
    ? [{ pitches: [low, high], value: noteValue('w') }]
    : (exercise.direction === 'down' ? [high, low] : [low, high])
      .map((p) => ({ pitches: [p], value: noteValue('h') }));
  return { notes, clef: exercise.clef };
}
