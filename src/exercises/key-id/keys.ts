import { makeRng, pick } from '../../theory/rng';
import { ALL_KEYS, type Key, type Mode, keyId, keyName, relativeKey, signatureLetters } from '../../theory/key';
import type { Clef, ScoreSpec } from '../render/toVexflow';
import type {
  BaseSettings, ExerciseBase, ExerciseSpec, ItemId, Result, SettingsSchema,
} from '../types';
import { guessChance } from '../types';

/**
 * Key identification: read a key signature and name the key.
 *
 * A signature does not name a key (two sharps is D major and B minor), so the
 * question always names the mode and the choices are restricted to it.
 */

export const KEY_EXERCISE_ID = 'key-id';

export const CLEFS: readonly Clef[] = ['treble', 'bass', 'alto', 'tenor'];

// Signature reading only. Hearing the key needs absolute pitch (ADR 0028),
// and naming the key of a written-out scale is just reading its first note.

export interface KeySettings extends BaseSettings {
  /** How far round the circle to go: 0 is C major alone, 7 is all fifteen. */
  maxAccidentals: number;
  /** Which modes may be asked about. */
  modes: readonly Mode[];
  clefs: readonly Clef[];
}

export interface KeyExercise extends ExerciseBase {
  readonly type: typeof KEY_EXERCISE_ID;
  readonly keyId: string;
  readonly mode: Mode;
  readonly clef: Clef;
  /** Every key of the asked-for mode within the accidental limit, as answer options. */
  readonly choices: readonly string[];
}

export interface KeyResponse {
  keyId: string;
}

/** How far round the circle the questions can reach, as an accidental count. */
export const MAX_ACCIDENTALS = 7;

/** Key identification is a reading exercise only: by ear it needs absolute pitch (ADR 0028). */
export const KEY_DEFAULTS: KeySettings = {
  maxAccidentals: 2,
  presentation: 'read',
  modes: ['major'],
  clefs: ['treble'],
};

/** Keys askable within the limit, in circle-of-fifths order. */
function keyPool(settings: KeySettings, mode: Mode): Key[] {
  return ALL_KEYS
    .filter((k) => k.mode === mode && Math.abs(k.accidentals) <= settings.maxAccidentals)
    .sort((a, b) => a.accidentals - b.accidentals);
}

/**
 * Every key and signature these settings can ask about.
 *
 * Both are tested: learning two sharps from B minor counts in D major too.
 * Built from `keyPool`, the same function `generate` draws from.
 */
export function keyItems(settings: KeySettings): readonly ItemId[] {
  const modes = settings.modes.length ? settings.modes : KEY_DEFAULTS.modes;
  const items = new Set<ItemId>();
  for (const mode of modes) {
    for (const key of keyPool(settings, mode)) {
      items.add(`key:${keyId(key)}` as ItemId);
      items.add(`signature:${key.accidentals}` as ItemId);
    }
  }
  return [...items];
}

export function generateKey(spec: ExerciseSpec<KeySettings>): KeyExercise {
  const rng = makeRng(spec.seed);
  // Generation must not fall over on a stored empty list from an older release.
  const modes: readonly Mode[] = spec.settings.modes.length ? spec.settings.modes : KEY_DEFAULTS.modes;
  const clefs: readonly Clef[] = spec.settings.clefs.length ? spec.settings.clefs : KEY_DEFAULTS.clefs;
  const clef = pick(rng, clefs);

  // Honour the scheduler's wish exactly: a `key:` wish names one key, a
  // `signature:` wish is met by either key carrying that signature.
  const askable = modes.flatMap((m) => keyPool(spec.settings, m).map((k) => ({ m, k })));
  const wished = askable.find(({ k }) => `key:${keyId(k)}` === spec.prefer
    || `signature:${k.accidentals}` === spec.prefer);

  const mode = wished?.m ?? pick(rng, modes);
  // Six flats and six sharps are different signatures, so nothing collapses here.
  const pool = keyPool(spec.settings, mode);
  const key = wished?.k ?? pick(rng, pool);

  const items: ItemId[] = [
    `key:${keyId(key)}` as ItemId,
    // Shared with the relative key, so learning it in one mode counts in the other.
    `signature:${key.accidentals}` as ItemId,
  ];

  return {
    type: KEY_EXERCISE_ID,
    seed: spec.seed,
    presentation: spec.settings.presentation,
    items,
    keyId: keyId(key),
    mode,
    clef,
    choices: pool.map(keyId),
  };
}

export function gradeKey(exercise: KeyExercise, response: KeyResponse): Result {
  const correct = response.keyId === exercise.keyId;
  const asked = ALL_KEYS.find((k) => keyId(k) === exercise.keyId)!;
  const relative = relativeKey(asked);
  const letters = signatureLetters(asked);
  const described = letters.length === 0
    ? 'no sharps and no flats'
    : `${letters.length} ${asked.accidentals > 0 ? 'sharp' : 'flat'}${letters.length > 1 ? 's' : ''} (${letters.join(' ')})`;
  return {
    correct,
    feedback: correct
      ? `Yes — ${described} is ${keyName(asked)}, and ${keyName(relative)} alongside it.`
      : `That signature is ${described}: ${keyName(asked)}. Its relative is ${keyName(relative)}.`,
    outcomes: [
      { item: `key:${exercise.keyId}` as ItemId, correct, chance: guessChance(exercise.choices.length) },
      {
        item: `signature:${asked.accidentals}` as ItemId,
        correct,
        chance: guessChance(exercise.choices.length),
      },
    ],
  };
}

/**
 * The question, engraved: a stave carrying the signature and nothing else.
 *
 * No notes on purpose: the signature is the only thing being read.
 */
export function keyScoreSpec(exercise: KeyExercise): ScoreSpec {
  const key = ALL_KEYS.find((k) => keyId(k) === exercise.keyId)!;
  return { notes: [], clef: exercise.clef, key };
}

/** What the question itself shows, which is the whole of it here. */
export function keyQuestionSpec(exercise: KeyExercise): ScoreSpec | null {
  return keyScoreSpec(exercise);
}

function coerceModes(value: unknown): readonly Mode[] {
  const all: Mode[] = ['major', 'minor'];
  if (!Array.isArray(value)) return KEY_DEFAULTS.modes;
  const kept = all.filter((m) => value.includes(m));
  return kept.length ? kept : KEY_DEFAULTS.modes;
}

function coerceClefs(value: unknown): readonly Clef[] {
  if (!Array.isArray(value)) return KEY_DEFAULTS.clefs;
  const kept = CLEFS.filter((c) => value.includes(c));
  return kept.length ? kept : KEY_DEFAULTS.clefs;
}

export function coerceKeySettings(stored: unknown): KeySettings {
  const raw = (typeof stored === 'object' && stored !== null ? stored : {}) as Record<string, unknown>;
  return {
    maxAccidentals: clampAccidentals(raw.maxAccidentals),
    // Always read. A stored `listen` is from a release with an ear mode.
    presentation: 'read',
    modes: coerceModes(raw.modes),
    clefs: coerceClefs(raw.clefs),
  };
}

/** Every limit the circle has, so none of them is unaskable. */
export const ACCIDENTAL_CHOICES: readonly number[] =
  Array.from({ length: MAX_ACCIDENTALS + 1 }, (_, n) => n);

/** The number only; the field's caption carries the sense. */
function accidentalLabel(n: number): string {
  return String(n);
}

function clampAccidentals(value: unknown): number {
  const n = Number(value);
  return Number.isInteger(n) && n >= 0 && n <= MAX_ACCIDENTALS ? n : KEY_DEFAULTS.maxAccidentals;
}

export const keySettingsSchema: SettingsSchema<KeySettings> = {
  defaults: KEY_DEFAULTS,
  coerce: coerceKeySettings,
  fields: [
    // No presentation or source control: each would offer only one real option.
    {
      kind: 'choice', id: 'maxAccidentals', label: 'Up to how many accidentals',
      options: ACCIDENTAL_CHOICES.map((n) => ({ id: String(n), label: accidentalLabel(n) })),
      selected: (s) => String(s.maxAccidentals),
      apply: (s, option) => ({ ...s, maxAccidentals: clampAccidentals(Number(option)) }),
    },
    {
      kind: 'multi', id: 'modes', label: 'Asked about',
      options: [
        { id: 'major', label: 'Major keys' },
        { id: 'minor', label: 'Minor keys' },
      ],
      // Refuse the empty set: unticking the last mode is a slip.
      selected: (s) => s.modes,
      apply: (s, options) => (options.length === 0 ? s : { ...s, modes: coerceModes(options) }),
    },
    {
      kind: 'multi', id: 'clefs', label: 'Clefs',
      // No staff is drawn for a heard question (ADR 0020).
      relevant: (s) => s.presentation === 'read',
      options: CLEFS.map((c) => ({ id: c, label: c[0].toUpperCase() + c.slice(1) })),
      selected: (s) => s.clefs,
      apply: (s, options) => (options.length === 0 ? s : { ...s, clefs: coerceClefs(options) }),
    },
  ],
};
