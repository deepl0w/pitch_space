import { makeRng, pick } from '../../theory/rng';
import {
  SCALE_TYPES, descendingType, scaleType, spellScale, type ScaleType,
} from '../../theory/scale';
import { midiOf, parsePitch, pitchName, type Pitch } from '../../theory/pitch';
import { noteValue } from '../../theory/meter';
import { schedule } from '../../audio/output/schedule';
import type { Voice } from '../../audio/output/synth';
import type { Clef, ScoreSpec } from '../render/toVexflow';
import { steadyNotes } from '../played';
import { coercePresentation, guessChance, presentationField } from '../types';
import type {
  BaseSettings, ExerciseBase, ExerciseSpec, ItemId, PlayedNote, Result, SettingsSchema,
} from '../types';

/*
  Scale types, named by ear or read off the staff. The question is the type,
  never the root, so the root moves; spelling comes from `spellScale` unchanged.
*/

/** The modes this exercise can serve, for its field and its coercion alike. */
const SCALE_MODES = ['listen', 'read'] as const;

export const SCALE_EXERCISE_ID = 'scale-id';

export const CLEFS: readonly Clef[] = ['treble', 'bass', 'alto', 'tenor'];

/** How the scale sounds: up, down, or up and back. */
export type ScaleDirection = 'up' | 'down' | 'updown';

export const DIRECTION_LABELS: Record<ScaleDirection, string> = {
  up: 'Ascending',
  down: 'Descending',
  updown: 'Up and back down',
};

/** The default types: a starting point, not a difficulty tier (ADR 0027). */
const STARTING_TYPES = ['major', 'natural_minor', 'harmonic_minor', 'melodic_minor'];

export interface ScaleSettings extends BaseSettings {
  /** Which scale types may be asked. Never empty; the panel refuses that. */
  types: readonly string[];
  direction: ScaleDirection;
  clef: Clef;
  /** Whether the root moves between questions; on by default because the type is the question. */
  transpose: boolean;
}

export interface ScaleExercise extends ExerciseBase {
  readonly type: typeof SCALE_EXERCISE_ID;
  readonly typeId: string;
  readonly root: Pitch;
  /** One ascending octave, spelled as the scale requires. */
  readonly pitches: readonly Pitch[];
  readonly direction: ScaleDirection;
  readonly clef: Clef;
  readonly choices: readonly string[];
}

/**
 * The scale type someone played, matched on its interval pattern from any root,
 * or `null` when the take did not contain one. Null is not a wrong answer and
 * must not be graded as one (ADR 0047).
 */
export function scalePlayed(
  notes: readonly PlayedNote[],
  choices: readonly string[],
): string | null {
  const heard = steadyNotes(notes).map((note) => note.frequencyHz as number);
  if (heard.length < 2) return null;

  // The leading strictly monotonic run: a repeated note is ambiguous, so it ends
  // the run, as in `intervalPlayed`. A falling run is reversed so its pattern
  // is read from the lowest note, not the first.
  const rising = heard[1] > heard[0];
  const run = [heard[0]];
  for (const hz of heard.slice(1)) {
    const last = run[run.length - 1];
    if (rising ? hz <= last : hz >= last) break;
    run.push(hz);
  }
  const ascending = rising ? run : [...run].reverse();

  const lowest = ascending[0];
  const offsets = ascending.map((hz) => Math.round(12 * Math.log2(hz / lowest)));

  // The run must reach the octave: a shorter one does not say which scale it is.
  // Anything after the octave is ignored, but a fumble inside the run ends it
  // short and is refused. Intervals cannot use this rule, since any two notes
  // are a complete interval.
  if (offsets[offsets.length - 1] !== 12) return null;

  const played = offsets.slice(0, -1).join(',');
  const matches = choices.filter((id) => scaleType(id).semitones.join(',') === played);
  // Exactly one, so a pattern two of the offered types share is refused
  // rather than resolved by whichever the catalogue lists first.
  return matches.length === 1 ? matches[0] : null;
}

export interface ScaleResponse {
  typeId: string;
  latencyMs?: number;
}

export const SCALE_DEFAULTS: ScaleSettings = {
  presentation: 'listen',
  types: STARTING_TYPES,
  direction: 'up',
  clef: 'treble',
  transpose: true,
};

/** The root when the exercise is not transposing: middle-ish, and plain. */
const FIXED_ROOT = parsePitch('C4');

// Roots when transposing: one spelling per pitch class, avoiding roots whose
// altered scales would need triple accidentals.
const ROOTS: readonly Pitch[] = [
  'C4', 'Db4', 'D4', 'Eb4', 'E4', 'F4', 'F#4', 'G4', 'Ab4', 'A4', 'Bb4', 'B4',
].map(parsePitch);

export function allowedTypes(settings: ScaleSettings): ScaleType[] {
  const wanted = settings.types.length ? settings.types : SCALE_DEFAULTS.types;
  // Filtered from SCALE_TYPES so buttons follow the catalogue's order.
  return SCALE_TYPES.filter((t) => wanted.includes(t.id));
}

/** The item is the type: that is the skill, and the root is deliberately not. */
export function scaleItems(settings: ScaleSettings): readonly ItemId[] {
  return allowedTypes(settings).map((t) => `scale:${t.id}` as ItemId);
}

export function generateScale(spec: ExerciseSpec<ScaleSettings>): ScaleExercise {
  const rng = makeRng(spec.seed);
  const settings = spec.settings;
  const types = allowedTypes(settings);
  // Honoured exactly when offered; a wish outside the settings is ignored so the
  // schedule cannot ask what the user has switched off.
  const wished = types.find((t) => `scale:${t.id}` === spec.prefer);
  const chosen = wished
    ?? (types.length > 0 ? pick(rng, types) : scaleType(SCALE_DEFAULTS.types[0]));
  const root = settings.transpose ? pick(rng, ROOTS) : FIXED_ROOT;

  return {
    type: SCALE_EXERCISE_ID,
    seed: spec.seed,
    presentation: settings.presentation,
    items: [`scale:${chosen.id}` as ItemId],
    typeId: chosen.id,
    root,
    pitches: spellScale(root, chosen),
    direction: settings.direction,
    clef: settings.clef,
    choices: types.map((t) => t.id),
  };
}

export function gradeScale(exercise: ScaleExercise, response: ScaleResponse): Result {
  const correct = sameAnswer(exercise, response.typeId, exercise.typeId);
  const asked = scaleType(exercise.typeId);
  const on = pitchName(exercise.root, false);
  // Explain why an equivalent descending name counted.
  const twin = correct && response.typeId !== exercise.typeId
    ? ` Coming down, ${scaleType(response.typeId).name} is the same notes.`
    : '';
  return {
    correct,
    feedback: correct
      ? `Yes — ${asked.name}, on ${on}.${twin}`
      : `That was ${asked.name}, on ${on}.`,
    outcomes: [
      {
        item: `scale:${exercise.typeId}` as ItemId,
        correct,
        // Several buttons can be right where two names are one sound.
        chance: guessChance(
          exercise.choices.length,
          exercise.choices.filter((id) => sameAnswer(exercise, id, exercise.typeId)).length,
        ),
        latencyMs: response.latencyMs,
      },
    ],
  };
}

/** Seconds between note onsets, and how long each is held. */
const STEP = 0.26;

/** The scale in the direction asked for; up-and-back sounds the top note once. */
export function scaleVoices(exercise: ScaleExercise): Voice[] {
  return voicesOf(exercise.typeId, exercise.root, exercise.direction);
}

/** Another offered type on the question's root and direction, to compare a wrong answer by ear. */
export function scaleAnswerVoices(exercise: ScaleExercise, typeId: string): Voice[] {
  return voicesOf(typeId, exercise.root, exercise.direction);
}

// Coming down, a type plays its descending form, so melodic minor falls as natural minor.
function voicesOf(typeId: string, root: Pitch, direction: ScaleDirection): Voice[] {
  const type = scaleType(typeId);
  const octave = (pitches: readonly Pitch[]) => [...pitches, octaveAbove(pitches[0])];
  const up = octave(spellScale(root, type));
  const down = octave(spellScale(root, descendingType(type))).reverse();
  const order = direction === 'up' ? up
    : direction === 'down' ? down
      : [...up, ...down.slice(1)];
  return schedule(
    order.map((pitch) => ({ midis: [midiOf(pitch)] })),
    { eventGap: STEP, rollGap: 0, hold: STEP * 1.6 },
  );
}

/**
 * Whether two types are the same answer here: only when listening to a
 * descending scale, where their notes are identical.
 */
export function sameAnswer(exercise: ScaleExercise, a: string, b: string): boolean {
  if (a === b) return true;
  if (exercise.presentation !== 'listen' || exercise.direction !== 'down') return false;
  return descendingType(scaleType(a)).id === descendingType(scaleType(b)).id;
}

function octaveAbove(pitch: Pitch): Pitch {
  return { ...pitch, octave: pitch.octave + 1 };
}

/** The scale on a staff, closing on the octave, with no key signature since that would give it away. */
export function scaleScoreSpec(exercise: ScaleExercise): ScoreSpec {
  const pitches = [...exercise.pitches, octaveAbove(exercise.pitches[0])];
  return {
    notes: pitches.map((p) => ({ pitches: [p], value: noteValue('q') })),
    clef: exercise.clef,
  };
}

export function scaleQuestionSpec(exercise: ScaleExercise): ScoreSpec | null {
  return exercise.presentation === 'read' ? scaleScoreSpec(exercise) : null;
}

function coerceTypes(value: unknown, fallback: readonly string[]): readonly string[] {
  if (!Array.isArray(value)) return fallback;
  const kept = SCALE_TYPES.filter((t) => value.includes(t.id)).map((t) => t.id);
  return kept.length ? kept : fallback;
}

export function coerceScaleSettings(stored: unknown): ScaleSettings {
  const raw = (typeof stored === 'object' && stored !== null ? stored : {}) as Record<string, unknown>;
  const direction = raw.direction as ScaleDirection;
  return {
    presentation: coercePresentation(raw.presentation, SCALE_MODES),
    types: coerceTypes(raw.types, SCALE_DEFAULTS.types),
    direction: direction in DIRECTION_LABELS ? direction : SCALE_DEFAULTS.direction,
    clef: CLEFS.includes(raw.clef as Clef) ? raw.clef as Clef : SCALE_DEFAULTS.clef,
    transpose: raw.transpose !== false,
  };
}

export const scaleSettingsSchema: SettingsSchema<ScaleSettings> = {
  defaults: SCALE_DEFAULTS,
  coerce: coerceScaleSettings,
  fields: [
    presentationField(SCALE_MODES),
    {
      // No preset picker beside the chips: the two drift out of step (ADR 0027).
      kind: 'multi', id: 'types', label: 'Scales',
      options: SCALE_TYPES.map((t) => ({ id: t.id, label: t.name })),
      selected: (s) => s.types,
      apply: (s, options) => (options.length === 0 ? s : {
        ...s, types: coerceTypes(options, s.types),
      }),
    },
    {
      kind: 'choice', id: 'direction', label: 'Played',
      // Nothing is played when the scale is read.
      relevant: (s) => s.presentation === 'listen',
      options: (['up', 'down', 'updown'] as ScaleDirection[])
        .map((d) => ({ id: d, label: DIRECTION_LABELS[d] })),
      selected: (s) => s.direction,
      apply: (s, option) => ({
        ...s,
        direction: option in DIRECTION_LABELS ? option as ScaleDirection : s.direction,
      }),
    },
    {
      kind: 'toggle', id: 'transpose', label: 'Start from a different note each time',
      group: 'How it is set',
      selected: (s) => s.transpose,
      apply: (s, on) => ({ ...s, transpose: on }),
    },
    {
      kind: 'choice', id: 'clef', label: 'Clef',
      // Only the read question uses a clef.
      relevant: (s) => s.presentation === 'read',
      options: CLEFS.map((c) => ({ id: c, label: c[0].toUpperCase() + c.slice(1) })),
      selected: (s) => s.clef,
      apply: (s, option) => ({
        ...s, clef: CLEFS.includes(option as Clef) ? option as Clef : s.clef,
      }),
    },
  ],
};
