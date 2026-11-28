import { makeRng, pick } from '../../theory/rng';
import { ALL_KEYS, type Mode, keyId, keyName, keyPitches } from '../../theory/key';
import { midiOf, pitchName, type Pitch } from '../../theory/pitch';
import { noteValue } from '../../theory/meter';
import { establishingCadence } from '../../generate/tonicize';
import { ESTABLISHING, chordVoices } from '../cadence';
import type { Voice } from '../../audio/output/synth';
import type { Clef, ScoreSpec } from '../render/toVexflow';
import { coercePresentation, guessChance, keysField, keysIn, presentationField } from '../types';
import type {
  BaseSettings, ExerciseBase, ExerciseSpec, ItemId, Result, SettingsSchema,
} from '../types';

/*
  Functional ear training: a key is established, then one note sounds, and
  the answer is its scale degree. A different skill from naming intervals.
*/

/** The modes this exercise can serve, for its field and its coercion alike. */
const DEGREE_MODES = ['listen', 'read'] as const;

export const DEGREE_EXERCISE_ID = 'degree-id';

export const CLEFS: readonly Clef[] = ['treble', 'bass', 'alto', 'tenor'];

/** How a degree is named. Both traditions, because both are taught. */
export type DegreeNaming = 'number' | 'solfege';

const SOLFEGE_MAJOR = ['do', 're', 'mi', 'fa', 'sol', 'la', 'ti'];
// Movable do, la-based minor: the relative major's syllables, started on la.
const SOLFEGE_MINOR = ['la', 'ti', 'do', 're', 'mi', 'fa', 'sol'];

export function degreeLabelFor(degree: number, mode: Mode, naming: DegreeNaming): string {
  if (naming === 'number') return `${degree}`;
  return (mode === 'major' ? SOLFEGE_MAJOR : SOLFEGE_MINOR)[degree - 1];
}

export interface DegreeSettings extends BaseSettings {
  /** Which degrees may be asked, 1-7. */
  degrees: readonly number[];
  modes: readonly Mode[];
  naming: DegreeNaming;
  clef: Clef;
  /** Re-establish the key before every question, or only at the start. */
  reestablish: boolean;
  /** Which keys to draw from. Empty is every key this exercise can use. */
  keys: readonly string[];
}

export interface DegreeExercise extends ExerciseBase {
  readonly type: typeof DEGREE_EXERCISE_ID;
  readonly keyId: string;
  readonly degree: number;
  readonly pitch: Pitch;
  readonly clef: Clef;
  /** The establishing cadence, grouped by chord; empty when not resounded. */
  readonly context: readonly (readonly Pitch[])[];
  readonly choices: readonly number[];
}

export interface DegreeResponse {
  degree: number;
  latencyMs?: number;
}

/** The default degrees: the tonic triad plus the second. */
const STARTING_DEGREES = [1, 2, 3, 5];

const DEGREE_DEFAULTS: DegreeSettings = {
  presentation: 'listen',
  degrees: STARTING_DEGREES,
  modes: ['major'],
  naming: 'number',
  clef: 'treble',
  reestablish: true,
  keys: [],
};

export function generateDegree(spec: ExerciseSpec<DegreeSettings>): DegreeExercise {
  const rng = makeRng(spec.seed);
  const settings = spec.settings;
  const modes = settings.modes.length ? settings.modes : DEGREE_DEFAULTS.modes;
  // An item is a degree in a mode, both inputs, so the wish is aimed exactly.
  const wishedPair = modes.flatMap(
    (m) => (settings.degrees.length ? settings.degrees : DEGREE_DEFAULTS.degrees)
      .map((d) => ({ m, d })),
  ).find(({ m, d }) => `degree:${d}:${m}` === spec.prefer);

  const mode = wishedPair?.m ?? pick(rng, modes);

  // Any key, so the exercise trains the function rather than the pitch.
  const keys = keysIn(
    ALL_KEYS.filter((k) => Math.abs(k.accidentals) <= 4),
    settings.keys,
    [mode],
  );
  const key = pick(rng, keys);

  const allowed = settings.degrees.length ? settings.degrees : DEGREE_DEFAULTS.degrees;
  const degree = wishedPair?.d ?? pick(rng, allowed);
  const scale = keyPitches({ ...key, tonic: { ...key.tonic, octave: 4 } });
  const pitch = scale[degree - 1];

  return {
    type: DEGREE_EXERCISE_ID,
    seed: spec.seed,
    presentation: settings.presentation,
    items: [
      // The item is the degree in a mode, not the pitch: that is the skill.
      `degree:${degree}:${mode}` as ItemId,
      `key:${keyId(key)}` as ItemId,
    ],
    keyId: keyId(key),
    degree,
    pitch,
    clef: settings.clef,
    context: settings.reestablish ? establishingCadence(key) : [],
    choices: [...allowed].sort((a, b) => a - b),
  };
}

/**
 * Every degree-in-a-mode these settings can ask about. Excludes the `key:`
 * item `generate` attaches, which is context and never graded.
 */
export function degreeItems(settings: DegreeSettings): readonly ItemId[] {
  const degrees = settings.degrees.length ? settings.degrees : DEGREE_DEFAULTS.degrees;
  const modes = settings.modes.length ? settings.modes : DEGREE_DEFAULTS.modes;
  return modes.flatMap((mode) => degrees.map((d) => `degree:${d}:${mode}` as ItemId));
}

export function gradeDegree(
  exercise: DegreeExercise, response: DegreeResponse, naming: DegreeNaming = 'number',
): Result {
  const correct = response.degree === exercise.degree;
  const key = ALL_KEYS.find((k) => keyId(k) === exercise.keyId)!;
  const said = degreeLabelFor(exercise.degree, key.mode, naming);
  return {
    correct,
    feedback: correct
      ? `Yes — ${said}, which is ${pitchName(exercise.pitch, false)} in ${keyName(key)}.`
      : `That was ${said} — ${pitchName(exercise.pitch, false)} in ${keyName(key)}.`,
    outcomes: [
      {
        item: `degree:${exercise.degree}:${key.mode}` as ItemId,
        correct,
        chance: guessChance(exercise.choices.length),
        latencyMs: response.latencyMs,
      },
    ],
  };
}

/** The cadence, then a gap so the note is not heard as another chord, then the note. */
export function degreeVoices(exercise: DegreeExercise): Voice[] {
  const voices = chordVoices(exercise.context, ESTABLISHING);
  const after = exercise.context.length === 0
    ? 0
    : exercise.context.length * ESTABLISHING.eventGap + 0.35;
  voices.push({ midi: midiOf(exercise.pitch), start: after, duration: 1.4 });
  return voices;
}


/** Shown once answered, or as the question when the exercise is read. */
export function degreeScoreSpec(exercise: DegreeExercise): ScoreSpec {
  const key = ALL_KEYS.find((k) => keyId(k) === exercise.keyId)!;
  return { notes: [{ pitches: [exercise.pitch], value: noteValue('w') }], clef: exercise.clef, key };
}

export function degreeQuestionSpec(exercise: DegreeExercise): ScoreSpec | null {
  return exercise.presentation === 'read' ? degreeScoreSpec(exercise) : null;
}

function coerceDegrees(value: unknown, fallback: readonly number[]): readonly number[] {
  if (!Array.isArray(value)) return fallback;
  const kept = [...new Set(value.filter((d): d is number => Number.isInteger(d) && d >= 1 && d <= 7))]
    .sort((a, b) => a - b);
  return kept.length ? kept : fallback;
}

function coerceDegreeSettings(stored: unknown): DegreeSettings {
  const raw = (typeof stored === 'object' && stored !== null ? stored : {}) as Record<string, unknown>;
  const modes: Mode[] = (['major', 'minor'] as Mode[])
    .filter((m) => Array.isArray(raw.modes) && raw.modes.includes(m));
  return {
    presentation: coercePresentation(raw.presentation, DEGREE_MODES),
    degrees: coerceDegrees(raw.degrees, DEGREE_DEFAULTS.degrees),
    keys: Array.isArray(raw.keys)
      ? raw.keys.filter((k): k is string => typeof k === 'string') : [],
    modes: modes.length ? modes : DEGREE_DEFAULTS.modes,
    naming: raw.naming === 'solfege' ? 'solfege' : 'number',
    clef: CLEFS.includes(raw.clef as Clef) ? raw.clef as Clef : DEGREE_DEFAULTS.clef,
    reestablish: raw.reestablish !== false,
  };
}

export const degreeSettingsSchema: SettingsSchema<DegreeSettings> = {
  defaults: DEGREE_DEFAULTS,
  coerce: coerceDegreeSettings,
  fields: [
    presentationField(DEGREE_MODES),
    keysField(ALL_KEYS.filter((k) => Math.abs(k.accidentals) <= 4)),
    {
      // The only control over degrees; a preset picker beside it would drift (ADR 0027).
      kind: 'multi', id: 'degrees', label: 'Degrees',
      options: [1, 2, 3, 4, 5, 6, 7].map((d) => ({ id: String(d), label: String(d) })),
      selected: (s) => s.degrees.map(String),
      apply: (s, options) => (options.length === 0
        ? s
        : { ...s, degrees: coerceDegrees(options.map(Number), s.degrees) }),
    },
    {
      kind: 'multi', id: 'modes', label: 'Modes',
      options: [{ id: 'major', label: 'Major' }, { id: 'minor', label: 'Minor' }],
      selected: (s) => s.modes,
      apply: (s, options) => (options.length === 0 ? s : {
        ...s, modes: (['major', 'minor'] as Mode[]).filter((m) => options.includes(m)),
      }),
    },
    {
      kind: 'choice', id: 'naming', label: 'Named as',
      options: [
        { id: 'number', label: 'Numbers (1 2 3)' },
        { id: 'solfege', label: 'Solfège (do re mi)' },
      ],
      selected: (s) => s.naming,
      apply: (s, option) => ({ ...s, naming: option === 'solfege' ? 'solfege' : 'number' }),
    },
    {
      kind: 'toggle', id: 'reestablish', label: 'Re-establish the key each time',
      group: 'How it is set',
      selected: (s) => s.reestablish,
      apply: (s, on) => ({ ...s, reestablish: on }),
    },
  ],
};
