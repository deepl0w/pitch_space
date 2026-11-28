// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { CircleOfFifths, GLYPH_HEIGHT } from './CircleOfFifths';
import { CIRCLE } from '../../theory/circle';
import { keyName } from '../../theory/key';

// Each wedge's key-signature claims. Three positions carry two spellings,
// and each spelling must show its own signature (C♯ is 7♯, not D♭'s 5♭).
// Swept over `CIRCLE` so a change to key enumeration cannot drop a wedge.

declare global {
  // oxlint-disable-next-line no-var
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  act(() => root.render(<CircleOfFifths />));
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

// Every label of one kind, in drawing order down the wedge. A wedge is
// identified by `x`; a signature is a `tspan` with no `y`, so it is ordered
// by its line.
function lines(scope: Element | null, selector: string): string[] {
  if (scope === null) return [];
  return [...scope.querySelectorAll(selector)]
    .map((el) => ({ el, y: Number((el.closest('text') ?? el).getAttribute('y')) }))
    .sort((a, b) => a.y - b.y)
    .map(({ el }) => el.textContent ?? '');
}

/** A name without the signature its own tspan contributes to `textContent`. */
function nameOf(el: Element): string {
  const signature = el.querySelector('.wedge-signature');
  return (el.textContent ?? '').replace(signature?.textContent ?? '\u0000', '').trim();
}

/** The signature a key actually has, spelled the way the wedge spells it. */
const expected = (accidentals: number) =>
  accidentals === 0 ? '—' : `${Math.abs(accidentals)}${accidentals > 0 ? '♯' : '♭'}`;

/** Signatures as drawn, with the thin space that separates them from the name. */
const drawn = (scope: Element) =>
  lines(scope, '.wedge-signature').map((t) => t.replace('\u2009', ''));

const wedges = () => [...container.querySelectorAll('svg.circle > g')];

describe('every wedge of the circle', () => {
  it('draws one signature for every spelling it names', () => {
    expect(wedges()).toHaveLength(CIRCLE.length);

    for (const [i, position] of CIRCLE.entries()) {
      const signatures = drawn(wedges()[i]);
      expect(signatures).toHaveLength(position.major.length);
    }
  });

  it('gives each spelling its own count, not its neighbour\'s', () => {
    for (const [i, position] of CIRCLE.entries()) {
      const signatures = drawn(wedges()[i]);

      expect(signatures).toEqual(position.major.map((k) => expected(k.accidentals)));
    }
  });

  it('keeps the signatures in the order of the names above them', () => {
    // Rows must line up name-to-signature; mismatched order would look
    // deliberate and mislead.
    for (const [i, position] of CIRCLE.entries()) {
      const wedge = wedges()[i];
      const names = [...wedge.querySelectorAll('.wedge-label:not(.wedge-label-minor)')]
        .sort((a, b) => Number(a.getAttribute('y')) - Number(b.getAttribute('y')))
        .map(nameOf);
      const signatures = drawn(wedge);

      expect(names).toEqual(position.major.map((k) => keyName(k).replace(' major', '')));
      expect(signatures).toHaveLength(names.length);
    }
  });
});

describe('the enharmonic positions', () => {
  /** Guard: with one spelling per position, the sweep above is vacuous. */
  it('are there to be got wrong', () => {
    const paired = CIRCLE.filter((p) => p.major.length > 1);
    expect(paired.length).toBeGreaterThan(0);
  });

  it('name two keys whose signatures genuinely differ', () => {
    for (const position of CIRCLE.filter((p) => p.major.length > 1)) {
      const counts = new Set(position.major.map((k) => expected(k.accidentals)));
      // None of the three pairs is one where printing one count would be harmless.
      expect(counts.size).toBe(position.major.length);
    }
  });
});

// No label in a wedge may overlap another: the property holds over every
// pair, not just the pair under repair. A signature is a `tspan` inside its
// name, so only the stacking is checked here.
describe('what a wedge draws', () => {
  // An approximate ink box for an SVG label. jsdom measures no text, so width
  // is a generous estimate and height is `GLYPH_HEIGHT`, measured in
  // Chrome; a box test is only as good as its box.
  function box(el: Element) {
    const size = Number(el.getAttribute('font-size'));
    const x = Number(el.getAttribute('x'));
    const y = Number(el.getAttribute('y'));
    const width = (el.textContent ?? '').length * size * 0.62;
    const height = size * GLYPH_HEIGHT;
    return { l: x - width / 2, r: x + width / 2, t: y - height / 2, b: y + height / 2 };
  }

  const overlaps = (a: ReturnType<typeof box>, b: ReturnType<typeof box>) =>
    a.l < b.r && b.l < a.r && a.t < b.b && b.t < a.b;

  it('keeps every label clear of every other label on the same wedge', () => {
    for (const [i, position] of CIRCLE.entries()) {
      const labels = [...wedges()[i].querySelectorAll('text')];
      for (const [j, first] of labels.entries()) {
        for (const second of labels.slice(j + 1)) {
          expect(
            overlaps(box(first), box(second)),
            `on the ${position.major.map((k) => keyName(k)).join('/')} wedge, `
            + `"${first.textContent}" overlaps "${second.textContent}"`,
          ).toBe(false);
        }
      }
    }
  });

  it('has wedges that draw enough labels for that to mean something', () => {
    // A wedge with one label cannot fail the sweep, so most must draw more.
    const counts = CIRCLE.map((_, i) => wedges()[i].querySelectorAll('text').length);
    expect(counts.filter((n) => n > 2).length).toBe(3);
    expect(Math.min(...counts)).toBe(2);
  });
});

// Stack spacing must follow the type size, because one component sets two
// rows at two sizes; a fixed gap overlapped the larger majors.
describe('stacking two spellings on one wedge', () => {
  it('gives the two spellings different y, on every row that stacks', () => {
    const stacked = [...container.querySelectorAll('g')]
      .flatMap((wedge) => ['.wedge-label:not(.wedge-label-minor)', '.wedge-label-minor']
        .map((sel) => [...wedge.querySelectorAll(sel)])
        .filter((group) => group.length > 1));

    // Three wedges carry two spellings, and each stacks both of its rows.
    expect(stacked.length).toBe(6);

    for (const group of stacked) {
      const ys = group.map((t) => Number(t.getAttribute('y')));
      const sizes = group.map((t) => Number(t.getAttribute('font-size')));
      expect(new Set(ys).size, `${group.map((t) => t.textContent)} share a y`).toBe(ys.length);
      // The gap has to beat the type size to clear the glyphs.
      expect(Math.abs(ys[1] - ys[0])).toBeGreaterThan(Math.max(...sizes));
    }
  });

  it('puts both spellings of every shared wedge on their own line', () => {
    const all = [...container.querySelectorAll('g')]
      .map((wedge) => [...wedge.querySelectorAll('.wedge-label:not(.wedge-label-minor)')]
        .sort((a, b) => Number(a.getAttribute('y')) - Number(b.getAttribute('y')))
        .map(nameOf))
      .filter((l) => l.length > 1);

    for (const pair of [['B', 'Cb'], ['Gb', 'F#'], ['Db', 'C#']]) {
      expect(all, `${pair.join('/')} is not stacked`)
        .toContainEqual(expect.arrayContaining(pair));
    }
  });

  it('keeps each signature on the line of the key it belongs to', () => {
    // Checked as containment within one text run, not as coordinates that
    // happen to agree.
    for (const [i, position] of CIRCLE.entries()) {
      const names = [...wedges()[i].querySelectorAll('.wedge-label:not(.wedge-label-minor)')]
        .sort((a, b) => Number(a.getAttribute('y')) - Number(b.getAttribute('y')));

      for (const [j, key] of position.major.entries()) {
        const signature = names[j].querySelector('.wedge-signature');
        expect(signature, `${keyName(key)} has no signature on its own line`).not.toBeNull();
        expect(signature!.textContent?.replace('\u2009', '')).toBe(expected(key.accidentals));
      }
    }
  });
});
