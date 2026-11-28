import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * The README's "not built yet" section, shared by the node and jsdom tests
 * that check it so there is one reader.
 *
 * Read from the working directory, not `import.meta.url`, because under
 * jsdom the module specifier is not a `file:` URL (see `stylesheet.ts`).
 */
export function notBuiltSection(): string {
  const source = readFileSync(join(process.cwd(), 'README.md'), 'utf8');
  const start = source.indexOf('## What is not built yet');
  if (start === -1) throw new Error('could not find the "not built" section in README.md');
  const next = source.indexOf('\n## ', start + 1);
  return source.slice(start, next === -1 ? undefined : next);
}
