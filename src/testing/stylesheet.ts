import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * The stylesheet as rules, for the tests that have to ask it questions.
 *
 * Compares whole selectors, and walks braces so a rule keeps the at-rule it
 * sits under: what these tests guard is *when* a declaration applies. Not a
 * CSS parser: it ignores strings, braces in `url()` and nested at-rules,
 * none of which `index.css` holds.
 */

export interface Rule {
  selectors: readonly string[];
  body: string;
  /** The `@media`/`@supports` prelude this sits under, or null at the top. */
  at: string | null;
}

export function parseRules(css: string, at: string | null = null): Rule[] {
  const out: Rule[] = [];
  let i = 0;
  while (i < css.length) {
    const open = css.indexOf('{', i);
    if (open === -1) break;
    const prelude = css.slice(i, open).trim();
    let depth = 1;
    let j = open + 1;
    while (j < css.length && depth > 0) {
      if (css[j] === '{') depth += 1;
      else if (css[j] === '}') depth -= 1;
      j += 1;
    }
    const body = css.slice(open + 1, j - 1);
    // A conditional group holds rules; `@font-face` holds declarations, so
    // ask the body rather than the prelude.
    if (prelude.startsWith('@') && body.includes('{')) {
      out.push(...parseRules(body, prelude));
    } else {
      out.push({ selectors: prelude.split(',').map((x) => x.trim()), body, at });
    }
    i = j;
  }
  return out;
}

/**
 * The app's stylesheets, with comments stripped so prose cannot match a
 * selector. Read from the working directory because `import.meta.url` does
 * not resolve to a file under jsdom. Both files, concatenated in import order.
 */
export const APP_CSS = ['palette.css', 'index.css']
  .map((file) => readFileSync(join(process.cwd(), 'src', file), 'utf8'))
  .join('\n')
  .replace(/\/\*[\s\S]*?\*\//g, '')
  // The import itself is not a rule and would otherwise be parsed as one.
  .replace(/@import\s+[^;]+;/g, '');

export const APP_RULES = parseRules(APP_CSS);

/** Bodies of every unconditional rule whose whole selector is this one. */
export function rulesFor(selector: string): string[] {
  return APP_RULES
    .filter((r) => r.at === null && r.selectors.includes(selector))
    .map((r) => r.body);
}

/** Bodies of every rule under an at-rule whose prelude contains this text. */
export function rulesUnder(at: string): string[] {
  return APP_RULES.filter((r) => r.at?.includes(at)).map((r) => r.body);
}

/** The custom properties a body sets, as `--name` to value, in source order. */
export function customProperties(body: string): Map<string, string> {
  return new Map(
    [...body.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()]),
  );
}
