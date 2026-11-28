import { makeRng } from '../../theory/rng';
import { TICKS_PER_QUARTER, TIME_SIGNATURES, timeSignature } from '../../theory/meter';
import { generateRhythm, type RhythmBar } from '../../generate/rhythm';
import { CELLS, cellKindFor, cellsOfKind } from '../../generate/cells';
import { alignRhythm, toleranceFor, type RhythmAlignment } from '../../audio/dsp/rhythmAlign';
import { parsePitch, midiOf } from '../../theory/pitch';
import type { Voice } from '../../audio/output/synth';
import type { ScoreNote, ScoreSpec } from '../render/toVexflow';
import type {
  BaseSettings, ExerciseBase, ExerciseSpec, ItemId, Result, SettingsSchema,
} from '../types';

/**
 * Read a rhythm, then tap it back in time. The answer is a performance, graded
 * by the same alignment the microphone path uses. The item is the cell, not
 * the bar; `generateRhythm` carries cell ids because the events cannot recover them.
 */

export const RHYTHM_EXERCISE_ID = 'rhythm-id';

/** Rhythm is read on one pitch; the middle line is the convention. */
export const RHYTHM_PITCH = parsePitch('B4');

/** The click, an octave up, so a count-in is not mistaken for the rhythm. */
const CLICK_PITCH = parsePitch('B5');

export const TEMPO_CHOICES: readonly number[] = [50, 60, 72, 84, 96, 112, 132, 160];
export const BAR_CHOICES: readonly number[] = [1, 2, 4, 8];

/** Metres the cell library can actually fill. Checked by a test, not assumed. */
export const METER_CHOICES: readonly string[] = TIME_SIGNATURES.map((ts) => ts.id);

export interface RhythmSettings extends BaseSettings {
  meter: string;
  bars: number;
  /** Quarter-notes per minute, as a tempo marking is written. */
  tempo: number;
  rests: boolean;
  tuplets: boolean;
  /** How many syncopated figures one bar may carry. Zero bars them. */
  syncopation: number;
}

export interface RhythmExercise extends ExerciseBase {
  readonly type: typeof RHYTHM_EXERCISE_ID;
  readonly meter: string;
  readonly tempo: number;
  readonly bars: readonly RhythmBar[];
  /** When each written attack falls, in seconds from the first beat; shared by playback and grading. */
  readonly onsets: readonly number[];
  /** Which cell each onset belongs to, parallel to `onsets`. */
  readonly onsetCells: readonly string[];
  readonly countInBeats: number;
}

export interface RhythmResponse {
  /** Tap times in seconds from the first beat, ascending. */
  taps: readonly number[];
}

export const RHYTHM_DEFAULTS: RhythmSettings = {
  // Read only: listening never showed the rhythm, so there was nothing to learn from.
  presentation: 'read',
  meter: '4/4',
  bars: 2,
  tempo: 84,
  rests: true,
  tuplets: false,
  syncopation: 0,
};

/** Seconds per quarter note at a tempo marking. */
export function beatSeconds(tempo: number): number {
  return 60 / tempo;
}

/** Seconds from the first beat to a tick. */
export function secondsAt(tick: number, tempo: number): number {
  return (tick / TICKS_PER_QUARTER) * beatSeconds(tempo);
}

/**
 * Every figure these settings admit, derived from the catalogue with the
 * selector's own filters rather than sampled from the generator.
 */
export function rhythmItems(settings: RhythmSettings): readonly ItemId[] {
  const ts = meterOf(settings);
  return cellsOfKind(cellKindFor(ts))
    .filter((cell) => {
      if (cell.tags.includes('rest') && !settings.rests) return false;
      if (cell.tags.includes('tuplet') && !settings.tuplets) return false;
      if (cell.tags.includes('syncopated') && settings.syncopation === 0) return false;
      // A two-beat cell needs two adjacent equal beats, which additive metres may lack.
      if (cell.beats === 2 && !ts.beatDurations.some((d, i) => ts.beatDurations[i + 1] === d)) {
        return false;
      }
      // An all-rest figure can appear but asks nothing to be played, so it is not tested.
      if (cell.events.every((e) => e.rest)) return false;
      return true;
    })
    .map((cell) => `cell:${cell.id}` as ItemId);
}

function meterOf(settings: RhythmSettings) {
  return timeSignature(
    METER_CHOICES.includes(settings.meter) ? settings.meter : RHYTHM_DEFAULTS.meter,
  );
}

function generatorOptions(settings: RhythmSettings) {
  return {
    timeSignature: meterOf(settings),
    bars: settings.bars,
    allowRests: settings.rests,
    allowTuplets: settings.tuplets,
    syncopationsPerBar: settings.syncopation,
  };
}

export function generateRhythmExercise(
  spec: ExerciseSpec<RhythmSettings>,
): RhythmExercise {
  const settings = spec.settings;
  const bars = generateRhythm(makeRng(spec.seed), generatorOptions(settings));

  const onsets: number[] = [];
  const onsetCells: string[] = [];
  for (const bar of bars) {
    for (const event of bar.events) {
      // Rests and tied continuations are not attacks.
      if (event.isRest || event.tiedFromPrevious) continue;
      onsets.push(secondsAt(event.startTick, settings.tempo));
      onsetCells.push(cellAt(bar, event.startTick, settings));
    }
  }

  return {
    type: RHYTHM_EXERCISE_ID,
    seed: spec.seed,
    presentation: settings.presentation,
    items: [...new Set(bars.flatMap((b) => b.cellIds))].map((id) => `cell:${id}` as ItemId),
    meter: settings.meter,
    tempo: settings.tempo,
    bars,
    onsets,
    onsetCells,
    countInBeats: meterOf(settings).beatStarts.length,
  };
}

/**
 * Which cell an attack belongs to, by beat position. A tick past the last
 * placement (a tie over the bar line) goes to the last cell.
 */
function cellAt(bar: RhythmBar, tick: number, settings: RhythmSettings): string {
  const ts = meterOf(settings);
  const within = tick - bar.startTick;
  let beat = 0;
  for (let i = 0; i < ts.beatStarts.length; i += 1) {
    if (within >= ts.beatStarts[i]) beat = i;
  }
  // Placements may span two beats, so accumulate spans rather than index by beat.
  let at = 0;
  for (const [i, id] of bar.cellIds.entries()) {
    const span = spanOf(bar, i);
    if (beat < at + span) return id;
    at += span;
  }
  return bar.cellIds[bar.cellIds.length - 1] ?? '';
}

/** Beats per cell, read off the catalogue; an unknown id counts as one. */
const CELL_BEATS = new Map(CELLS.map((c) => [c.id, c.beats]));

function spanOf(bar: RhythmBar, index: number): number {
  return CELL_BEATS.get(bar.cellIds[index]) ?? 1;
}

/** What the user hears: an optional count-in, then the rhythm. */
export function rhythmVoices(
  exercise: RhythmExercise,
  options: { silent?: boolean; countIn?: boolean } = {},
): Voice[] {
  const beat = beatSeconds(exercise.tempo);
  // The count-in gives answering a shared downbeat; listening does not need one.
  const countIn = options.countIn ?? true;
  const lead = countIn ? exercise.countInBeats * beat : 0;
  const voices: Voice[] = [];
  if (countIn) {
    for (let i = 0; i < exercise.countInBeats; i += 1) {
      voices.push({
        midi: midiOf(CLICK_PITCH),
        start: i * beat,
        duration: 0.06,
        // A louder downbeat marks "one".
        gain: i === 0 ? 1 : 0.55,
      });
    }
  }
  if (!options.silent) {
    for (const at of exercise.onsets) {
      voices.push({ midi: midiOf(RHYTHM_PITCH), start: lead + at, duration: 0.12 });
    }
  }
  return voices;
}

/** Where the count-in ends and the first written beat falls. */
export function leadInSeconds(exercise: RhythmExercise): number {
  return exercise.countInBeats * beatSeconds(exercise.tempo);
}

export function gradeRhythm(exercise: RhythmExercise, response: RhythmResponse): Result {
  const taps = [...response.taps].sort((a, b) => a - b);
  const alignment = alignRhythm(exercise.onsets, taps, {
    beatSeconds: beatSeconds(exercise.tempo),
  });

  // Every written attack placed and nothing extra; the score says how well.
  const correct = alignment.missed.length === 0
    && alignment.extra.length === 0
    && alignment.matched.every((m) => m.score > 0);

  return {
    correct,
    feedback: verdict(alignment, exercise),
    outcomes: creditCells(exercise, alignment),
  };
}

/**
 * One outcome per cell: right when every attack in it was placed (ADR 0007).
 */
function creditCells(exercise: RhythmExercise, alignment: RhythmAlignment): Result['outcomes'] {
  const scoreByOnset = new Map<number, number>();
  for (const m of alignment.matched) scoreByOnset.set(m.expectedIndex, m.score);

  const byCell = new Map<string, boolean>();
  for (const [i, cell] of exercise.onsetCells.entries()) {
    const placed = (scoreByOnset.get(i) ?? 0) > 0;
    byCell.set(cell, (byCell.get(cell) ?? true) && placed);
  }
  // An extra tap answers no written note, so it fails the verdict rather than a cell.
  return [...byCell].map(([cell, right]) => ({ item: `cell:${cell}` as ItemId, correct: right }));
}

function verdict(alignment: RhythmAlignment, exercise: RhythmExercise): string {
  const total = exercise.onsets.length;
  if (alignment.matched.length === 0) {
    return total === 0 ? 'Nothing to play.' : 'Nothing landed close enough to a written note.';
  }
  const parts: string[] = [`${alignment.matched.length} of ${total} placed`];
  if (alignment.missed.length > 0) parts.push(`${alignment.missed.length} missed`);
  if (alignment.extra.length > 0) {
    parts.push(`${alignment.extra.length} extra ${alignment.extra.length === 1 ? 'tap' : 'taps'}`);
  }

  // Report consistent lag apart from scatter, since they need different fixes.
  const ms = Math.round(alignment.meanErrorSeconds * 1000);
  const tolerance = Math.round(alignment.toleranceSeconds * 1000);
  if (Math.abs(ms) >= tolerance / 3) {
    parts.push(`${Math.abs(ms)} ms ${ms > 0 ? 'behind' : 'ahead of'} the beat throughout`);
  } else {
    const spread = Math.round(1000 * Math.sqrt(
      alignment.matched.reduce((sum, m) => sum + (m.errorSeconds - alignment.meanErrorSeconds) ** 2, 0)
      / alignment.matched.length,
    ));
    parts.push(`${spread} ms of scatter`);
  }
  return `${parts.join(', ')}.`;
}

/**
 * The rhythm on one pitch. Tuplets are carried through; ties are not, because
 * the generator never produces one across a cell boundary.
 */
export function rhythmScoreSpec(exercise: RhythmExercise): ScoreSpec {
  const notes: ScoreNote[] = [];
  for (const bar of exercise.bars) {
    for (const event of bar.events) {
      notes.push({
        pitches: event.isRest ? [] : [RHYTHM_PITCH],
        value: event.value,
        ...(event.tupletId !== undefined && event.tupletRatio
          ? { tuplet: { id: event.tupletId, ...event.tupletRatio } }
          : {}),
      });
    }
  }
  return { notes, clef: 'treble', timeSignature: timeSignature(exercise.meter) };
}

export function rhythmQuestionSpec(exercise: RhythmExercise): ScoreSpec {
  return rhythmScoreSpec(exercise);
}

function coerceNumber(value: unknown, allowed: readonly number[], fallback: number): number {
  const n = Number(value);
  return allowed.includes(n) ? n : fallback;
}

export function coerceRhythmSettings(stored: unknown): RhythmSettings {
  const raw = (typeof stored === 'object' && stored !== null ? stored : {}) as Record<string, unknown>;
  return {
    // Only one presentation exists; a stored 'listen' is from before it went.
    presentation: 'read',
    meter: METER_CHOICES.includes(raw.meter as string)
      ? raw.meter as string : RHYTHM_DEFAULTS.meter,
    bars: coerceNumber(raw.bars, BAR_CHOICES, RHYTHM_DEFAULTS.bars),
    tempo: coerceNumber(raw.tempo, TEMPO_CHOICES, RHYTHM_DEFAULTS.tempo),
    rests: raw.rests !== false,
    tuplets: raw.tuplets === true,
    syncopation: coerceNumber(raw.syncopation, SYNCOPATION_CHOICES, RHYTHM_DEFAULTS.syncopation),
  };
}

const SYNCOPATION_CHOICES: readonly number[] = [0, 1, 2, 3];

export const rhythmSettingsSchema: SettingsSchema<RhythmSettings> = {
  defaults: RHYTHM_DEFAULTS,
  coerce: coerceRhythmSettings,
  fields: [
    {
      kind: 'choice', id: 'meter', label: 'Metre',
      options: METER_CHOICES.map((id) => ({ id, label: id })),
      selected: (s) => s.meter,
      apply: (s, option) => ({
        ...s, meter: METER_CHOICES.includes(option) ? option : s.meter,
      }),
    },
    {
      kind: 'choice', id: 'bars', label: 'Length (bars)',
      options: BAR_CHOICES.map((b) => ({ id: `${b}`, label: `${b}` })),
      selected: (s) => `${s.bars}`,
      apply: (s, option) => ({ ...s, bars: coerceNumber(option, BAR_CHOICES, s.bars) }),
    },
    {
      kind: 'choice', id: 'tempo', label: 'Tempo (bpm)',
      options: TEMPO_CHOICES.map((t) => ({ id: `${t}`, label: `${t}` })),
      selected: (s) => `${s.tempo}`,
      apply: (s, option) => ({ ...s, tempo: coerceNumber(option, TEMPO_CHOICES, s.tempo) }),
    },
    {
      kind: 'choice', id: 'syncopation', label: 'Syncopated figures per bar',
      options: SYNCOPATION_CHOICES.map((n) => ({ id: `${n}`, label: `${n}` })),
      selected: (s) => `${s.syncopation}`,
      apply: (s, option) => ({
        ...s, syncopation: coerceNumber(option, SYNCOPATION_CHOICES, s.syncopation),
      }),
    },
    {
      kind: 'toggle', id: 'rests', label: 'Rests',
      group: 'Figures in play',
      selected: (s) => s.rests,
      apply: (s, on) => ({ ...s, rests: on }),
    },
    {
      kind: 'toggle', id: 'tuplets', label: 'Tuplets',
      selected: (s) => s.tuplets,
      apply: (s, on) => ({ ...s, tuplets: on }),
    },
  ],
};

export { toleranceFor };
