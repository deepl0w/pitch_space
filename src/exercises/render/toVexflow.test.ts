// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { drawScore, type Clef, type ScoreSpec } from './toVexflow';
import { EXERCISE_TYPES } from '../registry';
import { optionIds, type AnyField } from '../../testing/settingsSpace';
import { ALL_KEYS, type Key, findKey, keyName } from '../../theory/key';
import { CHORD_TYPES, chord, spellChord } from '../../theory/chord';
import { SCALE_TYPES, spellScale } from '../../theory/scale';
import { noteValue, ticksOf, timeSignature } from '../../theory/meter';
import {
  DIATONIC_SEVENTHS, DIATONIC_TRIADS, type Degree, numeral, realizePitches,
} from '../../theory/roman';
import { type Pitch, parsePitch, pitchName } from '../../theory/pitch';

// The engraver is actually asked here: "every accidental within a double" is
// only a proxy for "the staff draws", since the real limit is VexFlow's key parser.

function host(): HTMLDivElement {
  const div = document.createElement('div');
  document.body.append(div);
  return div;
}

function drawInk(spec: ScoreSpec, colour: string): SVGElement {
  const div = host();
  drawScore(div, spec, { width: 760, colour });
  const svg = div.querySelector('svg');
  if (!svg) throw new Error('nothing was drawn');
  return svg;
}

function draw(spec: ScoreSpec): SVGElement {
  const div = host();
  drawScore(div, spec, { width: 760 });
  const svg = div.querySelector('svg');
  if (!svg) throw new Error('nothing was drawn');
  return svg;
}

const QUARTER = noteValue('q');

describe('drawing a score', () => {
  it('draws a plain scale and puts real glyphs on the page', () => {
    const key = findKey('C_major');
    const svg = draw({
      clef: 'treble',
      key,
      notes: spellScale(parsePitch('C4'), SCALE_TYPES[0]).map((p) => ({
        pitches: [p], value: QUARTER,
      })),
    });
    // A stave that drew nothing still produces an <svg>, so count the marks.
    expect(svg.querySelectorAll('path').length).toBeGreaterThan(10);
  });

  // Legal and reachable from the key list, yet VexFlow refused the spelling.
  it('draws the Cb diminished seventh that once refused to render', () => {
    const svg = draw({
      clef: 'treble',
      key: findKey('Cb_major'),
      notes: [{ pitches: spellChord(chord(parsePitch('Cb4'), CHORD_TYPES.find((c) => c.id === 'dim7')!)), value: noteValue('w') }],
    });
    expect(svg.querySelectorAll('path').length).toBeGreaterThan(5);
  });

  it('draws rests, dotted values and chords without complaint', () => {
    const svg = draw({
      clef: 'bass',
      key: findKey('Eb_major'),
      notes: [
        { pitches: [], value: QUARTER },
        { pitches: [parsePitch('Eb2')], value: noteValue('h', 1) },
        { pitches: [parsePitch('Eb2'), parsePitch('G2'), parsePitch('Bb2')], value: noteValue('8') },
      ],
    });
    expect(svg.querySelectorAll('path').length).toBeGreaterThan(5);
  });

  // VexFlow rejects a spelling wherever it appears, so engraving every
  // distinct spelling covers every chord far more cheaply than rendering each.
  const everySpelling = (): Pitch[] => {
    const seen = new Map<string, Pitch>();
    for (const key of ALL_KEYS) {
      const tonic = { ...key.tonic, octave: 4 };
      const pitches = [
        ...CHORD_TYPES.flatMap((type) => spellChord(chord(tonic, type))),
        ...SCALE_TYPES.flatMap((type) => spellScale(tonic, type)),
        ...romanSpellings(key),
      ];
      for (const p of pitches) seen.set(`${p.letter}:${p.alter}`, p);
    }
    return [...seen.values()];
  };

  // An applied chord is built against its target, not the home key, so it
  // can spell notes the catalogs never produce.
  const romanSpellings = (key: Key): Pitch[] => {
    const out: Pitch[] = [];
    for (let degree = 1; degree <= 7; degree++) {
      for (const table of [DIATONIC_TRIADS, DIATONIC_SEVENTHS]) {
        out.push(...realizePitches(key, numeral(degree as Degree, table[key.mode][degree - 1])));
      }
      for (const target of [2, 3, 4, 5, 6] as Degree[]) {
        for (const typeId of ['maj', 'dom7', 'dim7']) {
          for (const applied of [5, 7] as Degree[]) {
            out.push(...realizePitches(key, numeral(applied, typeId, { appliedTo: target })));
          }
        }
      }
    }
    return out;
  };

  it('covers more spellings than a single key could', () => {
    // Guards the sweep below against silently shrinking to nothing.
    const spellings = everySpelling();
    expect(spellings.length).toBeGreaterThan(20);
    expect(spellings.some((p) => Math.abs(p.alter) > 2)).toBe(true);
  });

  it('reaches further through a numeral than through the chord list alone', () => {
    // If the numeral path ever stops contributing, the sweep above still
    // passes on the catalogs and quietly stops covering what the app renders.
    const catalogs = new Set<string>();
    for (const key of ALL_KEYS) {
      const tonic = { ...key.tonic, octave: 4 };
      for (const type of CHORD_TYPES) {
        for (const p of spellChord(chord(tonic, type))) catalogs.add(`${p.letter}:${p.alter}`);
      }
      for (const type of SCALE_TYPES) {
        for (const p of spellScale(tonic, type)) catalogs.add(`${p.letter}:${p.alter}`);
      }
    }
    const extra = ALL_KEYS.flatMap(romanSpellings)
      .filter((p) => !catalogs.has(`${p.letter}:${p.alter}`));
    expect(extra.map((p) => pitchName(p, false))).toContain('C###');
  });

  it('engraves every spelling the chord and scale catalogs can produce', () => {
    const spellings = everySpelling();
    const failures: string[] = [];
    for (const pitch of spellings) {
      try {
        draw({ clef: 'treble', notes: [{ pitches: [pitch], value: QUARTER }] });
      } catch (cause) {
        failures.push(`${pitchName(pitch)}: ${(cause as Error).message}`);
      }
    }
    expect(failures).toEqual([]);
  });

  // VexFlow decides per note whether the signature covers it, so every key is
  // drawn. One case per key keeps each fast and names the failing key.
  describe('engraving a whole key signature with a chord of every type', () => {
    for (const key of ALL_KEYS) {
      it(`does not throw in ${keyName(key)}`, () => {
        const notes = CHORD_TYPES.map((type) => ({
          pitches: spellChord(chord({ ...key.tonic, octave: 4 }, type)),
          value: QUARTER,
        }));
        expect(() => draw({ clef: 'treble', key, notes })).not.toThrow();
      });
    }
  });
});

// Every mark takes the ink it was given. Staff lines and stems are stroked
// paths with no `stroke` of their own, and noteheads inherit fill, so paint
// is resolved through ancestors as a browser would.
describe('the ink every mark is drawn in', () => {
  const INK = 'rgb(7, 11, 13)';

  /** Fill or stroke as a browser would resolve it: the nearest ancestor that sets it. */
  function painted(element: Element, property: 'fill' | 'stroke'): string | null {
    let node: Element | null = element;
    while (node) {
      const value = node.getAttribute(property);
      if (value) return value === 'none' ? null : value;
      if (node.tagName === 'svg') break;
      node = node.parentElement;
    }
    // An unset fill paints black; an unset stroke paints nothing.
    return property === 'fill' ? 'black' : null;
  }

  function marksOffTheInk(svg: SVGElement, ink: string): string[] {
    const off: string[] = [];
    for (const element of svg.querySelectorAll('path, rect, text, line, circle, polygon')) {
      for (const property of ['fill', 'stroke'] as const) {
        const colour = painted(element, property);
        if (colour !== null && colour !== ink) {
          off.push(`${element.tagName} ${property}=${colour} (${element.getAttribute('d')?.slice(0, 32) ?? element.textContent ?? ''})`);
        }
      }
    }
    return off;
  }

  /** A score with one of everything that gets drawn, including ledger lines. */
  const everything: ScoreSpec = {
    clef: 'treble',
    key: findKey('Eb_major'),
    timeSignature: timeSignature('4/4'),
    notes: [
      // C4 and A5 sit outside the treble staff, so ledger lines are drawn.
      { pitches: [parsePitch('C4')], value: noteValue('8') },
      { pitches: [parsePitch('A5')], value: noteValue('8') },
      { pitches: [], value: noteValue('q') },
      { pitches: [parsePitch('G4'), parsePitch('B4')], value: noteValue('h', 1) },
    ],
  };

  it('draws the marks this is meant to be checking', () => {
    // A sweep over an empty staff would find nothing off the ink.
    const svg = drawInk(everything, INK);
    expect(svg.querySelectorAll('path, rect, text').length).toBeGreaterThan(20);
    const ledger = [...svg.querySelectorAll('.vf-stavenote path')]
      .filter((p) => /^M[\d.]+ ([\d.]+)L[\d.]+ \1$/.test(p.getAttribute('d') ?? ''));
    expect(ledger.length, 'no ledger line was drawn').toBeGreaterThan(0);
  });

  it('paints every mark in the ink it was handed', () => {
    expect(marksOffTheInk(drawInk(everything, INK), INK)).toEqual([]);
  });

  it('paints every mark in the default ink when none is given', () => {
    const div = document.createElement('div');
    document.body.append(div);
    drawScore(div, everything, { width: 760 });
    const svg = div.querySelector('svg')!;
    expect(marksOffTheInk(svg, '#000000')).toEqual([]);
  });

  it('lets a note carry its own colour, for marking a performance', () => {
    const marked: ScoreSpec = {
      clef: 'treble',
      notes: [
        { pitches: [parsePitch('C4')], value: noteValue('q') },
        { pitches: [parsePitch('E4')], value: noteValue('q'), colour: 'rgb(200, 30, 30)' },
      ],
    };
    const svg = drawInk(marked, INK);
    const off = marksOffTheInk(svg, INK);
    expect(off.length, 'the marked note should stand out').toBeGreaterThan(0);
    for (const mark of off) expect(mark).toContain('rgb(200, 30, 30)');
  });
});

// Where `drawScore` says it put things. Relations rather than pixels, so a
// VexFlow upgrade that shifts every note does not fail this; and the returned
// layout rather than the SVG, since rests and beams add non-note elements.
describe('where the engraver says it put the notes', () => {
  const layoutOf = (spec: ScoreSpec) => drawScore(host(), spec, { width: 760 });

  /** A line of plain quarter notes, long enough that spacing has to decide. */
  const run = (count: number): ScoreSpec => ({
    clef: 'treble',
    notes: Array.from({ length: count }, (_, i) => ({
      pitches: [parsePitch(['C4', 'E4', 'G4', 'B4', 'D5'][i % 5])],
      value: noteValue('q'),
    })),
  });

  it('reports one placement per note, in the order they were handed in', () => {
    // An explicit index, so this fails loudly if index and position disagree.
    for (const count of [1, 4, 8]) {
      const layout = layoutOf(run(count));
      expect(layout.notes, `${count} notes`).toHaveLength(count);
      expect(layout.notes.map((n) => n.index)).toEqual([...Array(count).keys()]);
    }
  });

  it('lays them out strictly left to right', () => {
    // Two notes sharing an x would make a cursor between them ambiguous.
    const xs = layoutOf(run(8)).notes.map((n) => n.x);
    for (let i = 1; i < xs.length; i += 1) {
      expect(xs[i], `note ${i} at ${xs[i]} is not right of note ${i - 1} at ${xs[i - 1]}`)
        .toBeGreaterThan(xs[i - 1]);
    }
  });

  it('puts every note on the stave it drew', () => {
    // Notes start after the clef, key and meter, at `notesStartX`.
    const layout = layoutOf({ ...run(6), key: findKey('Eb_major'), timeSignature: timeSignature('4/4') });
    for (const note of layout.notes) {
      expect(note.x, `note ${note.index} starts left of the notes`)
        .toBeGreaterThanOrEqual(layout.stave.notesStartX);
      expect(note.x, `note ${note.index} runs off the stave`)
        .toBeLessThanOrEqual(layout.stave.x + layout.stave.width);
    }
  });

  it('describes a stave with height and width whatever is on it', () => {
    // An empty score still has a stave, with `top` above `bottom`.
    for (const spec of [run(4), { clef: 'treble' as const, notes: [] }]) {
      const { stave } = layoutOf(spec);
      expect(stave.bottom).toBeGreaterThan(stave.top);
      expect(stave.width).toBeGreaterThan(0);
      expect(stave.notesStartX).toBeGreaterThanOrEqual(stave.x);
    }
  });

  it('reports no placements for a score with no notes', () => {
    expect(layoutOf({ clef: 'treble', notes: [] }).notes).toEqual([]);
  });

  it('still reports one per note when rests and beams add marks of their own', () => {
    // Beamed eighths and rests put more shapes in the SVG than there are notes.
    const spec: ScoreSpec = {
      clef: 'treble',
      notes: [
        { pitches: [parsePitch('C4')], value: noteValue('8') },
        { pitches: [], value: noteValue('8') },
        { pitches: [parsePitch('E4')], value: noteValue('8') },
        { pitches: [parsePitch('G4')], value: noteValue('8') },
      ],
    };
    const layout = layoutOf(spec);
    expect(layout.notes).toHaveLength(spec.notes.length);
    expect(layout.notes.map((n) => n.index)).toEqual([0, 1, 2, 3]);
  });
});

// Every clef the app offers, drawn. Alto and tenor are the same glyph placed
// differently, so drawings are compared rather than codepoints. The list
// comes from the exercises, so a new clef is drawn automatically.
describe('every clef a user can choose', () => {
  /** The clefs the settings panel actually offers, across every exercise. */
  function offered(): string[] {
    const found = new Set<string>();
    for (const type of EXERCISE_TYPES) {
      for (const field of type.settings.fields as AnyField[]) {
        if (!/clef/i.test(field.id)) continue;
        for (const id of field.kind === 'choice'
          ? field.options.map((o) => o.id)
          : optionIds(field, type.settings.defaults)) found.add(id);
      }
    }
    return [...found].sort();
  }

  const svgFor = (clef: Clef, withRest: boolean) => draw({
    clef,
    key: findKey('C_major'),
    notes: withRest
      ? [{ pitches: [], value: QUARTER }, { pitches: [parsePitch('C4')], value: QUARTER }]
      : [{ pitches: [parsePitch('C4')], value: QUARTER }],
  }).outerHTML;

  // An empty stave, so the clef is the only variable, with VexFlow's
  // never-resetting `vf-autoNNNN` ids stripped so identical clefs compare equal.
  const stripIds = (svg: string) => svg.replace(/vf-auto\d+/g, 'vf-auto');
  const emptyStave = (clef: Clef) =>
    stripIds(draw({ clef, key: findKey('C_major'), notes: [] }).outerHTML);

  it('is more than the two this file used to draw', () => {
    // A list shrunk to treble and bass would let the sweep below pass vacuously.
    expect(offered()).toEqual(['alto', 'bass', 'tenor', 'treble']);
  });

  it('engraves a note and a rest without refusing', () => {
    // A missing `REST_KEY` entry would reach VexFlow's key parser as `undefined`.
    for (const clef of offered() as Clef[]) {
      for (const withRest of [false, true]) {
        expect(() => svgFor(clef, withRest), `${clef}, rest: ${withRest}`).not.toThrow();
      }
    }
  });

  it('draws the two C clefs differently, which is the whole of what tells them apart', () => {
    // The control: the same clef drawn twice must compare equal, or a
    // difference below proves nothing.
    expect(emptyStave('alto'), 'two drawings of one clef differ, so nothing below holds')
      .toBe(emptyStave('alto'));

    expect(emptyStave('alto'), 'alto and tenor are drawn identically')
      .not.toBe(emptyStave('tenor'));
    expect(emptyStave('treble'), 'treble and bass are drawn identically')
      .not.toBe(emptyStave('bass'));
  });
});

// Barlines, where the caller says how long a bar is; otherwise a bar holding
// two chords looks like two bars holding one each.
describe('dividing a stave into bars', () => {
  const chordAt = (value: 'w' | 'h') => ({
    pitches: [parsePitch('C4'), parsePitch('E4'), parsePitch('G4')],
    value: noteValue(value),
  });

  const verticals = (spec: ScoreSpec): number => {
    const div = host();
    drawScore(div, spec, { width: 600, height: 170 });
    return [...div.querySelectorAll('rect')].filter((r) => {
      const w = Number(r.getAttribute('width') ?? 0);
      const h = Number(r.getAttribute('height') ?? 0);
      return h > w;
    }).length;
  };

  // A stave draws its own ends as verticals, so the undivided drawing is
  // subtracted rather than assuming how many VexFlow adds.
  const barlinesIn = (spec: ScoreSpec): number => {
    const undivided = { ...spec };
    delete undivided.barTicks;
    return verticals(spec) - verticals(undivided);
  };

  it('draws none when the caller has not said where bars fall', () => {
    // The control: a renderer drawing barlines regardless would pass the others.
    const plain: ScoreSpec = { notes: [chordAt('w'), chordAt('w')], clef: 'treble' };
    expect(barlinesIn(plain)).toBe(0);
    // The stave's own ends are counted, so the zero above means "none added".
    expect(verticals(plain), 'no verticals at all, so nothing is being measured')
      .toBeGreaterThan(0);
  });

  it('divides whole-bar chords one per bar', () => {
    // Three lines for four bars: the stave draws its own ends.
    expect(barlinesIn({
      notes: [chordAt('w'), chordAt('w'), chordAt('w'), chordAt('w')],
      clef: 'treble',
      barTicks: ticksOf(noteValue('w')),
    })).toBe(3);
  });

  it('keeps two half-bar chords inside one bar', () => {
    // Five chords in four bars, because two share one; a barline per chord would draw four.
    expect(barlinesIn({
      notes: [chordAt('w'), chordAt('w'), chordAt('h'), chordAt('h'), chordAt('w')],
      clef: 'treble',
      barTicks: ticksOf(noteValue('w')),
    })).toBe(3);
  });
});
