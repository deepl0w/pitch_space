import {
  type NoteValue, type TimeSignature, beamSpanIndex,
} from '../theory/meter';
import { type Rng, weightedPick } from '../theory/rng';
import {
  CELLS, COMPOUND_BEAT, SIMPLE_BEAT, type CellEvent, type RhythmCell,
  cellsOfKind, scaleCell, valueForEvent,
} from './cells';

/**
 * Rhythm generation: a bar is filled beat by beat from the cell library, with
 * backtracking on a dead end. The rules in `isAllowed` keep the bar readable,
 * not merely arithmetically correct.
 */

export interface RhythmEvent {
  /** Absolute tick from the start of the exercise. */
  startTick: number;
  durationTicks: number;
  value: NoteValue;
  isRest: boolean;
  tiedFromPrevious: boolean;
  tiedToNext: boolean;
  /** Shared by the members of one tuplet bracket. */
  tupletId?: number;
  tupletRatio?: { count: number; inTheTimeOf: number };
  /** Shared by the members of one beam. */
  beamGroup?: number;
}

export interface RhythmBar {
  index: number;
  startTick: number;
  ticks: number;
  events: RhythmEvent[];
  /** The cells this bar was built from, in order; the unit a learner is credited on. `events` cannot recover them. */
  cellIds: string[];
}

export interface RhythmOptions {
  timeSignature: TimeSignature;
  bars: number;
  allowRests?: boolean;
  allowTuplets?: boolean;
  /** How many syncopated cells one bar may carry. Zero bars them. */
  syncopationsPerBar?: number;
  /** Whether two tuplets may run back to back. */
  allowAdjacentTuplets?: boolean;
}

/**
 * Which cell kind a beat of this length is written for, judged by the beat's
 * own length so 7/8 as 2+2+3 mixes simple and compound cells.
 */
export function kindForBeat(beatTicks: number): RhythmCell['kind'] | null {
  const isPowerOfTwo = (x: number) => x > 0 && Number.isInteger(Math.log2(x));
  if (isPowerOfTwo(beatTicks / SIMPLE_BEAT)) return 'simple';
  if (isPowerOfTwo(beatTicks / COMPOUND_BEAT)) return 'compound';
  return null;
}

interface Placement { cell: RhythmCell; beat: number }

function isAllowed(
  cell: RhythmCell, beat: number, chosen: Placement[], options: RhythmOptions,
  totalBeats: number,
): boolean {
  const syncopated = cell.tags.includes('syncopated');
  const tupletCell = cell.tags.includes('tuplet');

  if (cell.tags.includes('rest') && options.allowRests === false) return false;
  if (tupletCell && options.allowTuplets === false) return false;

  // A bar that opens off the beat reads as a mistake, not as syncopation.
  if (syncopated && beat === 0) return false;

  if (syncopated) {
    const used = chosen.filter((p) => p.cell.tags.includes('syncopated')).length;
    if (used >= (options.syncopationsPerBar ?? 0)) return false;
  }

  if (tupletCell && options.allowAdjacentTuplets !== true) {
    const previous = chosen[chosen.length - 1];
    if (previous?.cell.tags.includes('tuplet')) return false;
  }

  // No all-rest bar. Only the completing cell is refused, so the search need not backtrack.
  const silent = (c: RhythmCell) => c.events.every((e) => e.rest);
  if (silent(cell) && beat + cell.beats >= totalBeats && !chosen.some((p) => !silent(p.cell))) {
    return false;
  }
  return true;
}


/**
/**
 * Choose cells filling one bar, beat by beat, backtracking on a dead end.
 * Returns null when the constraints exclude everything.
 */
export function chooseCells(rng: Rng, options: RhythmOptions): Placement[] | null {
  const ts = options.timeSignature;
  const chosen: Placement[] = [];
  const excluded: Array<Set<string>> = [];

  let beat = 0;
  while (beat < ts.beatStarts.length) {
    const kind = kindForBeat(ts.beatDurations[beat]);
    const banned = excluded[chosen.length] ?? new Set<string>();
    const candidates = kind === null ? [] : cellsOfKind(kind).filter((cell) => {
      if (banned.has(cell.id)) return false;
      if (beat + cell.beats > ts.beatStarts.length) return false;
      // A two-beat cell needs an equal following beat, which irregular metres may lack.
      if (cell.beats === 2 && ts.beatDurations[beat + 1] !== ts.beatDurations[beat]) return false;
      return isAllowed(cell, beat, chosen, options, ts.beatStarts.length);
    });

    if (candidates.length === 0) {
      if (chosen.length === 0) return null;
      const undone = chosen.pop()!;
      excluded.length = chosen.length + 1;
      const set = excluded[chosen.length] ?? new Set<string>();
      set.add(undone.cell.id);
      excluded[chosen.length] = set;
      beat = undone.beat;
      continue;
    }

    excluded[chosen.length] = banned;
    // Every admissible cell is equally likely.
    const cell = weightedPick(rng, candidates.map((value) => ({
      value, weight: 1,
    })));
    chosen.push({ cell, beat });
    beat += cell.beats;
  }
  return chosen;
}

/**
 * Turn chosen cells into events with absolute ticks, values and beams.
 * `nextId` is passed in, not module state, so a seed always yields the same tuplet ids.
 */
function layOut(
  placements: Placement[], ts: TimeSignature, barStart: number, nextId: () => number,
): RhythmEvent[] {
  const events: RhythmEvent[] = [];
  for (const { cell, beat } of placements) {
    const beatTicks = ts.beatDurations[beat];
    const scaled: CellEvent[] = scaleCell(cell, beatTicks);
    let tupletId: number | undefined;
    let at = barStart + ts.beatStarts[beat];
    for (const event of scaled) {
      const value = valueForEvent(event);
      if (value === null) throw new Error(`cell ${cell.id} produced an unnotatable duration`);
      if (event.tuplet && tupletId === undefined) tupletId = nextId();
      events.push({
        startTick: at,
        durationTicks: event.ticks,
        value,
        isRest: event.rest,
        tiedFromPrevious: false,
        tiedToNext: false,
        tupletId: event.tuplet ? tupletId : undefined,
        tupletRatio: event.tuplet,
      });
      at += event.ticks;
    }
  }
  return addBeams(events, ts, barStart);
}

/**
 * Beam runs of short notes that share a beam span. A rest, or anything a
 * quarter or longer, ends the run.
 */
function addBeams(events: RhythmEvent[], ts: TimeSignature, barStart: number): RhythmEvent[] {
  const beamable = (e: RhythmEvent) => !e.isRest && e.durationTicks < ts.beatDurations[0]
    && e.durationTicks <= SIMPLE_BEAT / 2;
  let group = 0;
  let run: RhythmEvent[] = [];
  const flush = () => {
    if (run.length >= 2) { group += 1; for (const e of run) e.beamGroup = group; }
    run = [];
  };
  let span = -1;
  for (const event of events) {
    const here = beamSpanIndex(ts, event.startTick - barStart);
    if (!beamable(event) || here !== span) { flush(); span = here; }
    if (beamable(event)) run.push(event); else span = -1;
  }
  flush();
  return events;
}

export function generateRhythm(rng: Rng, options: RhythmOptions): RhythmBar[] {
  const ts = options.timeSignature;
  const bars: RhythmBar[] = [];
  // Per call, so two generations from one seed agree. See `layOut`.
  let tupletCount = 0;
  const nextTupletId = () => (tupletCount += 1);
  for (let index = 0; index < options.bars; index++) {
    const placements = chooseCells(rng, options);
    if (placements === null) {
      throw new Error(
        `No rhythm fits ${ts.id} with these constraints`,
      );
    }
    const startTick = index * ts.barTicks;
    bars.push({
      index,
      startTick,
      ticks: ts.barTicks,
      events: layOut(placements, ts, startTick, nextTupletId),
      cellIds: placements.map((p) => p.cell.id),
    });
  }
  return bars;
}

/**
 * Re-lay a known list of cells as a bar at a given position, so ticks, tuplet
 * ids and beams belong to the new position. Throws on an unknown cell id.
 */
export function barFromCells(
  cellIds: readonly string[], ts: TimeSignature, index: number,
): RhythmBar {
  const placements: Placement[] = [];
  let beat = 0;
  for (const id of cellIds) {
    const found = CELLS.find((c) => c.id === id);
    if (!found) throw new Error(`No rhythm cell called ${id}`);
    placements.push({ cell: found, beat });
    beat += found.beats;
  }
  const startTick = index * ts.barTicks;
  let tupletCount = 0;
  return {
    index,
    startTick,
    ticks: ts.barTicks,
    events: layOut(placements, ts, startTick, () => (tupletCount += 1)),
    cellIds: [...cellIds],
  };
}
