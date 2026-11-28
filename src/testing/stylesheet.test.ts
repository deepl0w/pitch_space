import { describe, expect, it } from 'vitest';
import { APP_CSS, APP_RULES, parseRules, rulesFor, rulesUnder } from './stylesheet';

// The parse must account for the whole stylesheet, since `layout.test.ts`
// and `theme.test.ts` filter over it and a dropped rule silently goes
// unchecked. Selector nesting (`&:hover` in `.chip`) is unsupported; the last
// case pins that and the first two go red if anyone writes one.

describe('the parse of the shipped stylesheet', () => {
  it('loses no selector that is written in the source', () => {
    // Every non-at-rule prelude must come back as a rule. The regex is an
    // independent second opinion, so a change to `parseRules` cannot take this
    // with it.
    const written = [...APP_CSS.matchAll(/([^{}]+)\{/g)]
      .map((m) => m[1].trim())
      .filter((prelude) => prelude.length > 0 && !prelude.startsWith('@'))
      .map((prelude) => prelude.split(',').map((x) => x.trim()).join(', '));
    const parsed = new Set(APP_RULES.map((r) => r.selectors.join(', ')));
    expect(written.filter((w) => !parsed.has(w))).toEqual([]);
    expect(written.length, 'the match found no selectors, so it proves nothing')
      .toBeGreaterThan(APP_RULES.length / 2);
  });

  it('leaves no structure inside a rule it called a rule', () => {
    // A body still holding a brace is a block the walk stepped over.
    const unparsed = APP_RULES.filter((r) => r.body.includes('{'))
      .map((r) => r.selectors.join(', '));
    expect(unparsed).toEqual([]);
  });

  it('answers the two questions the guards are built on', () => {
    // Both helpers return [] for a missing selector and an absent one alike.
    expect(rulesFor(':root').length, 'no unconditional :root block').toBeGreaterThan(0);
    expect(rulesUnder('prefers-color-scheme: dark').length,
      'no rules under the dark-scheme query').toBeGreaterThan(0);
  });
});

describe('what the walk does and does not understand', () => {
  it('keeps the at-rule a rule sits under, rather than flattening it', () => {
    const rules = parseRules('.a { color: red } @media (min-width: 10rem) { .a { color: blue } }');
    expect(rules.map((r) => [r.selectors.join(), r.at]))
      .toEqual([['.a', null], ['.a', '@media (min-width: 10rem)']]);
  });

  it('treats an at-rule holding declarations as a rule, not as a group', () => {
    // `@font-face` looks like `@media` from the prelude but behaves like a
    // rule, which is why the body decides.
    const rules = parseRules('@font-face { font-family: X; src: url(x.woff2) }');
    expect(rules).toHaveLength(1);
    expect(rules[0].body).toContain('font-family');
  });

  it('folds a nested selector into its parent, which is why completeness is checked', () => {
    // Pinned as a limitation, not fixed: the stylesheet has no nesting, and the
    // checks above go red if it ever does.
    const rules = parseRules('.chip { color: red; &:hover { color: blue } }');
    expect(rules).toHaveLength(1);
    expect(rules[0].body, 'a nested rule would have to be silently swallowed')
      .toContain('{');
  });
});
