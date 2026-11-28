import {
  Accidental, BarNote, Beam, Dot, Formatter, Renderer, Stave, StaveNote, Tuplet, Voice,
} from 'vexflow/bravura';
import { type Pitch, simplifySpelling, vexKey } from '../../theory/pitch';
import { type Key, vexKeySignature } from '../../theory/key';
import { type NoteValue, type TimeSignature, ticksOf } from '../../theory/meter';

/**
 * The only file in the project that imports the notation library (ADR 0003);
 * a test enforces that.
 *
 * `vexflow/bravura` rather than `vexflow`, because the default entry bundles
 * every font, and the bare core would need the font loaded asynchronously.
 */

export type Clef = 'treble' | 'bass' | 'alto' | 'tenor';

/** One notated event: a rest, a single note, or a chord sounding together. */
export interface ScoreNote {
  /** Empty for a rest. */
  pitches: readonly Pitch[];
  value: NoteValue;
  /** Drawn in colour, for marking a performance against the score. */
  colour?: string;
  /** Shared by the members of one tuplet bracket, with the ratio it is written at. */
  tuplet?: { id: number; count: number; inTheTimeOf: number };
}

export interface ScoreSpec {
  notes: readonly ScoreNote[];
  clef: Clef;
  key?: Key;
  timeSignature?: TimeSignature;
  /**
   * Where barlines fall, in ticks; defaults from `timeSignature`. Separate so
   * a chord chart can have barlines without printing a meter.
   */
  barTicks?: number;
}

/** The one default. Score passes `height` through, so it must not have its own. */
const DEFAULT_SCORE_HEIGHT = 170;

/** Where one note ended up, so something can be drawn over it. */
export interface NotePlacement {
  /** Index into the spec's `notes`, so a caller can match without counting. */
  index: number;
  /** Centre of the notehead, in pixels from the left of the drawn SVG. */
  x: number;
  /**
   * The note's drawn group, so a caller can light it without re-engraving.
   * Absent where the engraver made none.
   */
  element?: SVGElement;
}

/**
 * Where the engraver put things. Returned rather than read off the SVG, whose
 * element order drifts from the spec once rests, beams or tuplets appear.
 */
export interface ScoreLayout {
  /** One per spec note, in spec order, left to right. */
  notes: readonly NotePlacement[];
  /** The drawn stave, for placing a cursor that spans it. */
  stave: { x: number; top: number; bottom: number; width: number; notesStartX: number };
}

export interface DrawOptions {
  width: number;
  /** Drawn at this many pixels; defaults to DEFAULT_SCORE_HEIGHT. */
  height?: number;
  /**
   * Ink colour, as a CSS colour string. Passed into VexFlow because its SVG
   * cannot be recoloured reliably with CSS afterwards.
   */
  colour?: string;
}

const BASE_TO_VEX: Record<NoteValue['base'], string> = {
  w: 'w', h: 'h', q: 'q', '8': '8', '16': '16', '32': '32', '64': '64',
};

/** A rest needs a staff position; the conventional middle of each clef. */
const REST_KEY: Record<Clef, string> = {
  treble: 'b/4', bass: 'd/3', alto: 'c/4', tenor: 'a/3',
};

/**
 * VexFlow accepts at most a double accidental, so anything beyond is
 * respelled for engraving only.
 */
function engravable(pitch: Pitch): string {
  return vexKey(simplifySpelling(pitch));
}

function toStaveNote(note: ScoreNote, clef: Clef, ink: string): StaveNote {
  const isRest = note.pitches.length === 0;
  const staveNote = new StaveNote({
    keys: isRest ? [REST_KEY[clef]] : note.pitches.map(engravable),
    duration: BASE_TO_VEX[note.value.base] + (isRest ? 'r' : ''),
    clef,
  });
  for (let i = 0; i < note.value.dots; i++) Dot.buildAndAttach([staveNote], { all: true });
  // A note's own colour wins over the default ink.
  const colour = note.colour ?? ink;
  staveNote.setStyle({ fillStyle: colour, strokeStyle: colour });
  // Ledger lines are styled separately and otherwise keep VexFlow's grey,
  // nearly invisible on a dark background. Merged so the line width survives.
  staveNote.setLedgerLineStyle({
    ...staveNote.getLedgerLineStyle(),
    fillStyle: colour,
    strokeStyle: colour,
  });
  return staveNote;
}

/** Total ticks, so the voice can be told how much music it is holding. */
function totalTicks(notes: readonly ScoreNote[]): number {
  return notes.reduce((sum, n) => sum + ticksOf(n.value), 0);
}

/** Draw a single stave into `container`, replacing whatever was there. The caller decides the height. */
export function drawScore(
  container: HTMLDivElement, spec: ScoreSpec, options: DrawOptions,
): ScoreLayout {
  container.replaceChildren();

  const height = options.height ?? DEFAULT_SCORE_HEIGHT;
  const ink = options.colour ?? '#000000';
  const renderer = new Renderer(container, Renderer.Backends.SVG);
  renderer.resize(options.width, height);
  const context = renderer.getContext();
  context.setFillStyle(ink);
  context.setStrokeStyle(ink);

  const stave = new Stave(10, 20, options.width - 20);
  stave.setStyle({ fillStyle: ink, strokeStyle: ink });
  stave.addClef(spec.clef);
  if (spec.key) stave.addKeySignature(vexKeySignature(spec.key));
  if (spec.timeSignature) {
    stave.addTimeSignature(`${spec.timeSignature.numerator}/${spec.timeSignature.denominator}`);
  }
  stave.setContext(context).draw();

  // An empty stave with a signature is a valid key-signature question.
  const staveGeometry = {
    x: stave.getX(),
    top: stave.getYForLine(0),
    bottom: stave.getYForLine(4),
    width: stave.getWidth(),
    notesStartX: stave.getNoteStartX(),
  };
  if (spec.notes.length === 0) return { notes: [], stave: staveGeometry };

  const staveNotes = spec.notes.map((n) => toStaveNote(n, spec.clef, ink));

  // Told its beat count, so a deliberately partial bar is not rejected.
  const voice = new Voice({
    numBeats: totalTicks(spec.notes),
    beatValue: ticksOf({ base: 'q', dots: 0 }) * 4,
  }).setStrict(false);
  /*
    Barlines as zero-length `BarNote` tickables on one stave, so
    `NotePlacement` indices stay a single sequence. Only between bars: the
    stave draws its own ends.
  */
  const tickables: Array<StaveNote | BarNote> = [];
  const barTicks = spec.barTicks ?? spec.timeSignature?.barTicks;
  let intoBar = 0;
  spec.notes.forEach((note, i) => {
    if (barTicks !== undefined && i > 0 && intoBar % barTicks === 0) {
      tickables.push(new BarNote());
    }
    tickables.push(staveNotes[i]);
    intoBar += ticksOf(note.value);
  });
  voice.addTickables(tickables);

  // Accidentals relative to the key signature.
  Accidental.applyAccidentals([voice], spec.key ? vexKeySignature(spec.key) : 'C');

  // Tuplets before formatting, because the bracket takes part in layout.
  const tuplets: Tuplet[] = [];
  const groups = new Map<number, StaveNote[]>();
  spec.notes.forEach((note, i) => {
    if (!note.tuplet) return;
    const list = groups.get(note.tuplet.id) ?? [];
    list.push(staveNotes[i]);
    groups.set(note.tuplet.id, list);
  });
  for (const [id, members] of [...groups].sort((a, b) => a[0] - b[0])) {
    const ratio = spec.notes.find((n) => n.tuplet?.id === id)!.tuplet!;
    tuplets.push(new Tuplet(members, {
      numNotes: ratio.count,
      notesOccupied: ratio.inTheTimeOf,
    }));
  }

  const beams = Beam.generateBeams(staveNotes.filter((n) => !n.isRest()));
  new Formatter().joinVoices([voice]).format([voice], options.width - 90);
  voice.draw(context, stave);
  for (const beam of beams) {
    beam.setStyle({ fillStyle: ink, strokeStyle: ink });
    beam.setContext(context).draw();
  }
  for (const tuplet of tuplets) {
    tuplet.setStyle({ fillStyle: ink, strokeStyle: ink });
    tuplet.setContext(context).draw();
  }

  // Read after formatting, which decides these.
  return {
    notes: staveNotes.map((note, index) => {
      const element = note.getSVGElement();
      return element ? { index, x: note.getAbsoluteX(), element } : { index, x: note.getAbsoluteX() };
    }),
    stave: staveGeometry,
  };
}
