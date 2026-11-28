import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join, matchesGlob, relative, sep } from 'node:path';
import { describe, expect, it } from 'vitest';
import { CHORD_TYPES } from './theory/chord';
import { SCALE_TYPES } from './theory/scale';
import { EXERCISE_FAMILIES, EXERCISE_TYPES } from './exercises/registry';
import { EXERCISE_MENU, REFERENCE_MENU, SETUP_MENU } from './ui/menu';
import { notBuiltSection } from './testing/readme';

// ADRs 0001-0003 state conventions nothing in the language enforces, so they
// are checked here. The scan walks the filesystem, so untracked files count too.

const SRC = new URL('.', import.meta.url).pathname;

function filesUnder(dir: string): string[] {
  let entries: string[];
  try {
    entries = readdirSync(dir);
  } catch {
    // A missing directory is caught by the population test below.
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

// `audio/testing/` synthesises the signals dsp tests are judged against, so it
// is held to the core's rules too (ADR 0002).
const CORE_DIRS = ['theory', 'generate', 'audio/dsp', 'audio/testing'];

function coreFiles(): string[] {
  return CORE_DIRS.flatMap((d) => filesUnder(join(SRC, ...d.split('/'))));
}

// Written but never committed, since the repository is public. Excluded as
// citation sources as well as targets: their contents differ per checkout.
const UNCOMMITTED = ['docs/findings/', 'docs/process/'];

/** Every tracked Markdown document that can carry a citation. */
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
 * The file with comments blanked, line numbers preserved, so prose cannot trip
 * a rule and a code line that starts with `*` is still scanned.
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
  // Timers are here rather than under ADR 0002 because they are the platform's
  // clock.
  const PLATFORM = new RegExp([
    /\b(document|window|navigator|localStorage|sessionStorage|indexedDB)\s*\./,
    /\b(Offline)?AudioContext\b|\bAudioWorklet\w*\b|\bMediaStream\b|\bgetUserMedia\b/,
    /\bHTML\w*Element\b|\bfetch\s*\(/,
    /\b(setTimeout|setInterval|requestAnimationFrame)\s*\(/,
  ].map((r) => r.source).join('|'));

  it('finds the core directories it is meant to be guarding', () => {
    // `filesUnder` returns `[]` for a missing path, so every rule here would
    // pass silently if a core directory moved.
    const empty = CORE_DIRS.filter((dir) => filesUnder(join(SRC, ...dir.split('/'))).length === 0);
    expect(empty, 'core directories the scan found nothing in').toEqual([]);
  });

  it('reaches for no platform API', () => {
    expect(hits(coreFiles(), PLATFORM)).toEqual([]);
  });

  // An allowlist: reading every import and asking where it lands has nothing
  // to keep in step as directories are added.
  const MAY_IMPORT: Record<string, string[]> = {
    theory: ['theory'],
    generate: ['generate', 'theory'],
    'audio/dsp': ['audio/dsp'],
    // Borrows theory/'s seeded Rng, so there is one PRNG for a seed to reproduce through.
    'audio/testing': ['audio/testing', 'audio/dsp', 'theory'],
  };

  // A dsp test may import the shared synthesised signals; nothing that ships
  // may. `audio/testing/` is held to every other rule here.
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
  // Test files are in scope: a determinism suite that seeds itself randomly
  // fails intermittently. Minting a seed is an app-layer event (ADR 0005).
  it('lets no entropy into the core at all', () => {
    expect(hits(coreFiles(), /Math\.random|crypto\.getRandomValues/)).toEqual([]);
  });

  it('reads no clock', () => {
    expect(hits(coreFiles(), /Date\.now|new Date\(|performance\.now/)).toEqual([]);
  });

  it('never spreads a Set or Map straight into a choice', () => {
    // Insertion order is not a musical rule. A spread is allowed only when
    // sorted on the same line or the next.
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
    // Exactly one: allowing zero would let an unmatched spelling of the import
    // pass as silence.
    expect(importers).toEqual([ALLOWED]);
  });

  // Every pitch reaching a VexFlow key goes through simplifySpelling first:
  // VexFlow accepts at most a double accidental, and the key list reaches past it.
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
    // Counted, so renaming the helper cannot leave this reporting nothing.
    expect(calls, 'no call to vexKey under exercises/ at all').toBeGreaterThan(0);
  });
});

describe('what an attempt is told it was asked against', () => {
  // `attemptFrom`'s askable set must come from the frozen `Round`, never from
  // live settings: ADR 0039 keys a line on that set, so recomputing it files
  // the attempt under the wrong line. No behavioural test can observe this.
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
    // Counted, so a rename cannot leave this scanning for nothing.
    expect(calls, 'nothing calls attemptFrom in a shipped file').toBeGreaterThan(0);
  });
});

describe('one audio graph', () => {
  // A second Synth is a second AudioContext whose scheduled notes `stopSound`
  // cannot reach.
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

  // `npx <name>` downloads and runs whatever the registry publishes under a name
  // nothing local provides; `--no-install` makes it refuse instead.
  it('never lets npx reach the registry for a missing binary', () => {
    const offenders = Object.entries(pkg.scripts)
      .flatMap(([name, body]) =>
        [...body.matchAll(/npx\s+(?:(-{1,2}\S+)\s+)*/g)]
          .filter((m) => !/--no-install|--no\b/.test(m[0]))
          .map(() => `${name}: ${body}`));
    expect(offenders).toEqual([]);
  });

  // CLAUDE.md says the app ships as an installable PWA; that is only true while
  // the declared plugin is actually wired in `vite.config.ts`.
  it('wires the PWA plugin it declares, so the installable half is real', () => {
    expect(pkg.devDependencies['vite-plugin-pwa'], 'the plugin is not declared at all')
      .toBeDefined();
    // Comments stripped first: the config's own prose mentions the plugin.
    const code = VITE_CONFIG.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
    expect(code, 'the plugin is declared but never imported').toContain('vite-plugin-pwa');
    expect(code, 'the plugin is imported but never applied').toMatch(/VitePWA\s*\(/);
  });

  /** Still outstanding, and still accurate: neither package is installed. */
  it.todo('installs @capacitor/cli and core so the android scripts can run');
});

// Also checks that `docs/adr/README.md` keeps its one prose convention, matched
// on a distinctive clause. Rewording the convention means updating it here.
describe('the records the code cites', () => {
  // Every ADR a source file cites exists: a dangling "see ADR NNNN" reads as a
  // decision nobody made. Matched on numbers, since citations are prose.
  //
  // No document points at a file that is not there. The gitignored directories
  // are excluded (see `CLAUDE.md`). This cannot catch a citation that names a
  // real thing in the wrong place.
  it('points at no file that is not there', () => {
    const documents = everyDocument();

    // The population is what git has, not what this checkout holds.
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

    // The population: a regex that stopped matching would pass vacuously.
    expect(cited.size, 'no source paths cited in any document').toBeGreaterThan(20);

    const dangling = [...cited]
      .filter(([path]) => !existsSync(join(SRC, '..', path)))
      .map(([path, where]) => `${path} — cited by ${[...where].sort().join(', ')}`);
    expect(dangling, 'cited and not there').toEqual([]);
  });

  // Bare filenames are matched on basename only, a weaker claim than the paths
  // above. `lib.dom.d.ts` is excused as a dependency's file.
  //
  // Markdown link targets are a different, mostly relative syntax, so they are
  // checked separately. The gitignored directories are excluded, since their
  // files resolve only in the worktree that wrote them.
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

    // The population: a pattern that stopped matching would pass vacuously.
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

    // Walked here, since `filesUnder` keeps only `.ts` and `.tsx` and would
    // report every shell script as missing.
    const basenames = new Set<string>();
    const walk = (dir: string): void => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        // Dotted directories such as `.claude/scripts` and `.github` are walked.
        // `worktrees` is skipped: in the main checkout it holds other trees'
        // files, which must not count as present here.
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

    // The scan must have found citations, or it would pass vacuously.
    expect(cited.size, 'no source file cites a record at all').toBeGreaterThan(20);
  });
});

describe('the conventions the ADR index carries', () => {
  it('still tells the next author to check a claim against the code', () => {
    // Whitespace collapsed first, since the sentence is hard-wrapped.
    const index = readFileSync(join(SRC, '..', 'docs', 'adr', 'README.md'), 'utf8')
      .replace(/\s+/g, ' ');
    expect(index).toContain('against the code, not against the record that made it');
  });
});

// The home screen's lede and the README must not claim exercises are answered
// by playing unless an exercise actually hands a response to the capture layer.
// Checked against that fact, not against the wording.
describe("the home screen's claim about how exercises are answered", () => {
  const HOME = join(SRC, 'ui', 'screens', 'Home.tsx');

  // The names that mean captured audio, rather than the directory: `listen.ts`
  // also exports pure helpers any code may use (see ADR 0036).
  const CAPTURE_BEARING = ['listen', 'CaptureSource', 'MicrophoneSource', 'RecordedSource', 'framesOf'];

  // Calibration measures the round trip and is not an exercise answering. The
  // scan covers the whole app, since capture reaches exercises by injection
  // (ADR 0029) and no file under `exercises/` imports it.
  const NOT_AN_ANSWER = ['ui/screens/Calibration.tsx'];

  // Every capture-bearing name must really be exported by `audio/capture`, or a
  // rename would leave the scan matching nothing and reporting "not wired".
  // `function*` is in the pattern because `framesOf` is a generator.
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
    // Shipped files only. Asked as "imports capture and names something
    // capture-bearing", so a namespace import such as `capture.listen(...)`
    // still counts.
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

  // The README's "not built" section is held to the same predicate as the
  // lede. Scoped to that section, and kept free of history, since a report of
  // a past false claim is shaped exactly like the claim.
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
    // The section must exist and still list something.
    expect(section.length, 'the "not built" section is empty').toBeGreaterThan(200);

    if (appIsWiredToCapture()) {
      expect(claimsCaptureUnbuilt(section), 'README says capture is not wired, and it is')
        .toBe(false);
    } else {
      expect(claimsCaptureUnbuilt(section), 'capture is unwired and the README does not say so')
        .toBe(true);
    }
  });

  // The counts the README quotes come from the catalogues, and claims are
  // found by phrase, so a phrase that stops appearing fails rather than passes.
  const WORDS: Record<string, number> = {
    one: 1, two: 2, three: 3,
    four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
    twelve: 12, fifteen: 15, sixteen: 16, eighteen: 18, twenty: 20,
    'twenty-four': 24, 'twenty-one': 21, thirty: 30,
  };

  // `listen` and `listenUntil` return audio an answer is graded from;
  // `spectrum` returns a level to draw and is not a way to answer.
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

  /** Exercises whose prompt actually calls an answering method, not merely receives `audioIn`. */
  function listeningExercises(): string[] {
    const calls = new RegExp(`audioIn\\.(?:${ANSWERING.join('|')})\\s*\\(`);
    const root = join(SRC, 'exercises');
    const dirs = filesUnder(root)
      .filter((file) => file.endsWith('.tsx') && !file.includes('.test.'))
      .filter((file) => calls.test(readFileSync(file, 'utf8')))
      .map((file) => relative(root, file).split(sep)[0]);
    return [...new Set(dirs)];
  }

  // Every `AudioIn` member must be classified, so a new entry point cannot leave
  // the README's count and this guard agreeing on a stale figure.
  it('knows every way a prompt can reach the microphone', () => {
    const known = [...ANSWERING, ...NOT_ANSWERING].sort();
    expect(audioInMembers().sort(),
      'AudioIn grew a member: add it to ANSWERING if an answer can be graded from it, '
      + 'or to NOT_ANSWERING if it cannot').toEqual(known);
  });

  // Claims of absence are bound to the surface where the thing would be offered
  // (the menus), since an absent thing has no identifier to scan for. Both
  // directions are checked.
  const menuEntries = () => [...EXERCISE_MENU, ...REFERENCE_MENU, ...SETUP_MENU];

  it('is asking the menus, which have to have something in them', () => {
    // An empty population would make the cases below pass vacuously.
    expect(menuEntries().length, 'the menus came back empty').toBeGreaterThan(5);
  });

  // The README names every reference page that draws an instrument diagram. The
  // routes, screen files and page names all come from the code; only the
  // README's wording is matched, and a reworded sentence fails loudly.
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
    // The home cards are `EXERCISE_FAMILIES` mapped, so a sight reading exercise
    // cannot be added without appearing in the menus.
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

  // The browser mechanisms for handing over a file, which no author can rename.
  // `ui/labelling.test.tsx` covers the same claim through control labels. The
  // clipboard is left out because `DebugColours.tsx` already uses it.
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
    // The scope rather than a package name, since the build needs several.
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
      // The "not built" bullets carry counts too. The microphone bullet needs
      // both numbers, since types and families are different denominators.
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
      // Fail loudly on a number this cannot read, rather than skipping it.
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

  // A sentence claiming answers by playing, with no disclaimer in it.
  // Sentence-scoped so a disclaimer elsewhere cannot launder the claim.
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

  // The other direction: nothing prompts anyone to delete a "not yet built"
  // sentence once the thing is built.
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

// `docs/instrument-pack-format.md`: a sampled pack carries its own measured
// `trim`, and nothing substitutes the synthesised voice's figure, which would
// change the volume mid-exercise as a pack swapped in.
describe('a sampled voice does not inherit a synthesised trim', () => {
  it('reads a trim only where a voice is built', () => {
    const readers = filesUnder(SRC)
      .filter((file) => !/\.test\.tsx?$/.test(file))
      // `.trim` the property, not `.trim()` the string method.
      .filter((file) => hits([file], /\.trim\b(?!\s*\()/).length > 0);

    // Each reader reads its own figure. Widening this list is not what guards
    // the defect; the import rule below is.
    expect(readers.map(show)).toEqual([
      // Refuses a pack whose trim was never measured rather than defaulting it.
      'audio/output/pack.ts',
      'audio/output/sampled.ts',
      'audio/output/synth.ts',
    ]);
  });

  // The defect itself, stated as an import: the sampled path cannot borrow a
  // figure from a catalogue it cannot see.
  it('builds the sampled voice without seeing the synthesised catalogue', () => {
    // `importsOf` catches re-exports, other paths and dynamic imports alike.
    const sampled = join(SRC, 'audio', 'output', 'sampled.ts');
    const specifiers = importsOf(sampled);
    expect(specifiers.filter((m) => /(^|\/)instruments$/.test(m)),
      'sampled.ts reaches the synthesised catalogue').toEqual([]);
    // It does import its own source of a trim, by the same means.
    expect(specifiers.filter((m) => /(^|\/)pack$/.test(m)).length).toBeGreaterThan(0);
  });

  // The pattern must match a real reader, or the cases above pass vacuously.
  it('is looking at a file that does read it', () => {
    expect(hits([join(SRC, 'audio', 'output', 'synth.ts')], /\.trim\b(?!\s*\()/))
      .toHaveLength(1);
  });
});

// The exercise layer renders, so it may use the DOM, but it must not reach the
// audio device: prompts are handed `AudioOut` and `AudioIn` (ADR 0049). Value
// imports are followed out of `exercises/`; `import type` is erased and ignored.
// Not attributed to a record: it extends ADR 0001's containment.
describe('the exercise layer reaches no further than the seam', () => {
  const EXERCISES = join(SRC, 'exercises');

  // The audio device, not the DOM: a component below the exercise layer, such
  // as `ui/notation/Score.tsx`, may touch the DOM and still render under jsdom.
  const BELOW = /\b(Offline)?AudioContext\b|\bAudioWorklet\w*\b|\bMediaStream\b|\bgetUserMedia\b/;

  const isTest = (file: string) => /\.test\.tsx?$|\/testing\//.test(file);

  /**
   * Every specifier a file loads at runtime, with the erased ones dropped.
   * A statement may span lines; a missed form would silently shorten the walk.
   */
  function valueImports(source: string): string[] {
    // `;` bounds the statement, so the lazy match cannot cross into the next one.
    const statement = /(?:^|\n)\s*(?:import|export)(\s+type)?\s([^;]*?)from\s*['"]([^'"]+)['"]/g;
    // A side-effect import loads the whole module.
    const bare = /(?:^|\n)\s*import\s*['"]([^'"]+)['"]/g;
    const out = [...source.matchAll(bare)].map((m) => m[1]);
    for (const m of source.matchAll(statement)) {
      if (m[1] === undefined && !erasedPerBinding(m[2])) out.push(m[3]);
    }
    return out;
  }

  /**
   * Whether every binding in the clause carries its own `type`, loading none.
   * A mixed clause, or any default or namespace binding, still loads the module.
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
   * Where a relative specifier lands, or null. The spelling is tried as written
   * first, since `main.tsx` imports `./App.tsx` with its extension.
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

  /** Every file reachable from `roots` by value imports, plus what could not be landed. */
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

  /** How an unlanded relative specifier is reported, if at all; separate so it can be tested. */
  function unlanded(file: string, specifier: string): string | null {
    if (NOT_A_MODULE.test(specifier)) return null;
    return `${show(file)} -> ${specifier}`;
  }

  const roots = filesUnder(EXERCISES).filter((f) => !isTest(f));
  const { seen, lost } = reachedFrom(roots);
  const below = [...seen].filter((f) => !f.startsWith(EXERCISES));

  it('is following something, or the case below proves nothing', () => {
    // `exercises/` imports `theory/` almost everywhere, so reaching nothing
    // below it means the walk broke.
    expect(roots.length, 'no exercise sources found').toBeGreaterThan(10);
    expect(below.length, 'the import walk reached nothing below exercises/')
      .toBeGreaterThan(5);
  });

  it('follows an import however it is written', () => {
    // The parser over text: every hole it has had was a form it did not
    // recognise, and forms are cheap to list.
    const followed = (source: string) => valueImports(source).length > 0;

    expect(followed(`import { A } from './x';`), 'a plain value import').toBe(true);
    expect(followed(`import A from './x';`), 'a default import').toBe(true);
    expect(followed(`import * as A from './x';`), 'a namespace import').toBe(true);
    expect(followed(`export { A } from './x';`), 'a re-export').toBe(true);
    expect(followed(`import { type A, B } from './x';`), 'a mixed clause loads for B').toBe(true);
    expect(followed(`import './x';`), 'a side-effect import loads everything').toBe(true);
    // Wrapped, as many of the value imports under src/ are written.
    expect(followed(`import {\n  A,\n} from './x';`), 'a wrapped value import').toBe(true);

    expect(followed(`import type { A } from './x';`), 'a type-only import').toBe(false);
    expect(followed(`import type {\n  A,\n} from './x';`), 'a wrapped type-only import').toBe(false);
    // Erased per binding rather than per statement.
    expect(followed(`import { type A, type B } from './x';`), 'every binding is a type').toBe(false);
  });

  it('lands every relative import it follows', () => {
    // `NOT_A_MODULE` names real files that are not modules, so a genuine miss
    // cannot hide among them.
    expect(lost, 'a relative import was followed to nothing').toEqual([]);

    // And the reporter itself works: a missing module is named, non-modules are not.
    const microphone = join(SRC, 'audio', 'capture', 'microphone.ts');
    expect(unlanded(microphone, './nothing-is-here'), 'a missing module went unreported')
      .not.toBeNull();
    expect(unlanded(microphone, './capture.worklet.ts?worker&url'), 'the worklet url').toBeNull();
    expect(unlanded(join(SRC, 'audio', 'output', 'sampled.ts'), './packs.json'), 'a data file')
      .toBeNull();

    // A specifier carrying its own extension, asserted against the real
    // instance in `main.tsx`; replace the example if that import changes.
    expect(landing(join(SRC, 'main.tsx'), './App.tsx'), 'a specifier spelled with its extension')
      .not.toBeNull();
  });

  it('pulls in nothing that touches the platform', () => {
    expect(hits(below, BELOW)).toEqual([]);
  });

  it('would catch the import that prompted it', () => {
    // `synth.ts` is full of `AudioContext`. If this stops matching, the rule
    // above can no longer fail.
    const synth = join(SRC, 'audio', 'output', 'synth.ts');
    expect(hits([synth], BELOW).length, 'the synth no longer looks like the platform')
      .toBeGreaterThan(0);
    expect(below, 'the synth is reachable again by a value import')
      .not.toContain(synth);
  });
});

// ADR 0029: `generate`, `grade`, the settings schema and `items` stay free of
// the UI, so they stay property-testable with no DOM. A prompt is a component
// and may use a shared one. The file extension marks the component boundary,
// which a case below checks.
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
    // A scan that found none would pass the case below vacuously.
    expect(plain.length, 'no non-component exercise code found').toBeGreaterThan(15);
  });

  it('finds no import of ui/ outside a component', () => {
    const offenders = plain.flatMap((file) =>
      uiImportsOf(file).map((specifier) => `${show(file)} imports ${specifier}`));
    expect(offenders).toEqual([]);
  });

  it('can see a ui/ import where one exists, or the case above is idle', () => {
    // The control: `RhythmPrompt.tsx` imports `ui/notation` on purpose, so the
    // matcher must find it.
    const rhythm = join(EXERCISES, 'rhythm-id', 'RhythmPrompt.tsx');
    expect(uiImportsOf(rhythm).length, 'the matcher cannot see a ui/ import that exists')
      .toBeGreaterThan(0);
  });

  it('keeps the file extension an honest proxy for "is a component"', () => {
    // TypeScript already forbids JSX in a `.ts`, so the direction worth
    // checking is a `.tsx` that is secretly plain logic.
    const tsx = filesUnder(EXERCISES).filter((f) => f.endsWith('.tsx') && !isTest(f));
    const plainInDisguise = tsx.filter((f) => !/<[A-Za-z]/.test(readFileSync(f, 'utf8')));
    expect(plainInDisguise.map(show), 'a .tsx with no JSX would escape the rule by its extension')
      .toEqual([]);
  });
});

// `index.html` is outside `src/` and nothing imports it, so it is read directly.
describe('the page shell', () => {
  const SHELL = readFileSync(join(SRC, '..', 'index.html'), 'utf8');

  // A reader may always zoom (WCAG 1.4.4). `text-size-adjust` in `index.css`
  // fixes Android's text inflation; `user-scalable=no` looks like the same fix
  // and is not. Matched per property, so other viewport keys do not matter.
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

// `vite.config.ts` is imported by nothing under `src/`, so it is read directly.
describe('what the service worker precaches', () => {

  /**
   * The precache globs, read from the config's source since `VitePWA(...)` keeps
   * its options to itself. Matching uses `path.matchesGlob`, not a regex.
   */
  function precacheGlobs(): string[] {
    const literal = /globPatterns\s*:\s*\[([^\]]*)\]/.exec(VITE_CONFIG);
    // Absent fails: workbox would fall back to its own default glob.
    expect(literal, 'no globPatterns: workbox would fall back to its own default glob')
      .not.toBeNull();
    const patterns = [...literal![1].matchAll(/['"]([^'"]+)['"]/g)].map((m) => m[1]);
    expect(patterns.length, 'globPatterns is empty').toBeGreaterThan(0);
    return patterns;
  }

  // ADR 0046: a sampled instrument is fetched on first use, never precached.
  // The config holds this only by not naming `.pack`, so it is checked against
  // the real packs in `public/packs/`.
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

  // The glyphs ship as JavaScript in the notation chunk (`vexflow/bravura`), not
  // as a font file, so the chunk is what must be precached. The font entries in
  // the glob are precautionary and deliberately not asserted.
  it('still precaches the chunk the glyphs ride in', () => {
    const globs = precacheGlobs();
    const chunk = 'assets/notation-D4t2hQ1s.js';
    expect(globs.some((pattern) => matchesGlob(chunk, pattern)),
      'nothing precaches the notation chunk, so an offline stave cannot be drawn')
      .toBe(true);
  });
});

// No test may discard a React root with `createRoot(host).render(...)`: an
// unmountable root outlives jsdom's teardown and fails intermittently. Whether
// a kept root is actually unmounted is left to review.
describe('roots a test mounts', () => {
  const testFiles = () => filesUnder(SRC).filter((file) => /\.test\.tsx?$/.test(file));

  it('are kept, so they can be unmounted', () => {
    // Through `hits`, which reads code only, since the comment above quotes the
    // forbidden spelling.
    expect(hits(testFiles(), /createRoot\([^)]*\)\s*\.render/),
      'a root nothing can unmount').toEqual([]);
  });

  it('is asking this of the files that mount them', () => {
    // The population: the rule above passes vacuously with no test files.
    const mounting = testFiles()
      .filter((file) => readFileSync(file, 'utf8').includes('createRoot'));
    expect(mounting.length, 'no test file mounts a root, so the rule asks nothing')
      .toBeGreaterThan(10);
  });
});

// A link to a heading in the same document must find one, across every tracked
// document. Slugs follow GitHub's rule: each space becomes its own hyphen and
// whitespace is not collapsed, so `## G1 — x` becomes `#g1--x`.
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

  // A `##` section the contents block does not list. Only the contents block's
  // own heading is excused.
  //
  // A link into another document must find the heading it names; the link scan
  // above checks only the file. Few such links exist, so the population
  // assertion carries most of the weight.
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
      // A missing target is the link scan's to report.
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

// Nothing is exported that nothing else uses; no lint plugin here reports it.
// Values only, since exporting a module's own types is ordinary TypeScript.
// Use means use in code: comments are stripped.
describe('what the source exports', () => {
  const declared: { file: string; name: string }[] = [];
  const sources = filesUnder(SRC).filter((file) => /\.tsx?$/.test(file));
  // `codeOf` blanks comments, so a note about a symbol is not a use of it.
  const text = new Map(sources.map((file) => [file, codeOf(file).join('\n')]));

  for (const file of sources) {
    if (/\.test\.tsx?$/.test(file)) continue;
    for (const match of codeOf(file).join('\n')
      .matchAll(/^export (?:async )?function (\w+)|^export const (\w+)\s*[:=]/gm)) {
      declared.push({ file, name: match[1] ?? match[2] });
    }
  }

  it('is asked of the exports there are', () => {
    // A regex that stopped matching would pass the case below vacuously.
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

// `HeardNote.durationSeconds` is inferred from the gap to the next onset, not
// measured, so it may only be read as a floor (`BRIEFEST_NOTE_SECONDS`), the one
// question it answers truthfully. See ADR 0012. Capture itself is excluded.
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
    // The population: a renamed field would empty this sweep.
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

// ADR 0019's revisit trigger is that `estimateInputLatency` gains a second
// caller. Counted over calls in code, not mentions.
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

// Every ADR carries a `- **Status:** ` line: the ADR index's sweep greps for it
// and `tools/check-adr-append-only.sh` exempts it. Held here so neither relies
// on the other. The value may vary; the prefix may not.
describe('the Status line every ADR carries', () => {
  // `everyDocument` already excludes the gitignored notes.
  const records = () => everyDocument().filter((file) => /0\d{3}-.*\.md$/.test(file));

  it('is asked of the records there are', () => {
    // A collapsed population would make the case below pass vacuously.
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

// No tracked text file carries merge conflict markers. Read from git's own
// list, so ignored build output is skipped.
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
