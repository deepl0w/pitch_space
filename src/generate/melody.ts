import { midiOf, type Pitch } from '../theory/pitch';
import { keyScaleType } from '../theory/key';
import { scaleLadder } from '../theory/scale';
import { spellChord } from '../theory/chord';
import { beatLevel, metricWeight, type TimeSignature } from '../theory/meter';
import { weightedPick, type Rng } from '../theory/rng';
import type { Harmony, HarmonyEvent } from './harmony';

/**
 * A line over a given harmony and rhythm, with every note carrying the role
 * that justifies it, so tests can assert the analysis is true of the notes.
 *
 * Beam search rather than a random walk, because the binding constraints
 * (one clear high point, arriving where the cadence needs it) are global.
 */

/**
 * What a note is doing against the chord under it. A candidate that fits
 * none of these is pruned, not scored down.
 */
export type NoteRole =
  | 'chord-tone'
  | 'passing'
  | 'neighbour'
  | 'suspension'
  | 'appoggiatura'
  | 'escape'
  | 'anticipation';

export interface MelodyNote {
  pitch: Pitch;
  startTick: number;
  durationTicks: number;
  role: NoteRole;
  /** Index into `harmony.events`: the chord sounding under this note. */
  chord: number;
}

/** One onset the melody has to fill, from the rhythm. */
export interface MelodySlot {
  startTick: number;
  durationTicks: number;
}

export interface MelodyOptions {
  harmony: Harmony;
  /** The rhythm's attacks, in order. Rests are not slots. */
  slots: readonly MelodySlot[];
  /** Inclusive MIDI bounds the line stays inside. */
  range: readonly [number, number];
  /** Survivors kept at each step. */
  beam?: number;
  /** How much the search may prefer a worse line; sampling keeps it seeded but varied. */
  temperature?: number;
  /** The interval the motif would like at each slot, in semitones; null for no opinion. */
  shape?: readonly (number | null)[];
}

/** Widest interval the line may leap, in semitones. A ninth is not a leap. */
const MAX_LEAP = 12;

/** How far a candidate may sit from the previous note before it is not a line. */
const CANDIDATE_SPAN = MAX_LEAP;

const DEFAULT_BEAM = 24;
const DEFAULT_TEMPERATURE = 0.6;

/**
 * Soft weights: a tuning problem, so tests must not pin them. The hard
 * constraints below are the claims.
 */
const PENALTY = {
  /** Per semitone of leap beyond a third, so steps are the default motion. */
  leap: 0.12,
  /** A leap not answered by a step the other way. */
  unfilledGap: 1.4,
  /** Repeating the same pitch. Some is natural; a line of it is not. */
  repeat: 0.5,
  /** Reaching the planned high point more than once, which un-peaks it. */
  duplicateClimax: 3,
  /** Distance from the register the phrase is meant to sit in. */
  drift: 0.05,
  /** A non-chord tone at all, so they are seasoning rather than staple. */
  nonChordTone: 0.3,
  /** Returning to the pitch two notes ago (A–B–A): fine once, bland as a habit. */
  oscillation: 0.55,
  /**
   * Per semitone away from the interval the motif asked for. A preference,
   * not a rule: a transposed restatement must be free to bend to stay on
   * chord tones. Set at the knee of the measured agreement curve.
   */
  offShape: 0.8,
} as const;

/** The line, with every note accounted for. Deterministic given `rng`. */
export function generateMelody(rng: Rng, options: MelodyOptions): MelodyNote[] {
  const { harmony, slots, range } = options;
  if (slots.length === 0) return [];

  const ladder = scaleLadder(harmony.key.tonic, keyScaleType(harmony.key), range[0], range[1]);
  if (ladder.length === 0) {
    throw new Error(`No scale notes between MIDI ${range[0]} and ${range[1]}`);
  }

  const chordAt = slots.map((slot) => chordIndexFor(harmony.events, slot.startTick));
  const tones = harmony.events.map((event) => new Set(spellChord(event.chord).map(pitchClass)));
  const climax = plan(slots, ladder, rng);

  const beamWidth = options.beam ?? DEFAULT_BEAM;
  const temperature = options.temperature ?? DEFAULT_TEMPERATURE;

  let states: State[] = startingStates(ladder, chordAt, tones, climax, beamWidth);

  for (let i = 1; i < slots.length; i += 1) {
    const next: State[] = [];
    for (const state of states) {
      for (const pitch of candidates(ladder, state.pitch)) {
        const extended = extend(state, pitch, i, {
          harmony, slots, chordAt, tones, ladder, climax, shape: options.shape ?? [],
        });
        if (extended !== null) next.push(extended);
      }
    }
    if (next.length === 0) {
      // Relax in a fixed order so a seed stays reproducible (see `relax`).
      states = relax(states, i, { harmony, slots, chordAt, tones, ladder, climax, shape: options.shape ?? [] });
      if (states.length === 0) throw new Error(`No line fits slot ${i}`);
      continue;
    }
    states = prune(rng, next, beamWidth, temperature);
  }

  const best = states.reduce((a, b) => (a.score <= b.score ? a : b));
  return finish(best, slots, chordAt, tones);
}

/* -- the plan, decided before any note exists ----------------------------- */

interface Climax {
  /** Index of the slot that should hold the line's single high point. */
  at: number;
  midi: number;
}

/** Where the line peaks: 60–80% of the way through, never first or last. */
function plan(slots: readonly MelodySlot[], ladder: readonly Pitch[], rng: Rng): Climax {
  const first = Math.max(1, Math.floor(slots.length * 0.6));
  const last = Math.max(first, Math.floor(slots.length * 0.8));
  const at = first + Math.floor(rng.next() * (last - first + 1));
  // Near the top of the range but not at it.
  const index = Math.max(0, Math.min(ladder.length - 1, Math.floor(ladder.length * 0.78)));
  return { at: Math.min(at, slots.length - 1), midi: midiOf(ladder[index]) };
}

/* -- the search ----------------------------------------------------------- */

interface State {
  /** Pitches chosen so far, newest last. */
  pitches: Pitch[];
  /** Roles for every note *except* the last, which needs its successor. */
  roles: NoteRole[];
  pitch: Pitch;
  score: number;
  reachedClimax: boolean;
}

interface Context {
  harmony: Harmony;
  slots: readonly MelodySlot[];
  chordAt: readonly number[];
  tones: ReadonlyArray<ReadonlySet<number>>;
  ladder: readonly Pitch[];
  climax: Climax;
  /** The motif's wish for each slot, or empty when there is no motif. */
  shape: readonly (number | null)[];
}

function startingStates(
  ladder: readonly Pitch[], chordAt: readonly number[],
  tones: ReadonlyArray<ReadonlySet<number>>, climax: Climax, beamWidth: number,
): State[] {
  // The first note is always a chord tone.
  const opening = ladder.filter((p) => tones[chordAt[0]].has(pitchClass(p)));
  const from = opening.length > 0 ? opening : ladder;
  return from
    .map((pitch): State => ({
      pitches: [pitch],
      roles: [],
      pitch,
      score: PENALTY.drift * Math.abs(midiOf(pitch) - climax.midi) * 0.3,
      reachedClimax: midiOf(pitch) >= climax.midi,
    }))
    .sort((a, b) => a.score - b.score)
    .slice(0, beamWidth);
}

/** Scale notes within a leap of where the line is. */
function candidates(ladder: readonly Pitch[], from: Pitch): Pitch[] {
  const here = midiOf(from);
  return ladder.filter((p) => Math.abs(midiOf(p) - here) <= CANDIDATE_SPAN);
}

/** Add one note, classifying the one before it; null if that note cannot be accounted for. */
function extend(
  state: State, pitch: Pitch, index: number, ctx: Context, relaxed = false,
): State | null {
  const previousIndex = index - 1;
  const role = classify(state, pitch, previousIndex, ctx);
  if (role === null) return null;

  // A phrase must not end on an unresolved dissonance.
  if (!relaxed && index === ctx.slots.length - 1
    && !ctx.tones[ctx.chordAt[index]].has(pitchClass(pitch))) {
    return null;
  }

  const strong = isStrong(ctx, previousIndex);
  if (!relaxed && strong && role !== 'chord-tone' && role !== 'suspension') {
    // A strong beat must sound the harmony; a suspension is the licensed exception.
    return null;
  }

  const midi = midiOf(pitch);
  const previousMidi = midiOf(state.pitch);
  const step = Math.abs(midi - previousMidi);

  let score = state.score;
  if (step > 4) score += (step - 4) * PENALTY.leap;
  if (step === 0) score += PENALTY.repeat;
  if (role !== 'chord-tone') score += PENALTY.nonChordTone;

  // Gap fill: a leap wants a step back the other way.
  if (state.pitches.length >= 2) {
    const beforeMidi = midiOf(state.pitches[state.pitches.length - 2]);
    const leap = previousMidi - beforeMidi;
    if (Math.abs(leap) > 4) {
      const answer = midi - previousMidi;
      const answered = Math.sign(answer) === -Math.sign(leap) && Math.abs(answer) <= 2;
      if (!answered) score += PENALTY.unfilledGap;
    }
  }

  if (state.pitches.length >= 2
    && midi === midiOf(state.pitches[state.pitches.length - 2])) {
    score += PENALTY.oscillation;
  }

  // The motif's wish is an interval, not a pitch, so a restatement can sit
  // wherever the harmony puts it.
  const wanted = ctx.shape[index];
  if (wanted !== null && wanted !== undefined && state.pitch !== null) {
    score += PENALTY.offShape * Math.abs(step - wanted);
  }

  const reachedClimax = state.reachedClimax || midi >= ctx.climax.midi;
  if (state.reachedClimax && midi >= ctx.climax.midi) score += PENALTY.duplicateClimax;
  score += PENALTY.drift * Math.abs(midi - ctx.climax.midi) * (index === ctx.climax.at ? 1 : 0.1);

  return {
    pitches: [...state.pitches, pitch],
    roles: [...state.roles, role],
    pitch,
    score,
    reachedClimax,
  };
}

/** What the note at `index` is doing, or null if it cannot be accounted for. */
function classify(state: State, next: Pitch, index: number, ctx: Context): NoteRole | null {
  const pitch = state.pitches[index];
  const chord = ctx.tones[ctx.chordAt[index]];
  if (chord.has(pitchClass(pitch))) return 'chord-tone';

  const here = midiOf(pitch);
  const after = midiOf(next);
  const before = index > 0 ? midiOf(state.pitches[index - 1]) : null;

  const stepTo = Math.abs(after - here) <= 2 && after !== here;
  const stepFrom = before !== null && Math.abs(here - before) <= 2 && here !== before;
  const sameDirection = before !== null && Math.sign(here - before) === Math.sign(after - here);

  // Passing: stepped into and out of, the same way.
  if (stepFrom && stepTo && sameDirection) return 'passing';
  // Neighbour: stepped away and back to where it came from.
  if (stepFrom && stepTo && before === after) return 'neighbour';
  // Suspension: the pitch is held over from the previous chord, and
  // resolves down by step.
  if (before === here && after < here && here - after <= 2) {
    const previousChord = ctx.chordAt[index - 1];
    if (previousChord !== ctx.chordAt[index] && ctx.tones[previousChord].has(pitchClass(pitch))) {
      return 'suspension';
    }
  }
  // Appoggiatura: leapt into, resolved by step the other way.
  if (before !== null && Math.abs(here - before) > 2 && stepTo
    && Math.sign(after - here) === -Math.sign(here - before)) {
    return 'appoggiatura';
  }
  // Escape: stepped into, left by leap the other way.
  if (stepFrom && Math.abs(after - here) > 2
    && Math.sign(after - here) === -Math.sign(here - before!)) {
    return 'escape';
  }
  // Anticipation: it belongs to the *next* chord and is simply early.
  const nextChord = ctx.chordAt[index + 1];
  if (nextChord !== undefined && nextChord !== ctx.chordAt[index]
    && ctx.tones[nextChord].has(pitchClass(pitch))) {
    return 'anticipation';
  }
  return null;
}

/**
 * When nothing fits, drop one rule and try again: the strong-beat rule goes
 * before the classification rule, because a weaker line beats a wrong note.
 */
function relax(states: readonly State[], index: number, ctx: Context): State[] {
  const out: State[] = [];
  for (const state of states) {
    for (const pitch of candidates(ctx.ladder, state.pitch)) {
      const extended = extend(state, pitch, index, ctx, true);
      if (extended !== null) out.push(extended);
    }
  }
  return out.sort((a, b) => a.score - b.score).slice(0, 8);
}

/** Keep the best, but sample without replacement so a slightly worse line can survive. */
function prune(rng: Rng, states: State[], beamWidth: number, temperature: number): State[] {
  if (states.length <= beamWidth) return states;
  const best = Math.min(...states.map((s) => s.score));
  const pool = states.map((value) => ({
    value,
    weight: Math.exp(-(value.score - best) / Math.max(temperature, 0.01)),
  }));
  const kept: State[] = [];
  const taken = new Set<State>();
  while (kept.length < beamWidth && taken.size < pool.length) {
    const left = pool.filter((entry) => !taken.has(entry.value));
    if (left.every((entry) => entry.weight <= 0)) break;
    const chosen = weightedPick(rng, left);
    taken.add(chosen);
    kept.push(chosen);
  }
  return kept;
}

/** The last note has no successor, so it is classified against itself. */
function finish(
  state: State, slots: readonly MelodySlot[], chordAt: readonly number[],
  tones: ReadonlyArray<ReadonlySet<number>>,
): MelodyNote[] {
  const lastIndex = state.pitches.length - 1;
  // A chord tone unless relaxation was needed.
  const lastRole: NoteRole = tones[chordAt[lastIndex]].has(pitchClass(state.pitches[lastIndex]))
    ? 'chord-tone'
    : 'appoggiatura';
  const roles = [...state.roles, lastRole];

  return state.pitches.map((pitch, i) => ({
    pitch,
    startTick: slots[i].startTick,
    durationTicks: slots[i].durationTicks,
    role: roles[i],
    chord: chordAt[i],
  }));
}

/* -- small shared things -------------------------------------------------- */

function pitchClass(pitch: Pitch): number {
  return ((midiOf(pitch) % 12) + 12) % 12;
}

function isStrong(ctx: Context, index: number): boolean {
  const ts: TimeSignature = ctx.harmony.timeSignature;
  const tick = ctx.slots[index].startTick;
  return metricWeight(ts, tick % ts.barTicks) >= beatLevel(ts);
}

/** The chord sounding at a tick; the last one that has started. */
function chordIndexFor(events: readonly HarmonyEvent[], tick: number): number {
  let at = 0;
  for (const [i, event] of events.entries()) {
    if (event.startTick <= tick) at = i;
  }
  return at;
}
