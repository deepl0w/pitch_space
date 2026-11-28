// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, describe, expect, it } from 'vitest';
import { CircleOfFifths } from './screens/CircleOfFifths';
import { APP_RULES, customProperties } from '../testing/stylesheet';

/**
 * The focus ring on the circle of fifths against its fill, in both themes.
 * Computable only because ring and fill classes share one element.
 */

declare global {
  // oxlint-disable-next-line no-var
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

/** WCAG 1.4.11: a non-text indicator needs this against what surrounds it. */
const INDICATOR_FLOOR = 3;

/* -- colour, as the browser computes it ------------------------------------ */

function srgbToLinear(channel: number): number {
  const c = channel / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

function linearOf(hex: string): [number, number, number] {
  const m = /^#([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) throw new Error(`not a hex colour: ${hex}`);
  const n = parseInt(m[1], 16);
  return [srgbToLinear((n >> 16) & 255), srgbToLinear((n >> 8) & 255), srgbToLinear(n & 255)];
}

/** Linear sRGB to Oklab, by Björn Ottosson's matrices — what `in oklab` means. */
function toOklab([r, g, b]: [number, number, number]): [number, number, number] {
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

function fromOklab([L, a, b]: [number, number, number]): [number, number, number] {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
}

function mixOklab(
  a: [number, number, number], b: [number, number, number], percent: number,
): [number, number, number] {
  const [x, y] = [toOklab(a), toOklab(b)];
  const t = percent / 100;
  return fromOklab([0, 1, 2].map((i) => x[i] * t + y[i] * (1 - t)) as [number, number, number]);
}

function luminance([r, g, b]: [number, number, number]): number {
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: [number, number, number], b: [number, number, number]): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

/* -- the cascade, enough of it --------------------------------------------- */

/** The palette a theme declares, as `--name` to a literal colour. */
function palette(...selectors: string[]): Map<string, string> {
  const bodies = APP_RULES
    .filter((rule) => rule.selectors.some((s) => selectors.includes(s)))
    .map((rule) => rule.body);
  return customProperties(bodies.join(''));
}

const THEMES = {
  light: palette(':root'),
  dark: palette(':root:not([data-theme="light"])', ':root[data-theme="dark"]'),
};

/**
 * Specificity as the cascade counts it: ids, then classes, pseudo-classes
 * and attributes, then element names. Needed because
 * `.wedge.wedge-self:focus-visible` overrides `.wedge:focus-visible`.
 */
function specificity(selector: string): [number, number, number] {
  const ids = selector.match(/#[\w-]+/g)?.length ?? 0;
  const classes = (selector.match(/\.[\w-]+/g)?.length ?? 0)
    + (selector.match(/\[[^\]]*\]/g)?.length ?? 0)
    + (selector.match(/:(?!:)[\w-]+/g)?.length ?? 0);
  const types = selector.replace(/[.#:[][^\s>+~]*/g, '').match(/[\w-]+/g)?.length ?? 0;
  return [ids, classes, types];
}

function beats(a: [number, number, number], b: [number, number, number]): boolean {
  for (let i = 0; i < 3; i += 1) {
    if (a[i] !== b[i]) return a[i] > b[i];
  }
  return true; // Equal specificity: later in the source wins.
}

/**
 * The value that wins for a property on an element. jsdom applies no
 * stylesheet, so this uses `matches` plus specificity and source order.
 */
function winning(element: Element, property: string, focus: boolean): string | null {
  let best: { value: string; spec: [number, number, number] } | null = null;
  for (const rule of APP_RULES) {
    const declaration = new RegExp(`(?:^|;)\\s*${property}\\s*:([^;}]+)`).exec(rule.body);
    if (!declaration) continue;
    for (const selector of rule.selectors) {
      const isFocus = selector.includes(':focus-visible');
      if (isFocus !== focus) continue;
      const base = selector.replace(/:focus-visible/g, '').trim();
      if (!element.matches(base)) continue;
      const spec = specificity(selector);
      if (!best || beats(spec, best.spec)) best = { value: declaration[1].trim(), spec };
    }
  }
  return best?.value ?? null;
}

/** A declared value resolved against a palette, as linear sRGB. */
function resolve(value: string, theme: Map<string, string>): [number, number, number] {
  // Recursive: tokens may be mixes of mixes.
  const text = value.trim();
  const single = /^var\((--[\w-]+)\)$/.exec(text);
  if (single) return resolve(token(single[1], theme), theme);

  // Operands never contain a comma, so this split is safe; nothing nests a
  // mix inline.
  const mix = /^color-mix\(\s*in oklab\s*,\s*(.+?)\s+([\d.]+)%\s*,\s*(.+?)\s*\)$/.exec(text);
  if (mix) {
    return mixOklab(resolve(mix[1], theme), resolve(mix[3], theme), Number(mix[2]));
  }

  // Only `oklch(from X calc(l + N) c h)`, the one relative shape the
  // palette uses. Anything else throws, since silently returning the base
  // colour would let a panel pass on its ground's contrast.
  const relative = /^oklch\(\s*from\s+(.+?)\s+calc\(\s*l\s*\+\s*([\d.]+)\s*\)\s+c\s+h\s*\)$/
    .exec(text);
  if (relative) {
    const [L, a, b] = toOklab(resolve(relative[1], theme));
    return fromOklab([L + Number(relative[2]), a, b]);
  }
  if (/^oklch\(/.test(text)) {
    throw new Error(`relative colour this resolver does not understand: ${text}`);
  }
  return linearOf(text);
}

function token(name: string, theme: Map<string, string>): string {
  const value = theme.get(name);
  if (!value) throw new Error(`${name} is not in this palette`);
  return value;
}

/* -- the claim -------------------------------------------------------------- */

/**
 * The one root this file mounts. Unmounted in `afterAll`, not `afterEach`,
 * because every case reads the same wedges; leaving it mounted lets React
 * outlive jsdom's teardown.
 */
let wheel: Root | null = null;

afterAll(() => {
  act(() => { wheel?.unmount(); });
  wheel = null;
});

function wedges(): Element[] {
  const host = document.createElement('div');
  document.body.append(host);
  wheel = createRoot(host);
  act(() => { wheel!.render(<CircleOfFifths />); });
  return [...host.querySelectorAll('.wedge')];
}

describe('the focus ring on the circle of fifths', () => {
  const found = wedges();

  it('is asked of every wedge, in both themes', () => {
    // Otherwise a selector rename would leave every case below passing over
    // an empty list.
    expect(found.length, 'no wedges rendered').toBeGreaterThan(20);
    expect(THEMES.light.size, 'no light palette').toBeGreaterThan(4);
    expect(THEMES.dark.size, 'no dark palette').toBeGreaterThan(4);
  });

  // Pins the arithmetic to figures measured in a browser, so a broken
  // contrast function cannot pass everything below.
  it('computes what a browser measured', () => {
    const pairs: [keyof typeof THEMES, string, string, number][] = [
      ['light', '--ink', '--accent', 2.54],
      ['dark', '--ink', '--accent', 4.44],
      ['light', '--bg', '--accent', 4.76],
      ['dark', '--bg', '--accent', 3.12],
    ];
    for (const [theme, a, b, expected] of pairs) {
      const got = contrast(
        // `resolve`, not `linearOf`: most tokens are mixes.
        resolve(token(a, THEMES[theme]), THEMES[theme]),
        resolve(token(b, THEMES[theme]), THEMES[theme]),
      );
      expect(got, `${a} on ${b} in ${theme}`).toBeCloseTo(expected, 1);
    }
    // A compound mix also resolves. Kept tight: a wide tolerance would hide
    // the next real disagreement.
    const relative = resolve('color-mix(in oklab, var(--accent) 55%, var(--surface))', THEMES.dark);
    expect(contrast(resolve(token('--ink', THEMES.dark), THEMES.dark), relative))
      .toBeCloseTo(7.77, 1);
  });

  // Text on an accent fill is the page's own ground, by decision. The dark
  // theme pays for it with a ratio under WCAG 1.4.3 (pinned above as the
  // `--bg`/`--accent` pair).
  it('takes the ground as the colour on an accent fill, in both themes', () => {
    for (const [name, theme] of Object.entries(THEMES)) {
      expect(
        resolve(token('--on-accent', theme), theme),
        `${name} draws something other than its ground on an accent fill`,
      ).toEqual(resolve(token('--bg', theme), theme));
    }
  });

  // Asserted both ways, so if the dark theme ever clears the floor this
  // fails and must be removed on purpose.
  it('records which theme pays for that, and that the other does not', () => {
    // WCAG 1.4.3 for ordinary text.
    const TEXT_FLOOR = 4.5;
    const onAccent = (theme: typeof THEMES.light) => contrast(
      resolve(token('--on-accent', theme), theme),
      resolve(token('--accent', theme), theme),
    );

    expect(onAccent(THEMES.light), 'the light theme has stopped clearing the text floor')
      .toBeGreaterThanOrEqual(TEXT_FLOOR);
    expect(onAccent(THEMES.dark),
      'the dark theme now clears the text floor — delete this case rather than keeping a '
      + 'cost the palette no longer pays')
      .toBeLessThan(TEXT_FLOOR);
  });

  it('clears the floor for an indicator on every wedge it can land on', () => {
    const failures: string[] = [];
    for (const [name, theme] of Object.entries(THEMES)) {
      for (const wedge of found) {
        const ring = winning(wedge, 'stroke', true);
        const fill = winning(wedge, 'fill', false);
        if (ring === null || fill === null) continue;
        const ratio = contrast(resolve(ring, theme), resolve(fill, theme));
        if (ratio < INDICATOR_FLOOR) {
          failures.push(`${name}: ${wedge.getAttribute('class')} — ring ${ring} on fill `
            + `${fill} is ${ratio.toFixed(2)}:1`);
        }
      }
    }
    expect([...new Set(failures)]).toEqual([]);
  });

  // A focused wedge must differ in more than width: `.wedge` already strokes
  // `--bg` at rest, so a ring in that colour is invisible yet clears the check
  // above.
  it('shows focus as something other than a thicker line', () => {
    // The wedges already carry a stroke, so a heavier one reads as nothing.
    const isWidth = (property: string) => /width$/.test(property);
    // `outline: none` removes the browser's ring and adds nothing.
    const isAbsence = (value: string) => /^(none|0)$/.test(value.trim());

    const invisible: string[] = [];
    for (const wedge of found) {
      const properties = new Set<string>();
      for (const rule of APP_RULES) {
        if (!rule.selectors.some((selector) => selector.includes(':focus-visible')
          && wedge.matches(selector.replace(/:focus-visible/g, '').trim()))) continue;
        for (const match of rule.body.matchAll(/(?:^|;)\s*([a-z-]+)\s*:/g)) {
          properties.add(match[1]);
        }
      }

      const differences = [...properties].filter((property) => {
        if (isWidth(property)) return false;
        const focused = winning(wedge, property, true);
        if (focused === null || isAbsence(focused)) return false;
        return focused !== winning(wedge, property, false);
      });

      if (differences.length === 0) {
        invisible.push(`${wedge.getAttribute('class')}: focus differs only in width`);
      }
    }
    expect([...new Set(invisible)]).toEqual([]);
  });

  // Suppress the browser ring under plain `:focus`: on an SVG path it draws
  // a bounding-box square, and a click focuses without `:focus-visible`.
  it('suppresses the browser ring in the state a mouse click reaches', () => {
    const clickFocused = (selector: string) =>
      selector.includes(':focus') && !selector.includes(':focus-visible');

    const unsuppressed: string[] = [];
    for (const wedge of found) {
      const suppressed = APP_RULES.some((rule) =>
        /outline\s*:\s*(none|0)\b/.test(rule.body)
        && rule.selectors.some((selector) => clickFocused(selector)
          && wedge.matches(selector.replace(/:focus/g, '').trim())));
      if (!suppressed) {
        unsuppressed.push(`${wedge.getAttribute('class')}: a click leaves the default outline`);
      }
    }
    expect([...new Set(unsuppressed)]).toEqual([]);
  });

  // Proves the specificity resolution is exercised: if every wedge took its
  // ring from one rule, the compound override would go untested.
  it('resolves a compound override, not merely the first rule that matched', () => {
    const rings = new Set(found.map((wedge) => winning(wedge, 'stroke', true)));
    expect([...rings].filter((r) => r !== null).length,
      'every wedge rings the same colour, so no override is being resolved')
      .toBeGreaterThan(1);
  });
});

// Colours that mean different things (`--accent`, `--right`, `--wrong`) must
// look different, which contrast cannot see since they are never behind one
// another. The floor is the palette's own: the distance between `--bg` and
// `--surface`, which it treats as one surface.
describe('colours that mean different things', () => {
  /** Perceptual distance, in the space the palette is mixed in. */
  function apart(a: [number, number, number], b: [number, number, number]): number {
    const [x, y] = [toOklab(a), toOklab(b)];
    return Math.hypot(x[0] - y[0], x[1] - y[1], x[2] - y[2]);
  }

  const MEANINGS = ['--accent', '--right', '--wrong'];

  it.each(Object.keys(THEMES) as (keyof typeof THEMES)[])(
    'are further apart than the palette calls the same surface, in %s',
    (name) => {
      const theme = THEMES[name];
      const resolved = (token: string) => resolve(`var(${token})`, theme);

      // The floor, read out of the palette rather than chosen.
      const sameSurface = apart(resolved('--bg'), resolved('--surface'));
      expect(sameSurface, 'the ground and a panel on it are identical, so there is no floor')
        .toBeGreaterThan(0);

      const tooClose: string[] = [];
      let compared = 0;
      for (let i = 0; i < MEANINGS.length; i += 1) {
        for (let j = i + 1; j < MEANINGS.length; j += 1) {
          const distance = apart(resolved(MEANINGS[i]), resolved(MEANINGS[j]));
          compared += 1;
          if (distance <= sameSurface) {
            tooClose.push(`${MEANINGS[i]} and ${MEANINGS[j]} are ${distance.toFixed(3)} apart, `
              + `where a panel on its ground is ${sameSurface.toFixed(3)}`);
          }
        }
      }

      // Otherwise an emptied list would pass by comparing nothing.
      expect(compared, 'no pair of meanings compared').toBe(3);
      expect(tooClose).toEqual([]);
    },
  );
});
