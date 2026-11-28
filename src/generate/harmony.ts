import { type Pitch, diatonicOf } from '../theory/pitch';
import { type Chord, chordType, spellChord } from '../theory/chord';
import { type Key, type Mode } from '../theory/key';
import { type TimeSignature, beatLevel, metricWeight } from '../theory/meter';
import { type Rng, chance, weightedPick } from '../theory/rng';
import {
  type CadenceType, type Degree, type RomanNumeral, numeral, numeralText, realizeNumeral,
} from '../theory/roman';
import {
  type StyleTag, type Template, candidateTemplates, defaultTypeId, templateNumerals,
  templateWeight,
} from './templates';

/**
 * Harmony generation, in four stages:
 *
 * 1. The phrase plan, decided before any chord, since phrase rhythm cannot be
 *    recovered from chord-to-chord choices.
 * 2. Filling, from the template corpus or a two-level functional machine.
 * 3. Transformations over the finished sequence, because a secondary
 *    dominant's legitimacy depends on what follows it.
 * 4. Cadence enforcement, a hard assignment so every progression cadences.
 *
 * Numerals stay symbolic until `realizeNumeral` spells them (ADR 0004).
 */

// ---- What comes out ------------------------------------------------------

export interface HarmonyEvent {
  numeral: RomanNumeral;
  /** The numeral realised in the key, spelled. */
  chord: Chord;
  startTick: number;
  durationTicks: number;
  /** Index into `Harmony.plan.phrases`. */
  phrase: number;
  /** Set on the chord a phrase's cadence arrives on. */
  cadence?: CadenceType;
  source: 'template' | 'functional';
  templateId?: string;
  /** Per event, so the blues exception to the V–IV rule can be checked on the chords. */
  tags: readonly StyleTag[];
}

export type PhraseRole =
  | 'antecedent' | 'consequent' | 'basic-idea' | 'repeated-idea' | 'continuation' | 'whole';

export interface Phrase {
  index: number;
  role: PhraseRole;
  startBar: number;
  bars: number;
  /** null where the plan asks for no close, as in a sentence's presentation. */
  cadence: CadenceType | null;
  /** A sentence restates its basic idea; this says which phrase is restated. */
  repeatOf?: number;
}

export type PhraseForm = 'period' | 'sentence' | 'single' | 'blues';

export interface PhrasePlan {
  form: PhraseForm;
  bars: number;
  phrases: readonly Phrase[];
}

export interface Harmony {
  key: Key;
  timeSignature: TimeSignature;
  plan: PhrasePlan;
  events: HarmonyEvent[];
}

export interface HarmonyOptions {
  key: Key;
  timeSignature: TimeSignature;
  bars: number;
  form?: PhraseForm;
  /**
   * Which traditions the progressions may be quoted from; empty or absent
   * means all. Each device below is its own option and none implies another.
   */
  styles?: readonly StyleTag[];
  /** How often a phrase is improvised by the state machine rather than quoted. */
  improviseRate?: number;
  allowAppliedDominants?: boolean;
  allowBorrowed?: boolean;
  allowInversions?: boolean;
  /** Seventh chords: ii7, V7, the half-diminished ii, and sevenths on cadential or applied dominants. */
  sevenths?: boolean;
  /** The diminished triads: ii° in minor and vii° in major. */
  diminished?: boolean;
  /** A major tonic closing a minor progression. */
  picardy?: boolean;
  /** The Neapolitan sixth, which is a specific gesture rather than a tier. */
  neapolitan?: boolean;
  /** Overrides what the plan asks for, which is how DC, PC and IAC are reached. */
  cadences?: { antecedent?: CadenceType; final?: CadenceType };
  /** The modal minor v, which is a style flag and never a default. */
  modalMinorV?: boolean;
}

// ---- Stage 1: the phrase plan -------------------------------------------

function phrase(
  index: number, role: PhraseRole, startBar: number, bars: number,
  cadence: CadenceType | null, repeatOf?: number,
): Phrase {
  return { index, role, startBar, bars, cadence, repeatOf };
}

/** Which forms a given length can take at all. */
function formsFor(bars: number, style?: StyleTag): Array<{ value: PhraseForm; weight: number }> {
  if (bars === 12) {
    return [{ value: 'blues', weight: style === 'blues' ? 10 : 3 }, { value: 'single', weight: 1 }];
  }
  if (bars === 16) return [{ value: 'period', weight: 1 }];
  if (bars === 8) {
    return [
      { value: 'period', weight: 4 }, { value: 'sentence', weight: 3 },
      { value: 'single', weight: 2 },
    ];
  }
  if (bars === 4) return [{ value: 'period', weight: 3 }, { value: 'single', weight: 2 }];
  return [{ value: 'single', weight: 1 }];
}

/**
 * The phrase plan (period, sentence, single or blues), chosen before any chord exists.
 */
export function planPhrases(
  rng: Rng,
  options: {
    bars: number; form?: PhraseForm;
    styles?: readonly StyleTag[]; cadences?: HarmonyOptions['cadences'];
  },
): PhrasePlan {
  const { bars } = options;
  if (bars < 2) throw new Error(`A progression needs at least two bars; asked for ${bars}`);
  // Only a single style shapes the form.
  const available = formsFor(bars, options.styles?.length === 1 ? options.styles[0] : undefined);
  const requested = options.form;
  const form = requested !== undefined && available.some((f) => f.value === requested)
    ? requested
    : weightedPick(rng, available);

  // The blues turnaround lands on the dominant.
  const close = options.cadences?.final ?? (form === 'blues' ? 'HC' : 'PAC');
  // A half cadence before a plagal close would put a locked V straight before
  // the IV in a short consequent, so the antecedent uses an IAC instead.
  const asked = options.cadences?.antecedent ?? 'HC';
  const half: CadenceType = close === 'PC' && asked === 'HC' ? 'IAC' : asked;

  if (form === 'period' && bars % 2 === 0) {
    const n = bars / 2;
    return {
      form, bars,
      phrases: [
        phrase(0, 'antecedent', 0, n, half),
        phrase(1, 'consequent', n, n, close),
      ],
    };
  }
  if (form === 'sentence' && bars % 4 === 0) {
    const unit = bars / 4;
    return {
      form, bars,
      phrases: [
        phrase(0, 'basic-idea', 0, unit, null),
        phrase(1, 'repeated-idea', unit, unit, null, 0),
        phrase(2, 'continuation', unit * 2, unit * 2, close),
      ],
    };
  }
  return { form: form === 'blues' ? 'blues' : 'single', bars, phrases: [phrase(0, 'whole', 0, bars, close)] };
}

// ---- The working representation -----------------------------------------

interface Slot {
  numeral: RomanNumeral;
  bars: number;
  startTick: number;
  durationTicks: number;
  phrase: number;
  /** Owned by cadence enforcement; no transformation may touch it. */
  locked: boolean;
  source: 'template' | 'functional';
  templateId?: string;
  tags: readonly StyleTag[];
}

interface Context {
  rng: Rng;
  key: Key;
  mode: Mode;
  ts: TimeSignature;
  styles?: readonly StyleTag[];
  modalMinorV: boolean;
  sevenths: boolean;
  diminished: boolean;
  picardy: boolean;
  neapolitan: boolean;
  /** Resolved once, so corpus selection and the transformation passes agree (ADR 0017). */
  allowApplied: boolean;
  allowBorrowed: boolean;
}

// ---- Stage 2a: the two-level functional machine -------------------------

type MachineFunction = 'tonic' | 'predominant' | 'dominant';

/**
 * Function to function, before any chord is chosen.
 *
 * D never returns to PD: the V–IV retrogression is absent rather than merely
 * unlikely, since any small weight still occurs over thousands of bars. Blues
 * asks for it by name.
 */
const TRANSITIONS: Record<MachineFunction, Array<{ value: MachineFunction; weight: number }>> = {
  tonic: [{ value: 'tonic', weight: 2 }, { value: 'predominant', weight: 5 }, { value: 'dominant', weight: 3 }],
  predominant: [{ value: 'predominant', weight: 2 }, { value: 'dominant', weight: 8 }, { value: 'tonic', weight: 1 }],
  dominant: [{ value: 'tonic', weight: 8 }, { value: 'dominant', weight: 2 }],
};

const BLUES_RETROGRESSION = { value: 'predominant' as MachineFunction, weight: 4 };

interface PoolEntry {
  degree: Degree;
  typeId: string;
  chromaticAlter?: number;
  weight: number;
  /** The option this chord waits for, read off its quality; absent if always in play. */
  needs?: 'sevenths' | 'diminished';
}

function p(
  degree: Degree, typeId: string, weight: number,
  needs?: PoolEntry['needs'], chromaticAlter = 0,
): PoolEntry {
  return { degree, typeId, weight, needs, chromaticAlter };
}

/**
 * Chord within function, the second level.
 *
 * A degree may sit in several pools (vi as tonic or predominant), so the
 * function it was drawn for is written onto the numeral (ADR 0004). vii° in
 * minor carries the raised seventh explicitly.
 */
const POOLS: Record<Mode, Record<MachineFunction, PoolEntry[]>> = {
  major: {
    tonic: [p(1, 'maj', 8), p(6, 'min', 3), p(3, 'min', 1)],
    predominant: [
      p(4, 'maj', 5), p(2, 'min', 5), p(2, 'min7', 2, 'sevenths'), p(6, 'min', 1),
    ],
    dominant: [p(5, 'maj', 8), p(5, 'dom7', 5, 'sevenths'), p(7, 'dim', 1, 'diminished')],
  },
  minor: {
    tonic: [p(1, 'min', 8), p(6, 'maj', 3), p(3, 'maj', 2)],
    predominant: [
      p(4, 'min', 5), p(6, 'maj', 2), p(2, 'dim', 2, 'diminished'),
      p(2, 'm7b5', 2, 'sevenths'),
    ],
    dominant: [p(5, 'maj', 8), p(5, 'dom7', 5, 'sevenths'), p(7, 'dim', 1, 'diminished', 1)],
  },
};

function poolFor(ctx: Context, fn: MachineFunction, avoid?: RomanNumeral): PoolEntry[] {
  const all = POOLS[ctx.mode][fn].filter((entry) => entry.needs === undefined || ctx[entry.needs]);
  // Repeating a chord across a bar line is not wrong, but a machine that does
  // it as often as chance allows sounds stuck.
  const fresh = all.filter((entry) => entry.degree !== avoid?.degree);
  return fresh.length ? fresh : all;
}

function machineChord(ctx: Context, fn: MachineFunction, avoid?: RomanNumeral): RomanNumeral {
  const entry = weightedPick(ctx.rng, poolFor(ctx, fn, avoid).map((value) => ({ value, weight: value.weight })));
  let typeId = entry.typeId;
  // The modal v is reachable, but only because a style flag asked for it.
  if (ctx.mode === 'minor' && entry.degree === 5 && ctx.modalMinorV) {
    typeId = typeId === 'dom7' ? 'min7' : 'min';
  }
  return numeral(entry.degree, typeId, { chromaticAlter: entry.chromaticAlter, fn });
}

function machineFill(ctx: Context, bars: number, startAt: MachineFunction): RomanNumeral[] {
  const out: RomanNumeral[] = [];
  let fn = startAt;
  for (let i = 0; i < bars; i++) {
    out.push(machineChord(ctx, fn, out[out.length - 1]));
    const rows = TRANSITIONS[fn];
    const choices = fn === 'dominant' && ctx.styles?.includes('blues')
      ? [...rows, BLUES_RETROGRESSION]
      : rows;
    fn = weightedPick(ctx.rng, choices);
  }
  return out;
}

// ---- Stage 2b: filling the plan -----------------------------------------

function slotsFromTemplate(t: Template, ctx: Context, phraseIndex: number): Slot[] {
  return templateNumerals(t, ctx.mode).map((chordOf) => ({
    numeral: chordOf.numeral,
    bars: chordOf.bars,
    startTick: 0,
    durationTicks: 0,
    phrase: phraseIndex,
    locked: false,
    source: 'template' as const,
    templateId: t.id,
    tags: t.tags,
  }));
}

function endsOnDominant(slots: readonly Slot[], planned: CadenceType | null): boolean {
  if (planned !== null) return planned === 'HC';
  const last = slots[slots.length - 1]?.numeral;
  return last !== undefined && last.fn === 'dominant' && last.appliedTo === undefined;
}

function fill(ctx: Context, plan: PhrasePlan, improviseRate: number): Slot[] {
  const byPhrase: Slot[][] = [];
  let afterDominant = false;
  for (const ph of plan.phrases) {
    if (ph.repeatOf !== undefined) {
      // An exact copy costing no Rng draw; later passes may vary it.
      byPhrase.push(byPhrase[ph.repeatOf].map((slot) => ({
        ...slot, numeral: { ...slot.numeral }, phrase: ph.index,
      })));
      afterDominant = endsOnDominant(byPhrase[ph.index], ph.cadence);
      continue;
    }
    const query = {
      bars: ph.bars, mode: ctx.mode, styles: ctx.styles, cadence: ph.cadence, afterDominant,
      // The resolved values, so the query and the passes agree (ADR 0017).
      allowApplied: ctx.allowApplied, allowBorrowed: ctx.allowBorrowed,
      allowDiminished: ctx.diminished,
    };
    let candidates = candidateTemplates(query);
    // A style the corpus cannot serve at this length narrows to nothing; fall
    // back to the whole corpus rather than to silence.
    if (candidates.length === 0 && ctx.styles?.length) {
      candidates = candidateTemplates({ ...query, styles: undefined });
    }
    const quote = candidates.length > 0 && !chance(ctx.rng, improviseRate);
    if (quote) {
      const chosen = weightedPick(ctx.rng, candidates.map((value) => ({
        value, weight: templateWeight(value, query),
      })));
      byPhrase.push(slotsFromTemplate(chosen, ctx, ph.index));
    } else {
      byPhrase.push(machineFill(ctx, ph.bars, 'tonic').map((n) => ({
        numeral: n,
        bars: 1,
        startTick: 0,
        durationTicks: 0,
        phrase: ph.index,
        locked: false,
        source: 'functional' as const,
        tags: ctx.styles?.length === 1 ? [ctx.styles[0]] : [],
      })));
    }
    afterDominant = endsOnDominant(byPhrase[ph.index], ph.cadence);
  }
  return byPhrase.flat();
}

/** Bars to ticks, once, before anything asks where in the bar a chord falls. */
function layOut(slots: Slot[], ts: TimeSignature): void {
  let bars = 0;
  for (const slot of slots) {
    const start = bars * ts.barTicks;
    const duration = slot.bars * ts.barTicks;
    if (!Number.isInteger(start) || !Number.isInteger(duration)) {
      throw new Error(`a chord of ${slot.bars} bars does not land on a whole tick in ${ts.id}`);
    }
    slot.startTick = start;
    slot.durationTicks = duration;
    bars += slot.bars;
  }
}

// ---- Stage 4, decided early: the cadences -------------------------------

interface CadenceWrite { index: number; numeral: RomanNumeral }

function tonicNumeral(ctx: Context, inversion = 0, picardy = false): RomanNumeral {
  const typeId = picardy ? 'maj' : defaultTypeId(ctx.mode, 1);
  return numeral(1, typeId, { inversion, fn: 'tonic' });
}

function dominantNumeral(ctx: Context, existing?: RomanNumeral): RomanNumeral {
  // Keep a seventh the corpus already wrote.
  const keepSeventh = existing !== undefined && existing.degree === 5
    && existing.appliedTo === undefined
    && chordType(existing.typeId).family === 'seventh';
  const seventh = keepSeventh || (ctx.sevenths && chance(ctx.rng, 0.4));
  return numeral(5, seventh ? 'dom7' : 'maj', { fn: 'dominant' });
}

function predominantNumeral(ctx: Context): RomanNumeral {
  // iv6 in minor gives the Phrygian half cadence.
  if (ctx.mode === 'minor') return numeral(4, 'min', { inversion: 1, fn: 'predominant' });
  return numeral(2, 'min', { inversion: 1, fn: 'predominant' });
}

function submediantNumeral(ctx: Context): RomanNumeral {
  return numeral(6, defaultTypeId(ctx.mode, 6), { fn: 'tonic' });
}

function subdominantNumeral(ctx: Context): RomanNumeral {
  return numeral(4, defaultTypeId(ctx.mode, 4), { fn: 'predominant' });
}

/**
 * What a cadence will be, decided once: written before the transformations so
 * an applied dominant knows its target, and asserted after them.
 */
function planCadence(ctx: Context, slots: readonly Slot[], indices: readonly number[], cadence: CadenceType): CadenceWrite[] {
  const last = indices[indices.length - 1];
  const penult = indices[indices.length - 2];
  const anteIndex = indices.length >= 3 ? indices[indices.length - 3] : undefined;
  const writes: CadenceWrite[] = [];

  // A Picardy third: the only borrowing that belongs to the cadence itself.
  const picardy = ctx.mode === 'minor' && ctx.picardy
    && (cadence === 'PAC' || cadence === 'IAC') && chance(ctx.rng, 0.25);

  switch (cadence) {
    case 'PAC':
      writes.push({ index: last, numeral: tonicNumeral(ctx, 0, picardy) });
      writes.push({ index: penult, numeral: dominantNumeral(ctx, slots[penult].numeral) });
      break;
    case 'IAC':
      // Imperfect by the inversion.
      writes.push({ index: last, numeral: tonicNumeral(ctx, 1, picardy) });
      writes.push({ index: penult, numeral: dominantNumeral(ctx, slots[penult].numeral) });
      break;
    case 'HC':
      writes.push({ index: last, numeral: dominantNumeral(ctx, slots[last].numeral) });
      break;
    case 'DC':
      writes.push({ index: last, numeral: submediantNumeral(ctx) });
      writes.push({ index: penult, numeral: dominantNumeral(ctx, slots[penult].numeral) });
      break;
    case 'PC':
      writes.push({ index: last, numeral: tonicNumeral(ctx) });
      writes.push({ index: penult, numeral: subdominantNumeral(ctx) });
      break;
  }

  // A dominant in front of a half cadence says nothing, and one in front of
  // the plagal IV is the retrogression.
  const written = new Set(writes.map((w) => w.index));
  const before = cadence === 'HC' ? penult : anteIndex;
  if (before !== undefined && !written.has(before)) {
    const there = slots[before].numeral;
    if (there.fn === 'dominant' && there.appliedTo === undefined) {
      writes.push({
        index: before,
        numeral: cadence === 'PC' ? tonicNumeral(ctx) : predominantNumeral(ctx),
      });
    }
  }
  return writes;
}

/** Write a slot unless a cadence owns it, so no pass can forget the lock check. */
function writeSlot(slot: Slot, numeral: RomanNumeral): void {
  if (slot.locked) return;
  slot.numeral = numeral;
}

function applyCadences(slots: Slot[], writes: readonly CadenceWrite[]): void {
  for (const write of writes) {
    slots[write.index].numeral = write.numeral;
    slots[write.index].locked = true;
  }
}

// ---- Stage 3: the transformations ---------------------------------------

/** Degrees worth tonicising: diatonic, consonant, and not the tonic itself. */
const TONICISABLE: Record<Mode, readonly Degree[]> = {
  major: [2, 3, 4, 5, 6],
  // ii in minor is diminished, and a diminished chord cannot be tonicised.
  minor: [3, 4, 5, 6, 7],
};

/**
 * Applied dominants, over the finished sequence: V/ii only makes sense if ii
 * follows. The chord before the target is converted, so it always resolves.
 */
function applyAppliedDominants(ctx: Context, slots: Slot[], rate: number): void {
  for (let i = 1; i < slots.length - 1; i++) {
    const here = slots[i];
    const target = slots[i + 1].numeral;
    if (here.locked || here.numeral.appliedTo !== undefined) continue;
    if (slots[i - 1].numeral.appliedTo !== undefined) continue;
    if (target.appliedTo !== undefined || target.chromaticAlter !== 0) continue;
    if (!TONICISABLE[ctx.mode].includes(target.degree)) continue;
    if (!chance(ctx.rng, rate)) continue;
    writeSlot(here, numeral(5, ctx.sevenths ? 'dom7' : 'maj', { appliedTo: target.degree }));
  }
}

function borrowedOptions(ctx: Context): Array<{ value: RomanNumeral; weight: number }> {
  const out: Array<{ value: RomanNumeral; weight: number }> = [];
  // The half-diminished ii is both borrowed and diminished, so it needs both
  // switches (ADR 0017).
  if (ctx.mode === 'major') {
    out.push({ value: numeral(4, 'min', { fn: 'predominant' }), weight: 5 });
    if (ctx.diminished) {
      out.push({ value: numeral(2, 'm7b5', { fn: 'predominant' }), weight: 3 });
    }
    out.push({ value: numeral(6, 'maj', { chromaticAlter: -1, fn: 'predominant' }), weight: 2 });
    out.push({ value: numeral(7, 'maj', { chromaticAlter: -1, fn: 'predominant' }), weight: 1 });
  } else {
    // The Dorian fourth, which is the borrowing a minor key actually makes.
    out.push({ value: numeral(4, 'maj', { fn: 'predominant' }), weight: 3 });
    if (ctx.diminished) {
      out.push({ value: numeral(2, 'm7b5', { fn: 'predominant' }), weight: 3 });
    }
  }
  if (ctx.neapolitan) {
    // The Neapolitan, in first inversion because that is where it lives.
    out.push({
      value: numeral(2, 'maj', { chromaticAlter: -1, inversion: 1, fn: 'predominant' }),
      weight: 2,
    });
  }
  return out;
}

/**
 * Borrowed chords, only in place of a predominant, which cannot create a
 * V–IV retrogression.
 */
function applyBorrowing(ctx: Context, slots: Slot[], rate: number): void {
  const options = borrowedOptions(ctx);
  for (let i = 1; i < slots.length; i++) {
    const here = slots[i];
    if (here.locked) continue;
    if (here.numeral.fn !== 'predominant' || here.numeral.appliedTo !== undefined) continue;
    if (here.numeral.chromaticAlter !== 0) continue;
    // Do not move the target of an applied dominant.
    if (slots[i - 1].numeral.appliedTo !== undefined) continue;
    if (!chance(ctx.rng, rate)) continue;
    here.numeral = { ...weightedPick(ctx.rng, options) };
  }
}

/** The bass note a numeral's inversion puts underneath it. */
export function bassNote(key: Key, n: RomanNumeral): Pitch {
  const tones = spellChord(realizeNumeral(key, n));
  const inv = ((n.inversion % tones.length) + tones.length) % tones.length;
  return tones[inv];
}

function bassStep(key: Key, n: RomanNumeral): number {
  return ((diatonicOf(bassNote(key, n)) % 7) + 7) % 7;
}

/** Signed distance between two staff steps, by the shorter way round. */
function stepDelta(from: number, to: number): number {
  let d = (to - from) % 7;
  if (d > 3) d -= 7;
  if (d < -3) d += 7;
  return d;
}

export function isSixFour(n: RomanNumeral): boolean {
  const type = chordType(n.typeId);
  if (type.family !== 'triad') return false;
  const size = type.semitones.length;
  return (((n.inversion % size) + size) % size) === 2;
}

/**
 * Which of the two legal six-fours this is, or null.
 *
 * Cadential: on a strong beat over the bass of the dominant that follows.
 * Passing: the bass steps in and out in one direction.
 */
export function sixFourKind(
  key: Key, ts: TimeSignature, startTick: number,
  previous: RomanNumeral | undefined, here: RomanNumeral, next: RomanNumeral | undefined,
): 'cadential' | 'passing' | null {
  if (!isSixFour(here)) return null;
  const bass = bassStep(key, here);
  const after = next === undefined ? undefined : bassStep(key, next);
  if (next !== undefined && after === bass
    && next.fn === 'dominant' && next.appliedTo === undefined && next.inversion === 0
    // Stronger than a plain beat.
    && metricWeight(ts, startTick) >= beatLevel(ts) + 1) {
    return 'cadential';
  }
  if (previous !== undefined && after !== undefined) {
    const into = stepDelta(bassStep(key, previous), bass);
    const outOf = stepDelta(bass, after);
    if (Math.abs(into) === 1 && into === outOf) return 'passing';
  }
  return null;
}

/**
 * Whether inverting this chord would strand the six-four in front of it,
 * which was approved while this chord was still in root position.
 */
function strandsPrecedingSixFour(
  ctx: Context, slots: readonly Slot[], index: number, replacement: RomanNumeral,
): boolean {
  const before = slots[index - 1];
  if (before === undefined || !isSixFour(before.numeral)) return false;
  return sixFourKind(ctx.key, ctx.ts, before.startTick,
    slots[index - 2]?.numeral, before.numeral, replacement) === null;
}

/** Inversions, only where they turn a bass leap into a step, never for variety. */
function applyInversions(ctx: Context, slots: Slot[], rate: number): void {
  for (let i = 1; i < slots.length - 1; i++) {
    const here = slots[i];
    if (here.locked || here.numeral.inversion !== 0) continue;
    const previous = slots[i - 1].numeral;
    const next = slots[i + 1].numeral;
    const before = bassStep(ctx.key, previous);
    const after = bassStep(ctx.key, next);
    const cost = (step: number) => Math.abs(stepDelta(before, step)) + Math.abs(stepDelta(step, after));
    const rootCost = cost(bassStep(ctx.key, here.numeral));

    let best: RomanNumeral | undefined;
    let bestCost = rootCost;
    const size = chordType(here.numeral.typeId).semitones.length;
    for (let inversion = 1; inversion < size; inversion++) {
      const candidate = { ...here.numeral, inversion };
      if (isSixFour(candidate)
        && sixFourKind(ctx.key, ctx.ts, here.startTick, previous, candidate, next) === null) {
        continue;
      }
      const step = bassStep(ctx.key, candidate);
      // A seventh in the bass must resolve down a step.
      if (inversion === size - 1 && chordType(candidate.typeId).family === 'seventh'
        && stepDelta(step, after) !== -1) continue;
      const stepwise = Math.abs(stepDelta(before, step)) === 1 || Math.abs(stepDelta(step, after)) === 1;
      const candidateCost = cost(step);
      if (stepwise && candidateCost <= bestCost - 2) { best = candidate; bestCost = candidateCost; }
    }
    if (best === undefined || !chance(ctx.rng, rate)) continue;
    if (strandsPrecedingSixFour(ctx, slots, i, best)) continue;
    here.numeral = best;
  }
}

/**
 * Repairs V–IV joins that cadence enforcement can create, by turning the
 * unlocked chord of the pair into a tonic. Runs before the transformations so
 * no applied dominant aims at a replaced chord. Blues keeps its V–IV.
 */
function repairRetrogressions(ctx: Context, slots: Slot[]): void {
  for (let i = 0; i + 1 < slots.length; i++) {
    const a = slots[i];
    const b = slots[i + 1];
    if (a.numeral.fn !== 'dominant' || a.numeral.appliedTo !== undefined) continue;
    if (b.numeral.fn !== 'predominant' || b.numeral.appliedTo !== undefined) continue;
    if (a.tags.includes('blues') && b.tags.includes('blues')) continue;
    // Where a cadence owns both, neither moves.
    if (!a.locked) writeSlot(a, tonicNumeral(ctx));
    else writeSlot(b, tonicNumeral(ctx));
  }
}

// ---- Putting it together -------------------------------------------------

function phraseIndices(slots: readonly Slot[], phraseIndex: number): number[] {
  const out: number[] = [];
  slots.forEach((slot, i) => { if (slot.phrase === phraseIndex) out.push(i); });
  return out;
}

export function generateHarmony(rng: Rng, options: HarmonyOptions): Harmony {
  const ctx: Context = {
    rng,
    key: options.key,
    mode: options.key.mode,
    ts: options.timeSignature,
    styles: options.styles,
    modalMinorV: options.modalMinorV ?? false,
    // Every device is off unless asked for.
    sevenths: options.sevenths ?? false,
    diminished: options.diminished ?? false,
    picardy: options.picardy ?? false,
    neapolitan: options.neapolitan ?? false,
    allowApplied: options.allowAppliedDominants ?? false,
    allowBorrowed: options.allowBorrowed ?? false,
  };

  const plan = planPhrases(rng, {
    bars: options.bars, form: options.form, styles: options.styles, cadences: options.cadences,
  });
  const slots = fill(ctx, plan, options.improviseRate ?? 0.35);
  layOut(slots, ctx.ts);

  // Decided once, written here and asserted below: see planCadence.
  const writes: CadenceWrite[] = [];
  const cadenceAt: Array<{ index: number; cadence: CadenceType }> = [];
  for (const ph of plan.phrases) {
    if (ph.cadence === null) continue;
    const indices = phraseIndices(slots, ph.index);
    writes.push(...planCadence(ctx, slots, indices, ph.cadence));
    cadenceAt.push({ index: indices[indices.length - 1], cadence: ph.cadence });
  }
  applyCadences(slots, writes);
  repairRetrogressions(ctx, slots);

  if (ctx.allowApplied) applyAppliedDominants(ctx, slots, 0.3);
  if (ctx.allowBorrowed) applyBorrowing(ctx, slots, 0.25);
  if (options.allowInversions ?? false) applyInversions(ctx, slots, 0.6);

  // Asserted rather than re-applied, so a pass that ignores `locked` fails
  // loudly instead of being silently undone.
  for (const write of writes) {
    const held = slots[write.index].numeral;
    if (held !== write.numeral) {
      throw new Error(
        `A transformation rewrote the cadence at slot ${write.index}: `
        + `expected ${numeralText(write.numeral)}, found ${numeralText(held)}. `
        + 'Every pass that mutates a slot must skip the locked ones.',
      );
    }
  }

  const marker = new Map(cadenceAt.map((c) => [c.index, c.cadence]));
  const events: HarmonyEvent[] = slots.map((slot, i) => ({
    numeral: slot.numeral,
    chord: realizeNumeral(ctx.key, slot.numeral),
    startTick: slot.startTick,
    durationTicks: slot.durationTicks,
    phrase: slot.phrase,
    cadence: marker.get(i),
    source: slot.source,
    templateId: slot.templateId,
    tags: slot.tags,
  }));
  return { key: ctx.key, timeSignature: ctx.ts, plan, events };
}
