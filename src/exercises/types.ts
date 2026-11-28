import type { ComponentType, ReactNode } from 'react';
import type { Voice } from '../audio/output/synth';
import type { ScoreSpec } from './render/toVexflow';
import type { Key, Mode } from '../theory/key';
import { pitchName } from '../theory/pitch';

/*
  The contract every exercise type implements. The screen, settings panel and
  attempt log are written against this file, never against one exercise.
  `generate` depends only on its spec (ADR 0002, 0005); `grade` is pure so it
  can be property-tested; `grade` returns per-item outcomes (ADR 0007).
*/

/**
 * A practisable atom as a colon-joined path, e.g. `interval:m3:up`.
 * These key review history, so renaming one orphans it (ADR 0007).
 */
export type ItemId = string;

/** How one item fared in a response; per item so blame localises (ADR 0007). */
export interface ItemOutcome {
  item: ItemId;
  correct: boolean;
  /** Milliseconds from the item becoming answerable to the answer, where known. */
  latencyMs?: number;
  /**
   * The chance a guess would have been right; the streak advances by `1 - chance`.
   * Measured over the answer buttons, not the askable items. Absent counts in full.
   */
  chance?: number;
}

/** The chance of a right guess: `right` correct options among `offered`; an empty list reads as certain. */
export function guessChance(offered: number, right = 1): number {
  return offered <= 0 ? 1 : Math.min(1, right / offered);
}

/** What `grade` says about one response. */
export interface Result {
  correct: boolean;
  /** One line for the user, already phrased. */
  feedback: string;
  /**
   * Only the items this response actually tested. Merely contained items
   * belong in `Exercise.items`, or the schedule would credit untested skills.
   */
  outcomes: readonly ItemOutcome[];
}

/**
 * How a question is put: `read` on the staff in silence, or `listen` with the
 * staff empty until answered. Different skills, so progress is tracked per sense.
 */
export type Presentation = 'read' | 'listen';

/** On-screen names for the two senses. Stored values stay `listen`/`read` (ADR 0010). */
export const PRESENTATION_LABELS: Record<Presentation, string> = {
  listen: 'Listening',
  read: 'Reading',
};

/**
 * The shared presentation control. Pass the same list the definition declares,
 * which `registry.test.ts` checks. Single-presentation exercises omit it.
 */
export function presentationField<S extends BaseSettings>(
  offered: readonly Presentation[],
): SettingField<S> {
  return {
    kind: 'choice',
    id: 'presentation',
    label: 'Mode',
    options: offered.map((id) => ({ id, label: PRESENTATION_LABELS[id] })),
    selected: (settings) => settings.presentation,
    apply: (settings, option) => ({
      ...settings,
      // Narrowed so a stale value cannot select a mode this exercise cannot serve.
      presentation: offered.includes(option as Presentation)
        ? (option as Presentation)
        : offered[0],
    }),
  };
}

/**
 * How a played answer is taken: on request (`press`) or from an always-open
 * microphone (`continuous`). A per-player preference, not part of a line's identity (ADR 0039).
 */
export type CaptureStyle = 'press' | 'continuous';

/** A stored presentation, narrowed to what this exercise offers; falls back to the first offered. */
export function coercePresentation(
  raw: unknown, offered: readonly Presentation[],
): Presentation {
  return offered.find((mode) => mode === raw) ?? offered[0];
}

/** The settings every exercise type shares. */
export interface BaseSettings {
  presentation: Presentation;
}

/** Everything generation may depend on; the seed is minted by the app layer (ADR 0005). */
export interface ExerciseSpec<S> {
  seed: number;
  settings: S;
  /**
   * The item the schedule would like asked: a wish, not a command. The
   * generator aims if it can and the caller reconciles against
   * `exercise.items`. See {@link ExerciseDefinition.aims}.
   */
  prefer?: ItemId;
}

/** What a definition can do about a {@link ExerciseSpec.prefer}. */
export type Aiming =
  /** The item asked for is the item asked. The askable set is a projection of a setting. */
  | 'exact'
  /** The wish narrows the field and cannot close it. */
  | 'lossy'
  /** Not expressible as an input. The wish is ignored, and that is honest. */
  | 'none';

/** What every generated exercise carries, whatever else it carries. */
export interface ExerciseBase {
  /** The {@link ExerciseDefinition.id} that produced it. */
  readonly type: string;
  readonly seed: number;
  /** How this one was asked; fixed at generation so changing the setting cannot change the question. */
  readonly presentation: Presentation;
  /** Every item this rendering contains, tested or not, so "never shown" differs from "not tested". */
  readonly items: readonly ItemId[];
  /** The key the question was asked in, if any. Kept out of item ids so one skill is not split twelve ways. */
  readonly keyId?: string;
}

/* -- settings schema ------------------------------------------------------ */

/**
 * A description of a setting, rendered by one generic panel. Fields read and
 * write through `selected`/`apply` so the panel never needs the stored type.
 */
export type SettingField<S> =
  | {
    kind: 'choice'; id: string; label: string; options: readonly SettingOption[];
    relevant?: FieldRelevance<S>;
    selected(settings: S): string;
    apply(settings: S, option: string): S;
  }
  | {
    kind: 'multi'; id: string; label: string;
    /**
     * The chips to offer. A function where another control constrains them,
     * so an unbuildable combination is never offered.
     */
    options: readonly SettingOption[] | ((settings: S) => readonly SettingOption[]);
    relevant?: FieldRelevance<S>;
    selected(settings: S): readonly string[];
    /** May refuse: an empty pool is not a setting, it is a broken generator. */
    apply(settings: S, options: readonly string[]): S;
  }
  | {
    kind: 'toggle'; id: string; label: string;
    /** Caption for the run of toggles this one opens; set on the first only. */
    group?: string;
    relevant?: FieldRelevance<S>;
    selected(settings: S): boolean;
    apply(settings: S, on: boolean): S;
  };

/** Whether a field can affect the next question; absent means relevant. */
export type FieldRelevance<S> = (settings: S) => boolean;

export interface SettingOption {
  /** Stored, so it is as much of a compatibility commitment as an item id. */
  id: string;
  label: string;
}

export interface SettingsSchema<S> {
  defaults: S;
  fields: readonly SettingField<S>[];
  /** Make valid settings of whatever storage returns; stored shapes outlive releases. */
  coerce(stored: unknown): S;
}

/* -- the prompt ----------------------------------------------------------- */

/**
 * Just enough of {@link import('../audio/output/synth').Synth} for a prompt to
 * sound its exercise. Handed in so prompts render under jsdom.
 */
export interface AudioOut {
  play(voices: readonly Voice[]): void;
  /** Cut whatever is sounding. */
  stopAll(): void;
  /**
   * Fill `into` with output band levels (0–255); returns whether anything was
   * read. Numbers cross the seam, not an `AnalyserNode` (ADR 0049).
   */
  spectrum?(into: Uint8Array<ArrayBuffer>): boolean;
  /** Seconds into the passage now sounding, or null when nothing is. */
  playhead?(): number | null;
}

/**
 * One heard note: a structural subset of `HeardNote` in `audio/capture/listen.ts`,
 * declared here so the exercise layer does not import the platform.
 */
export interface PlayedNote {
  /** Seconds from the start of listening. */
  startSeconds: number;
  /** Until the next attack, or the end of the take. */
  durationSeconds: number;
  /** Null when no stable pitch could be read (a chord, a muted string, a cough). */
  frequencyHz: number | null;
}

/**
 * What a take produced. Silence is an answer; a refused microphone is not, and
 * must never be scored as one (ADR 0047, 0041).
 */
export type Heard =
  | {
    heard: true;
    /** Empty means a silent take, which is an answer. */
    notes: readonly PlayedNote[];
  }
  | {
    heard: false;
    /** Why there was no hearing, for the screen to explain. */
    reason: 'refused' | 'unavailable';
  };

/**
 * Just enough of `listen` for a prompt to take a played answer. Resolves rather
 * than rejects on a refused microphone, but never as a silent room.
 */
export interface AudioIn {
  listen(seconds: number): Promise<Heard>;
  /**
   * Listen until `enough` says so, or until `limitSeconds`. `enough` is polled
   * with everything heard so far and may see fewer notes than last time, as
   * readings are revised. Reaching the limit is still a take.
   */
  listenUntil(
    enough: (notes: readonly PlayedNote[]) => boolean,
    limitSeconds: number,
  ): Promise<Heard>;
  /** Input band levels while a take is open; `false` between takes (ADR 0047). */
  spectrum?(into: Uint8Array<ArrayBuffer>): boolean;
}

export interface PromptProps<S extends BaseSettings, E extends ExerciseBase, R> {
  exercise: E;
  /** The settings the exercise was generated from, so the prompt offers the same constraints. */
  settings: S;
  /** Null until the user has answered; the graded result afterwards. */
  result: Result | null;
  /** Hand the response up. The screen grades it and records the attempt. */
  onRespond(response: R): void;
  audio: AudioOut;
  /** The microphone. Required so no prompt needs a branch for a missing one. */
  audioIn: AudioIn;
  /** How this learner wants played answers taken; handed in because exercises do not import `state`. */
  capture: CaptureStyle;
  /** The screen's move-on control, as a node so the prompt can place it in its own row of actions. */
  moveOn?: ReactNode;
  /**
   * Set only when the definition's `staves` is `'prompt'`; see
   * {@link PromptDrawnScores}.
   */
  scores?: PromptDrawnScores;
  /**
   * The revealed answer's stave, already drawn, or null until there is one.
   * Set only when `staves` is `'answer-in-prompt'`.
   */
  answerStaff?: ReactNode;
}

/**
 * Which keys an exercise may build on, given chosen tonics and modes. Empty
 * tonics means all; it narrows and never widens; the mode wins when the tonics
 * name nothing it can build.
 */
export function keysIn(
  all: readonly Key[], chosenTonics: readonly string[], modes: readonly Mode[],
): readonly Key[] {
  const inMode = all.filter((k) => modes.includes(k.mode));
  const pool = inMode.length > 0 ? inMode : all;

  // Bare names are accepted for settings stored before the `tonic:` prefix.
  const wanted = new Set(chosenTonics.map((t) => t.replace(/^tonic:/, '')));
  if (wanted.size === 0) return pool;

  const narrowed = pool.filter((k) => wanted.has(pitchName(k.tonic, false)));
  if (narrowed.length > 0) return narrowed;

  // Only reachable from stale or hand-edited settings; resolves as the panel shows it.
  return pool;
}

/** The field itself, so the three panels read identically. */
export function keysField<S extends { keys: readonly string[]; modes: readonly Mode[] }>(
  pool: readonly Key[],
): SettingField<S> {
  // Only tonics the chosen modes can build, so no chip selects an impossible key.
  const tonicsFor = (settings: S) => {
    const modes = settings.modes.length > 0 ? settings.modes : (['major', 'minor'] as const);
    const usable = pool.filter((k) => modes.includes(k.mode));
    const names = (usable.length > 0 ? usable : pool).map((k) => pitchName(k.tonic, false));
    return names.filter((t, i) => names.indexOf(t) === i);
  };
  return {
    kind: 'multi',
    id: 'keys',
    label: 'Tonics',
    // Id and label must differ: the registry guard refuses a label equal to its id.
    options: (settings: S) => tonicsFor(settings).map((t) => ({
      id: `tonic:${t}`,
      label: t.replace('b', '♭').replace('#', '♯'),
    })),
    // Stored empty means "all", so show every chip lit. Intersected with what is
    // offered, so a hidden stale tonic cannot steer generation.
    selected: (s) => {
      const offered = tonicsFor(s).map((t) => `tonic:${t}`);
      const kept = s.keys.filter((k) => offered.includes(k.startsWith('tonic:') ? k : `tonic:${k}`));
      return kept.length > 0 ? kept : offered;
    },
    apply: (s, options) => (options.length === 0 ? s : { ...s, keys: [...options] }),
  };
}

/** Both staves, handed to a prompt that draws its own (`staves: 'prompt'`). */
export interface PromptDrawnScores {
  /** The question's stave, or null once it has been answered. */
  questionScore: ScoreSpec | null;
  /** The answer's stave, or null until there is one. */
  answerScore: ScoreSpec | null;
}

/* -- the definition ------------------------------------------------------- */

export interface ExerciseDefinition<S extends BaseSettings, E extends ExerciseBase, R> {
  /**
   * Stable across releases: it names the settings slot in localStorage and
   * the `exerciseType` on every recorded attempt.
   */
  id: string;
  name: string;
  /** One sentence, shown when the user is choosing what to practise. */
  description: string;
  /** The senses this exercise can be asked through; the panel offers only these. */
  presentations: readonly Presentation[];
  settings: SettingsSchema<S>;
  generate(spec: ExerciseSpec<S>): E;
  /**
   * What this exercise promises about {@link ExerciseSpec.prefer}; absent means
   * `none`. `aiming.test.ts` holds each definition to it.
   */
  aims?: Aiming;
  grade(exercise: E, response: R): Result;
  Prompt: ComponentType<PromptProps<S, E, R>>;
  /** The answer, engraved. Kept out of the prompt so notation flows one way (ADR 0003). */
  answerScore?(exercise: E): ScoreSpec;
  /** The question, engraved, or null when there is nothing to show (ADR 0003). */
  questionScore?(exercise: E): ScoreSpec | null;

  /**
   * Who draws the staves: `'screen'` draws both; `'prompt'` draws both from
   * {@link PromptDrawnScores}; `'answer-in-prompt'` has the screen draw the
   * question and the prompt place the answer in its sound box. Required so
   * every exercise decides.
   */
  staves: 'screen' | 'prompt' | 'answer-in-prompt';
  /**
   * Every item these settings make askable, asked or not: the schedule's
   * denominator. Must contain everything `generate` can produce;
   * `registry.test.ts` checks both directions.
   */
  items(settings: S): readonly ItemId[];
}

/**
 * A definition with its type parameters forgotten, as the registry holds it.
 * `any` is confined here; {@link defineExercise} checks the three first.
 */
// oxlint-disable-next-line typescript/no-explicit-any
export type AnyExerciseDefinition = ExerciseDefinition<any, any, any>;

/** Build a definition with its parameters checked against each other, then widen it. */
export function defineExercise<S extends BaseSettings, E extends ExerciseBase, R>(
  definition: ExerciseDefinition<S, E, R>,
): AnyExerciseDefinition {
  return definition;
}
