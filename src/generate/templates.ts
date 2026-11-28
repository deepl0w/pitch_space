import { type Mode } from '../theory/key';
import {
  DIATONIC_SEVENTHS, DIATONIC_TRIADS, type CadenceType, type Degree,
  type HarmonicFunction, type RomanNumeral, numeral,
} from '../theory/roman';

/**
 * The progression corpus.
 *
 * Whole-phrase patterns (the axis loop, the twelve-bar form) cannot come from
 * a chord-to-chord process, so they are written down. Templates are numerals,
 * realised through `realizeNumeral`, so each is correct in every key (ADR 0004).
 */

export type StyleTag =
  | 'pop' | 'rock' | 'folk' | 'jazz' | 'blues' | 'classical' | 'baroque' | 'flamenco';

export interface TemplateStep {
  degree: Degree;
  /**
   * Omitted takes the mode's diatonic quality, with the minor dominant raised.
   */
  typeId?: string;
  /** Ask the diatonic table for the seventh rather than the triad. */
  seventh?: boolean;
  chromaticAlter?: number;
  inversion?: number;
  appliedTo?: Degree;
  /**
   * Overrides the default function read from the degree, e.g. the subtonic of
   * an Andalusian cadence is not a dominant (ADR 0004).
   */
  fn?: HarmonicFunction;
  /** How much of the phrase this chord occupies. Halves are allowed. */
  bars: number;
}

export interface Template {
  id: string;
  name: string;
  modes: readonly Mode[];
  bars: number;
  steps: readonly TemplateStep[];
  /**
   * The cadence the template reaches on its own, or null for a loop. Offered
   * only to a phrase planned for that cadence, unless it claims none.
   */
  endsWith: CadenceType | null;
  tags: readonly StyleTag[];
}

function s(
  bars: number, degree: Degree,
  options: Omit<TemplateStep, 'bars' | 'degree'> = {},
): TemplateStep {
  return { bars, degree, ...options };
}

function template(
  id: string, name: string, modes: readonly Mode[], bars: number,
  steps: TemplateStep[], endsWith: CadenceType | null, tags: StyleTag[],
): Template {
  const got = steps.reduce((sum, step) => sum + step.bars, 0);
  if (got !== bars) throw new Error(`template ${id}: steps fill ${got} bars, declared ${bars}`);
  if (steps.length < 2) throw new Error(`template ${id}: a progression needs two chords`);
  return { id, name, modes, bars, steps, endsWith, tags };
}

const BOTH: readonly Mode[] = ['major', 'minor'];
const MAJOR: readonly Mode[] = ['major'];
const MINOR: readonly Mode[] = ['minor'];

/**
 * The quality a degree takes when the template does not say.
 *
 * The minor dominant is raised by default, since a minor v has no leading tone
 * and does not cadence. {@link isBorrowedIn} encodes the same fact, so a change
 * here needs the same change there.
 */
export function defaultTypeId(mode: Mode, degree: Degree, seventh = false): string {
  if (mode === 'minor' && degree === 5) return seventh ? 'dom7' : 'maj';
  return (seventh ? DIATONIC_SEVENTHS : DIATONIC_TRIADS)[mode][degree - 1];
}

export const TEMPLATES: readonly Template[] = [
  // --- the axis and its rotations ----------------------------------------
  // The rotations are different progressions: where the loop starts decides its sound.
  template('axis', 'I–V–vi–IV', MAJOR, 4,
    [s(1, 1), s(1, 5), s(1, 6), s(1, 4)], null, ['pop', 'rock']),
  template('axis-vi', 'vi–IV–I–V', MAJOR, 4,
    [s(1, 6), s(1, 4), s(1, 1), s(1, 5)], 'HC', ['pop', 'rock']),
  template('axis-iv', 'IV–I–V–vi', MAJOR, 4,
    [s(1, 4), s(1, 1), s(1, 5), s(1, 6)], 'DC', ['pop', 'rock']),
  template('axis-v', 'V–vi–IV–I', MAJOR, 4,
    [s(1, 5), s(1, 6), s(1, 4), s(1, 1)], null, ['pop', 'rock']),

  // --- the fifties loops --------------------------------------------------
  template('doo-wop', 'I–vi–IV–V', MAJOR, 4,
    [s(1, 1), s(1, 6), s(1, 4), s(1, 5)], 'HC', ['pop', 'rock']),
  template('doo-wop-ii', 'I–vi–ii–V', MAJOR, 4,
    [s(1, 1), s(1, 6), s(1, 2), s(1, 5)], 'HC', ['pop', 'jazz']),
  template('royal-road', 'IV–V–iii–vi', MAJOR, 4,
    [s(1, 4), s(1, 5), s(1, 3), s(1, 6)], null, ['pop']),

  // --- two-fives ----------------------------------------------------------
  template('ii-V-I', 'ii–V–I', MAJOR, 4,
    [s(1, 2), s(1, 5), s(2, 1)], 'PAC', ['jazz', 'classical']),
  // The tonic is the plain triad; a cadence rewrites it anyway.
  template('ii7-V7-I', 'ii7–V7–I', MAJOR, 4,
    [s(1, 2, { typeId: 'min7' }), s(1, 5, { typeId: 'dom7' }), s(2, 1)],
    'PAC', ['jazz']),
  template('ii-V', 'ii–V', MAJOR, 2,
    [s(1, 2), s(1, 5)], 'HC', ['jazz', 'classical']),
  template('iiø-V-i', 'iiø7–V7–i', MINOR, 4,
    [s(1, 2, { typeId: 'm7b5' }), s(1, 5, { typeId: 'dom7' }), s(2, 1)],
    'PAC', ['jazz']),

  // --- cadential two-bar units -------------------------------------------
  // The shortest progressions, and what a four-bar period is built from.
  template('V-I', 'V–I', BOTH, 2, [s(1, 5), s(1, 1)], 'PAC', ['classical', 'folk']),
  template('I-V', 'I–V', BOTH, 2, [s(1, 1), s(1, 5)], 'HC', ['classical', 'folk']),
  template('I-IV', 'I–IV', BOTH, 2, [s(1, 1), s(1, 4)], null, ['folk', 'pop']),
  template('I-IV-V', 'I–IV–V', BOTH, 2,
    [s(0.5, 1), s(0.5, 4), s(1, 5)], 'HC', ['folk']),
  template('plagal', 'IV–I', BOTH, 2, [s(1, 4), s(1, 1)], 'PC', ['classical', 'folk']),
  template('i-VI', 'i–VI', MINOR, 2, [s(1, 1), s(1, 6, { fn: 'predominant' })],
    null, ['pop', 'rock']),

  // --- four-bar closes ----------------------------------------------------
  template('folk', 'I–IV–V–I', MAJOR, 4,
    [s(1, 1), s(1, 4), s(1, 5), s(1, 1)], 'PAC', ['folk', 'classical']),
  template('desc-fifths', 'iii–vi–ii–V–I', MAJOR, 4,
    [s(0.5, 3), s(0.5, 6), s(1, 2), s(1, 5), s(1, 1)], 'PAC', ['classical', 'jazz']),
  template('desc-fifths-minor', 'III–VI–iiø7–V–i', MINOR, 4,
    [s(0.5, 3), s(0.5, 6, { fn: 'predominant' }), s(1, 2, { typeId: 'm7b5' }),
      s(1, 5), s(1, 1)], 'PAC', ['classical', 'jazz']),
  template('minor-authentic', 'i–iv–V–i', MINOR, 4,
    [s(1, 1), s(1, 4), s(1, 5), s(1, 1)], 'PAC', ['folk', 'classical']),
  template('cadential-four', 'I–vi–ii–V–I', MAJOR, 4,
    [s(1, 1), s(1, 6), s(0.5, 2), s(0.5, 5), s(1, 1)], 'PAC', ['classical', 'jazz']),
  // vii°6 for the dominant makes an IAC, not a PAC (which needs root-position V).
  template('leading-tone-close', 'I–IV–viio6–I', MAJOR, 4,
    [s(1, 1), s(1, 4), s(1, 7, { typeId: 'dim', inversion: 1, fn: 'dominant' }), s(1, 1)],
    'IAC', ['classical', 'baroque']),

  // --- modal loops --------------------------------------------------------
  // Minor numerals read against the natural minor: the subtonic is VII, not bVII.
  template('andalusian', 'i–VII–VI–V', MINOR, 4,
    [s(1, 1), s(1, 7, { fn: 'other' }), s(1, 6, { fn: 'predominant' }), s(1, 5)],
    'HC', ['flamenco', 'rock', 'classical']),
  template('minor-axis', 'i–VI–III–VII', MINOR, 4,
    [s(1, 1), s(1, 6, { fn: 'predominant' }), s(1, 3), s(1, 7, { fn: 'other' })],
    null, ['pop', 'rock']),
  template('phrygian-half', 'i–iv6–V', MINOR, 2,
    [s(0.5, 1), s(0.5, 4, { inversion: 1 }), s(1, 5)], 'HC', ['classical', 'flamenco']),

  // --- eight bars ---------------------------------------------------------
  template('pachelbel', 'I–V–vi–iii–IV–I–IV–V', MAJOR, 8,
    [s(1, 1), s(1, 5), s(1, 6), s(1, 3), s(1, 4), s(1, 1), s(1, 4), s(1, 5)],
    'HC', ['baroque', 'classical', 'pop']),
  template('pachelbel-head', 'I–V–vi–iii', MAJOR, 4,
    [s(1, 1), s(1, 5), s(1, 6), s(1, 3)], null, ['baroque', 'pop']),
  // Rhythm changes A: bar six's iv is borrowed; bar five's I7 is V7/IV.
  template('rhythm-a', 'Rhythm changes A', MAJOR, 8, [
    s(0.5, 1), s(0.5, 6), s(0.5, 2), s(0.5, 5),
    s(0.5, 1), s(0.5, 6), s(0.5, 2), s(0.5, 5),
    s(0.5, 1), s(0.5, 5, { typeId: 'dom7', appliedTo: 4 }),
    s(0.5, 4), s(0.5, 4, { typeId: 'min' }),
    s(0.5, 1), s(0.5, 5), s(1, 1),
  ], 'PAC', ['jazz']),
  // The bridge: applied dominants each resolving to the next, which is why the
  // resolution test asks for a chord rooted on the target.
  template('rhythm-b', 'Rhythm changes B', MAJOR, 8, [
    s(2, 5, { typeId: 'dom7', appliedTo: 6 }),
    s(2, 5, { typeId: 'dom7', appliedTo: 2 }),
    s(2, 5, { typeId: 'dom7', appliedTo: 5 }),
    s(2, 5, { typeId: 'dom7' }),
  ], 'HC', ['jazz']),

  // So a minor key has eight-bar phrases of its own.
  template('folia', 'La Folía', MINOR, 8, [
    s(1, 1), s(1, 5), s(1, 1), s(1, 7, { fn: 'other' }),
    s(1, 3), s(1, 7, { fn: 'other' }), s(1, 1), s(1, 5),
  ], 'HC', ['baroque', 'classical', 'flamenco']),
  template('minor-descent', 'i–VII–VI–III–iv–iiø7–V–i', MINOR, 8, [
    s(1, 1), s(1, 7, { fn: 'other' }), s(1, 6, { fn: 'predominant' }), s(1, 3),
    s(1, 4), s(1, 2, { typeId: 'm7b5' }), s(1, 5), s(1, 1),
  ], 'PAC', ['classical', 'baroque']),

  // --- twelve-bar blues ---------------------------------------------------
  // All end on the turnaround dominant (a half cadence), so enforcement does
  // not rewrite the form's last two bars.
  template('blues-12', 'Twelve-bar blues', BOTH, 12, [
    s(1, 1), s(1, 1), s(1, 1), s(1, 1),
    s(1, 4), s(1, 4), s(1, 1), s(1, 1),
    s(1, 5), s(1, 4), s(1, 1), s(1, 5),
  ], 'HC', ['blues', 'folk']),
  template('blues-quick-change', 'Twelve-bar blues, quick change', MAJOR, 12, [
    s(1, 1, { typeId: 'dom7' }), s(1, 4, { typeId: 'dom7' }),
    s(1, 1, { typeId: 'dom7' }), s(1, 1, { typeId: 'dom7' }),
    s(1, 4, { typeId: 'dom7' }), s(1, 4, { typeId: 'dom7' }),
    s(1, 1, { typeId: 'dom7' }), s(1, 1, { typeId: 'dom7' }),
    s(1, 5, { typeId: 'dom7' }), s(1, 4, { typeId: 'dom7' }),
    s(1, 1, { typeId: 'dom7' }), s(1, 5, { typeId: 'dom7' }),
  ], 'HC', ['blues', 'rock']),
  template('blues-jazz', 'Jazz blues', MAJOR, 12, [
    s(1, 1, { typeId: 'dom7' }), s(1, 4, { typeId: 'dom7' }), s(1, 1, { typeId: 'dom7' }),
    // ii7–V7 of IV, leading into the subdominant.
    s(0.5, 2, { typeId: 'min7', appliedTo: 4 }), s(0.5, 5, { typeId: 'dom7', appliedTo: 4 }),
    s(1, 4, { typeId: 'dom7' }),
    s(1, 4, { typeId: 'dim7', chromaticAlter: 1, fn: 'dominant' }),
    s(1, 1, { typeId: 'dom7' }),
    s(1, 5, { typeId: 'dom7', appliedTo: 2 }),
    s(1, 2, { typeId: 'min7' }), s(1, 5, { typeId: 'dom7' }),
    s(0.5, 1, { typeId: 'dom7' }), s(0.5, 5, { typeId: 'dom7', appliedTo: 2 }),
    s(0.5, 2, { typeId: 'min7' }), s(0.5, 5, { typeId: 'dom7' }),
  ], 'HC', ['jazz', 'blues']),
];

const BY_ID = new Map(TEMPLATES.map((t) => [t.id, t]));

export function findTemplate(id: string): Template {
  const found = BY_ID.get(id);
  if (!found) throw new Error(`Unknown template: ${id}`);
  return found;
}

export interface TemplateChord {
  numeral: RomanNumeral;
  bars: number;
}

/** A template's numerals in a mode, still key-independent. */
export function templateNumerals(t: Template, mode: Mode): TemplateChord[] {
  if (!t.modes.includes(mode)) throw new Error(`template ${t.id} is not written for ${mode}`);
  return t.steps.map((step) => ({
    bars: step.bars,
    numeral: numeral(step.degree, step.typeId ?? defaultTypeId(mode, step.degree, step.seventh), {
      chromaticAlter: step.chromaticAlter,
      inversion: step.inversion,
      appliedTo: step.appliedTo,
      fn: step.fn,
    }),
  }));
}

/**
 * The function the template opens on: a phrase starting on ii after a half
 * cadence is a V–IV retrogression.
 */
export function startsOn(t: Template, mode: Mode): HarmonicFunction {
  return templateNumerals(t, mode)[0].numeral.fn;
}

export function endsOn(t: Template, mode: Mode): HarmonicFunction {
  const chords = templateNumerals(t, mode);
  return chords[chords.length - 1].numeral.fn;
}

export interface TemplateQuery {
  bars: number;
  mode: Mode;
  /** The cadence the phrase has been planned to take, or null for none. */
  cadence: CadenceType | null;
  /** Which traditions to quote from. Empty or absent means all of them. */
  styles?: readonly StyleTag[];
  /** Set when the previous phrase ended on a dominant. */
  afterDominant?: boolean;
  /**
   * Exclude templates that contain an applied or borrowed chord, not just
   * decline to add one (ADR 0017). Both default to permitting.
   */
  allowApplied?: boolean;
  allowBorrowed?: boolean;
  /** Exclude templates that quote a diminished chord, as above. */
  allowDiminished?: boolean;
}

/** A seventh's underlying triad, for comparing a step's quality to the mode's. */
const TRIAD_OF: Record<string, string> = {
  maj7: 'maj', dom7: 'maj', min7: 'min', minmaj7: 'min',
  m7b5: 'dim', dim7: 'dim', aug7: 'aug',
};

/**
 * Whether a step borrows from outside the mode.
 *
 * In minor, borrowing means from the parallel major; a raised 5 or 7 is
 * harmonic minor, a form of the key, not a loan. Checks quality as well as
 * alteration (rhythm changes' `IV–iv` is borrowed by quality). Sevenths are
 * reduced to triads; applied chords are the other flag's business.
 * Must stay in step with {@link defaultTypeId}. Exported for its own tests.
 */
export function isBorrowedIn(step: TemplateStep, mode: Mode): boolean {
  if (step.appliedTo !== undefined) return false;
  // Before the alteration check: `#viio` in minor is altered but not a loan.
  if (mode === 'minor' && (step.degree === 5 || step.degree === 7)) return false;
  if ((step.chromaticAlter ?? 0) !== 0) return true;
  if (step.typeId === undefined) return false;
  return (TRIAD_OF[step.typeId] ?? step.typeId) !== DIATONIC_TRIADS[mode][step.degree - 1];
}

// Computed once rather than per query.
const CARRIES_APPLIED = new Set(
  TEMPLATES.filter((t) => t.steps.some((s) => s.appliedTo !== undefined)).map((t) => t.id),
);
// See ADR 0017: the corpus quotes chords the transformation passes never add,
// so the flag has to exclude them too. Sevenths count by their triad.
const DIMINISHED_TYPES = new Set(['dim', 'dim7', 'm7b5']);
// Keyed by mode: a step with no quality takes the mode's, so a bare ii is
// diminished in minor.
const CARRIES_DIMINISHED = new Set(
  TEMPLATES.flatMap((t) => t.modes
    .filter((mode) => templateNumerals(t, mode)
      .some(({ numeral: n }) => DIMINISHED_TYPES.has(n.typeId)))
    .map((mode) => `${t.id}:${mode}`)),
);

/** Keyed by mode, because borrowing is relative to the mode borrowed into. */
const CARRIES_BORROWED = new Set(
  TEMPLATES.flatMap((t) => t.modes
    .filter((mode) => t.steps.some((step) => isBorrowedIn(step, mode)))
    .map((mode) => `${t.id}:${mode}`)),
);

/**
 * The templates that could fill a phrase. One claiming a different cadence is
 * excluded rather than rewritten; one claiming none gets the planned ending.
 */
export function candidateTemplates(query: TemplateQuery): Template[] {
  return TEMPLATES.filter((t) => {
    if (t.bars !== query.bars) return false;
    if (!t.modes.includes(query.mode)) return false;
    if (t.endsWith !== null && t.endsWith !== query.cadence) return false;
    if (query.styles?.length && !t.tags.some((tag) => query.styles!.includes(tag))) return false;
    if (query.afterDominant && startsOn(t, query.mode) === 'predominant') return false;
    if (query.allowApplied === false && CARRIES_APPLIED.has(t.id)) return false;
    if (query.allowBorrowed === false && CARRIES_BORROWED.has(`${t.id}:${query.mode}`)) return false;
    if (query.allowDiminished === false
      && CARRIES_DIMINISHED.has(`${t.id}:${query.mode}`)) return false;
    return true;
  });
}

/** Exact cadences first, so a phrase that closes itself is preferred to one rewritten. */
export function templateWeight(t: Template, query: TemplateQuery): number {
  let weight = t.endsWith === query.cadence ? 4 : 1;
  if (query.styles?.length && query.styles.includes(t.tags[0])) weight += 2;
  return weight;
}
