import { execFileSync } from 'node:child_process';
import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

// Asserts on `./test.sh --offline`'s exit status, not its output, by running
// it: no static check can tell a forgotten failure count from a deliberate
// warning. Runs in a copied tree so the result does not depend on a recent build.

let dir: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'precache-'));
  copyFileSync('test.sh', join(dir, 'test.sh'));
  // Copied, so the executable bit is set explicitly rather than inherited.
  chmodSync(join(dir, 'test.sh'), 0o755);
  mkdirSync(join(dir, 'tools'), { recursive: true });
  copyFileSync('tools/check-precache.mjs', join(dir, 'tools', 'check-precache.mjs'));
});

afterEach(() => { rmSync(dir, { recursive: true, force: true }); });

/**
 * One precached url per requirement in `check-precache.mjs`, keyed by the
 * description the checker prints so the two lists can be compared.
 */
const SATISFIES: Record<string, string> = {
  'the app shell': 'index.html',
  'the app bundle': 'assets/index-abc123.js',
  'the notation chunk': 'assets/notation-def456.js',
  'the stylesheet': 'assets/index-abc123.css',
};

const COMPLETE = Object.values(SATISFIES);

function serviceWorker(urls: readonly string[]): void {
  mkdirSync(join(dir, 'dist'), { recursive: true });
  const manifest = urls.map((url) => `{url:"${url}",revision:"0"}`).join(',');
  writeFileSync(join(dir, 'dist', 'sw.js'), `precacheAndRoute([${manifest}])\n`);
}

/** The script's exit status, which is the whole of what a caller sees. */
function offlineCheck(): number {
  try {
    execFileSync('./test.sh', ['--offline'], { cwd: dir, stdio: 'pipe' });
    return 0;
  } catch (error) {
    return (error as { status: number }).status;
  }
}

describe('./test.sh --offline', () => {
  it('fails when the build emitted no service worker', () => {
    expect(offlineCheck(), 'a missing service worker was reported as success').not.toBe(0);
  });

  it('knows every requirement the checker makes', () => {
    // Read from the script so a new requirement fails here until a fixture
    // names it, rather than going silently unexercised.
    const script = readFileSync('tools/check-precache.mjs', 'utf8');
    const block = /const REQUIRED = \[([\s\S]*?)\n\];/.exec(script);
    expect(block, 'could not find REQUIRED in check-precache.mjs').not.toBeNull();

    const named = [...block![1].matchAll(/\['([^']+)'/g)].map((m) => m[1]);
    expect(named.length, 'the checker requires nothing').toBeGreaterThan(2);
    expect(named.sort(), 'the checker requires something no fixture here covers')
      .toEqual(Object.keys(SATISFIES).sort());
  });

  it.each(Object.keys(SATISFIES))('fails when %s is not precached', (requirement) => {
    serviceWorker(COMPLETE.filter((url) => url !== SATISFIES[requirement]));
    expect(offlineCheck(), `a service worker missing ${requirement} passed`).not.toBe(0);
  });

  it('passes when everything the app needs offline is precached', () => {
    // Without this, the cases above would pass against a script that always fails.
    serviceWorker(COMPLETE);
    expect(offlineCheck(), 'a complete service worker was reported as a failure').toBe(0);
  });
});
