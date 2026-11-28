import { makeRng, pick } from '../../theory/rng';
import {
  CHORD_TYPES, INVERSION_LABELS, chord, chordSymbol, chordType, voiceChord, type ChordType,
} from '../../theory/chord';
import { midiOf, parsePitch, pitchName, type Pitch } from '../../theory/pitch';
import { noteValue } from '../../theory/meter';
import { schedule } from '../../audio/output/schedule';
import type { Voice } from '../../audio/output/synth';
import type { Clef, ScoreSpec } from '../render/toVexflow';
import { coercePresentation, guessChance, presentationField } from '../types';
import type {
  BaseSettings, ExerciseBase, ExerciseSpec, ItemId, Result, SettingsSchema,
} from '../types';

/*
  Chord qualities, named by ear or read off the staff. The question is the
  quality, so the root moves. Inversions are an optional second question,
  asked through a separate setting.
*/

/** The modes this exercise can serve, for its field and its coercion alike. */
const CHORD_MODES = ['listen', 'read'] as const;

export const CHORD_EXERCISE_ID = 'chord-id';

export const CLEFS: readonly Clef[] = ['treble', 'bass', 'alto', 'tenor'];

/** How the notes arrive: together, or one after another. */
export type ChordSounding = 'block' | 'arpeggio';

export const SOUNDING_LABELS: Record<ChordSounding, string> = {
  block: 'All at once',
  arpeggio: 'One note at a time',
};

/** The default types, the four triads: a starting point, not a tier (ADR 0027). */
const STARTING_TYPES = ['maj', 'min', 'dim', 'aug'];

export interface ChordSettings extends BaseSettings {
  /** Which chord qualities may be asked. Never empty; the panel refuses that. */
  types: readonly string[];
  /** Which roots to build on, by sounding pitch name. Empty is all twelve. */
  roots: readonly string[];
  /** Ask which note is in the bass as well; off by default as the harder question. */
  inversions: boolean;
  sounding: ChordSounding;
  /** Drop-2 rather than a bare stack: what a pianist's hand actually does. */
  openVoicing: boolean;
  clef: Clef;
}

export interface ChordExercise extends ExerciseBase {
  readonly type: typeof CHORD_EXERCISE_ID;
  readonly typeId: string;
  readonly root: Pitch;
  readonly inversion: number;
  /** The sounding voicing, which is also what the answer staff draws. */
  readonly pitches: readonly Pitch[];
  readonly sounding: ChordSounding;
  /** Drop-2 or close, kept so another chord can be voiced the same way. */
  readonly open: boolean;
  readonly clef: Clef;
  readonly choices: readonly string[];
  /** Offered only when the exercise is asking about the bass. */
  readonly inversionChoices: readonly number[];
}

export interface ChordResponse {
  typeId: string;
  /** Absent when inversions are not being asked about. */
  inversion?: number;
  latencyMs?: number;
}

export const CHORD_DEFAULTS: ChordSettings = {
  presentation: 'listen',
  types: STARTING_TYPES,
  inversions: false,
  sounding: 'block',
  openVoicing: false,
  clef: 'treble',
  roots: [],
};

// One spelling per sounding root, avoiding double accidentals in altered qualities.
const ROOTS: readonly Pitch[] = [
  'C3', 'Db3', 'D3', 'Eb3', 'E3', 'F3', 'F#3', 'G3', 'Ab3', 'A3', 'Bb3', 'B3',
].map(parsePitch);

export function allowedTypes(settings: ChordSettings): ChordType[] {
  const wanted = settings.types.length ? settings.types : CHORD_DEFAULTS.types;
  // Filtered from CHORD_TYPES so buttons follow the catalogue's order.
  return CHORD_TYPES.filter((t) => wanted.includes(t.id));
}

/**
 * The item id: the quality, plus the inversion only when it is asked, since
 * the two are different skills.
 */
export function chordItemId(typeId: string, inversion: number | null): ItemId {
  return (inversion === null || inversion === 0
    ? `chord:${typeId}`
    : `chord:${typeId}:inv${inversion}`) as ItemId;
}

/** How many inversions a quality has: one per tone, root position included. */
export function inversionsOf(type: ChordType): number[] {
  return type.semitones.map((_, i) => i);
}

export function chordItems(settings: ChordSettings): readonly ItemId[] {
  return allowedTypes(settings).flatMap((t) => (settings.inversions
    ? inversionsOf(t).map((inv) => chordItemId(t.id, inv))
    : [chordItemId(t.id, null)]));
}

export function generateChord(spec: ExerciseSpec<ChordSettings>): ChordExercise {
  const rng = makeRng(spec.seed);
  const settings = spec.settings;
  const types = allowedTypes(settings);
  // The wish names a quality and maybe an inversion; both are aimed exactly.
  const wished = types.find((t) => chordItemId(t.id, null) === spec.prefer
    || inversionsOf(t).some((inv) => chordItemId(t.id, inv) === spec.prefer));
  const chosen = wished
    ?? (types.length > 0 ? pick(rng, types) : chordType(CHORD_DEFAULTS.types[0]));
  // Empty means all twelve, the same rule the other multi-selects follow.
  const allowedRoots = settings.roots.length
    ? ROOTS.filter((r) => settings.roots.includes(pitchName(r, true)))
    : ROOTS;
  const root = pick(rng, allowedRoots.length ? allowedRoots : ROOTS);
  const inversions = inversionsOf(chosen);
  const wishedInversion = settings.inversions
    ? inversions.find((inv) => chordItemId(chosen.id, inv) === spec.prefer)
    : undefined;
  const inversion = wishedInversion
    ?? (settings.inversions ? pick(rng, inversions) : 0);
  const voiced = voiceChord(chord(root, chosen, inversion), { open: settings.openVoicing });

  return {
    type: CHORD_EXERCISE_ID,
    seed: spec.seed,
    presentation: settings.presentation,
    items: [chordItemId(chosen.id, settings.inversions ? inversion : null)],
    typeId: chosen.id,
    root,
    inversion,
    pitches: voiced,
    sounding: settings.sounding,
    open: settings.openVoicing,
    clef: settings.clef,
    choices: types.map((t) => t.id),
    inversionChoices: settings.inversions ? inversions : [],
  };
}

export function gradeChord(exercise: ChordExercise, response: ChordResponse): Result {
  const asking = exercise.inversionChoices.length > 0;
  const rightQuality = response.typeId === exercise.typeId;
  const rightBass = !asking || response.inversion === exercise.inversion;
  const correct = rightQuality && rightBass;

  const type = chordType(exercise.typeId);
  // `chordSymbol` names the bass of an inverted chord ("Am/E").
  const symbol = chordSymbol(chord(exercise.root, type, exercise.inversion));
  const position = asking ? `, ${INVERSION_LABELS[exercise.inversion]}` : '';
  // A malformed response may carry an inversion this chord lacks.
  const said = INVERSION_LABELS[response.inversion ?? -1] ?? 'something else';

  return {
    correct,
    feedback: correct
      ? `Yes — ${symbol}${position}.`
      // Right quality, wrong bass is said apart from a plain miss.
      : rightQuality
        ? `${type.name} was right. It was ${INVERSION_LABELS[exercise.inversion]}, not `
          + `${said} — ${symbol}.`
        : `That was ${type.name}${position} — ${symbol}.`,
    outcomes: [
      {
        item: chordItemId(exercise.typeId, asking ? exercise.inversion : null),
        correct,
        // Both halves have to be right when the bass is asked as well.
        chance: guessChance(
          exercise.choices.length * (asking ? exercise.inversionChoices.length : 1),
        ),
        latencyMs: response.latencyMs,
      },
    ],
  };
}

/** Seconds between onsets when arpeggiated, and how long the chord rings. */
const ARPEGGIO_GAP = 0.3;
const HOLD = 1.8;

export function chordVoicesFor(exercise: ChordExercise): Voice[] {
  return voicesOf(exercise.pitches, exercise.sounding);
}

/**
 * Another offered chord, sounded on the question's root, voicing and sounding,
 * to compare a wrong answer by ear. An inversion the chord lacks falls to its highest.
 */
export function chordAnswerVoices(
  exercise: ChordExercise,
  typeId: string,
  inversion: number,
): Voice[] {
  const type = chordType(typeId);
  const at = Math.min(inversion, type.semitones.length - 1);
  const pitches = voiceChord(chord(exercise.root, type, at), { open: exercise.open });
  return voicesOf(pitches, exercise.sounding);
}

function voicesOf(pitches: readonly Pitch[], sounding: ChordSounding): Voice[] {
  const midis = pitches.map(midiOf);
  if (sounding === 'arpeggio') {
    return schedule(
      midis.map((midi) => ({ midis: [midi] })),
      { eventGap: ARPEGGIO_GAP, rollGap: 0, hold: ARPEGGIO_GAP * 2.2 },
    );
  }
  return schedule([{ midis }], { eventGap: 0, rollGap: 0, hold: HOLD });
}

/** The chord as it sounded, so what is drawn is what was heard. */
export function chordScoreSpec(exercise: ChordExercise): ScoreSpec {
  return {
    notes: [{ pitches: [...exercise.pitches], value: noteValue('w') }],
    clef: exercise.clef,
  };
}

export function chordQuestionSpec(exercise: ChordExercise): ScoreSpec | null {
  return exercise.presentation === 'read' ? chordScoreSpec(exercise) : null;
}

function coerceTypes(value: unknown, fallback: readonly string[]): readonly string[] {
  if (!Array.isArray(value)) return fallback;
  const kept = CHORD_TYPES.filter((t) => value.includes(t.id)).map((t) => t.id);
  return kept.length ? kept : fallback;
}

export function coerceChordSettings(stored: unknown): ChordSettings {
  const raw = (typeof stored === 'object' && stored !== null ? stored : {}) as Record<string, unknown>;
  const sounding = raw.sounding as ChordSounding;
  return {
    presentation: coercePresentation(raw.presentation, CHORD_MODES),
    types: coerceTypes(raw.types, CHORD_DEFAULTS.types),
    inversions: raw.inversions === true,
    sounding: sounding in SOUNDING_LABELS ? sounding : CHORD_DEFAULTS.sounding,
    openVoicing: raw.openVoicing === true,
    clef: CLEFS.includes(raw.clef as Clef) ? raw.clef as Clef : CHORD_DEFAULTS.clef,
    roots: Array.isArray(raw.roots)
      ? raw.roots.filter((r): r is string => typeof r === 'string') : [],
  };
}

export const chordSettingsSchema: SettingsSchema<ChordSettings> = {
  defaults: CHORD_DEFAULTS,
  coerce: coerceChordSettings,
  fields: [
    presentationField(CHORD_MODES),
    {
      kind: 'multi', id: 'roots', label: 'Roots',
      // The id carries the octave; the label is the engraved name, as the registry guard requires.
      options: ROOTS.map((r) => ({
        id: pitchName(r, true),
        label: pitchName(r, false).replace('b', '♭').replace('#', '♯'),
      })),
      selected: (s) => (s.roots.length ? s.roots : ROOTS.map((r) => pitchName(r, true))),
      apply: (s, options) => (options.length === 0 ? s : { ...s, roots: [...options] }),
    },
    {
      kind: 'multi', id: 'types', label: 'Chords',
      options: CHORD_TYPES.map((t) => ({ id: t.id, label: t.name })),
      selected: (s) => s.types,
      apply: (s, options) => (options.length === 0 ? s : {
        ...s, types: coerceTypes(options, s.types),
      }),
    },
    {
      kind: 'toggle', id: 'inversions', label: 'Which note is in the bass',
      // Its own caption: it changes what is asked, not what may be generated.
      group: 'Also ask',
      selected: (s) => s.inversions,
      apply: (s, on) => ({ ...s, inversions: on }),
    },
    {
      kind: 'choice', id: 'sounding', label: 'Played',
      relevant: (s) => s.presentation === 'listen',
      options: (['block', 'arpeggio'] as ChordSounding[])
        .map((v) => ({ id: v, label: SOUNDING_LABELS[v] })),
      selected: (s) => s.sounding,
      apply: (s, option) => ({
        ...s,
        sounding: option in SOUNDING_LABELS ? option as ChordSounding : s.sounding,
      }),
    },
    {
      kind: 'toggle', id: 'openVoicing', label: 'Spread the voicing (drop-2)',
      group: 'How it sounds',
      selected: (s) => s.openVoicing,
      apply: (s, on) => ({ ...s, openVoicing: on }),
    },
    {
      kind: 'choice', id: 'clef', label: 'Clef',
      relevant: (s) => s.presentation === 'read',
      options: CLEFS.map((c) => ({ id: c, label: c[0].toUpperCase() + c.slice(1) })),
      selected: (s) => s.clef,
      apply: (s, option) => ({
        ...s, clef: CLEFS.includes(option as Clef) ? option as Clef : s.clef,
      }),
    },
  ],
};
