import { describe, expect, it } from 'vitest';
import { APP_RULES, customProperties, rulesFor } from '../testing/stylesheet';

// The dark palette is written twice (system dark and chosen Dark), since CSS
// cannot give one block two scopes, and the copies must agree. These assert
// on what the stylesheet says, not on stored state, and that dark actually
// differs from light.

// Whether a declaration is a colour rather than a length or keyword, such as
// `--page-inset`. Includes `color-mix` and `var`, since most of the palette is
// derived. A shape test, not a parse.
function isColour(value: string): boolean {
  return /^(#|rgb|hsl|oklch\(|oklab\(|color\(|color-mix\(|var\()/i.test(value.trim());
}

function paletteOf(selector: string): Map<string, string> {
  const bodies = selector.startsWith(':root:not')
    // Inside the colour-scheme query, so `rulesFor` will not see it.
    ? APP_RULES.filter((r) => r.selectors.includes(selector)).map((r) => r.body)
    : rulesFor(selector);
  const all = customProperties(bodies.join(''));
  return new Map([...all].filter(([, v]) => isColour(v)));
}

describe('what a theme block is allowed to hold', () => {
  // A dark block declares colours and nothing else. `isColour` keeps
  // non-colours out of the comparison; this keeps them out of the block, so
  // nobody redeclares a length per theme.
  const everything = (selector: string) => {
    const bodies = selector.startsWith(':root:not')
      ? APP_RULES.filter((r) => r.selectors.includes(selector)).map((r) => r.body)
      : rulesFor(selector);
    return customProperties(bodies.join(''));
  };

  it('declares no token a theme has no business changing', () => {
    const intruders: string[] = [];
    for (const selector of [':root:not([data-theme="light"])', ':root[data-theme="dark"]']) {
      for (const [name, value] of everything(selector)) {
        if (!isColour(value)) intruders.push(`${selector} sets ${name} to ${value}`);
      }
    }
    expect(intruders, 'a theme block redeclares something that is not a colour')
      .toEqual([]);
  });

  it('is looking at blocks that hold something, or the case above is idle', () => {
    // Both selectors must resolve, or this scans nothing.
    for (const selector of [':root:not([data-theme="light"])', ':root[data-theme="dark"]']) {
      expect(everything(selector).size, `${selector} declares nothing`).toBeGreaterThan(5);
    }
  });
});

// No exemption list: every colour must differ between themes. If one must be
// shared, add the list back with a case checking each entry is still shared.

describe('the dark palette', () => {
  const light = paletteOf(':root');
  const bySystem = paletteOf(':root:not([data-theme="light"])');
  const byChoice = paletteOf(':root[data-theme="dark"]');

  it('is actually declared in all three places, or this test proves nothing', () => {
    expect(light.size, 'the light palette').toBeGreaterThan(5);
    expect(bySystem.size, 'the system-preference block').toBeGreaterThan(5);
    expect(byChoice.size, 'the chosen-dark block').toBeGreaterThan(5);
  });

  it('sets the same properties to the same values in both dark blocks', () => {
    expect([...byChoice.entries()]).toEqual([...bySystem.entries()]);
  });

  it('overrides every colour the light palette defines', () => {
    // A property missing from dark keeps its light value against a dark
    // background.
    expect([...byChoice.keys()].sort()).toEqual([...light.keys()].sort());
  });

  it('reads colours only, or the case above fails on the first length added', () => {
    // Control on the filter: a non-colour token in `:root` would otherwise
    // fail the case above for reasons unrelated to theming.
    expect([...light.values()].every(isColour), 'a non-colour reached the palette').toBe(true);
    expect(isColour('16px'), 'a length is being read as a colour').toBe(false);
    expect(isColour('#fbfaf8')).toBe(true);
  });

  it('is actually dark, rather than a second copy of the light one', () => {
    // Agreement between copies says nothing about their contents: dark
    // values equal to light would pass the cases above. Every property must
    // differ.
    for (const [name, value] of light) {
      // An alias reads the same in both themes but resolves differently, so
      // it is checked through what it points at.
      const alias = /^var\((--[\w-]+)\)$/.exec(value);
      if (alias && byChoice.get(name) === value) {
        expect(byChoice.get(alias[1]), `${name} points at ${alias[1]}, which is the same in both`)
          .not.toBe(light.get(alias[1]));
        continue;
      }
      expect(byChoice.get(name), `${name} is the same in both themes`).not.toBe(value);
    }
  });

});
