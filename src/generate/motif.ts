import type { Rng } from '../theory/rng';
import { makeRng, pick, rngInt } from '../theory/rng';
import type { TimeSignature } from '../theory/meter';
import { barFromCells, generateRhythm, type RhythmBar, type RhythmOptions } from './rhythm';

/**
 * Motivic development: constraints alone give a legal but bland line, so
 * bars are filled from a few motifs that are stated, repeated and varied.
 *
 * This decides the form and each motif's rhythm, and emits a shape (a
 * preferred interval per onset). It never chooses pitches: the melody search
 * weighs the shape and overrules it when a hard constraint requires.
 */

/** A stated idea: how it moves in time, and how it moves in pitch. */
export interface Motif {
  /** `A`, `B`, … The label a form string refers to. */
  id: string;
  /** The cells its bar is built from, so a restatement is the same rhythm. */
  cellIds: readonly string[];
  /**
   * Preferred interval from the previous note, in semitones, one per onset.
   * The first is null: where a motif starts is the harmony's business.
   */
  contour: readonly (number | null)[];
}

export interface MotifPlan {
  /** One motif label per bar, in order. */
  form: readonly string[];
  motifs: Readonly<Record<string, Motif>>;
  /** The bars themselves, tiled from the motifs and re-stamped in time. */
  bars: readonly RhythmBar[];
  /**
   * The preferred interval for every onset in the piece, in order, lined up
   * with the melody's slots. Null where the motif has nothing to say.
   */
  shape: readonly (number | null)[];
}

export interface MotifOptions extends RhythmOptions {
  /** How many distinct ideas. */
  ideas?: number;
}

/** Steps a motif is built from, in semitones, weighted towards conjunct motion. */
const STEPS: readonly number[] = [-5, -4, -3, -2, -2, -1, -1, 1, 1, 2, 2, 3, 4, 5];

/**
 * The forms, by bar count. `'` marks a variation (same rhythm, altered
 * shape); a bare letter is a literal restatement.
 */
const FORMS: Readonly<Record<number, readonly string[]>> = {
  2: ['A', "A'"],
  4: ['A', "A'", 'B', "A''"],
  6: ['A', "A'", 'B', "A''", "B'", "A'''"],
  8: ['A', "A'", 'B', "A''", 'A', "A'", "B'", "A'''"],
};

/** The label without its variation marks: `A''` is a variation of `A`. */
export function baseOf(label: string): string {
  return label.replace(/'+$/, '');
}

/** How many marks, so a later restatement can vary further than an earlier one. */
function degreeOf(label: string): number {
  return label.length - baseOf(label).length;
}

/** A form for this many bars, alternating statement and variation for unlisted counts. */
export function formFor(bars: number): readonly string[] {
  const listed = FORMS[bars];
  if (listed) return listed;
  return Array.from({ length: bars }, (_, i) => (i % 2 === 0 ? 'A' : "A'"));
}

/**
 * Vary a contour's tail, keeping its recognisable head; each degree of
 * variation alters one more interval from the end.
 */
function vary(rng: Rng, contour: readonly (number | null)[], degree: number): (number | null)[] {
  if (degree === 0) return [...contour];
  const out = [...contour];
  const from = Math.max(1, out.length - degree);
  for (let i = from; i < out.length; i += 1) {
    out[i] = pick(rng, STEPS);
  }
  return out;
}

/** Plan the piece as motifs, and lay the bars out from them. */
export function planMotifs(rng: Rng, options: MotifOptions): MotifPlan {
  const ts: TimeSignature = options.timeSignature;
  const form = formFor(options.bars);
  // Deduplicated by scan, not a Set: this order is a musical choice (ADR 0002).
  const labels = form.map(baseOf).filter((label, i, all) => all.indexOf(label) === i);
  const wanted = Math.max(1, Math.min(options.ideas ?? labels.length, labels.length));
  const used = labels.slice(0, wanted);

  // Separate streams seeded from the parent, so a draw added to one cannot re-roll the other.
  const rhythmRng = makeRng(rngInt(rng, 1, 2_147_483_646));
  const contourRng = makeRng(rngInt(rng, 1, 2_147_483_646));

  // One bar of rhythm per idea, from the ordinary rhythm generator.
  const motifs: Record<string, Motif> = {};
  for (const id of used) {
    const [bar] = generateRhythm(rhythmRng, { ...options, bars: 1 });
    const onsets = bar.events.filter((e) => !e.isRest && !e.tiedFromPrevious).length;
    motifs[id] = {
      id,
      cellIds: bar.cellIds,
      contour: Array.from({ length: onsets }, (_, i) => (i === 0 ? null : pick(contourRng, STEPS))),
    };
  }

  // Regenerated from the cells rather than copied, since events carry absolute ticks and tuplet ids.
  const bars: RhythmBar[] = [];
  const shape: (number | null)[] = [];
  for (const [index, label] of form.entries()) {
    const motif = motifs[baseOf(label)] ?? motifs[used[0]];
    const laid = barFromCells(motif.cellIds, ts, index);
    bars.push(laid);
    const contour = vary(contourRng, motif.contour, degreeOf(label));
    const onsets = laid.events.filter((e) => !e.isRest && !e.tiedFromPrevious).length;
    for (let i = 0; i < onsets; i += 1) {
      // A restatement's first onset follows on from the previous bar.
      shape.push(i === 0 && index > 0 ? null : (contour[i] ?? null));
    }
  }

  return { form, motifs, bars, shape };
}

