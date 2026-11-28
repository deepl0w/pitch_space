import { makeRng, pick } from '../../theory/rng';
import { ALL_KEYS, type Key, type Mode, keyId, keyName } from '../../theory/key';
import { type Pitch } from '../../theory/pitch';
import { noteValue, ticksOf, timeSignature } from '../../theory/meter';
import {
  CADENCE_NAMES, type CadenceType, type RomanNumeral, numeralText, realizePitches,
} from '../../theory/roman';
import { generateHarmony } from '../../generate/harmony';
import { keysField, keysIn } from '../types';
import type { StyleTag } from '../../generate/templates';
import { establishingCadence } from '../../generate/tonicize';
import { ESTABLISHING, chordVoices } from '../cadence';
import type { Voice } from '../../audio/output/synth';
import type { Clef, ScoreNote, ScoreSpec } from '../render/toVexflow';
import { coercePresentation, guessChance, presentationField } from '../types';
import type {
  BaseSettings, ExerciseBase, ExerciseSpec, ItemId, Result, SettingsSchema,
} from '../types';

/**
 * Name each chord of a progression by its roman numeral in the key.
 *
 * Inversions are off at generation: figures would multiply the palette and
 * change the question. Borrowed chords and applied dominants extend the
 * palette for every question when on, so the palette never tracks the seed
 * and cannot give the answer away.
 */

/** The modes this exercise can serve, for its field and its coercion alike. */
const PROGRESSION_MODES = ['listen', 'read'] as const;

export const PROGRESSION_EXERCISE_ID = 'progression-id';

/** Where the answer is written. A progression is bass-and-chords, so grand-ish. */
export const CLEFS: readonly Clef[] = ['treble', 'bass'];

export interface ProgressionSettings extends BaseSettings {
  /** Which keys to draw from. Empty is every key this exercise can use. */
  keys: readonly string[];
  /** Which traditions to draw progressions from. Empty means all of them. */
  styles: readonly StyleTag[];
  /** ii7, V7, iiø7, and a seventh on a cadential or applied dominant. */
  sevenths: boolean;
  /** The diminished triads: vii° in major, ii° in minor. */
  diminished: boolean;
  /** A major tonic closing a minor progression. */
  picardy: boolean;
  /** The Neapolitan sixth. */
  neapolitan: boolean;
  /** How many bars the progression lasts. */
  bars: number;
  modes: readonly Mode[];
  /** Extends the palette with V/x. The generator excludes them when off (ADR 0017). */
  appliedDominants: boolean;
  /** Whether the generator may reach into the parallel mode; extends the palette when on. */
  borrowed: boolean;
  /**
   * Let the close be any of the five cadence types rather than whatever the
   * phrase plan asks for. Reaches the templates ADR 0011 left unreachable.
   */
  varyCadence: boolean;
  clef: Clef;
}

export interface ProgressionExercise extends ExerciseBase {
  readonly type: typeof PROGRESSION_EXERCISE_ID;
  readonly keyId: string;
  /** One per chord, in order. The answer. */
  readonly numerals: readonly string[];
  /** The chord tones behind each numeral, for sounding and engraving. */
  readonly voicings: readonly (readonly Pitch[])[];
  /**
   * How long each chord lasts, in bars. One per numeral.
   * A template may put two chords in one bar, so this is not always 1.
   */
  readonly barsPer: readonly number[];
  readonly cadence: CadenceType | null;
  readonly clef: Clef;
  /** The cadence that puts the key in the ear, as chords. */
  readonly context: readonly (readonly Pitch[])[];
  /** Every numeral that may be chosen, in a fixed order. */
  readonly palette: readonly string[];
}

export interface ProgressionResponse {
  /** One numeral per slot; a slot the user left blank is the empty string. */
  numerals: readonly string[];
  latencyMs?: number;
}

/** The lengths offered. A judgement about usefulness, not an engine limit. */
export const BAR_CHOICES = [2, 4, 6, 8, 12, 16] as const;

/** Every tradition the corpus is tagged with, in the order they are offered. */
export const STYLE_CHOICES: readonly StyleTag[] = [
  'classical', 'baroque', 'folk', 'pop', 'rock', 'jazz', 'blues', 'flamenco',
];

const STYLE_LABELS: Record<StyleTag, string> = {
  classical: 'Classical', baroque: 'Baroque', folk: 'Folk', pop: 'Pop',
  rock: 'Rock', jazz: 'Jazz', blues: 'Blues', flamenco: 'Flamenco',
};

export const PROGRESSION_DEFAULTS: ProgressionSettings = {
  styles: STYLE_CHOICES,
  sevenths: false,
  diminished: false,
  picardy: false,
  neapolitan: false,
  presentation: 'listen',
  bars: 4,
  modes: ['major'],
  appliedDominants: false,
  borrowed: false,
  varyCadence: false,
  clef: 'treble',
  keys: [],
};

const ALL_CADENCES: readonly CadenceType[] = ['PAC', 'IAC', 'HC', 'DC', 'PC'];

/**
 * Every numeral the generator can produce in a mode, as a triad, with the
 * mode's own chords first in degree order.
 *
 * Written out rather than derived, and held to the generator by a
 * containment test (ADR 0017). One palette per mode, so it never reveals how
 * many chords are in play. The minor `v` is absent because nothing here can
 * produce it.
 */
const PALETTE: Record<Mode, readonly string[]> = {
  major: ['I', 'ii', 'iii', 'IV', 'V', 'vi'],
  // Raising the leading tone is how minor cadences, so the Picardy third
  // needs no borrowing.
  minor: ['i', 'III', 'iv', 'V', 'VI', 'VII', 'I'],
};

/** What the diminished-triads setting adds. */
const DIMINISHED: Record<Mode, readonly string[]> = {
  major: ['viio'],
  minor: ['iio', '#viio'],
};

/**
 * What the applied-dominant setting adds.
 *
 * In major, V/vii would tonicise a diminished triad; in minor the seventh
 * degree is the major subtonic, so V/VII belongs.
 */
const APPLIED: Record<Mode, readonly string[]> = {
  major: ['V/II', 'V/III', 'V/IV', 'V/V', 'V/VI'],
  minor: ['V/III', 'V/IV', 'V/V', 'V/VI', 'V/VII'],
};

/**
 * What the borrowed-chord setting adds: the parallel mode's chords.
 * Enumerated from the generator rather than reasoned out (ADR 0017).
 */
const BORROWED: Record<Mode, readonly string[]> = {
  major: ['iv', 'iio', 'bII', 'bVI', 'bVII'],
  minor: ['IV', 'bII'],
};

/**
 * What only both settings together reach: jazz blues, which either flag
 * alone excludes. Listing them elsewhere would offer buttons that cannot be right.
 */
const BORROWED_APPLIED: Record<Mode, readonly string[]> = {
  major: ['#ivo', 'ii/IV'],
  minor: [],
};

/**
 * Seventh chords are reduced to their triad, in the sound as well as the
 * answer. Telling V7 from V is the chord exercise's job.
 */
const TRIAD_OF: Record<string, string> = {
  maj7: 'maj', dom7: 'maj', min7: 'min', minmaj7: 'min',
  m7b5: 'dim', dim7: 'dim', aug7: 'aug',
};

/**
 * Every numeral the user may choose. Depends on mode and settings, never on
 * the seed: a palette listing exactly the numerals present would answer the question.
 */
export function paletteFor(
  mode: Mode, { appliedDominants, borrowed, diminished }: PaletteOptions,
): string[] {
  return [
    ...PALETTE[mode],
    ...(diminished ? DIMINISHED[mode] : []),
    ...(appliedDominants ? APPLIED[mode] : []),
    ...(borrowed ? BORROWED[mode] : []),
    ...(appliedDominants && borrowed ? BORROWED_APPLIED[mode] : []),
  ];
}

/** The settings the palette depends on, named so a third cannot be forgotten. */
export interface PaletteOptions {
  appliedDominants: boolean;
  borrowed: boolean;
  diminished: boolean;
}

/**
 * Every numeral these settings can ask about, derived from the palette so the
 * two cannot disagree. Cadences are excluded: they are attached as items but
 * never graded, so they would be rows nothing can answer.
 */
export function progressionItems(settings: ProgressionSettings): readonly ItemId[] {
  const modes = settings.modes.length ? settings.modes : PROGRESSION_DEFAULTS.modes;
  return modes.flatMap(
    (mode) => paletteFor(mode, settings).map((n) => `progression:${mode}:${n}` as ItemId),
  );
}

export function generateProgression(
  spec: ExerciseSpec<ProgressionSettings>,
): ProgressionExercise {
  const rng = makeRng(spec.seed);
  const settings = spec.settings;
  const modes = settings.modes.length ? settings.modes : PROGRESSION_DEFAULTS.modes;
  const mode = pick(rng, modes);

  // Any key within four accidentals, so the exercise trains function rather
  // than chord names.
  const key = pick(rng, keysIn(
    ALL_KEYS.filter((k) => Math.abs(k.accidentals) <= 4),
    settings.keys,
    [mode],
  ));
  // Fallback for a stored length from a release that offered a different set.
  const bars = BAR_CHOICES.includes(settings.bars as typeof BAR_CHOICES[number])
    ? settings.bars : PROGRESSION_DEFAULTS.bars;

  const harmony = generateHarmony(rng, {
    key,
    timeSignature: timeSignature('4/4'),
    bars,
    styles: settings.styles,
    sevenths: settings.sevenths,
    diminished: settings.diminished,
    picardy: settings.picardy,
    neapolitan: settings.neapolitan,
    // All three exclude rather than merely decline to add (ADR 0017).
    allowInversions: false,
    allowBorrowed: settings.borrowed,
    allowAppliedDominants: settings.appliedDominants,
    cadences: settings.varyCadence ? { final: pick(rng, ALL_CADENCES) } : undefined,
  });

  const asked = harmony.events.map((e) => asTriad(e.numeral));
  // In bars, to match the template notation.
  const barsPer = harmony.events.map((e) => e.durationTicks / harmony.timeSignature.barTicks);
  const numerals = asked.map(numeralText);
  const voicings = asked.map((n) => realizePitches(key, n));
  const cadence = harmony.plan.phrases[harmony.plan.phrases.length - 1]?.cadence ?? null;

  return {
    type: PROGRESSION_EXERCISE_ID,
    seed: spec.seed,
    presentation: settings.presentation,
    // Keyed on the numeral in a mode, not the chord, so one skill is not split
    // across fifteen keys.
    items: [
      ...numerals.map((n) => `progression:${mode}:${n}` as ItemId),
      ...(cadence ? [`cadence:${cadence}` as ItemId] : []),
    ],
    keyId: keyId(key),
    numerals,
    voicings,
    barsPer,
    cadence,
    clef: settings.clef,
    context: establishingCadence(key),
    palette: paletteFor(mode, settings),
  };
}

/**
 * The numeral as this exercise asks it: root position, triad. The inversion
 * reset is a guard on the generator's promise; the seventh is a real reduction.
 */
function asTriad(n: RomanNumeral): RomanNumeral {
  const typeId = TRIAD_OF[n.typeId] ?? n.typeId;
  return typeId === n.typeId && n.inversion === 0 ? n : { ...n, typeId, inversion: 0 };
}

export function gradeProgression(
  exercise: ProgressionExercise, response: ProgressionResponse,
): Result {
  const key = keyFor(exercise);
  const per = exercise.numerals.map((want, i) => response.numerals[i] === want);
  const right = per.filter(Boolean).length;
  const correct = right === exercise.numerals.length;

  return {
    correct,
    feedback: correct
      ? `Yes — ${exercise.numerals.join(' – ')} in ${keyName(key)}${cadenceTail(exercise)}.`
      : `${right} of ${exercise.numerals.length}. It was `
        + `${exercise.numerals.join(' – ')} in ${keyName(key)}${cadenceTail(exercise)}.`,
    // Per chord, not per progression (ADR 0007).
    outcomes: exercise.numerals.map((want, i) => ({
      item: `progression:${key.mode}:${want}` as ItemId,
      correct: per[i],
      chance: guessChance(exercise.palette.length),
      latencyMs: response.latencyMs,
    })),
  };
}

// Chosen so a progression of whole-bar chords keeps its original timing.
const BAR_SECONDS = 1.1;

/** Held slightly short of its slot, so two chords in a bar are two chords. */
const HELD_FRACTION = 0.92;

function cadenceTail(exercise: ProgressionExercise): string {
  return exercise.cadence ? `, closing on ${CADENCE_NAMES[exercise.cadence].toLowerCase()}` : '';
}

export function keyFor(exercise: ProgressionExercise): Key {
  return ALL_KEYS.find((k) => keyId(k) === exercise.keyId)!;
}

/**
 * The establishing cadence, a gap, then the progression as block chords.
 * Without the gap the cadence is heard as part of the answer.
 */
export function progressionVoices(exercise: ProgressionExercise): Voice[] {
  const voices = chordVoices(exercise.context, ESTABLISHING);
  const after = exercise.context.length * ESTABLISHING.eventGap + 0.5;
  // Each chord for its own length, so half-bar chords do not add an extra bar.
  let at = after;
  const body = exercise.voicings.flatMap((pitches, i) => {
    const seconds = exercise.barsPer[i] * BAR_SECONDS;
    const [voice] = chordVoices([pitches], { eventGap: seconds, hold: seconds * HELD_FRACTION });
    const placed = { ...voice, start: voice.start + at };
    at += seconds;
    return [placed];
  });
  return [...voices, ...body];
}

/** The progression engraved, one whole-note chord per slot. */
export function progressionScoreSpec(exercise: ProgressionExercise): ScoreSpec {
  // A chord longer than a bar is still drawn as one bar: that needs a tie,
  // which this spec cannot express.
  const notes: ScoreNote[] = exercise.voicings.map((pitches, i) => ({
    pitches: [...pitches], value: noteValue(exercise.barsPer[i] < 1 ? 'h' : 'w'),
  }));
  // `barTicks` rather than a time signature: barlines are wanted, a printed
  // `4/4` above a chord chart is not.
  return {
    notes,
    clef: exercise.clef,
    key: keyFor(exercise),
    barTicks: ticksOf(noteValue('w')),
  };
}

export function progressionQuestionSpec(exercise: ProgressionExercise): ScoreSpec | null {
  return exercise.presentation === 'read' ? progressionScoreSpec(exercise) : null;
}


function coerceModes(value: unknown): readonly Mode[] {
  if (!Array.isArray(value)) return PROGRESSION_DEFAULTS.modes;
  const kept = value.filter((m): m is Mode => m === 'major' || m === 'minor');
  return kept.length ? [...new Set(kept)] : PROGRESSION_DEFAULTS.modes;
}

export const progressionSettings: SettingsSchema<ProgressionSettings> = {
  defaults: PROGRESSION_DEFAULTS,
  fields: [
    presentationField(PROGRESSION_MODES),
    {
      kind: 'multi',
      id: 'styles',
      label: 'Styles',
      options: STYLE_CHOICES.map((t) => ({ id: t, label: STYLE_LABELS[t] })),
      selected: (s) => s.styles,
      // Refused when empty: a row of unlit chips cannot say whether it means
      // everything or nothing.
      apply: (s, options) => (options.length === 0 ? s : {
        ...s, styles: STYLE_CHOICES.filter((t) => options.includes(t)),
      }),
    },
    {
      kind: 'choice',
      id: 'bars',
      label: 'Length (bars)',
      options: BAR_CHOICES.map((b) => ({ id: `${b}`, label: `${b}` })),
      selected: (s) => `${s.bars}`,
      apply: (s, option) => ({ ...s, bars: Number(option) }),
    },
    {
      kind: 'multi',
      id: 'modes',
      label: 'Modes',
      options: [{ id: 'major', label: 'Major' }, { id: 'minor', label: 'Minor' }],
      selected: (s) => [...s.modes],
      apply: (s, options) => ({ ...s, modes: coerceModes(options) }),
    },
    keysField(ALL_KEYS.filter((k) => Math.abs(k.accidentals) <= 4)),
    {
      kind: 'choice',
      id: 'clef',
      label: 'Clef',
      options: [{ id: 'treble', label: 'Treble' }, { id: 'bass', label: 'Bass' }],
      selected: (s) => s.clef,
      apply: (s, option) => ({ ...s, clef: option === 'bass' ? 'bass' : 'treble' }),
    },
    {
      kind: 'toggle',
      id: 'appliedDominants',
      label: 'Applied dominants',
      group: 'Harmony in play',
      selected: (s) => s.appliedDominants,
      apply: (s, on) => ({ ...s, appliedDominants: on }),
    },
    {
      kind: 'toggle',
      id: 'sevenths',
      label: 'Sevenths',
      selected: (s) => s.sevenths,
      apply: (s, on) => ({ ...s, sevenths: on }),
    },
    {
      kind: 'toggle',
      id: 'diminished',
      label: 'Diminished triads',
      selected: (s) => s.diminished,
      apply: (s, on) => ({ ...s, diminished: on }),
    },
    {
      kind: 'toggle',
      id: 'picardy',
      label: 'Picardy third',
      relevant: (s) => s.modes.includes('minor'),
      selected: (s) => s.picardy,
      apply: (s, on) => ({ ...s, picardy: on }),
    },
    {
      kind: 'toggle',
      id: 'neapolitan',
      label: 'Neapolitan sixth',
      // The Neapolitan is reached through the borrowing pass, so it does
      // nothing with borrowing off.
      relevant: (s) => s.borrowed,
      selected: (s) => s.neapolitan,
      apply: (s, on) => ({ ...s, neapolitan: on }),
    },
    {
      kind: 'toggle',
      id: 'borrowed',
      label: 'Borrowed chords',
      selected: (s) => s.borrowed,
      apply: (s, on) => ({ ...s, borrowed: on }),
    },
    {
      kind: 'toggle',
      id: 'varyCadence',
      label: 'Vary the close',
      selected: (s) => s.varyCadence,
      apply: (s, on) => ({ ...s, varyCadence: on }),
    },
  ],
  coerce(stored: unknown): ProgressionSettings {
    const raw = (typeof stored === 'object' && stored !== null ? stored : {}) as
      Record<string, unknown>;
    return {
      keys: Array.isArray(raw.keys)
        ? raw.keys.filter((k): k is string => typeof k === 'string') : [],
      styles: Array.isArray(raw.styles) && raw.styles.length > 0
        ? STYLE_CHOICES.filter((t) => (raw.styles as unknown[]).includes(t))
        : PROGRESSION_DEFAULTS.styles,
      sevenths: raw.sevenths === true,
      diminished: raw.diminished === true,
      picardy: raw.picardy === true,
      neapolitan: raw.neapolitan === true,
      presentation: coercePresentation(raw.presentation, PROGRESSION_MODES),
      bars: BAR_CHOICES.includes(raw.bars as typeof BAR_CHOICES[number])
        ? raw.bars as number : PROGRESSION_DEFAULTS.bars,
      modes: coerceModes(raw.modes),
      appliedDominants: raw.appliedDominants === true,
      borrowed: raw.borrowed === true,
      varyCadence: raw.varyCadence === true,
      clef: CLEFS.includes(raw.clef as Clef) ? raw.clef as Clef : PROGRESSION_DEFAULTS.clef,
    };
  },
};

