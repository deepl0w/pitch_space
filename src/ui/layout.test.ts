import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  APP_CSS, APP_RULES, customProperties, rulesFor, rulesUnder, type Rule,
} from '../testing/stylesheet';

// Layout rules asked of the stylesheet, because jsdom has no layout. Not a
// substitute for looking at the page.
/** Every value given to a property anywhere in the sheet. */
function declarations(property: string): string[] {
  return [...APP_CSS.matchAll(new RegExp(`${property}\\s*:([^;}]+)`, 'g'))]
    .map((m) => m[1].trim());
}

describe('the stylesheet', () => {
  /**
   * A bare `1fr` is `minmax(auto, 1fr)`, which refuses to shrink below its
   * content's min-content width; a stave inside pushes the page sideways.
   */
  it('never uses a grid track that cannot shrink below its content', () => {
    const offenders = declarations('grid-template-columns')
      .filter((value) => /(^|\s)\d*\.?\d*fr/.test(value.replace(/minmax\([^)]*\)/g, '')));
    expect(offenders).toEqual([]);
  });

  /**
   * A rigid track (a literal length or a `minmax` floor) is allowed only
   * inside a `min-width` query that guarantees the room. A lower bound:
   * tracks whose floor is their content count zero, so a pass may still be too wide.
   */
  it('makes a track rigid only inside a query wide enough to hold it', () => {
    const rigid = APP_RULES
      .map((rule) => ({ rule, tracks: trackList(rule) }))
      .filter((found) => found.tracks !== null && floorOf(found.tracks) > 0);

    // The population: a stylesheet with no rigid tracks would satisfy every case.
    expect(rigid.length, 'no rigid track anywhere, so this checks nothing')
      .toBeGreaterThan(1);

    const offenders = rigid.flatMap(({ rule, tracks }) => {
      const needs = floorOf(tracks!);
      const guaranteed = minWidthOf(rule.at);
      if (guaranteed === null) {
        return [`${rule.selectors.join(', ')}: rigid ${tracks} at every width`];
      }
      return guaranteed >= needs ? [] : [
        `${rule.selectors.join(', ')}: rigid ${tracks} needs ${needs}rem inside a ${guaranteed}rem query`,
      ];
    });
    expect(offenders).toEqual([]);
  });

  /**
   * A breakpoint is a claim that everything fits, so the arithmetic is
   * checked from the sheet. A threshold set too low squeezes the diagram in
   * an interior band nobody inspects. The `>` in the selector says the inner
   * grid sits in the outer one's `auto` track, which lets it be resolved.
   */
  it('opens the circle page in two columns only once both of them fit', () => {
    const inner = ruleFor('.circle-page > .circle-layout', 'grid-template-columns');
    const outer = ruleFor('.circle-page', 'grid-template-columns');
    expect(inner, 'no two-column rule for the circle page').not.toBeNull();
    expect(outer?.at, 'the two rules are not under one query').toBe(inner!.at);

    const threshold = minWidthOf(inner!.at);
    expect(threshold, 'the two-column layout is not behind a query at all').not.toBeNull();

    // The inner grid: its own tracks and the gap between them.
    const innerWidth = floorOf(inner!.value) + gapOf('.circle-layout');
    // The outer: that grid in its `auto` track, the detail column's floor, and the gap.
    const outerWidth = innerWidth + floorOf(outer!.value) + gapOf('.circle-page', outer!.at);
    const needed = outerWidth + pagePadding(threshold!);

    expect(threshold, `two columns need ${needed}rem and open at ${threshold}rem`)
      .toBeGreaterThanOrEqual(needed);

    // The padding must come from the rule that wins at this width; asserted
    // that the two differ, since otherwise the distinction proves nothing.
    expect(pagePadding(threshold!), 'the wide page pads no more than the narrow one')
      .toBeGreaterThan(pagePadding(0));
  });

  it('declares at least one multi-column grid, so the rule is not vacuous', () => {
    const grids = declarations('grid-template-columns');
    expect(grids.length).toBeGreaterThan(0);
    expect(grids.some((v) => v.includes('minmax(0, 1fr)'))).toBe(true);
  });

  /** A flex or grid item's own min-content floor is the other half of the same trap. */
  it('lets everything that holds a stave be narrower than one', () => {
    for (const selector of ['.score', '.score-host']) {
      const bodies = rulesFor(selector);
      expect(bodies.length, `no rule whose whole selector is ${selector}`)
        .toBeGreaterThan(0);
      expect(bodies.some((b) => b.includes('min-width: 0')), `${selector} needs min-width: 0`)
        .toBe(true);
    }
  });

  /** Hit targets: 24x24 is the WCAG 2.5.8 floor for any pointer; 44 is what WCAG 2.5.5 asks of a finger. */
  it('gives every control a floor no pointer struggles with', () => {
    // Unconditional: a floor behind a media query is no floor for the pointers it does not name.
    const unconditional = APP_RULES.filter((r) => r.at === null);
    expect(
      unconditional.some((r) => /min-height:\s*24px/.test(r.body)),
      'a universal min-height for controls',
    ).toBe(true);
  });

  it('raises them for a finger, keyed to the pointer and not to a width', () => {
    // A touchscreen laptop is the case a width breakpoint gets wrong.
    const coarse = rulesUnder('pointer: coarse');
    expect(coarse.length, 'no rules under a coarse-pointer query').toBeGreaterThan(0);
    expect(coarse.some((b) => /min-height:\s*44px/.test(b))).toBe(true);
  });

  it('keeps the drawn stave from deciding its container width', () => {
    const bodies = rulesFor('.score-host svg');
    expect(bodies.length, 'no rule whose whole selector is .score-host svg')
      .toBeGreaterThan(0);
    expect(bodies.some((b) => b.includes('max-width: 100%'))).toBe(true);
  });
});

/**
 * The silent deaths vitest can see: a rule keyed to a class nobody renders,
 * and a value declared for nobody. Layout shift itself is not checkable
 * under jsdom (everything measures zero); it needs real Chrome over CDP,
 * see `docs/RUNNING-THE-APP.md`.
 */
describe('what the stylesheet refers to', () => {
  /** Renaming a state class in the component leaves CSS that silently matches nothing. */
  it('keys a state on a class some component actually sets', () => {
    const classes = [...new Set(
      [...APP_CSS.matchAll(/:not\(\.([a-zA-Z0-9_-]+)\)/g)].map((m) => m[1]),
    )];
    // The population, so a selector syntax the regex stops recognising fails
    // here; a count is not the claim.
    expect(classes.length, 'no state selector found at all').toBeGreaterThan(0);

    // As a whole token in a string that could be a class list, not a word
    // anywhere: looser matches passed on prose and comments.
    const classLists = [...sourceOf(['.tsx'])
      .matchAll(/'([^'\n]*)'|"([^"\n]*)"|`([^`\n]*)`/g)]
      .map((m) => m[1] ?? m[2] ?? m[3] ?? '')
      .filter((literal) => /^[\w- ]+$/.test(literal))
      .flatMap((literal) => literal.split(' '));
    const rendered = new Set(classLists);

    const orphans = classes.filter((name) => !rendered.has(name));
    expect(orphans, 'a rule keyed to a class nothing renders').toEqual([]);
  });

  /** A declared custom property must be referenced, by `var()` or by name from code (as `--score-ink` is). */
  it('refers to every custom property it declares', () => {
    const declared = [...new Set(
      [...APP_CSS.matchAll(/(--[a-zA-Z0-9_-]+)\s*:/g)].map((m) => m[1]),
    )];
    expect(declared.length).toBeGreaterThan(5);

    const elsewhere = sourceOf(['.ts', '.tsx']);
    const unused = declared.filter((name) => {
      const used = new RegExp(`var\\(\\s*${name}\\b`).test(APP_CSS);
      return !used && !elsewhere.includes(name);
    });
    expect(unused, 'declared and referred to by nothing').toEqual([]);
  });
});

/** Every source file of the given kinds, concatenated, tests excluded. */
function sourceOf(extensions: readonly string[]): string {
  const root = dirname(dirname(fileURLToPath(import.meta.url)));
  const out: string[] = [];
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) walk(path);
      else if (extensions.some((e) => entry.name.endsWith(e))
        && !/\.test\.tsx?$/.test(entry.name)) {
        // Comments blanked: a class name mentioned in prose is not rendered.
        out.push(readFileSync(path, 'utf8')
          .replace(/\/\*[\s\S]*?\*\//g, ' ')
          .replace(/\/\/.*$/gm, ' '));
      }
    }
  };
  walk(root);
  return out.join('\n');
}

/** The `grid-template-columns` a rule sets, if it sets one. */
function trackList(rule: Rule): string | null {
  const match = /grid-template-columns\s*:([^;}]+)/.exec(rule.body);
  return match ? match[1].trim() : null;
}

/**
 * The width a track list cannot go below, in rem, counting only floors the
 * stylesheet states; content-sized tracks and gaps count zero.
 */
function floorOf(tracks: string): number {
  const parts = tracks.match(/minmax\([^)]*\)|repeat\([^)]*\)|[^\s]+/g) ?? [];
  return parts.reduce((sum, part) => {
    const minmax = /^minmax\(\s*([^,]+),/.exec(part);
    return sum + rem(minmax ? minmax[1] : part);
  }, 0);
}

/** A length in rem, or zero for anything whose size the file does not state. */
function rem(value: string): number {
  const match = /^(\d*\.?\d+)rem$/.exec(value.trim());
  return match ? Number(match[1]) : 0;
}

/** The `min-width` an at-rule guarantees, in rem, or null if it guarantees none. */
function minWidthOf(at: string | null): number | null {
  if (at === null) return null;
  const match = /min-width:\s*(\d*\.?\d+)rem/.exec(at);
  return match ? Number(match[1]) : null;
}

/** The first declaration of a property on a rule whose whole selector is this. */
function ruleFor(selector: string, property: string):
{ value: string; at: string | null } | null {
  for (const rule of APP_RULES) {
    if (!rule.selectors.includes(selector)) continue;
    const match = new RegExp(`(?:^|;)\\s*${property}\\s*:([^;}]+)`).exec(rule.body);
    if (match) return { value: match[1].trim(), at: rule.at };
  }
  return null;
}

/** The `gap` a selector sets, in rem, under a given at-rule. */
function gapOf(selector: string, at: string | null = null): number {
  const rule = APP_RULES.find(
    (r) => r.selectors.includes(selector) && r.at === at && /(?:^|;)\s*gap\s*:/.test(r.body),
  );
  const match = rule && /(?:^|;)\s*gap\s*:\s*([^;}]+)/.exec(rule.body);
  return match ? rem(match[1].trim()) : 0;
}

/**
 * The horizontal room `main` takes at a given width, in rem.
 * `main` only, never `main.shell`, whose `padding: 0` would zero it silently.
 */
function pagePadding(atWidth: number): number {
  let left = 0;
  let right = 0;
  for (const rule of APP_RULES) {
    if (!rule.selectors.includes('main')) continue;
    const min = minWidthOf(rule.at);
    if (rule.at !== null && (min === null || min > atWidth)) continue;
    const shorthand = /(?:^|;)\s*padding\s*:\s*([^;}]+)/.exec(rule.body);
    if (shorthand) {
      const parts = shorthand[1].trim().split(/\s+/);
      left = sideWidth(parts.length > 1 ? parts[1] : parts[0]);
      right = left;
    }
    const l = /(?:^|;)\s*padding-left\s*:\s*([^;}]+)/.exec(rule.body);
    const r = /(?:^|;)\s*padding-right\s*:\s*([^;}]+)/.exec(rule.body);
    if (l) left = sideWidth(l[1].trim());
    if (r) right = sideWidth(r[1].trim());
  }
  return left + right;
}

/** A padding side, resolving the one custom property used for one. */
function sideWidth(value: string): number {
  const token = /^var\((--[\w-]+)\)$/.exec(value);
  if (!token) return rem(value);
  const declared = customProperties(rulesFor(':root').join('')).get(token[1]);
  return declared ? rem(declared) : 0;
}
