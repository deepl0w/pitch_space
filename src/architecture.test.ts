import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join, matchesGlob, relative, sep } from 'node:path';
import { describe, expect, it } from 'vitest';
import { CHORD_TYPES } from './theory/chord';
import { SCALE_TYPES } from './theory/scale';
import { EXERCISE_FAMILIES, EXERCISE_TYPES } from './exercises/registry';
import { EXERCISE_MENU, REFERENCE_MENU, SETUP_MENU } from './ui/menu';
import { notBuiltSection } from './testing/readme';

/**
 * The boundaries from docs/adr/, asked of the repository.
 *
 * ADR 0001, 0002 and 0003 each state a constraint that is a convention rather
 * than a module boundary — nothing in the language stops a later branch from
 * importing `document` into the generator. Until this file existed those held
 * on authorship alone, and the first breach would have arrived in a branch
 * whose own tests were green.
 *
 * The scan walks the filesystem rather than `git ls-files`, so an untracked
 * file breaches the rule too. A boundary that only applies once you commit is
 * not much of a boundary.
 */

const SRC = new URL('.', import.meta.url).pathname;

function filesUnder(dir: string): string[] {
  let entries: string[];
  try {
    entries = readdirSync(dir);
  } catch {
    // Written when generate/ and audio/dsp/ were still planned. All four
    // core directories exist now, which turns this from robustness into a
    // way for the scan to shrink in silence — so it stays, and the test
    // below is what refuses to let it pass for nothing.
    return [];
  }
  const out: string[] = [];
  for (const entry of entries) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) out.push(...filesUnder(full));
    else if (/\.tsx?$/.test(full)) out.push(full);
  }
  return out;
}

/**
 * `audio/testing/` is in here with the rest of the core rather than excused as
 * test scaffolding. It synthesises the signals the dsp tests are judged
 * against, so a clock or a `Math.random` in it would make those tests
 * irreproducible — which is the same defect ADR 0002 guards the generator
 * against, arriving through the fixtures instead of through the code.
 */
const CORE_DIRS = ['theory', 'generate', 'audio/dsp', 'audio/testing'];

function coreFiles(): string[] {
  return CORE_DIRS.flatMap((d) => filesUnder(join(SRC, ...d.split('/'))));
}

/**
 * Directories written but never committed.
 *
 * `CLAUDE.md`: the repository is public and the fleet's internal writing
 * stays out of it. They are excluded from the citation scans both as
 * targets *and as sources*, and the second is the one that was missing.
 *
 * **A citation inside a document no public reader can open is not a claim
 * the repository makes** — which is the same reason they are not valid
 * targets. The practical half is sharper: their contents differ per
 * checkout by design, so scanning them made the population depend on
 * which worktree ran the suite. It passed here, failed in main's over a
 * file this checkout does not have, and in CI would have scanned neither.
 * An unstable population is worse than a narrow one, because the failure
 * belongs to whoever happens to run it.
 */
const UNCOMMITTED = ['docs/findings/', 'docs/process/'];

/**
 * Every tracked document that can carry a citation.
 *
 * Walked rather than taken from `filesUnder`, which keeps only `.ts` and
 * `.tsx` — reusing it found fourteen cited paths instead of fifty-odd, and
 * the population guard said so on the first run, which is what it is for.
 */
function everyDocument(): string[] {
  const markdown = (dir: string): string[] => readdirSync(dir, { withFileTypes: true })
    .flatMap((entry) => {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) return markdown(path);
      return entry.name.endsWith('.md') ? [path] : [];
    });
  return [
    ...markdown(join(SRC, '..', 'docs')),
    join(SRC, '..', 'CLAUDE.md'),
    join(SRC, '..', 'README.md'),
  ].filter((file) => !UNCOMMITTED.some(
    (prefix) => show(file).replace(/^\.\.\//, '').startsWith(prefix),
  ));
}

function show(path: string): string {
  return relative(SRC, path).split(sep).join('/');
}

/**
 * The file with its comments blanked out, line numbers preserved.
 *
 * These rules match prose otherwise: a sentence ending "…had only partly
 * entered the window." tripped the platform rule, which is the kind of false
 * positive that teaches people the guard is noise.
 *
 * Skipping lines that *look* like comments was the first fix and it cut the
 * other way — `const w = 2\n  * window.innerWidth;` begins with `*`, so a real
 * platform read hid behind a continuation line. `audio/dsp/` wraps arithmetic
 * across lines constantly, which is where that would have landed. Blanking the
 * comments themselves has neither failure mode.
 */
function codeOf(file: string): string[] {
  const source = readFileSync(file, 'utf8');
  // Spaces rather than nothing, so columns and line numbers both survive.
  const blanked = source.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '));
  return blanked.split('\n').map((l) => l.replace(/\/\/.*$/, ''));
}

/** Line-by-line matches, so a failure names the line and not just the file. */
function hits(files: string[], pattern: RegExp): string[] {
  const found: string[] = [];
  for (const file of files) {
    codeOf(file).forEach((line, i) => {
      if (pattern.test(line)) found.push(`${show(file)}:${i + 1}  ${line.trim()}`);
    });
  }
  return found;
}

/** Every module specifier a file imports or re-exports, static or dynamic. */
function importsOf(file: string): string[] {
  const source = readFileSync(file, 'utf8');
  const patterns = [
    /\bfrom\s*['"]([^'"]+)['"]/g,
    /\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g,
    /\brequire\s*\(\s*['"]([^'"]+)['"]\s*\)/g,
    /\bimport\s+['"]([^'"]+)['"]/g,
  ];
  return patterns.flatMap((p) => [...source.matchAll(p)].map((m) => m[1]));
}

/** Where a relative specifier lands, as a path under src/, or null for a package. */
function resolveWithin(file: string, specifier: string): string | null {
  if (!specifier.startsWith('.')) return null;
  return show(join(file, '..', specifier));
}

/** The build config, read by two describes below. */
const VITE_CONFIG = readFileSync(join(SRC, '..', 'vite.config.ts'), 'utf8');

describe('ADR 0001 — a pure core', () => {
  // Nothing here may reach for the platform. This is what lets the whole music
  // engine and the whole analysis chain run under vitest on a laptop.
  // Audio types are spelled out rather than matched loosely because audio/dsp/
  // is the directory most at risk: it is arithmetic over Float32Array that
  // sits one import away from the microphone that produced it. The timers are
  // here rather than under ADR 0002 because they are the platform's clock:
  // nothing in a pure layer should be scheduling itself.
  const PLATFORM = new RegExp([
    /\b(document|window|navigator|localStorage|sessionStorage|indexedDB)\s*\./,
    /\b(Offline)?AudioContext\b|\bAudioWorklet\w*\b|\bMediaStream\b|\bgetUserMedia\b/,
    /\bHTML\w*Element\b|\bfetch\s*\(/,
    /\b(setTimeout|setInterval|requestAnimationFrame)\s*\(/,
  ].map((r) => r.source).join('|'));

  it('finds the core directories it is meant to be guarding', () => {
    /*
      A rule that silently guards nothing is worse than no rule.

      Every rule in this describe and the next reads `coreFiles()` and
      asserts the result is empty, so a directory that moves takes five
      assertions quiet with it — `filesUnder` answers a missing path with
      `[]` rather than complaining. This checked `theory/` alone, which left
      three of the four able to disappear unnoticed, including `audio/dsp/`:
      the one the comment below calls the directory most at risk.
    */
    const empty = CORE_DIRS.filter((dir) => filesUnder(join(SRC, ...dir.split('/'))).length === 0);
    expect(empty, 'core directories the scan found nothing in').toEqual([]);
  });

  it('reaches for no platform API', () => {
    expect(hits(coreFiles(), PLATFORM)).toEqual([]);
  });

  // An allowlist rather than a list of the layers that exist today. A blocklist
  // goes quietly out of date the moment someone adds a directory to src/, and
  // it is hard to tell when it has: the version that matched only single quotes
  // let `from "react"` through, and the mutation that should have exposed that
  // was caught by the ADR 0003 rule instead, which hid the gap. Reading every
  // import and asking where it lands has nothing to keep in step.
  const MAY_IMPORT: Record<string, string[]> = {
    theory: ['theory'],
    generate: ['generate', 'theory'],
    'audio/dsp': ['audio/dsp'],
    // Everything in here exists to be analysed by audio/dsp or to verify that
    // it was. It borrows theory/'s seeded Rng rather than carrying a second
    // copy of mulberry32: one PRNG in the repository is one place a seed can
    // stop reproducing.
    'audio/testing': ['audio/testing', 'audio/dsp', 'theory'],
  };

  /**
   * A dsp *test* may reach for its own synthesised signals; nothing that ships
   * may. The alternative was a Karplus–Strong string copied into each test
   * file, which costs the tests their agreement about what a plucked note is,
   * and the agreement is the whole value of a shared fixture.
   *
   * `audio/testing/` is held to every other rule in this file, so the import
   * cannot smuggle a platform call or a clock into the chain — only a signal.
   */
  const MAY_IMPORT_IN_TESTS: Record<string, string[]> = {
    'audio/dsp': ['audio/testing'],
  };
  const PLATFORM_PACKAGES = ['react', 'react-dom', 'zustand', 'vexflow', '@capacitor', 'vite'];

  it('imports nothing from the layers above it', () => {
    const offenders: string[] = [];
    for (const dir of CORE_DIRS) {
      for (const file of filesUnder(join(SRC, ...dir.split('/')))) {
        const allowedHere = /\.test\.tsx?$/.test(file)
          ? [...MAY_IMPORT[dir], ...(MAY_IMPORT_IN_TESTS[dir] ?? [])]
          : MAY_IMPORT[dir];
        for (const specifier of importsOf(file)) {
          const target = resolveWithin(file, specifier);
          if (target === null) continue;
          const allowed = allowedHere
            .some((layer) => target === layer || target.startsWith(`${layer}/`));
          if (!allowed) offenders.push(`${show(file)} imports ${specifier}`);
        }
      }
    }
    expect(offenders).toEqual([]);
  });

  it('imports no package that only exists in a browser', () => {
    const offenders: string[] = [];
    for (const file of coreFiles()) {
      for (const specifier of importsOf(file)) {
        if (specifier.startsWith('.')) continue;
        if (PLATFORM_PACKAGES.some((pkg) => specifier === pkg || specifier.startsWith(`${pkg}/`))) {
          offenders.push(`${show(file)} imports ${specifier}`);
        }
      }
    }
    expect(offenders).toEqual([]);
  });
});

describe('ADR 0002 — generation is reproducible from its seed', () => {
  // Test files are in scope deliberately. A suite about determinism that
  // seeds itself randomly is a suite that fails intermittently, and the rule
  // is easier to keep with no exclusions than with one.
  //
  // No exception, because the core has nothing to except. Minting a seed is
  // an app-layer event — the user asking for a new exercise — and the core
  // only ever spends one. An earlier draft of this rule carved out
  // randomSeed(); deleting the function was cheaper than documenting it, and
  // left the rule true as CLAUDE.md states it. See docs/adr/0005.
  it('lets no entropy into the core at all', () => {
    expect(hits(coreFiles(), /Math\.random|crypto\.getRandomValues/)).toEqual([]);
  });

  it('reads no clock', () => {
    expect(hits(coreFiles(), /Date\.now|new Date\(|performance\.now/)).toEqual([]);
  });

  it('never spreads a Set or Map straight into a choice', () => {
    // Insertion order is not a musical rule. Spreading is fine when the result
    // is sorted before anything picks from it, so this looks for a spread that
    // is not followed by a sort on the same line or the next.
    const offenders: string[] = [];
    for (const file of coreFiles()) {
      const lines = readFileSync(file, 'utf8').split('\n');
      lines.forEach((line, i) => {
        if (!/\[\.\.\.(new Set|new Map|\w*([Ss]et|[Mm]ap))\b/.test(line)) return;
        const window = line + (lines[i + 1] ?? '');
        if (!/\.sort\(/.test(window)) offenders.push(`${show(file)}:${i + 1}  ${line.trim()}`);
      });
    }
    expect(offenders).toEqual([]);
  });
});

describe('ADR 0003 — one importer for the notation library', () => {
  const ALLOWED = 'exercises/render/toVexflow.ts';

  it('keeps vexflow behind a single adapter', () => {
    const importers = [...new Set(
      filesUnder(SRC)
        .filter((f) => importsOf(f).some((s) => s === 'vexflow' || s.startsWith('vexflow/')))
        .map(show),
    )].sort();
    /*
      Exactly one, where this used to allow zero.

      Zero was right while the renderer was unwritten, and reading it as
      "fewer importers is better" outlived that: the adapter exists and has
      imported the library since. Allowing zero now means the rule also
      passes if the import is spelled in a way `importsOf` does not match,
      which is the failure it is supposed to catch arriving as a silence.
    */
    expect(importers).toEqual([ALLOWED]);
  });

  /**
   * Every pitch reaching a VexFlow key goes through simplifySpelling first.
   *
   * VexFlow's key parser accepts at most a double accidental, and spellings
   * past that are reachable from the shipped key list — a Cb diminished
   * seventh contains a Bbbb. That once refused to draw. The adapter funnels
   * every pitch through one helper, and this keeps it funnelled: a later edit
   * reaching for vexKey directly would compile, pass every test in the suite,
   * and break only on the chords nobody generates by hand.
   */
  it('simplifies every spelling before it becomes a vexflow key', () => {
    const raw: string[] = [];
    let calls = 0;
    for (const file of filesUnder(join(SRC, 'exercises'))) {
      readFileSync(file, 'utf8').split('\n').forEach((line, i) => {
        for (const match of line.matchAll(/vexKey\s*\(\s*([A-Za-z_$][\w$]*)/g)) {
          calls += 1;
          if (match[1] !== 'simplifySpelling') raw.push(`${show(file)}:${i + 1}  ${line.trim()}`);
        }
      });
    }
    expect(raw).toEqual([]);
    // The funnel itself, counted: this scan reports call sites that are
    // wrong, so renaming the helper leaves it reporting nothing and saying
    // the spellings are safe.
    expect(calls, 'no call to vexKey under exercises/ at all').toBeGreaterThan(0);
  });
});

describe('what an attempt is told it was asked against', () => {
  /**
   * `attemptFrom`'s askable set comes from the round, never from the
   * settings in scope at answering time.
   *
   * ADR 0039 keys a progression line on the set the settings could ask, so
   * taking it from the panel after the learner has changed something files
   * the attempt under a line they were never practising. That is the
   * stale-settings defect in the one place it corrupts stored history
   * rather than a drawing, and **a mutant doing exactly that survived every
   * test**: the join that would catch it runs from the screen to storage,
   * which no test can observe while `PracticeScreen` holds the
   * module-level store and jsdom has no IndexedDB.
   *
   * So the opportunity was narrowed instead — `askable` is frozen on the
   * `Round` beside `settings`, computed at generation where there is no
   * live set to reach for. It is narrowed rather than closed:
   * `definition.items(settings)` typechecks perfectly well at the call
   * site, and both spellings compile.
   *
   * This is the shape the `vexKey` rule above has, for the same reason: a
   * plausible edit at one call site, invisible to every behavioural test,
   * and cheap to refuse by name.
   */
  it('passes a frozen set rather than recomputing one', () => {
    const offenders: string[] = [];
    let calls = 0;
    for (const file of filesUnder(SRC)) {
      if (/\.test\.tsx?$/.test(file)) continue;
      const source = codeOf(file).join('\n');
      for (const match of source.matchAll(/attemptFrom\s*\(([^;]*?)\)\s*;/gs)) {
        calls += 1;
        const args = match[1];
        if (/\bitems\s*\(/.test(args)) {
          offenders.push(`${show(file)}: recomputes the askable set at answering time`);
        } else if (!/\.askable\b/.test(args)) {
          offenders.push(`${show(file)}: passes no frozen set`);
        }
      }
    }
    expect(offenders).toEqual([]);
    // The call itself, counted: a rename leaves this scanning for nothing
    // and reporting that every call site is fine.
    expect(calls, 'nothing calls attemptFrom in a shipped file').toBeGreaterThan(0);
  });
});

describe('one audio graph', () => {
  /**
   * `new Synth()` outside the one module that owns it.
   *
   * A second instance is not a duplicate, it is a second AudioContext with
   * its own scheduled notes that `stopSound` cannot reach. That is exactly
   * what happened: `src/ui/sound.ts` said "one AudioContext for the whole
   * app; creating a second is how you get drift", and the practice screen
   * fourteen files away constructed one anyway — so an interval kept playing
   * over the home screen after the user navigated back.
   *
   * The comment was the invariant and nothing enforced it, which is the only
   * reason it could be broken by someone who had read it.
   */
  const OWNER = 'ui/sound.ts';

  it('builds a Synth in one place only', () => {
    const builders = [...new Set(
      hits(filesUnder(SRC), /\bnew Synth\s*\(/).map((h) => h.split(':')[0]),
    )].filter((path) => !path.endsWith('.test.ts') && !path.endsWith('.test.tsx'));
    expect(builders).toEqual([OWNER]);
  });

  it('still has the owner it is guarding, so the rule cannot pass vacuously', () => {
    expect(readFileSync(join(SRC, 'ui', 'sound.ts'), 'utf8')).toContain('new Synth(');
  });
});

describe('the npm scripts', () => {
  const pkg = JSON.parse(
    readFileSync(join(SRC, '..', 'package.json'), 'utf8'),
  ) as { scripts: Record<string, string>; devDependencies: Record<string, string> };

  /**
   * `npx <name>` falls back to the registry when nothing local provides that
   * binary, downloads whatever is published under the name and runs it. The
   * android scripts called `npx cap` with no Capacitor installed, and `cap` on
   * the registry is an unrelated native packet-capture binding — so a script
   * documented in CLAUDE.md would have fetched and executed a stranger's code.
   * `--no-install` makes npx refuse rather than reach out.
   */
  it('never lets npx reach the registry for a missing binary', () => {
    const offenders = Object.entries(pkg.scripts)
      .flatMap(([name, body]) =>
        [...body.matchAll(/npx\s+(?:(-{1,2}\S+)\s+)*/g)]
          .filter((m) => !/--no-install|--no\b/.test(m[0]))
          .map(() => `${name}: ${body}`));
    expect(offenders).toEqual([]);
  });

  /**
   * A declared dependency that nothing imports is usually harmless, but these
   * two are load-bearing claims: CLAUDE.md's first paragraph says the app
   * ships as an installable PWA and as an Android APK, and neither is true
   * while the dependency sits unwired. The gap belongs here rather than only
   * in a document nobody diffs.
   *
   * **The PWA half is real now, so it is a case and no longer a todo.** It
   * was written as a todo while the plugin sat in `package.json` doing
   * nothing; wiring it is what `VitePWA(...)` in `vite.config.ts` does. A
   * todo left standing after its work lands is the failure CLAUDE.md names
   * in its own terms — a completed task still reading as outstanding, which
   * sends the next reader looking for work already done.
   */
  it('wires the PWA plugin it declares, so the installable half is real', () => {
    expect(pkg.devDependencies['vite-plugin-pwa'], 'the plugin is not declared at all')
      .toBeDefined();
    /*
      Comments stripped first, and not as a precaution: the config's own
      prose says the plugin "has been a dependency since the scaffold and was
      never wired". Asking the raw text whether it mentions the plugin would
      be answered by the sentence explaining that it does not.
    */
    const code = VITE_CONFIG.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
    expect(code, 'the plugin is declared but never imported').toContain('vite-plugin-pwa');
    expect(code, 'the plugin is imported but never applied').toMatch(/VitePWA\s*\(/);
  });

  /** Still outstanding, and still accurate: neither package is installed. */
  it.todo('installs @capacitor/cli and core so the android scripts can run');
});

/**
 * The one convention in `docs/adr/README.md` that is not a row in a table.
 *
 * Four of the fifteen records exist because someone checked a claim about the
 * code against the code instead of against the record that made it: a chroma
 * feature two ADRs asserted and the repository never had, a tempo crossover
 * reasoned about from memory rather than evaluated, a session tally that
 * blends across an exercise change, and four exercise transitions that blank
 * the page. The paragraph naming that habit cost one edit and is the cheapest
 * thing in the index.
 *
 * It is also the most losable. The index is a living document that gets
 * rewritten whenever the table grows, and a paragraph between a table and a
 * diagram is what a tidying edit removes without anyone deciding to. The
 * *claims* a record makes are not mechanically checkable — a link checker
 * validates links, not assertions about a codebase — but the convention's own
 * survival is, so it is checked here.
 *
 * This asserts presence, not wording — for the paragraph. Not quite for the
 * sentence: what is matched is one distinctive clause of it, because an idea
 * cannot be asserted and a clause is the practical approximation. So rewriting
 * the prose around the convention is free, and rewording the convention itself
 * will go red. That is allowed. Change the clause here to match, and keep the
 * habit; the test defends a phrasing only because it cannot defend a meaning.
 */
describe('the records the code cites', () => {
  /**
   * Every ADR a source file points at exists.
   *
   * A dangling reference is the worst kind this project has: a comment
   * saying "see ADR 0028" reads as *decided*, and a reader who does not go
   * and look carries away a decision nobody made. It is not a broken link,
   * it is a claim about the state of the argument.
   *
   * It happened. `0028` was cited by `keys.ts`, `KeyPrompt.tsx`,
   * `keys.test.ts` and `index.ts` for days before the record was written,
   * and it was caught because the person who owed it said so rather than
   * because anything checked. `CLAUDE.md`'s own convention is that a
   * mistake which recurs wants a rule rather than more care; this is the
   * rule, and it costs one scan.
   *
   * Numbers rather than links, because the citations are prose — "see ADR
   * 0028", `docs/adr/0005`, `adr/0011-what-a-catalogue-owes.md` — and what
   * is checked is that the record exists, not how it was spelled.
   */
  /**
   * And no document points at a file that is not there.
   *
   * The same fault as citing a record nobody wrote, one level down: the
   * prose names `src/audio/capture/listen.ts` or `tools/app.sh`, somebody
   * renames it, and the citation keeps reading perfectly. Fifty-odd such
   * paths are quoted across the documents; a rename today breaks them
   * silently and the next reader follows a pointer to nothing.
   *
   * **The two gitignored directories are the exception and the reason is
   * in `CLAUDE.md`.** `docs/findings/` and `docs/process/` are written and
   * never committed, because the repository is public and the fleet's
   * internal writing stays out of it — so a citation of one is citing
   * something a reader of the public repository cannot open, which that
   * file says outright. Excluded by prefix with the reason named, rather
   * than by the scan quietly tolerating anything it cannot find.
   *
   * **What this cannot catch**, said because the episode that prompted it
   * was exactly this: a citation naming a real thing in the wrong place. A
   * comment pointer was attributed to `MERGE_CENTS` when it sits above
   * `NEW_NOTE_RISE`, thirty-four lines apart in one file and governing two
   * halves of the same decision. Both names exist, so a scan for existence
   * passes it — and that is worse than a dangling path, which fails on
   * sight.
   */
  it('points at no file that is not there', () => {
    const documents = everyDocument();

    /*
      The population is what git has, not what this checkout holds. The
      first version scanned `docs/process/` and `docs/findings/` for
      citations while excluding them as targets, so the set of documents
      read differed per worktree — green here, red in main's, neither in
      CI. Asserted rather than left to the filter staying correct.
    */
    const local = documents.filter((file) => UNCOMMITTED.some(
      (prefix) => show(file).replace(/^\.\.\//, '').startsWith(prefix),
    ));
    expect(local, 'scanning documents this checkout happens to hold').toEqual([]);

    const cited = new Map<string, Set<string>>();
    for (const file of documents) {
      for (const match of readFileSync(file, 'utf8')
        .matchAll(/`((?:src|tools|docs)\/[A-Za-z0-9_./-]+)`/g)) {
        const path = match[1];
        if (UNCOMMITTED.some((prefix) => path.startsWith(prefix))) continue;
        const where = cited.get(path) ?? new Set<string>();
        where.add(show(file));
        cited.set(path, where);
      }
    }

    // The population: a regex that stopped matching would pass this by
    // having nothing to look for.
    expect(cited.size, 'no source paths cited in any document').toBeGreaterThan(20);

    const dangling = [...cited]
      .filter(([path]) => !existsSync(join(SRC, '..', path)))
      .map(([path, where]) => `${path} — cited by ${[...where].sort().join(', ')}`);
    expect(dangling, 'cited and not there').toEqual([]);
  });

  /**
   * And the same for a file named without its path, which is how this
   * repository's prose usually names one — `captureSeam.test.ts`,
   * `tools/app.sh` spelled bare, `instruments.ts`. Fifty-odd of them,
   * more than the full paths, and a rename breaks them the same way
   * while reading perfectly.
   *
   * Matched on the basename, which is all a bare citation gives: it says
   * a file by that name exists somewhere, not that the prose points at
   * the right one. A weaker claim than the paths above and still the one
   * that fails when something is renamed out from under a document.
   *
   * `lib.dom.d.ts` is excused because it is a dependency's file rather
   * than this repository's — `misread-instruments.md` cites it as the
   * thing that settles how `AudioBufferSourceNode.start` shadows its
   * base, checkable from `node_modules` without a browser, which is the
   * whole point of citing it. Named with its reason rather than tolerated
   * by a scan that skips what it cannot find.
   */
  /**
   * A link to another file in the repository finds it.
   *
   * The scan above reads paths written in backticks — `src/…`, `docs/…` —
   * which is how prose names a file. This reads markdown link *targets*,
   * which is a different syntax and mostly relative: `../adr/0030-….md`
   * names no directory the other pattern recognises, so a rename broke
   * those silently while the backtick citations were watched.
   *
   * **The two gitignored directories are excluded, and the exclusion is the
   * load-bearing part.** `docs/findings/` and `docs/process/` are written
   * and never committed, so a citation of one does not resolve in any
   * checkout but the worktree that wrote it — `0025` cites a findings note
   * and says so in its own text. A checker without this exclusion reports a
   * decision the repository has already recorded as a defect on every run,
   * which is how a guard stops being read. Architect was twice about to
   * raise that link as a bug and stopped both times by reading the record.
   */
  it('links to no file in the repository that is not there', () => {
    const external = /^[a-z][a-z0-9+.-]*:/i;
    const targets: { from: string; target: string; at: string }[] = [];

    for (const file of everyDocument()) {
      for (const match of readFileSync(file, 'utf8').matchAll(/\]\(([^)#][^)]*)\)/g)) {
        const target = match[1].split('#')[0].trim();
        if (target === '' || external.test(target)) continue;
        targets.push({ from: show(file), target, at: join(file, '..', target) });
      }
    }

    // The population: a pattern that stopped matching would pass by having
    // nothing to resolve.
    expect(targets.length, 'no in-repository links found in any document')
      .toBeGreaterThan(20);

    const dangling = targets
      .filter(({ at }) => !UNCOMMITTED.some(
        (prefix) => show(at).replace(/^\.\.\//, '').startsWith(prefix),
      ))
      .filter(({ at }) => !existsSync(at))
      .map(({ from, target }) => `${from} links ${target}, which is not there`);

    expect([...new Set(dangling)], 'a link to a file the repository does not hold')
      .toEqual([]);
  });

  it('names no file that does not exist', () => {
    const ELSEWHERE: Record<string, string> = {
      'lib.dom.d.ts': "TypeScript's own DOM declarations, in node_modules",
    };

    /*
      Walked rather than taken from `filesUnder`, which keeps `.ts` and
      `.tsx` and therefore knows about no shell script at all — it reported
      `report-facts.sh` and `fetch-test-audio.sh` as missing when both are
      in `tools/`. Three times while writing these two cases the thing that
      failed was my own scan rather than the documents, and each time the
      population guard or the names in the failure said so. A guard that
      only ever confirms what you expected is one you have not tested.
    */
    const basenames = new Set<string>();
    const walk = (dir: string): void => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        /*
          `.git` and `node_modules` by name, not every dotted entry: the
          first version skipped anything beginning with a dot and so could
          not see `.claude/scripts/fleet.sh` or `.github/workflows/`, both
          of which a tracked document may reasonably name.

          And `.claude/worktrees`, which is the same instability as the
          one above pointed the other way. It is empty in a worktree and
          holds every *other* worktree in the main checkout — so walking
          it would let a file existing only in somebody else's tree count
          as present here. Invisible from this side, which is how the
          first version of this reached main's gate before anyone saw it.
        */
        if (entry.name === 'node_modules' || entry.name === '.git'
          || entry.name === 'worktrees') continue;
        if (entry.isDirectory()) walk(join(dir, entry.name));
        else basenames.add(entry.name);
      }
    };
    walk(join(SRC, '..'));

    const named = new Map<string, Set<string>>();
    for (const file of everyDocument()) {
      for (const match of readFileSync(file, 'utf8')
        .matchAll(/`([A-Za-z0-9_.-]+\.(?:ts|tsx|mjs|sh|css))`/g)) {
        const where = named.get(match[1]) ?? new Set<string>();
        where.add(show(file));
        named.set(match[1], where);
      }
    }

    expect(named.size, 'no files named in the documents at all').toBeGreaterThan(10);

    const unknown = [...named]
      .filter(([name]) => !(name in ELSEWHERE) && !basenames.has(name))
      .map(([name, where]) => `${name} — named by ${[...where].sort().join(', ')}`);
    expect(unknown, 'named and nowhere in the tree').toEqual([]);
  });

  it('cites no record that was never written', () => {
    const cited = new Set<string>();
    for (const file of filesUnder(SRC)) {
      for (const match of readFileSync(file, 'utf8')
        .matchAll(/(?:ADR\s+|adr\/)(\d{4})/g)) cited.add(match[1]);
    }

    const written = new Set(
      readdirSync(join(SRC, '..', 'docs', 'adr'))
        .filter((name) => /^\d{4}-.*\.md$/.test(name))
        .map((name) => name.slice(0, 4)),
    );

    const dangling = [...cited].filter((n) => !written.has(n)).sort();
    expect(dangling, 'cited by the code and not in docs/adr/').toEqual([]);

    // The scan has to have found citations, or a codebase that stopped
    // naming its records reports a clean bill of health it has not earned.
    expect(cited.size, 'no source file cites a record at all').toBeGreaterThan(20);
  });
});

describe('the conventions the ADR index carries', () => {
  it('still tells the next author to check a claim against the code', () => {
    // Whitespace collapsed first: the sentence is hard-wrapped in the source,
    // so matching it line by line would pass or fail on where the paragraph
    // happens to break. It did, on the first run of this test.
    const index = readFileSync(join(SRC, '..', 'docs', 'adr', 'README.md'), 'utf8')
      .replace(/\s+/g, ' ');
    expect(index).toContain('against the code, not against the record that made it');
  });
});

/**
 * The claim that survived longest and cost the most: the home screen's lede
 * said exercises were "answered by playing them" while every built exercise
 * was answered by clicking a button or tapping a key. Every exercise card
 * was honest about its own answer path; only the lede — which describes all
 * six at once rather than any one screen — was not, and nothing caught it
 * because nothing checked a claim about six exercises against any single one
 * of them. Found from outside by the user role, fixed by main at 16e5cff.
 *
 * This does not snapshot the sentence. A reworded lede that still claims
 * playing as a present capability should still fail here, and the sentence
 * is free to change in every other way. What it is checked against is the
 * fact the wording has to answer to: whether any exercise actually hands a
 * response to the capture layer, rather than to a click or a keypress.
 * `audio/capture/` exists and works (ADR 0035) — this asserts it is not yet
 * wired to any exercise's grading, which is what makes the claim false today.
 * The day an exercise does wire it, this goes green on its own and the lede
 * is free to say so; it is the other direction — claiming it with nothing
 * behind the claim — that this exists to catch.
 */
describe("the home screen's claim about how exercises are answered", () => {
  const HOME = join(SRC, 'ui', 'screens', 'Home.tsx');

  /**
   * The names that mean captured audio, rather than the directory that
   * holds them.
   *
   * The first version asked whether a file imported anything from
   * `audio/capture/`, which is directory membership wearing a
   * measurement's clothes. `listen.ts` also exports `separationForOnsets`,
   * pure arithmetic over written onset times that any code may use — and
   * ADR 0036 says a rhythm exercise's tolerance derives from exactly that
   * quantity, so the natural implementation of it has `rhythm-id` import
   * the helper. Under the old condition, the day 0036 landed this test
   * would have declared the app answered by playing with nothing wired,
   * and the lede would have lost its last true sentence to a rename.
   *
   * None of these can be satisfied by a pure helper: they are a source of
   * frames, or the function that drives one.
   */
  const CAPTURE_BEARING = ['listen', 'CaptureSource', 'MicrophoneSource', 'RecordedSource', 'framesOf'];

  /**
   * Calibration measures the round trip and is not an exercise answering.
   *
   * A named exception rather than a directory filter, because an exception
   * can be read and argued with. The second version of this test scoped
   * the scan to `exercises/`, which looks tighter and is in fact blind:
   * the exercise layer deliberately never imports the platform. `AudioOut`
   * is declared *in* `exercises/types.ts` and the composition root supplies
   * something satisfying it, which ADR 0029 restated as the rule — so
   * capture arrives as an `AudioIn` beside it, injected by the screen, and
   * no file under `exercises/` imports anything from `audio/capture` on
   * the day a learner can first answer by playing.
   *
   * A scope that happens to exclude the likely site is the proxy fault
   * again. The claim is about the app, so the scan is the app.
   */
  const NOT_AN_ANSWER = ['ui/screens/Calibration.tsx'];

  /**
   * Every capture-bearing name is really exported by `audio/capture`.
   *
   * Without it the list is five strings nothing holds to the code.
   * Renaming `listen` leaves all five matching nothing, the scan reports
   * "not wired" for ever after, and the lede below becomes true by a
   * typo — a guard going blind rather than noisy, which is the failure
   * this whole describe is a worked example of. Replacing all five with
   * invented names left the describe entirely green, which is how it was
   * found.
   *
   * The import rule above argues for an allowlist over a blocklist
   * because "it is hard to tell when it has gone out of date". A list of
   * names cannot be turned into an allowlist, but it can be made to
   * prove its names exist.
   *
   * `function*` is in the pattern because `framesOf` is a generator, and
   * the first version reported it missing — the check working on its
   * first run, which is worth leaving written down.
   */
  it('names only symbols the capture layer actually exports', () => {
    const exported = new Set(
      filesUnder(join(SRC, 'audio', 'capture'))
        .filter((file) => !/\.test\.tsx?$/.test(file))
        .flatMap((file) => [...readFileSync(file, 'utf8')
          .matchAll(/export\s+(?:async\s+)?(?:function\*?|class|const|interface|type)\s+(\w+)/g)]
          .map((match) => match[1])),
    );
    const missing = CAPTURE_BEARING.filter((name) => !exported.has(name));
    expect(missing, 'capture-bearing names that no longer exist').toEqual([]);
  });

  function appIsWiredToCapture(): boolean {
    /*
      Shipped files only: capture reached from a test shows the chain can
      be driven, not that a learner's answer travels it.

      Asked as "reaches capture *and* names something capture-bearing"
      rather than by reading names out of braces. A braces-only reading
      sees nothing in `import * as capture from '.../listen'` followed by
      `capture.listen(...)` — the same wiring in another spelling, and one
      a bundler-minded refactor could arrive at without meaning anything by
      it. `importsOf` above already knows the four forms a specifier
      arrives in, so it answers the first half, and the names are looked
      for in the file's code rather than in its comments.
    */
    return filesUnder(SRC)
      .filter((file) => !/\.test\.tsx?$/.test(file))
      .filter((file) => !relative(SRC, file).split(sep).join('/').startsWith('audio/capture/'))
      .filter((file) => !NOT_AN_ANSWER.includes(relative(SRC, file).split(sep).join('/')))
      .some((file) => {
        const reachesCapture = importsOf(file)
          .some((specifier) => resolveWithin(file, specifier)?.startsWith('audio/capture'));
        if (!reachesCapture) return false;
        const code = codeOf(file).join('\n');
        return CAPTURE_BEARING.some((name) => new RegExp(`\\b${name}\\b`).test(code));
      });
  }

  /**
   * Just the rendered paragraph, not the file.
   *
   * The file also carries the comment explaining this exact test, in prose
   * that necessarily uses the words "answered", "playing" and "built" to
   * describe the bug it is guarding against — and a whole-file scan matched
   * that narration instead of the markup, passing or failing by accident of
   * how the comment was worded rather than by what the page renders. Scoped
   * to the `<p className="lede">` tag, which is also tighter than the
   * surrounding rule needs to be: a disclaimer anywhere outside this one
   * paragraph should not be able to launder a bare claim inside it.
   */
  /**
   * The README makes the same claim and nothing was watching it.
   *
   * `appIsWiredToCapture` already decides this for the home screen's lede,
   * and the lede flipped on its own the day the adapter landed. The README
   * says it too — "capture is not wired ... with nothing feeding them" — in
   * a section whose whole job is to be honest about what is missing, and it
   * went on saying it, because the mechanism was pointed at one file.
   *
   * That is the shape of the gap rather than one instance of it: the claim
   * with a test behind it stayed true while the prose claims rotted. The
   * same predicate costs nothing to point at a second place.
   *
   * Scoped to the section that lists what is missing, for the lede's
   * reason: the README discusses the microphone elsewhere — in the brief,
   * and in what the exercises are for — and a sentence there should not be
   * able to fail a claim about what is built.
   *
   * **The scoping is not enough on its own, which this found immediately.**
   * The first corrected bullet explained its own history — *this entry said
   * capture was not wired for a session after it was* — and that sentence
   * trips the predicate, because a report of a past false claim is shaped
   * exactly like the claim. The lede test hit the same thing with the
   * comment describing it. So the section stays factual and the history
   * lives here, where no scan is looking.
   */
  const README = join(SRC, '..', 'README.md');

  /**
   * A sentence saying capture is absent, with nothing in it disclaiming
   * that as partial. Sentence-scoped for the lede's reason — a qualifier
   * in one sentence must not launder a bare claim in another.
   */
  function claimsCaptureUnbuilt(text: string): boolean {
    const sentences = text.replace(/\s+/g, ' ').match(/[^.]+\./g) ?? [];
    return sentences.some((sentence) =>
      /\b(capture|microphone)\b/i.test(sentence)
      && /\b(not wired|not built|nothing feeding|is not|are not)\b/i.test(sentence)
      && !/\b(intervals?|so far|only|partly|one exercise)\b/i.test(sentence));
  }

  it('does not tell a reader capture is missing once it is wired', () => {
    const section = notBuiltSection();
    // Not idle: the section exists and still lists something.
    expect(section.length, 'the "not built" section is empty').toBeGreaterThan(200);

    if (appIsWiredToCapture()) {
      expect(claimsCaptureUnbuilt(section), 'README says capture is not wired, and it is')
        .toBe(false);
    } else {
      expect(claimsCaptureUnbuilt(section), 'capture is unwired and the README does not say so')
        .toBe(true);
    }
  });

  /**
   * The counts the README quotes are the catalogues' own.
   *
   * "from twenty-four", "from twenty types", "six kinds of practice" — each
   * is a fact about an array that anybody may add to, written in prose that
   * nothing recomputes. None has rotted yet; the microphone entry above
   * shows what happens when one does, and these are the same shape with a
   * cheaper mechanism available.
   *
   * The numbers come from the code and the claims are found by phrase, so
   * this cannot drift into a second copy of the figures. A phrase that
   * stops appearing fails rather than passing, because a claim nobody can
   * locate any more is exactly the state this is meant to catch.
   */
  const WORDS: Record<string, number> = {
    one: 1, two: 2, three: 3,
    four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
    twelve: 12, fifteen: 15, sixteen: 16, eighteen: 18, twenty: 20,
    'twenty-four': 24, 'twenty-one': 21, thirty: 30,
  };

  /**
   * The exercises a learner can actually answer by playing.
   *
   * By what the prompt *does*, not by what it is handed: every prompt takes
   * an `audioIn` prop, so a file mentioning the name proves nothing. Calling
   * `listen` or `listenUntil` is the capability the README is describing.
   */
  /**
   * The ways a prompt can ask the microphone for something to grade.
   *
   * Named rather than inferred, because the two kinds are not the same
   * claim: `listen` and `listenUntil` return a `Heard` — audio an answer is
   * graded from — and `spectrum` returns a level to draw, which a prompt
   * showing a wave uses without offering anybody a way to play an answer.
   */
  const ANSWERING = ['listen', 'listenUntil'];

  /** On `AudioIn`, but not a way to answer. */
  const NOT_ANSWERING = ['spectrum'];

  /** `AudioIn`'s members, read from the interface rather than remembered. */
  function audioInMembers(): string[] {
    const source = codeOf(join(SRC, 'exercises', 'types.ts')).join('\n');
    const body = /export interface AudioIn \{([\s\S]*?)\n\}/.exec(source);
    if (body === null) throw new Error('could not find the AudioIn interface');
    return [...body[1].matchAll(/^\s+(\w+)\??\(/gm)].map((m) => m[1]);
  }

  /**
   * Which exercises a learner can actually answer by playing.
   *
   * By what the prompt *does*, not by what it is handed: every prompt takes
   * an `audioIn` prop, so a file mentioning the name proves nothing.
   */
  function listeningExercises(): string[] {
    const calls = new RegExp(`audioIn\\.(?:${ANSWERING.join('|')})\\s*\\(`);
    const root = join(SRC, 'exercises');
    const dirs = filesUnder(root)
      .filter((file) => file.endsWith('.tsx') && !file.includes('.test.'))
      .filter((file) => calls.test(readFileSync(file, 'utf8')))
      .map((file) => relative(root, file).split(sep)[0]);
    return [...new Set(dirs)];
  }

  /**
   * And the list above is every way there is.
   *
   * **The guard's own population, which architect caught me leaving
   * unbound.** `ANSWERING` is two method names written down. Add a third
   * entry point to `AudioIn` and the count below is computed over an
   * incomplete population: the README keeps its old figure, the guard agrees
   * with it, and both are wrong in the direction that reads as more missing
   * than there is. A silent agreement between a stale list and a stale
   * sentence is worse than either alone.
   *
   * So the interface is enumerated and every member has to be classified.
   * Adding one fails here, naming it, rather than quietly widening nothing.
   */
  it('knows every way a prompt can reach the microphone', () => {
    const known = [...ANSWERING, ...NOT_ANSWERING].sort();
    expect(audioInMembers().sort(),
      'AudioIn grew a member: add it to ANSWERING if an answer can be graded from it, '
      + 'or to NOT_ANSWERING if it cannot').toEqual(known);
  });

  /**
   * Two bullets that claim an absence, bound to where the thing would be
   * offered rather than to how it would be written.
   *
   * **Architect's distinction, and it is the whole of why these are not the
   * same as the counts above.** A capability has a named home — `AudioIn`
   * exists, so its members can be enumerated and classified. An absence has
   * no home: the thing that would falsify "there is no export" has not been
   * written, so any predicate over identifiers is a guess at the shape the
   * absent thing will take, and a guess that misses passes while being
   * wrong. What does exist is the surface the thing would have to appear on,
   * and the app keeps those closed for its own reasons.
   *
   * Both are two-sided for the reason the capture guard above is: a README
   * that stops saying a thing is missing once it arrives is the easy half,
   * and a README still saying it after it arrives is the half that rotted.
   */
  const menuEntries = () => [...EXERCISE_MENU, ...REFERENCE_MENU, ...SETUP_MENU];

  it('is asking the menus, which have to have something in them', () => {
    // Every door the app offers. An empty population would make both cases
    // below report "nothing offers it" about an app that offers everything.
    expect(menuEntries().length, 'the menus came back empty').toBeGreaterThan(5);
  });

  /**
   * The README names every reference page that draws an instrument diagram.
   *
   * **A list in prose beside a list in code, with nothing tying them** —
   * which is this section's recurring failure in its other form. The
   * diagrams arrived on four pages and the sentence named three, so a
   * reader was told the chords-in-a-key page had none.
   *
   * Bindable because every step has a vocabulary somebody else fixed: the
   * route comes from `ReferenceOverlay`'s own `PAGES` map, the screen file
   * from that file's imports, and the page's name from `REFERENCE_MENU`.
   * The one thing guessed is that the README calls a page what the menu
   * calls it, and that fails loudly — a reworded sentence stops matching
   * and the case goes red rather than quietly passing.
   */
  function referenceScreens(): { route: string; file: string }[] {
    const overlay = join(SRC, 'ui', 'components', 'ReferenceOverlay.tsx');
    const source = codeOf(overlay).join('\n');
    const files = new Map([...source.matchAll(/import \{ (\w+) \} from '(\.\.\/screens\/\w+)'/g)]
      .map((m) => [m[1], join(overlay, '..', `${m[2]}.tsx`)]));
    const map = /const PAGES[^{]*\{([\s\S]*?)\n\};/.exec(source);
    if (map === null) throw new Error('could not find the PAGES map in ReferenceOverlay.tsx');

    return [...map[1].matchAll(/'?([\w-]+)'?\s*:\s*(\w+),/g)].map(([, route, component]) => {
      const file = files.get(component);
      if (file === undefined) throw new Error(`PAGES names ${component}, which nothing imports`);
      return { route, file };
    });
  }

  it('says which reference pages draw an instrument, and names them all', () => {
    const pages = referenceScreens();
    expect(pages.length, 'the reference pages came back empty').toBeGreaterThan(3);

    const draws = (file: string) => /<InstrumentDiagram/.test(codeOf(file).join('\n'));
    const nameOf = (route: string) => REFERENCE_MENU.find((entry) => entry.route === route)?.name;

    const readme = readFileSync(join(SRC, '..', 'README.md'), 'utf8').replace(/\s+/g, ' ');
    const sentence = /([^.]*\bdrawn on a piano keyboard[^.]*\.)/i.exec(readme);
    expect(sentence, 'the README no longer says anywhere that a page can draw an instrument')
      .not.toBeNull();
    const said = sentence![1].toLowerCase();

    const wrong = pages.flatMap(({ route, file }) => {
      const name = nameOf(route);
      if (name === undefined) return [];
      const named = said.includes(name.toLowerCase());
      if (draws(file) && !named) return [`${name} draws one and the README does not say so`];
      if (!draws(file) && named) return [`${name} draws none and the README says it does`];
      return [];
    });

    expect(wrong, 'the README and the pages disagree about which can draw an instrument')
      .toEqual([]);
  });

  it('calls sight reading unbuilt exactly while nothing offers it', () => {
    /*
      The home screen's cards are `EXERCISE_FAMILIES` mapped, so a sight
      reading exercise could not be added without a card appearing — which
      is what makes the menus the right surface rather than a search for an
      identifier somebody might spell either way.
    */
    const offered = menuEntries().filter((entry) => /sight/i.test(`${entry.route} ${entry.name}`));
    const section = notBuiltSection();
    const listed = /sight.read/i.test(section);

    if (offered.length > 0) {
      expect(listed, `the app offers ${offered[0].name} and the README still calls it unbuilt`)
        .toBe(false);
    } else {
      expect(listed, 'nothing offers sight reading and the README no longer says so').toBe(true);
    }
  });

  /**
   * And the same bullet from the other side: no way to hand a file over.
   *
   * **Two guesses that fail in opposite directions, which is why both.** The
   * companion case in `ui/labelling.test.tsx` reads the *labels* of rendered
   * controls, and misses an export whose button is worded unexpectedly. This
   * reads the *mechanisms*, and misses an export that prints the history on
   * screen for manual copying and downloads nothing. Each covers what the
   * other lets through, and both realistic cases are in range of one of them.
   *
   * The names here are the reason it is tighter than a label: an author
   * chooses what a button says, but nobody can invent a new way for a
   * browser to hand over a file. All three have no hits in shipped code
   * today, so this is green and narrow rather than green and vague.
   * Architect's find.
   *
   * **The clipboard is deliberately not in the list.** `DebugColours.tsx`
   * already writes CSS to it, so a bare ban would need an exception on the
   * day it was written, and scoping the ban to history would put it back
   * among the guesses. A predicate that needs an exception immediately is
   * one to leave out, not one to qualify.
   */
  it('reaches for no way to hand a file to the reader, while it says it offers none', () => {
    const HANDS_A_FILE_OVER = /\bcreateObjectURL\b|\bshowSaveFilePicker\b|\bdownload=/;
    const shipped = filesUnder(SRC)
      .filter((file) => !/\.test\.tsx?$/.test(file) && !file.includes(`${sep}testing${sep}`));
    expect(shipped.length, 'no shipped source to scan').toBeGreaterThan(50);

    const reaching = hits(shipped, HANDS_A_FILE_OVER);
    const listed = /export and import/i.test(notBuiltSection());

    if (reaching.length > 0) {
      expect(listed, `${reaching[0]} can hand a file over and the README still calls export unbuilt`)
        .toBe(false);
    } else {
      expect(listed, 'nothing can hand a file over and the README no longer says export is unbuilt')
        .toBe(true);
    }
  });

  it('calls the Android build unbuilt exactly while Capacitor is absent', () => {
    const manifest = JSON.parse(readFileSync(join(SRC, '..', 'package.json'), 'utf8')) as {
      dependencies?: Record<string, string>; devDependencies?: Record<string, string>;
    };
    const declared = Object.keys({ ...manifest.dependencies, ...manifest.devDependencies });
    // The scope rather than a package name: `@capacitor/cli` and `core` are
    // two of several, and which ones the build needs is not this file's business.
    const capacitor = declared.filter((name) => name.startsWith('@capacitor/'));
    const section = notBuiltSection();
    const listed = /capacitor is not set up/i.test(section);

    if (capacitor.length > 0) {
      expect(listed, `${capacitor.join(', ')} is installed and the README still says it is not`)
        .toBe(false);
    } else {
      expect(listed, 'no Capacitor anywhere and the README no longer says the Android build is unbuilt')
        .toBe(true);
    }
  });

  it('quotes the catalogues at the sizes they are', () => {
    const readme = readFileSync(README, 'utf8').replace(/\s+/g, ' ');
    const claims: [string, RegExp, number][] = [
      ["a chord's qualities", /quality, from ([\w-]+),/i, CHORD_TYPES.length],
      ['the scale types', /a scale, from ([\w-]+) types/i, SCALE_TYPES.length],
      ['the kinds of practice', /([\w-]+) kinds of practice/i, EXERCISE_FAMILIES.length],
      /*
        The "not built yet" bullets, which carry the same kind of figure and
        had no check pointed at them — the gap architect raised, and the one
        CLAUDE.md's safeguard convention already cites the README for by
        name. A count in prose beside a catalogue that anyone may add to is
        the same shape wherever it sits.

        Two numbers from the microphone bullet rather than one, because the
        pair is where it went wrong: it read "four of the six", mixing the
        count of exercise *types* with the count of *families*. A test has
        to name a denominator, which is most of why it is worth having.
      */
      ['the exercises with no way to play an answer',
        /The microphone, for ([\w-]+) of the/i,
        EXERCISE_TYPES.length - listeningExercises().length],
      ['the exercise types', /The microphone, for [\w-]+ of the ([\w-]+)\./i,
        EXERCISE_TYPES.length],
      ['the exercises that can aim at one item', /for the ([\w-]+) exercises that can aim/i,
        EXERCISE_TYPES.filter((type) => type.aims !== 'none').length],
    ];

    for (const [what, pattern, actual] of claims) {
      const match = pattern.exec(readme);
      expect(match, `the README no longer states ${what} where this looks for it`)
        .not.toBeNull();
      const word = match![1].toLowerCase();
      // Loudly, rather than skipping: a number this cannot read is a claim
      // going unchecked, which is the thing being guarded against.
      expect(WORDS, `the README writes ${what} as "${word}", which this cannot read`)
        .toHaveProperty(word);
      expect(WORDS[word], `the README says ${word} ${what}; there are ${actual}`)
        .toBe(actual);
    }
  });

  function ledeText(source: string): string {
    const match = source.match(/<p className="lede">([\s\S]*?)<\/p>/);
    if (!match) throw new Error('could not find the lede paragraph in Home.tsx');
    return match[1];
  }

  /**
   * A sentence mentioning both "answer" and "playing" with nothing in it
   * disclaiming that as future work. Sentence-scoped rather than
   * paragraph-scoped so a disclaimer in one sentence cannot launder a bare
   * claim sitting in another — which is close to how the original line
   * read, in a paragraph that also disclaimed Sight reading correctly.
   */
  function claimsPlayingIsCurrent(lede: string): boolean {
    const sentences = lede.replace(/\s+/g, ' ').match(/[^.]+\./g) ?? [];
    return sentences.some((sentence) =>
      /\bplaying\b/i.test(sentence)
      && /\banswer(ed|ing)?\b/i.test(sentence)
      && !/\b(being built|not built|not yet|unbuilt|planned|is coming|will be)\b/i.test(sentence));
  }

  it('does not claim playing as a current answer path while no exercise is wired to capture', () => {
    const lede = ledeText(readFileSync(HOME, 'utf8'));
    const claimsPlayingNow = claimsPlayingIsCurrent(lede);
    const wiredToCapture = appIsWiredToCapture();
    expect(
      { claimsPlayingNow, wiredToCapture },
      'home screen claims an answer path no exercise has',
    ).not.toEqual({ claimsPlayingNow: true, wiredToCapture: false });
  });

  /**
   * The other direction, which has no reader to catch it.
   *
   * A claim that something exists is contradicted the moment someone opens
   * the file and finds it absent. A claim that it is *not yet* built is
   * contradicted by nobody, because building the thing does not prompt
   * anyone to delete the sentence saying it is unbuilt. The ADR index's
   * sixth convention names that asymmetry; this is the half of it that
   * applies once the wiring lands, and the only moment anyone would
   * otherwise have had no reason to look at the lede again.
   */
  it('stops disclaiming playing once an exercise is wired to capture', () => {
    const lede = ledeText(readFileSync(HOME, 'utf8')).replace(/\s+/g, ' ');
    const disclaims = /\b(being built|not built|not yet|unbuilt|planned|is coming|will be)\b/i.test(lede);
    expect(
      { disclaims, wiredToCapture: appIsWiredToCapture() },
      'an exercise now answers by playing, so the lede may no longer call it unbuilt',
    ).not.toEqual({ disclaims: true, wiredToCapture: true });
  });

  it('still mentions playing, so the rule above is not defending a lede that dropped the word entirely', () => {
    const lede = ledeText(readFileSync(HOME, 'utf8'));
    expect(/\bplaying\b/i.test(lede)).toBe(true);
  });
});

/**
 * `docs/instrument-pack-format.md`: a sampled pack carries its own measured
 * `trim`, and nothing in the loading path substitutes the synthesised voice's.
 *
 * Written before the loading path exists, because this is the half of that
 * rule the suite can hold. The other half — whether a pack lacking a trim
 * refuses to load — needs a loader to refuse, and the figure itself cannot be
 * checked at all: loudness is the one thing this suite has no instrument for,
 * which `instruments.test.ts` says of the synthesised numbers and which is no
 * less true of a recorded one.
 *
 * What it does have an instrument for is which field a code path reads. The
 * six synthesised trims are measurements of that synthesis and say so; a
 * sampled voice's level comes from whoever made the recording and has no
 * relation to a figure tuned for an oscillator stack. Copying one across is
 * the obvious shortcut, and it would put the defect those measurements were
 * taken to remove *inside one instrument* — so a pack arriving mid-exercise
 * would change the volume as it swapped in.
 */
describe('a sampled voice does not inherit a synthesised trim', () => {
  it('reads a trim only where a voice is built', () => {
    const readers = filesUnder(SRC)
      .filter((file) => !/\.test\.tsx?$/.test(file))
      // `.trim` the property, not `.trim()` the string method, which is
      // everywhere and means nothing here.
      .filter((file) => hits([file], /\.trim\b(?!\s*\()/).length > 0);

    /*
      Two readers now, and they read two different figures. `synth.ts`
      reads the synthesised voice's trim; `sampled.ts` reads the one its
      pack measured from its own recordings. This case asked for exactly
      one reader when only one voice existed, and widening it is the
      right response to a sampled voice arriving — but widening a list is
      also how a guard quietly stops guarding, so the claim that actually
      prevents the defect is the one below, not this one.
    */
    expect(readers.map(show)).toEqual([
      // Refuses a pack whose trim was never measured, rather than
      // defaulting it to 1 — a plausible-looking value for a thing nobody
      // measured is worse than an absent one, because nothing goes looking.
      'audio/output/pack.ts',
      'audio/output/sampled.ts',
      'audio/output/synth.ts',
    ]);
  });

  /**
   * The defect itself, which a list of filenames cannot express.
   *
   * Copying the synthesised trim onto a sampled voice is the obvious
   * shortcut and `docs/instrument-pack-format.md` forbids it: those figures
   * are measurements of *that synthesis* and have no relation to whatever
   * level a recording was made at. Worse than being wrong, it would be
   * wrong between the two halves of one instrument — so a pack landing
   * mid-exercise would change the volume as it swapped in, which is the one
   * thing the trims were measured to prevent.
   *
   * Stated as an import rather than as a value, because that is what can be
   * checked: the sampled path cannot borrow a figure from a catalogue it
   * cannot see. A sampled voice reaching for `instruments.ts` has no honest
   * reason to, and this fails the moment it does.
   */
  it('builds the sampled voice without seeing the synthesised catalogue', () => {
    /*
      `importsOf`, not a regex for one spelling of the specifier.

      The first version matched `from './instruments'` literally, which a
      re-export, a `../output/` path or a dynamic import all walk past —
      and this file already has the mechanism for the question, used by
      the vexflow and upward-import rules. A correlate of the answer is
      not a substitute for the thing that answers it, which is this
      project's first convention and is cheaper here than the regex was.
    */
    const sampled = join(SRC, 'audio', 'output', 'sampled.ts');
    const specifiers = importsOf(sampled);
    expect(specifiers.filter((m) => /(^|\/)instruments$/.test(m)),
      'sampled.ts reaches the synthesised catalogue').toEqual([]);
    // Not idle: it does import its own source of a trim, by the same means.
    expect(specifiers.filter((m) => /(^|\/)pack$/.test(m)).length).toBeGreaterThan(0);
  });

  /**
   * And the guard is not idle: it is looking for something that is there.
   * A pattern that matched nothing would pass the case above by finding no
   * readers at all, which is the same empty-population failure as a sweep
   * over no seeds.
   */
  it('is looking at a file that does read it', () => {
    expect(hits([join(SRC, 'audio', 'output', 'synth.ts')], /\.trim\b(?!\s*\()/))
      .toHaveLength(1);
  });
});

/**
 * What the exercise layer may pull in behind it.
 *
 * **Deliberately not attributed to a record.** This was titled for ADR 0029,
 * which is *a prompt is a component and may use one* — a rule about which
 * direction imports point, not about the platform. It is 0001's containment
 * extended to a directory 0001 does not cover, and no record makes that
 * claim yet.
 *
 * **The exercise layer is not a pure layer and this is not ADR 0001's rule.**
 * It renders: its components legitimately call `setTimeout`, drive
 * `requestAnimationFrame` and type their refs as `HTMLDivElement`. Pointing
 * the core's `PLATFORM` regex at it fires on fifty-five lines of perfectly
 * correct code, which is how a guard gets deleted rather than obeyed.
 *
 * What it may not do is *reach* the platform. `AudioOut` and `AudioIn` are
 * declared in `exercises/types.ts` rather than imported from `audio/` for
 * exactly this reason: a prompt is handed a thing with `play` and `spectrum`
 * on it and never learns what an `AudioContext` is. That is what keeps every
 * prompt renderable under jsdom and the single output owned by one module
 * (ADR 0049).
 *
 * **The distinction that makes this checkable is `import type`.** Every import
 * the exercise layer takes from `audio/output/synth` is type-only and erased
 * at compile time — except one, briefly, which is why this exists: adding
 * `import { SPECTRUM_BANDS }` to draw the visualiser put the module that
 * constructs the `AudioContext` into a prompt's runtime graph. One word's
 * difference from the line above it, no test failed, and the review that
 * caught it was a person reading rather than anything mechanical.
 *
 * So this follows value imports out of `exercises/` and asks what they land
 * on. Reaching a platform type *through* a module is the failure; naming one
 * in a component is not.
 */
describe('the exercise layer reaches no further than the seam', () => {
  const EXERCISES = join(SRC, 'exercises');

  /**
   * The audio device, and not the DOM.
   *
   * **Narrowed after it caught something correct**, which is worth recording
   * because the wider version looked more principled. It also matched
   * `ui/notation/Score.tsx`, which reads `window.matchMedia` to redraw the
   * stave when the theme changes — and a prompt rendering a notation
   * component is the ordinary case, not a breach. A React component below
   * the exercise layer may touch the DOM; it still renders under jsdom and
   * costs nothing.
   *
   * What ADR 0029 is actually about is the device: one `AudioContext` owned
   * by `audio/output`, one capture source owned by the screen, and prompts
   * that are handed `AudioOut` and `AudioIn` rather than either. So this
   * matches the device and leaves the DOM to ADR 0001, where the rule is
   * about purity and the directories are different.
   */
  const BELOW = /\b(Offline)?AudioContext\b|\bAudioWorklet\w*\b|\bMediaStream\b|\bgetUserMedia\b/;

  const isTest = (file: string) => /\.test\.tsx?$|\/testing\//.test(file);

  /**
   * Every specifier a file loads at runtime, with the erased ones dropped.
   *
   * Over a string rather than a path, so the forms it is right and wrong
   * about can be listed in a case below instead of argued about. A walk is
   * the worst place to hide a parsing assumption: a missed edge does not
   * fail, it makes the traversal quietly shorter, and everything that was
   * behind that edge stops being checked without anything going red.
   *
   * **The statement may span lines, which the first version did not allow.**
   * It ran from `import` to `from` with `[^;\n]*?`, so a wrapped import was
   * not read as type-only — it was not seen at all. There are 69 wrapped
   * value imports under `src/` today. Re-shipping the defect this guard
   * exists for settles what that costs: written on one line it fails two of
   * these cases, written across three lines it passes all of them. The same
   * breach, the same module, and a formatter is enough to put it back.
   */
  function valueImports(source: string): string[] {
    // `;` bounds the statement, so a lazy run to the first `from` cannot
    // cross out of the import it started in.
    const statement = /(?:^|\n)\s*(?:import|export)(\s+type)?\s([^;]*?)from\s*['"]([^'"]+)['"]/g;
    // A side-effect import names no bindings and loads the whole module,
    // which is the most complete load there is rather than the least.
    const bare = /(?:^|\n)\s*import\s*['"]([^'"]+)['"]/g;
    const out = [...source.matchAll(bare)].map((m) => m[1]);
    for (const m of source.matchAll(statement)) {
      if (m[1] === undefined && !erasedPerBinding(m[2])) out.push(m[3]);
    }
    return out;
  }

  /**
   * Whether every binding in the clause carries its own `type`, loading none.
   *
   * `import { type A, type B } from '…'` is erased exactly as
   * `import type { A, B }` is; the word sits on each binding rather than on
   * the statement, so matching the statement alone reads it as a value
   * import. Raised by main against its own guard, and right: that is a false
   * positive, the direction that gets a guard deleted rather than obeyed.
   *
   * A mixed clause is a value import and has to stay one — `{ type A, B }`
   * loads the module for `B` — as does any default or namespace binding,
   * which sits outside the braces and is why a clause that is not wholly
   * braces answers no.
   */
  function erasedPerBinding(clause: string): boolean {
    const braces = /^\s*\{([^}]*)\}\s*$/.exec(clause);
    if (braces === null) return false;
    const bindings = braces[1].split(',').map((b) => b.trim()).filter((b) => b !== '');
    return bindings.length > 0 && bindings.every((b) => /^type\s/.test(b));
  }

  /** Relative specifiers that resolve to a real file this walk does not read. */
  const NOT_A_MODULE = /\.(json|css)$|\?worker/;

  /**
   * Where a relative specifier lands, or null if nothing is there.
   *
   * The specifier's own spelling is tried before any ending is added to it:
   * `main.tsx` writes `./App.tsx` with the extension on, and appending
   * another asks for `App.tsx.tsx` and finds nothing. Outside the exercise
   * walk today, so this is a hole rather than a miss — but it is the same
   * hole as the one above, where a shape nobody happens to use yet makes the
   * traversal shorter without making it fail.
   */
  function landing(file: string, specifier: string): string | null {
    const base = join(file, '..', specifier);
    const endings = ['', '.ts', '.tsx', '/index.ts', '/index.tsx'];
    const found = endings
      .map((end) => `${base}${end}`)
      .find((candidate) => {
        try { return statSync(candidate).isFile(); } catch { return false; }
      });
    return found ?? null;
  }

  /**
   * Every file reachable from `roots` by following value imports.
   *
   * Returns what it could not land as well as what it reached, because
   * giving up silently is how both holes above stayed invisible.
   */
  function reachedFrom(roots: string[]): { seen: Set<string>; lost: string[] } {
    const seen = new Set<string>();
    const lost: string[] = [];
    const queue = [...roots];
    while (queue.length > 0) {
      const file = queue.pop()!;
      for (const specifier of valueImports(readFileSync(file, 'utf8'))) {
        if (!specifier.startsWith('.')) continue;
        const landed = landing(file, specifier);
        if (landed === null) {
          const miss = unlanded(file, specifier);
          if (miss !== null) lost.push(miss);
          continue;
        }
        if (seen.has(landed)) continue;
        seen.add(landed);
        queue.push(landed);
      }
    }
    return { seen, lost };
  }

  /**
   * How a relative specifier that landed nowhere should be reported, if at all.
   *
   * Pulled out of the walk so it can be asserted rather than trusted. Left
   * inline it was unfalsifiable: `lost` is empty on today's tree, so deleting
   * the line that fills it changed no result — a guard whose population
   * cannot contain the case it is about. Over a specifier it has a
   * population, and the case below gives it one of each.
   */
  function unlanded(file: string, specifier: string): string | null {
    if (NOT_A_MODULE.test(specifier)) return null;
    return `${show(file)} -> ${specifier}`;
  }

  const roots = filesUnder(EXERCISES).filter((f) => !isTest(f));
  const { seen, lost } = reachedFrom(roots);
  const below = [...seen].filter((f) => !f.startsWith(EXERCISES));

  it('is following something, or the case below proves nothing', () => {
    /*
      The failure this guards is the whole file's: an empty scan passes every
      assertion silently. `exercises/` imports from `theory/` on nearly every
      page, so a traversal that reaches nothing below it has broken rather
      than found a clean tree.
    */
    expect(roots.length, 'no exercise sources found').toBeGreaterThan(10);
    expect(below.length, 'the import walk reached nothing below exercises/')
      .toBeGreaterThan(5);
  });

  it('follows an import however it is written', () => {
    /*
      The walk's own parser, over text rather than over the tree, because
      every hole it has had is a form it did not recognise rather than a
      judgement it got wrong — and a form is cheap to write down.

      Each line is a shape this repository writes, or the one shape an edit
      away from it. Two of them were wrong: a wrapped statement was
      invisible, and a clause whose every binding carries its own `type` was
      read as loading the module.
    */
    const followed = (source: string) => valueImports(source).length > 0;

    expect(followed(`import { A } from './x';`), 'a plain value import').toBe(true);
    expect(followed(`import A from './x';`), 'a default import').toBe(true);
    expect(followed(`import * as A from './x';`), 'a namespace import').toBe(true);
    expect(followed(`export { A } from './x';`), 'a re-export').toBe(true);
    expect(followed(`import { type A, B } from './x';`), 'a mixed clause loads for B').toBe(true);
    expect(followed(`import './x';`), 'a side-effect import loads everything').toBe(true);
    // Wrapped, which is how 69 of the value imports under src/ are written.
    expect(followed(`import {\n  A,\n} from './x';`), 'a wrapped value import').toBe(true);

    expect(followed(`import type { A } from './x';`), 'a type-only import').toBe(false);
    expect(followed(`import type {\n  A,\n} from './x';`), 'a wrapped type-only import').toBe(false);
    // Erased per binding rather than per statement.
    expect(followed(`import { type A, type B } from './x';`), 'every binding is a type').toBe(false);
  });

  it('lands every relative import it follows', () => {
    /*
      The resolver used to give up without saying so, which is what let a
      specifier shape nobody had written yet shorten the walk in silence.
      Empty today: this is the mechanism that stops it going quiet later,
      not a catch. `NOT_A_MODULE` names the real files that are not modules
      this walk reads, so a genuine miss cannot hide among them.
    */
    expect(lost, 'a relative import was followed to nothing').toEqual([]);

    /*
      And that an empty `lost` is a finding rather than a broken reporter.
      One specifier of each kind: a module that is not there, which has to be
      named, and the two real files this walk does not read, which must not
      be.
    */
    const microphone = join(SRC, 'audio', 'capture', 'microphone.ts');
    expect(unlanded(microphone, './nothing-is-here'), 'a missing module went unreported')
      .not.toBeNull();
    expect(unlanded(microphone, './capture.worklet.ts?worker&url'), 'the worklet url').toBeNull();
    expect(unlanded(join(SRC, 'audio', 'output', 'sampled.ts'), './packs.json'), 'a data file')
      .toBeNull();

    /*
      The one shape `lost` cannot speak for, because the only file writing it
      is outside this walk: a specifier carrying its own extension, where
      appending another asks for `App.tsx.tsx`. Asserted against the real
      instance rather than a fixture, so it keeps describing the repository
      — if `main.tsx` stops importing `./App.tsx` this wants a new example
      rather than deleting.
    */
    expect(landing(join(SRC, 'main.tsx'), './App.tsx'), 'a specifier spelled with its extension')
      .not.toBeNull();
  });

  it('pulls in nothing that touches the platform', () => {
    expect(hits(below, BELOW)).toEqual([]);
  });

  it('would catch the import that prompted it', () => {
    /*
      The mutant, in-place: `audio/output/synth.ts` is what a value import of
      `SPECTRUM_BANDS` used to drag in, and it is full of `AudioContext`. If
      this stops matching, the rule above has stopped being able to fail and
      the next convenience import goes in unseen.
    */
    const synth = join(SRC, 'audio', 'output', 'synth.ts');
    expect(hits([synth], BELOW).length, 'the synth no longer looks like the platform')
      .toBeGreaterThan(0);
    expect(below, 'the synth is reachable again by a value import')
      .not.toContain(synth);
  });
});

/**
 * ADR 0029 — an exercise's non-component code does not import `ui/`.
 *
 * **The record promised this guard and it was never written.** Its own
 * Decision says *"the narrow rule gets a guard, because neither version has
 * one now"* — and for a week the narrow rule held by habit alone, which is
 * the exact condition the record names as how its contradiction survived:
 * the constraint lived in prose, so breaking it looked like ordinary work.
 *
 * What it protects is that `generate`, `grade`, the settings schema and
 * `items` stay free of the UI and so stay property-testable with no DOM. A
 * prompt is a component and may use a shared one; `RhythmPrompt` does, to
 * draw the stave it moves a cursor over.
 *
 * **The component boundary is the file extension here, and that is checked
 * rather than assumed** by the case below it: every `.tsx` under
 * `exercises/` renders, and no `.ts` does. If that ever stops being true the
 * extension stops being a proxy for "is a component", and this rule needs a
 * different line rather than a wider exemption.
 */
describe('ADR 0029 — non-component exercise code imports nothing from ui/', () => {
  const EXERCISES = join(SRC, 'exercises');
  const UI = join(SRC, 'ui');
  const isTest = (file: string) => /\.test\.tsx?$/.test(file);
  const plain = filesUnder(EXERCISES).filter((f) => f.endsWith('.ts') && !isTest(f));

  /** Every `ui/` module a file imports, type-only or not — the record says
   *  "must not import", and a type is still a dependency on that layer. */
  function uiImportsOf(file: string): string[] {
    return importsOf(file).filter((specifier) => {
      if (!specifier.startsWith('.')) return false;
      return join(file, '..', specifier).startsWith(UI);
    });
  }

  it('is looking at the code the rule is about', () => {
    // Generators, graders, schemas and definitions: two dozen today. A scan
    // that found none would pass the case below by covering nothing.
    expect(plain.length, 'no non-component exercise code found').toBeGreaterThan(15);
  });

  it('finds no import of ui/ outside a component', () => {
    const offenders = plain.flatMap((file) =>
      uiImportsOf(file).map((specifier) => `${show(file)} imports ${specifier}`));
    expect(offenders).toEqual([]);
  });

  it('can see a ui/ import where one exists, or the case above is idle', () => {
    /*
      The control. `RhythmPrompt.tsx` imports `ui/notation` on purpose, and
      the same matcher has to find it — otherwise "no offenders" could mean
      the resolver never lands anything in `ui/` at all.
    */
    const rhythm = join(EXERCISES, 'rhythm-id', 'RhythmPrompt.tsx');
    expect(uiImportsOf(rhythm).length, 'the matcher cannot see a ui/ import that exists')
      .toBeGreaterThan(0);
  });

  it('keeps the file extension an honest proxy for "is a component"', () => {
    /*
      The rule above leans on `.ts` meaning "does not render". That holds
      because nothing under `exercises/` returns JSX from a `.ts` file — which
      TypeScript enforces, JSX being a syntax error there — and every `.tsx`
      either renders or tests something that does. So the check worth having
      is the other direction: no `.tsx` here is secretly plain logic that
      would escape the rule by its extension.
    */
    const tsx = filesUnder(EXERCISES).filter((f) => f.endsWith('.tsx') && !isTest(f));
    const plainInDisguise = tsx.filter((f) => !/<[A-Za-z]/.test(readFileSync(f, 'utf8')));
    expect(plainInDisguise.map(show), 'a .tsx with no JSX would escape the rule by its extension')
      .toEqual([]);
  });
});

/**
 * The page shell, which no test read until now.
 *
 * `index.html` is not under `src/` and nothing imports it, so every guard in
 * this file walked straight past it. It carries exactly one decision worth
 * holding, and it is one that is cheap to get wrong in a plausible direction.
 */
describe('the page shell', () => {
  const SHELL = readFileSync(join(SRC, '..', 'index.html'), 'utf8');

  /**
   * A reader may always zoom.
   *
   * **Written because the app has just made the declaration next door to
   * this one.** Android inflates text on its own inside blocks it judges
   * wide, which showed up as a phone rendering the same page with larger
   * controls than a desktop window of the same width; `text-size-adjust:
   * 100%` in `index.css` turns that off. The stylesheet says in as many
   * words that this is not a reason to suppress zoom as well.
   *
   * The hazard is that the two look like the same fix. `user-scalable=no`
   * and `maximum-scale=1` sit in the viewport meta, they are the first
   * result for most phrasings of "stop the phone resizing my page", and
   * they would make the reported symptom quieter while taking pinch-zoom
   * away from everyone — WCAG 1.4.4, and the people it costs most are the
   * ones who most need to enlarge a stave.
   *
   * Matched on the properties rather than on the whole content string, so
   * adding `viewport-fit=cover` or any other key does not fail this for a
   * reason that has nothing to do with zoom.
   */
  it('never takes zoom away from the reader', () => {
    const viewport = /<meta\s+name="viewport"\s+content="([^"]*)"/.exec(SHELL);
    expect(viewport, 'no viewport meta, so a phone renders this at desktop width')
      .not.toBeNull();

    const keys = new Map(viewport![1].split(',').map((part) => {
      const [k, v] = part.split('=');
      return [k.trim(), (v ?? '').trim()];
    }));

    expect(keys.get('user-scalable'), 'pinch-zoom is switched off').not.toBe('no');
    // A maximum below 2 fails WCAG 1.4.4 even where scaling is still allowed.
    const max = Number(keys.get('maximum-scale') ?? Infinity);
    expect(max, 'zoom is capped below the 2x a reader is entitled to')
      .toBeGreaterThanOrEqual(2);
  });
});

/**
 * What the service worker precaches, which is decided outside `src/`.
 *
 * `vite.config.ts` is not imported by anything under `src/`, so every walk in
 * this file passes it by — the same reason `index.html` went unread until the
 * case above. That matters more here than it did there, because the config
 * carries a rule whose entire enforcement is a list not naming something.
 */
describe('what the service worker precaches', () => {

  /**
   * The precache globs, as written.
   *
   * Read out of the source rather than by importing the config, because
   * `VitePWA(...)` returns a plugin and keeps its options to itself — there
   * is nothing on the other side to ask. So this finds the array and then
   * hands the patterns to a real matcher: the fragile half is locating the
   * literal, which fails loudly, and the half that decides anything is
   * `path.matchesGlob`, not a regex guessing at brace expansion.
   */
  function precacheGlobs(): string[] {
    const literal = /globPatterns\s*:\s*\[([^\]]*)\]/.exec(VITE_CONFIG);
    /*
      Absent is the failure, not a pass. Workbox falls back to its own
      default glob with no `globPatterns`, and that default is one of the
      three ways the comment in the config says this rule dies.
    */
    expect(literal, 'no globPatterns: workbox would fall back to its own default glob')
      .not.toBeNull();
    const patterns = [...literal![1].matchAll(/['"]([^'"]+)['"]/g)].map((m) => m[1]);
    expect(patterns.length, 'globPatterns is empty').toBeGreaterThan(0);
    return patterns;
  }

  /**
   * ADR 0046: a sampled instrument is fetched on first use, never precached.
   *
   * **The config enforces that by not naming `.pack`, and says so: "the
   * omission is the whole of the protection".** A rule held by an absence
   * cannot fail on its own — widening the glob for an unrelated reason
   * silently triples the first load for every reader, including everyone who
   * never changes instrument, and the only symptom is a slower download that
   * nobody is measuring.
   *
   * Matched against the packs actually in `public/packs/`, at the path they
   * take in `dist/`, so this asks the question of the real filenames rather
   * than of an example someone chose.
   */
  it('never precaches a sampled pack', () => {
    const packs = readdirSync(join(SRC, '..', 'public', 'packs'))
      .filter((name) => name.endsWith('.pack'));
    expect(packs.length, 'no packs to ask about, so this would pass on nothing')
      .toBeGreaterThan(0);

    const swept = precacheGlobs().flatMap((pattern) => packs
      .filter((pack) => matchesGlob(`packs/${pack}`, pattern))
      .map((pack) => `${pattern} precaches ${pack}`));

    expect(swept, 'a precache glob now sweeps the sampled packs in (ADR 0046)').toEqual([]);
  });

  /**
   * And the other side, so narrowing is caught as well as widening.
   *
   * A cached shell that cannot draw a stave is a blank exercise, so whatever
   * carries the glyphs has to be in the precache. **This case asserted that
   * a font file was, and no font file exists.** It checked the glob against
   * `assets/Bravura.woff2` and `.otf`, and its comment claimed "the real
   * font is emitted into `dist/assets` with a content hash" — written
   * confidently and never checked against a build.
   *
   * What is true: `toVexflow.ts` imports `vexflow/bravura`, and vexflow
   * ships that face as JavaScript — `build/esm/entry/vexflow-bravura.js`.
   * There is no `@font-face` in the stylesheets and no font file tracked
   * anywhere in the repository. The glyphs ride in the notation chunk, which
   * `manualChunks` splits out and `tools/check-precache.mjs` requires by
   * name. Offline works, for a different reason than three places said.
   *
   * So the claim is the chunk. The `woff`, `woff2` and `otf` entries in the
   * glob are precautionary and nothing is asserted about them: a case that
   * reds when they are trimmed would be reporting a broken offline that is
   * not broken, which is worse than no case at all.
   */
  it('still precaches the chunk the glyphs ride in', () => {
    const globs = precacheGlobs();
    const chunk = 'assets/notation-D4t2hQ1s.js';
    expect(globs.some((pattern) => matchesGlob(chunk, pattern)),
      'nothing precaches the notation chunk, so an offline stave cannot be drawn')
      .toBe(true);
  });
});

/**
 * No test mounts a React root it cannot take down again.
 *
 * **Twice now.** A root that outlives its file keeps React's scheduled work
 * alive while vitest tears the jsdom environment down underneath it, and the
 * failure that produces — `window is not defined`, from no test in
 * particular — is the worst kind this suite has had: it failed a gate once,
 * did not reproduce in six runs, and left nothing to name. The first time it
 * was one file; the second it was four, every one of them written as
 * `createRoot(host).render(...)` with the root discarded on the spot, so it
 * could not be unmounted even by a caller who wanted to.
 *
 * That spelling is the whole rule. Binding the root does not prove anyone
 * unmounts it, and a count of `unmount()` calls per file proves less than it
 * looks — one teardown satisfies it while four roots leak. What is
 * mechanical is whether the root was kept at all, and discarding it is the
 * one state from which unmounting is impossible rather than merely absent.
 * Whether a kept root is actually taken down stays a matter of reading.
 */
describe('roots a test mounts', () => {
  const testFiles = () => filesUnder(SRC).filter((file) => /\.test\.tsx?$/.test(file));

  it('are kept, so they can be unmounted', () => {
    /*
      Through `hits`, which reads `codeOf` and so asks the code rather than
      the prose. Not a precaution: the first version of this scanned raw
      source and failed on the sentence above, which quotes the spelling it
      forbids. A rule about a spelling is a rule that will be written out in
      the comment explaining it.
    */
    expect(hits(testFiles(), /createRoot\([^)]*\)\s*\.render/),
      'a root nothing can unmount').toEqual([]);
  });

  it('is asking this of the files that mount them', () => {
    /*
      The population, because the rule above is satisfied by finding no test
      files at all — and this file's other sweeps have been empty for exactly
      that reason before.
    */
    const mounting = testFiles()
      .filter((file) => readFileSync(file, 'utf8').includes('createRoot'));
    expect(mounting.length, 'no test file mounts a root, so the rule asks nothing')
      .toBeGreaterThan(10);
  });
});

/**
 * A link to a heading in the same document finds one.
 *
 * **Found by committing the defect it catches.** A replacement whose anchor
 * text ended at `## Persistence` and whose new text did not re-add it ate
 * the heading; its body became the tail of the section above, and the
 * contents list went on linking `[Persistence](#persistence)` at nothing.
 * Three weeks, the author's own re-reads, a review and a merge, and the
 * thing that would have said so in a second was a check nobody had pointed
 * at it. Architect's find and architect's argument.
 *
 * Every tracked document, not the ones anyone remembers having a contents
 * block — the same reason the README checks read the menus rather than a
 * list of card names.
 *
 * **The slug rule is GitHub's and the trap is worth naming.** Each space
 * becomes its own hyphen; whitespace is not collapsed. A heading like
 * `## G1 — the latency signal` loses the em dash to punctuation-stripping
 * and keeps two spaces, so its anchor is `#g1--the-latency-signal`. A
 * slugger that collapsed them would report all seven of
 * `roadmap-readiness.md`'s own links as broken, which is how a guard gets
 * deleted rather than obeyed.
 */
describe('a document pointing inside itself', () => {
  /** GitHub's heading anchor, including its repeat suffixes. */
  const slugOf = (heading: string) => heading
      .replace(/`([^`]*)`/g, '$1')
      .replace(/\*\*?([^*]*)\*\*?/g, '$1')
      .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
      .toLowerCase()
      .replace(/[^\w\- ]/g, '')
      .split(' ')
      .join('-');

  function anchorsOf(text: string): Set<string> {
    const found = new Set<string>();
    const seen = new Map<string, number>();
    for (const match of text.matchAll(/^#{1,6}\s+(.+?)\s*$/gm)) {
      const base = slugOf(match[1]);
      const before = seen.get(base) ?? 0;
      seen.set(base, before + 1);
      // A heading repeated in one document gets `-1`, `-2`, … after the first.
      found.add(before === 0 ? base : `${base}-${before}`);
    }
    return found;
  }

  it('is asked of every document, with headings in them', () => {
    const docs = everyDocument();
    expect(docs.length, 'no documents found to check').toBeGreaterThan(20);
    const withHeadings = docs
      .filter((file) => anchorsOf(readFileSync(file, 'utf8')).size > 0);
    expect(withHeadings.length, 'no document had a heading, so the sweep read nothing')
      .toBeGreaterThan(20);
  });

  /**
   * And the other way: a section the contents block does not list.
   *
   * The same slug read backwards, and the same kind of silence — a reader
   * scanning the contents simply never learns the section is there.
   * `ROADMAP.md` had lost two that way.
   *
   * **One exclusion, and it is structural rather than a name anybody
   * chose.** A contents block does not list itself, so its own heading is
   * never in it. Nothing else is excused: the three research notes that
   * omitted `Sources` looked like a convention and were not — the fourth,
   * written the same fortnight, lists it — so they were one author's habit
   * three times over rather than a rule, and are consistent now.
   *
   * Only `##`. A contents block lists sections, not the subheadings under
   * them, and requiring those would be inventing a convention rather than
   * holding one.
   */
  /**
   * And a link into *another* document finds the heading it names.
   *
   * **Between two checks, watched for half of what it claims.** The link
   * scan resolves the file and drops the fragment; the case above resolves
   * the fragment but only against the document holding the link. A
   * `ROADMAP.md` entry pointing at `ARCHITECTURE.md#what-a-reference-page-does`
   * was therefore verified for the file and never for the section.
   *
   * The evidence is a near-miss rather than a count, and architect's: while
   * updating that architecture section it nearly renamed the heading, and
   * stopped only on remembering the roadmap links into it. Nothing would
   * have caught it — the same shape as the `## Persistence` heading eaten
   * in October, one document further out.
   *
   * Two such links exist today, which is thin enough that the population
   * assertion carries most of the weight: at this size the realistic
   * failure is the pattern quietly matching nothing, not a heading moving.
   */
  it('finds the heading a link into another document names', () => {
    const external = /^[a-z][a-z0-9+.-]*:/i;
    const crossing: { from: string; target: string; fragment: string; at: string }[] = [];

    for (const file of everyDocument()) {
      for (const match of readFileSync(file, 'utf8').matchAll(/\]\(([^)#]+)#([^)]+)\)/g)) {
        const target = match[1].trim();
        if (target === '' || external.test(target)) continue;
        crossing.push({ from: show(file), target, fragment: match[2], at: join(file, '..', target) });
      }
    }

    expect(crossing.length, 'no link into another document found, so this checked nothing')
      .toBeGreaterThan(0);

    const dangling = crossing
      // A target that is not there at all is the link scan's to report, and
      // saying it twice in two voices helps nobody.
      .filter(({ at }) => existsSync(at) && at.endsWith('.md'))
      .filter(({ at, fragment }) => !anchorsOf(readFileSync(at, 'utf8')).has(fragment))
      .map(({ from, target, fragment }) => `${from} links ${target}#${fragment}, which is no heading in it`);

    expect([...new Set(dangling)], 'a link into a section of another document that is gone')
      .toEqual([]);
  });

  it('lists every section in its own contents block', () => {
    const missing = everyDocument().flatMap((file) => {
      const text = readFileSync(file, 'utf8');
      const linked = new Set([...text.matchAll(/\]\(#([^)]+)\)/g)].map((link) => link[1]));
      // A document with no in-page links has no contents block to be wrong.
      if (linked.size === 0) return [];

      return [...text.matchAll(/^##\s+(.+?)\s*$/gm)]
        .map((heading) => slugOf(heading[1]))
        .filter((anchor) => anchor !== 'contents' && !linked.has(anchor))
        .map((anchor) => `${show(file)} has a #${anchor} section its contents does not list`);
    });

    expect([...new Set(missing)], 'a section a reader of the contents never learns about')
      .toEqual([]);
  });

  it('finds the heading it points at', () => {
    const dangling = everyDocument().flatMap((file) => {
      const text = readFileSync(file, 'utf8');
      const anchors = anchorsOf(text);
      return [...text.matchAll(/\]\(#([^)]+)\)/g)]
        .map((link) => link[1])
        .filter((anchor) => !anchors.has(anchor))
        .map((anchor) => `${show(file)} links #${anchor}, which is no heading in it`);
    });

    expect([...new Set(dangling)], 'a contents entry pointing at a heading that is gone')
      .toEqual([]);
  });
});

/**
 * Nothing is exported that nothing else uses.
 *
 * **Held at zero because the repository just put it there.** Ten such
 * exports had accumulated — `cadenceVoices`, `strongBeats`,
 * `ACCIDENTAL_GLYPHS` and the rest — half of them deletable outright and
 * half still used inside their own file and merely exported for nobody.
 * They were cleared in one commit, which is what makes zero a figure the
 * tree supports rather than a number chosen to be strict.
 *
 * It is not covered by lint: `.oxlintrc.json` runs the react, typescript
 * and oxc plugins, none of which reports an export with no importer.
 *
 * **Values only, and the reason is that types have no such convention
 * here.** 185 types and interfaces are exported and 63 of them are named
 * in no other file — a module describing its own shape for a reader is
 * ordinary TypeScript, and a check demanding otherwise would be inventing
 * a convention and then enforcing the invention.
 *
 * **Used means used in code, with comments stripped.** This counted a
 * mention anywhere, on the reasoning that a stricter reading would red on a
 * file citing its own API. Measured rather than left as a guess — architect
 * and I differenced the two readings over 476 exports independently and got
 * the same answer — the permissive reading bought no safety at all: it
 * changed exactly one verdict, and that one was wrong. `scheduledInThePast`
 * was kept alive by a comment in `synth.test.ts` reading *"deliberately not
 * `scheduledInThePast`"*, so the prose holding it up was prose explaining
 * why nobody calls it. The helper is gone and the reading is code-only,
 * because a predicate whose looser form has no false positives to avoid
 * should say what it means.
 */
describe('what the source exports', () => {
  const declared: { file: string; name: string }[] = [];
  const sources = filesUnder(SRC).filter((file) => /\.tsx?$/.test(file));
  // `codeOf` blanks comments and keeps the lines, so a note about a symbol
  // is not mistaken for a use of it.
  const text = new Map(sources.map((file) => [file, codeOf(file).join('\n')]));

  for (const file of sources) {
    if (/\.test\.tsx?$/.test(file)) continue;
    for (const match of codeOf(file).join('\n')
      .matchAll(/^export (?:async )?function (\w+)|^export const (\w+)\s*[:=]/gm)) {
      declared.push({ file, name: match[1] ?? match[2] });
    }
  }

  it('is asked of the exports there are', () => {
    // A regex that stopped matching would pass the case below by finding
    // nothing to ask about.
    expect(declared.length, 'no value exports found anywhere in src').toBeGreaterThan(200);
  });

  it('is used somewhere other than the file that declares it', () => {
    const unused = declared
      .filter(({ file, name }) => ![...text].some(
        ([other, body]) => other !== file && new RegExp(`\\b${name}\\b`).test(body),
      ))
      .map(({ file, name }) => `${show(file)} exports ${name}, which nothing else names`);

    expect(unused, 'an export with nobody on the other end').toEqual([]);
  });
});

/**
 * An inferred duration is read as a floor and for nothing else.
 *
 * **`HeardNote.durationSeconds` is always present and never measured.**
 * Capture fills it by running from an onset to the *next* onset, so it is
 * the gap until the next attack rather than how long the note sounded —
 * there is no offset detection behind it. A value that is always there and
 * never wrong-looking is the kind a grader picks up without asking where it
 * came from, and grading on it would be grading an artefact of onset
 * spacing. Architect's trigger on ADR 0012, written down here because the
 * record cannot fire and this can.
 *
 * One honest use exists: `steadyNotes` discards anything under
 * `BRIEFEST_NOTE_SECONDS`, which asks only whether a note lasted long
 * enough to be a note. A floor is the one question an inferred duration
 * answers truthfully, because the gap to the next onset is an upper bound
 * on how long this note could have sounded.
 *
 * Capture itself is excluded: computing the value is not depending on it.
 */
describe('what reads an inferred duration', () => {
  const FIELD = 'durationSeconds';
  const capture = join(SRC, 'audio', 'capture');

  /** Shipped files outside capture that name the field at all. */
  function readers(): { file: string; line: string; at: number }[] {
    return filesUnder(SRC)
      .filter((file) => /\.tsx?$/.test(file) && !/\.test\.tsx?$/.test(file))
      .filter((file) => !file.startsWith(capture))
      .flatMap((file) => codeOf(file)
        .map((line, i) => ({ file: show(file), line: line.trim(), at: i + 1 }))
        .filter(({ line }) => line.includes(FIELD)));
  }

  it('is still a field something could read', () => {
    // The population: a renamed field would empty this sweep and leave the
    // case below passing about nothing.
    const declared = readers().filter(({ line }) => line.startsWith(`${FIELD}:`));
    expect(declared.length, `nothing declares ${FIELD} any more`).toBeGreaterThan(0);
  });

  it('is compared against a floor, or it is a declaration', () => {
    const uses = readers().filter(({ line }) => !line.startsWith(`${FIELD}:`));

    const beyondAFloor = uses
      .filter(({ line }) => !line.includes('BRIEFEST_NOTE_SECONDS'))
      .map(({ file, at, line }) => `${file}:${at} ${line}`);

    expect(beyondAFloor,
      'an inferred duration read for something other than a floor: capture fills it '
      + 'from the next onset, so this would grade onset spacing')
      .toEqual([]);
    expect(uses.length, 'the one honest use has gone, so this guards nothing')
      .toBeGreaterThan(0);
  });
});

/**
 * A revisit trigger that a command can answer, answered by one.
 *
 * ADR 0019 leaves the calibration click gap where it is partly because
 * `estimateInputLatency` has **one** caller: "two means the requirement is
 * being inherited rather than kept, and the interface should be widened
 * then". That is a condition about the code, so the record should not have
 * to wait for a reader — the convention the ADR index added on 8 November,
 * and the reason this case exists rather than a sentence.
 *
 * Counted over calls rather than mentions: the import line and the
 * declaration both name the function without inheriting anything. Comments
 * are stripped by `codeOf`, so a note *about* the function does not read as
 * a second caller — the fault that made a deleted symbol resolve to its own
 * obituary a week ago.
 */
describe('ADR 0019 — what calibration latency is measured for', () => {
  const name = 'estimateInputLatency';

  it('is called from one place, or the record wants re-reading', () => {
    const callers = filesUnder(SRC)
      .filter((file) => /\.tsx?$/.test(file) && !/\.test\.tsx?$/.test(file))
      .flatMap((file) => codeOf(file)
        .map((line, i) => ({ file: show(file), at: i + 1, line: line.trim() }))
        .filter(({ line }) => new RegExp(`\\b${name}\\s*\\(`).test(line))
        // The declaration is not a call.
        .filter(({ line }) => !line.startsWith('export function')))
      .map(({ file, at, line }) => `${file}:${at}  ${line}`);

    expect(callers.length,
      `${name} now has ${callers.length} callers; ADR 0019 says two means the `
      + 'requirement is being inherited rather than kept, and the interface should '
      + `be widened. Callers: ${callers.join(' | ')}`).toBe(1);
  });
});

/**
 * Every record carries the Status line two other mechanisms read.
 *
 * **Two things depend on this line's exact shape and neither holds it.**
 * The ADR index's sweep command greps `^- **Status:** Superseded` to find
 * which records no longer hold, and a sweeper who misses one treats a
 * superseded record as live — the mistake that convention exists to stop,
 * and the costlier direction because it fails silently. And
 * `tools/check-adr-append-only.sh` exempts that same line as the one
 * sanctioned deletion, since superseding a record replaces it in place.
 *
 * So the hook's exemption is what currently keeps the line from being
 * reworded, and architect recorded that as **luck rather than design**:
 * someone narrowing the exemption would have no way to know a command in
 * another document was resting on its generosity. This is the line held on
 * its own account, so neither mechanism depends on the other's reasons.
 *
 * The form rather than the value: `Accepted`, `Superseded by NNNN` and
 * whatever a later record needs are all fine. What may not drift is the
 * prefix the two greps anchor to.
 */
describe('the Status line every ADR carries', () => {
  // `everyDocument` rather than a directory walk: it already excludes the
  // gitignored notes, and `filesUnder` returns only TypeScript.
  const records = () => everyDocument().filter((file) => /0\d{3}-.*\.md$/.test(file));

  it('is asked of the records there are', () => {
    // The index's own sweep reports 50; a population that collapsed would
    // make the case below pass by reading almost nothing.
    expect(records().length, 'the ADR directory came back nearly empty')
      .toBeGreaterThan(20);
  });

  it('is on every record, in the form two greps anchor to', () => {
    const without = records()
      .filter((file) => !/^- \*\*Status:\*\* /m.test(readFileSync(file, 'utf8')))
      .map((file) => `${show(file)} has no "- **Status:** " line`);

    expect(without,
      'a record the index sweep cannot classify: it would read as still holding')
      .toEqual([]);
  });
});

/**
 * No file in the repository carries a merge's conflict markers.
 *
 * A README merge was resolved by committing both sides with the markers
 * still in, and it reached GitHub, where the user saw it. The README's own
 * counts guard passed regardless: it found the first copy of the sentence it
 * looks for and never saw the second. Every tracked text file, from git's
 * own list rather than a walk, so an ignored build output is not read.
 */
describe('a merge left nothing behind', () => {
  it('has no conflict markers in any tracked file', async () => {
    const { execFileSync } = await import('node:child_process');
    const root = join(SRC, '..');
    const tracked = execFileSync('git', ['ls-files', '-z'], { cwd: root, encoding: 'utf8' })
      .split('\0').filter((f) => /\.(md|ts|tsx|js|mjs|json|css|html|sh|yml|conf)$/.test(f));
    expect(tracked.length, 'git listed no files, so nothing was checked').toBeGreaterThan(100);
    const marked = tracked.filter((f) => /^(<{7} |>{7} |={7}$)/m
      .test(readFileSync(join(root, f), 'utf8')));
    expect(marked, 'a conflict was committed with its markers still in').toEqual([]);
  });
});
