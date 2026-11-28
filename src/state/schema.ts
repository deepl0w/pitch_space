import type { CaptureStyle, ItemId, ItemOutcome, Presentation } from '../exercises/types';
import { assertStepsCoverVersions, type MigrationStep, type Versioned } from './migrate';
import { DEFAULT_INSTRUMENT_ID, isInstrumentId } from '../audio/output/instruments';

/**
 * Every shape this app writes to a user's device, with its version. Kept in
 * one file so a shape and its version and migrations cannot drift apart.
 */

/* -- settings ------------------------------------------------------------- */

/** Unchanged by the rename to Pitch Space, for the reason `DB_NAME` gives. */
export const SETTINGS_KEY = 'music-practice:settings';
export const SETTINGS_SCHEMA = 3;

/** Where an input-latency correction came from: measured, or typed by the user. */
export type LatencySource = 'measured' | 'manual';

export interface AudioSettings {
  /** Round-trip latency in milliseconds, or null for not measured. Null is not zero (ADR 0018). */
  inputLatencyMs: number | null;
  /** Null exactly when `inputLatencyMs` is. */
  source: LatencySource | null;
  /** Epoch milliseconds, so a stale calibration can be noticed. */
  measuredAt: number | null;
}

interface SettingsDocV1 {
  /**
   * Per-exercise settings, keyed by `ExerciseDefinition.id`. Opaque here: each
   * exercise type owns and coerces its own settings.
   */
  exercises: Record<string, unknown>;
  /** Which exercise the practice screen opens on; null on a first run. */
  lastExercise: string | null;
}

/** Version 2 adds the audio correction. */
export interface SettingsDocV2 extends SettingsDocV1 {
  audio: AudioSettings;
}

/**
 * How the app looks and sounds. Kept apart from `audio`, which is a
 * measurement rather than a preference (ADR 0018).
 */
export interface AppearanceSettings {
  /** `system` follows `prefers-color-scheme`. */
  theme: 'system' | 'light' | 'dark';
  /**
   * Synthesised voice id. Stored as an id so later tuning reaches existing
   * profiles; an unknown id repairs to the default.
   */
  instrument: string;
  /** Output level 0–1, scaling the engine's own master gain rather than full scale. */
  volume: number;
  /**
   * How a played answer is taken: on a press, or from an open microphone.
   * Not part of a line's identity (ADR 0039).
   */
  capture: CaptureStyle;
  /** Which instrument the reference pages draw beside the stave. */
  diagram: Diagram;
}

export type Diagram = 'none' | 'piano' | 'guitar';

export const APPEARANCE_DEFAULTS: AppearanceSettings = {
  theme: 'system', volume: 1, instrument: DEFAULT_INSTRUMENT_ID, capture: 'press',
  diagram: 'none',
};

/** Version 3 adds the preferences that are not about a particular exercise. */
export interface SettingsDocV3 extends SettingsDocV2 {
  appearance: AppearanceSettings;
}

export type SettingsDoc = SettingsDocV3;

/** Nothing measured. The shape every first run and every decline has. */
export const UNCALIBRATED: AudioSettings = {
  inputLatencyMs: null, source: null, measuredAt: null,
};

/**
 * A fresh defaults document. Spreading {@link SETTINGS_DEFAULTS} would share
 * its nested `exercises` map between callers.
 */
export function settingsDefaults(): SettingsDoc {
  return {
    exercises: {}, lastExercise: null,
    audio: { ...UNCALIBRATED }, appearance: { ...APPEARANCE_DEFAULTS },
  };
}

/** The defaults as a value, for comparison. Call {@link settingsDefaults} to own one. */
export const SETTINGS_DEFAULTS: SettingsDoc = settingsDefaults();

/**
 * `steps[n - 1]` takes a version-`n` document to version `n + 1`, so a
 * release that bumps {@link SETTINGS_SCHEMA} without appending a step fails
 * here rather than in the field.
 */
export const SETTINGS_MIGRATIONS: readonly MigrationStep[] = [
  // 1 -> 2: no v1 user could have calibrated, so null (not zero) is accurate.
  (data) => ({ ...(data as Record<string, unknown>), audio: { ...UNCALIBRATED } }),
  // 2 -> 3: no v2 user had expressed a preference, so defaults are accurate.
  (data) => ({
    ...(data as Record<string, unknown>), appearance: { ...APPEARANCE_DEFAULTS },
  }),
];

/**
 * Repair towards the defaults, field by field. Unknown keys under `exercises`
 * are kept: they may belong to an exercise type this build does not have.
 */
export function coerceSettings(data: unknown): SettingsDoc {
  if (typeof data !== 'object' || data === null) return settingsDefaults();
  const doc = data as Partial<SettingsDocV3>;
  const exercises = typeof doc.exercises === 'object' && doc.exercises !== null
    ? { ...doc.exercises }
    : {};
  return {
    exercises,
    lastExercise: typeof doc.lastExercise === 'string' ? doc.lastExercise : null,
    audio: coerceAudio(doc.audio),
    appearance: coerceAppearance(doc.appearance),
  };
}

// Field by field, because these are independent preferences (unlike coerceAudio).
function coerceAppearance(value: unknown): AppearanceSettings {
  if (typeof value !== 'object' || value === null) return { ...APPEARANCE_DEFAULTS };
  const a = value as Partial<AppearanceSettings>;
  const theme = a.theme === 'light' || a.theme === 'dark' || a.theme === 'system'
    ? a.theme : APPEARANCE_DEFAULTS.theme;
  // A stored NaN would silence the app with no way back from the slider.
  const volume = typeof a.volume === 'number' && Number.isFinite(a.volume)
    ? Math.min(1, Math.max(0, a.volume))
    : APPEARANCE_DEFAULTS.volume;
  // No version bump needed: a missing or retired id simply repairs to the default.
  const instrument = isInstrumentId(a.instrument)
    ? a.instrument : APPEARANCE_DEFAULTS.instrument;
  const capture = a.capture === 'continuous' || a.capture === 'press'
    ? a.capture : APPEARANCE_DEFAULTS.capture;
  const diagram = a.diagram === 'piano' || a.diagram === 'guitar' || a.diagram === 'none'
    ? a.diagram : APPEARANCE_DEFAULTS.diagram;
  return { theme, volume, instrument, capture, diagram };
}

/**
 * Repairs towards uncalibrated completely: the three fields are one fact, and
 * a latency without its source must not survive. Any inconsistency resets all three.
 */
function coerceAudio(value: unknown): AudioSettings {
  if (typeof value !== 'object' || value === null) return { ...UNCALIBRATED };
  const a = value as Partial<AudioSettings>;

  const ms = typeof a.inputLatencyMs === 'number' && Number.isFinite(a.inputLatencyMs)
    ? a.inputLatencyMs : null;
  const source = a.source === 'measured' || a.source === 'manual' ? a.source : null;
  if (ms === null || source === null) return { ...UNCALIBRATED };

  // Negative is not a latency, and over 500 ms should have been refused.
  if (ms < 0 || ms > 500) return { ...UNCALIBRATED };

  const measuredAt = typeof a.measuredAt === 'number' && Number.isFinite(a.measuredAt)
    ? a.measuredAt : null;
  return { inputLatencyMs: ms, source, measuredAt };
}

/* -- attempts ------------------------------------------------------------- */

export const ATTEMPT_SCHEMA = 5;

/**
 * One answered exercise: the evidence a scheduler will derive its state from.
 * See ADR 0007 for why attribution is per item.
 */
export interface AttemptV1 {
  id: string;
  /** `ExerciseDefinition.id`. */
  exerciseType: string;
  /** With `settings`, reproduces exactly what the user saw (ADR 0002, ADR 0005). */
  seed: number;
  settings: unknown;
  /** Epoch milliseconds. */
  startedAt: number;
  answeredAt: number;
  /** Every item the rendering contained, whether or not it was tested. */
  items: ItemId[];
  /** Only the items this response tested, with per-item credit and latency. */
  outcomes: ItemOutcome[];
  /** The exercise as a whole; not derivable from `outcomes` in general. */
  correct: boolean;
}

/** Version 2 adds the presentation. Separate types so the migration alone knows the old shape. */
export interface AttemptV2 extends AttemptV1 {
  /** Read or heard: a named field because progress is tracked per presentation (ADR 0010). */
  presentation: Presentation;
}

/**
 * Version 3 adds the answer space the question was drawn from (ADR 0039).
 * Optional: an older row cannot be given one without calling today's `items`
 * on old settings, so it is kept but joins no line.
 */
export interface AttemptV3 extends AttemptV2 {
  /** Everything the settings could have asked, as `items(settings)` returned it; not `items`, which is a subset. */
  askable?: readonly ItemId[];
}

/**
 * Version 4 adds the item the schedule asked for, if any. Needed to reproduce
 * a question (ADR 0002) and to record a declined wish (ADR 0037).
 */
export interface AttemptV4 extends AttemptV3 {
  wished?: ItemId;
}

/**
 * Version 5 adds `ItemOutcome.chance`. Earlier rows lack it and are credited
 * in full, as they were before.
 */
export type AttemptV5 = AttemptV4;

export type Attempt = AttemptV5;

export const ATTEMPT_MIGRATIONS: readonly MigrationStep[] = [
  // 1 -> 2: before the field existed every attempt was heard, unless a late
  // v1 row recorded `presentation` inside `settings`.
  (data) => {
    const a = data as Record<string, unknown>;
    const stored = (a.settings as { presentation?: unknown } | null)?.presentation;
    return { ...a, presentation: stored === 'read' ? 'read' : 'listen' };
  },
  // 2 -> 3: deliberately nothing; see AttemptV3.
  (data) => data,
  // 3 -> 4: no earlier row was generated from a wish.
  (data) => data,
  // 4 -> 5: an outcome without a chance is credited in full.
  (data) => data,
];

/**
 * The row as IndexedDB stores it. Key and index fields are copied out of the
 * payload so a payload version change never forces an index rebuild.
 */
export interface AttemptRow extends Versioned<unknown> {
  id: string;
  answeredAt: number;
}

/**
 * Stamp an attempt with the current version, after checking it reads back at
 * that version. A row stamped current but malformed could never be migrated,
 * so fail loudly at the write instead.
 */
export function attemptRow(attempt: Attempt): AttemptRow {
  coerceAttempt(attempt);
  return { v: ATTEMPT_SCHEMA, data: attempt, id: attempt.id, answeredAt: attempt.answeredAt };
}

function isOutcome(value: unknown): value is ItemOutcome {
  if (typeof value !== 'object' || value === null) return false;
  const o = value as Partial<ItemOutcome>;
  return typeof o.item === 'string' && typeof o.correct === 'boolean'
    && (o.latencyMs === undefined || typeof o.latencyMs === 'number')
    && (o.chance === undefined
      || (typeof o.chance === 'number' && o.chance >= 0 && o.chance <= 1));
}

/**
 * Every presentation that may appear in a stored attempt. Its own list, not
 * the UI labels: removing a mode from the UI must not break its history (ADR 0010).
 */
const STORED_PRESENTATIONS: readonly Presentation[] = ['read', 'listen'];

// A predicate rather than a bare `includes`, so the check narrows without a cast.
function isStoredPresentation(value: unknown): value is Presentation {
  return STORED_PRESENTATIONS.includes(value as Presentation);
}

/**
 * Throws rather than repairing, unlike {@link coerceSettings}: fabricating a
 * history row would feed the schedule evidence nobody produced.
 */
export function coerceAttempt(data: unknown): Attempt {
  if (typeof data !== 'object' || data === null) throw new Error('Attempt is not an object');
  const a = data as Partial<AttemptV5>;
  if (typeof a.id !== 'string' || a.id === '') throw new Error('Attempt has no id');
  if (typeof a.exerciseType !== 'string') throw new Error(`Attempt ${a.id} has no exercise type`);
  // Checked against the list so a new presentation only needs adding there.
  if (!isStoredPresentation(a.presentation)) {
    throw new Error(`Attempt ${a.id} has no presentation`);
  }
  // `typeof` as well, because `Number.isFinite` does not narrow away `undefined`.
  if (typeof a.seed !== 'number' || !Number.isFinite(a.seed)) {
    throw new Error(`Attempt ${a.id} has no seed`);
  }
  if (typeof a.startedAt !== 'number' || !Number.isFinite(a.startedAt)
    || typeof a.answeredAt !== 'number' || !Number.isFinite(a.answeredAt)) {
    throw new Error(`Attempt ${a.id} has no timestamps`);
  }
  if (!Array.isArray(a.items) || !a.items.every((i): i is ItemId => typeof i === 'string')) {
    throw new Error(`Attempt ${a.id} has no item list`);
  }
  if (!Array.isArray(a.outcomes) || !a.outcomes.every(isOutcome)) {
    throw new Error(`Attempt ${a.id} has unreadable outcomes`);
  }
  if (typeof a.correct !== 'boolean') throw new Error(`Attempt ${a.id} has no verdict`);
  // Absent is legal (see AttemptV3); malformed is not.
  if (a.askable !== undefined
    && (!Array.isArray(a.askable) || !a.askable.every((i): i is ItemId => typeof i === 'string'))) {
    throw new Error(`Attempt ${a.id} has an unreadable askable set`);
  }
  if (a.wished !== undefined && typeof a.wished !== 'string') {
    throw new Error(`Attempt ${a.id} has an unreadable wish`);
  }
  return {
    id: a.id,
    exerciseType: a.exerciseType,
    seed: a.seed,
    settings: a.settings,
    presentation: a.presentation,
    startedAt: a.startedAt,
    answeredAt: a.answeredAt,
    items: [...a.items],
    outcomes: a.outcomes.map((o) => ({ ...o })),
    correct: a.correct,
    // Spread so an absent set stays absent rather than an explicit `undefined`.
    ...(a.askable === undefined ? {} : { askable: [...a.askable] }),
    ...(a.wished === undefined ? {} : { wished: a.wished }),
  };
}

assertStepsCoverVersions('settings', SETTINGS_SCHEMA, SETTINGS_MIGRATIONS);
assertStepsCoverVersions('attempt', ATTEMPT_SCHEMA, ATTEMPT_MIGRATIONS);
