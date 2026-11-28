import { describe, expect, it } from 'vitest';
import { CELLS } from './generate/cells';
import { chooseCells } from './generate/rhythm';
import { generateHarmony, planPhrases } from './generate/harmony';
import { TEMPLATES, candidateTemplates } from './generate/templates';
import { ALL_KEYS } from './theory/key';
import type { CadenceType } from './theory/roman';
import { BAR_CHOICES, STYLE_CHOICES } from './exercises/progression-id/progressions';
import type { StyleTag } from './generate/templates';
import { EXERCISE_TYPES } from './exercises/registry';
import { METER_CHOICES } from './exercises/rhythm-id/rhythms';
import { TIME_SIGNATURES, timeSignature } from './theory/meter';
import { makeRng } from './theory/rng';
import { widestSettings } from './testing/settingsSpace';

// Catalogue reachability, measured against the queries the app can make.
// At the root because it spans `generate/` and `exercises/`, and `generate/`
// may not import upwards (`architecture.test.ts`).

/** The constraint sets a caller can ask the cell selector for. */
const CONSTRAINTS = [
  { allowRests: false, allowTuplets: false, syncopationsPerBar: 0 },
  { allowRests: true, allowTuplets: false, syncopationsPerBar: 0 },
  { allowRests: true, allowTuplets: true, syncopationsPerBar: 0 },
  { allowRests: true, allowTuplets: true, syncopationsPerBar: 3, allowAdjacentTuplets: true },
];

/** ADR 0011's reachability obligation applied to the cell catalogue, through the real selector (ADR 0021). */
describe('reaching the cell catalogue', () => {
  // Measured: the reached set stops growing well below this. Too small a
  // budget fails loudly, so this is a cost decision, not a correctness one.
  const SEEDS = 60;

  /** Every cell id `chooseCells` will actually hand back under these constraints. */
  function reachedAt(sets: typeof CONSTRAINTS): Set<string> {
    const reached = new Set<string>();
    for (const ts of TIME_SIGNATURES) {
      for (const constraints of sets) {
        for (let seed = 0; seed < SEEDS; seed += 1) {
          const placements = chooseCells(makeRng(seed), {
            timeSignature: ts, bars: 1, ...constraints,
          });
          for (const placement of placements ?? []) reached.add(placement.cell.id);
        }
      }
    }
    return reached;
  }

  // Swept once at module scope so the cost stays out of per-test timeouts.
  const REACHED_ANYWHERE = reachedAt(CONSTRAINTS);

  it('holds nothing dead — every cell is reachable by some query', () => {
    expect(CELLS.filter((c) => !REACHED_ANYWHERE.has(c.id)).map((c) => c.id)).toEqual([]);
  });

  // Measured through `rhythmItems` crossed with every metre the panel offers;
  // `registry.test.ts` holds that list to what the generator produces.
  describe('as the rhythm exercise asks for it', () => {
    const rhythm = EXERCISE_TYPES.find((t) => t.id === 'rhythm-id')!;

    /** Every figure any setting of the exercise admits. */
    const ASKABLE = new Set(
      METER_CHOICES.flatMap((meter) => [0, 3].flatMap((syncopation) => [false, true].flatMap(
        (tuplets) => rhythm.items(rhythm.settings.coerce({
          ...(rhythm.settings.defaults as object), meter, syncopation, tuplets, rests: true,
        })) as string[],
      ))).map((id) => id.replace('cell:', '')),
    );

    it('asks for every cell in the library that makes a sound', () => {
      // A figure of nothing but rests is excluded: the user plays nothing
      // for it, so grading has nothing to credit.
      const sounding = CELLS.filter((c) => !c.events.every((e) => e.rest));
      const missing = sounding.filter((c) => !ASKABLE.has(c.id)).map((c) => c.id);
      expect(missing).toEqual([]);
    });

    it('excludes exactly the silent figures, and there are some', () => {
      // Guards the carve-out: without silent figures the exclusion would do nothing.
      const silent = CELLS.filter((c) => c.events.every((e) => e.rest)).map((c) => c.id);
      expect(silent.length).toBeGreaterThan(0);
      for (const id of silent) expect(ASKABLE.has(id), `${id} is silent and askable`).toBe(false);
    });

    it('narrows when the settings do, rather than always offering everything', () => {
      // Otherwise the sweep above would pass over an `items` that ignores its argument.
      const plain = rhythm.items(rhythm.settings.coerce({
        ...(rhythm.settings.defaults as object), tuplets: false, syncopation: 0, rests: false,
      }));
      const everything = rhythm.items(rhythm.settings.coerce({
        ...(rhythm.settings.defaults as object), tuplets: true, syncopation: 3, rests: true,
      }));
      expect(everything.length).toBeGreaterThan(plain.length);
    });
  });
});

/**
 * ADR 0011's obligation on the template corpus, re-measured against the
 * progression exercise (ADRs 0016, 0017).
 *
 * Measured through `generateHarmony` under the options `generateProgression`
 * builds. `allowBorrowed: false`, `allowInversions: false` and 4/4 are copied
 * from that call and would not notice if it changed.
 */
describe('reaching the template corpus', () => {
  const CADENCES: CadenceType[] = ['PAC', 'IAC', 'HC', 'DC', 'PC'];

  // Measured: the reached set settles well below this; too low fails loudly.
  const SEEDS = 150;

  function reachedWith(vary: boolean, applied: boolean, borrowed = false): Set<string> {
    const out = new Set<string>();
    // Every length crossed with every style selection the panel offers, plus none.
    const selections: Array<readonly StyleTag[]> = [[], ...STYLE_CHOICES.map((t) => [t])];
    for (const bars of BAR_CHOICES) for (const styles of selections) {
      for (const mode of ['major', 'minor'] as const) {
        const key = ALL_KEYS.find((k) => k.mode === mode && k.accidentals === 0)!;
        {
          const allowAppliedDominants = applied;
          for (const cadences of vary ? CADENCES.map((c) => ({ final: c })) : [undefined]) {
            for (let seed = 0; seed < SEEDS; seed += 1) {
              const harmony = generateHarmony(makeRng(seed), {
                key,
                timeSignature: timeSignature('4/4'),
                bars,
                styles,
                sevenths: true,
                diminished: true,
                picardy: true,
                neapolitan: true,
                allowInversions: false,
                allowBorrowed: borrowed,
                allowAppliedDominants,
                cadences,
              });
              for (const e of harmony.events) if (e.templateId) out.add(e.templateId);
            }
          }
        }
      }
    }
    return out;
  }

  // The corners of the settings that could matter, and their union.
  const PLAIN = reachedWith(false, false);
  const APPLIED_ONLY = reachedWith(false, true);
  const VARY_ONLY = reachedWith(true, false);
  const BOTH = reachedWith(true, true);
  // Borrowing is a setting, and the one that reaches the last two templates.
  const BORROWED = reachedWith(true, true, true);
  const EVERYTHING = new Set([...PLAIN, ...APPLIED_ONLY, ...VARY_ONLY, ...BOTH, ...BORROWED]);

  it('is sweeping the settings it claims to', () => {
    // Without this the stranded lists below could be empty because the sweep never ran.
    expect(TEMPLATES.length).toBeGreaterThan(30);
    expect(EVERYTHING.size).toBeGreaterThan(PLAIN.size);
    for (const id of EVERYTHING) expect(TEMPLATES.map((t) => t.id)).toContain(id);
  });

  it('leaves nothing in the corpus that no setting can reach', () => {
    // ADR 0017: the obligation is about entries no legitimate query can reach,
    // not entries some query excludes.
    const stranded = TEMPLATES.filter((t) => !EVERYTHING.has(t.id)).map((t) => t.id).sort();
    expect(stranded).toEqual([]);
  });

  it('needs borrowing for the two that borrow, and only those two', () => {
    // The converse, so the case above is not vacuous. Asked of
    // `candidateTemplates` so the claim is about the selector's own reasoning.
    const needsBorrowing = [...BORROWED].filter((id) => !BOTH.has(id)).sort();
    expect(needsBorrowing).toEqual(['blues-jazz', 'rhythm-a']);

    for (const id of needsBorrowing) {
      const t = TEMPLATES.find((x) => x.id === id)!;
      const query = {
        bars: t.bars, mode: 'major' as const, cadence: t.endsWith, allowApplied: true,
      };
      expect(
        candidateTemplates({ ...query, allowBorrowed: false }).map((c) => c.id),
        `${id} is refused for some reason other than borrowing`,
      ).not.toContain(id);
      expect(
        candidateTemplates({ ...query, allowBorrowed: true }).map((c) => c.id),
        `${id} is still refused once borrowing is allowed, so borrowing is not the cause`,
      ).toContain(id);
    }
  });

  it('is rescued by varyCadence alone, and by applied dominants on its own too', () => {
    // ADR 0016's question: which settings rescue templates, and whether any
    // needs both gates open at once.
    expect([...APPLIED_ONLY].filter((id) => !PLAIN.has(id)).sort()).toEqual(['rhythm-b']);

    expect([...VARY_ONLY].filter((id) => !PLAIN.has(id)).sort())
      .toEqual(['axis-iv', 'leading-tone-close', 'plagal']);

    // Nothing needs both gates open at once.
    expect([...BOTH].filter((id) => !VARY_ONLY.has(id) && !APPLIED_ONLY.has(id))).toEqual([]);
  });

  it('counts exactly what 0016 counted, now that the grades are not rationed', () => {
    // ADR 0016's three. `folia` and `pachelbel` only looked rescued when bar
    // counts were tied to grades; they are reachable in the plain sweep.
    const rescued = [...VARY_ONLY].filter((id) => !PLAIN.has(id)).sort();
    expect(rescued).toEqual(['axis-iv', 'leading-tone-close', 'plagal']);
    expect(rescued.map((id) => TEMPLATES.find((t) => t.id === id)!.endsWith).sort())
      .toEqual(['DC', 'IAC', 'PC']);

    for (const id of ['folia', 'pachelbel']) {
      expect(PLAIN.has(id), `${id} needs varyCadence after all`).toBe(true);
    }
  });

  it('reaches phrygian-half, which the bar-and-grade pairing used to deny', () => {
    // Kept inverted: if a control couples length to another setting again,
    // a two-bar minor half-cadence template is where it shows.
    const t = TEMPLATES.find((x) => x.id === 'phrygian-half')!;
    expect(t.bars).toBe(2);
    expect(t.endsWith).toBe('HC');
    expect(EVERYTHING.has(t.id)).toBe(true);

    expect(BAR_CHOICES).toContain(4);
    expect(t.tags.some((tag) => STYLE_CHOICES.includes(tag)), 'unreachable by style').toBe(true);
  });

  it('now plans a phrase as long as the twelve-bar templates need', () => {
    // Twelve-bar templates need a twelve-bar request; `blues-jazz` also
    // needs borrowing for its ♯iv°7.
    const lengths = new Set<number>();
    for (const bars of BAR_CHOICES) {
      for (let seed = 0; seed < 200; seed += 1) {
        for (const phrase of planPhrases(makeRng(seed), { bars }).phrases) {
          lengths.add(phrase.bars);
        }
      }
    }
    expect([...lengths].sort((a, b) => a - b)).toContain(12);

    for (const id of ['blues-12', 'blues-quick-change', 'blues-jazz']) {
      expect(TEMPLATES.find((t) => t.id === id)!.bars).toBe(12);
      expect(EVERYTHING.has(id), `${id} is still out of reach`).toBe(true);
    }
  });
});

/**
 * The askable list against a single bar count, since a user picks one and
 * it stays picked; `registry.test.ts` unions across bar counts (ADR 0011).
 * Pinned at the default bar count only, for cost.
 */
describe('what the schedule is told it can ask', () => {
  const progression = EXERCISE_TYPES.find((t) => t.id === 'progression-id')!;

  // The size of the unreachable set is budget-sensitive (some items are
  // rare, not absent), so only the never-generated ones are asserted by name.
  // That holds at any budget, so this one is chosen for speed.
  const SEEDS = 1_000;

  /** Everything the vocabulary switches allow, at the bar count users start on. */
  const settings = progression.settings.coerce({
    ...(widestSettings(progression) as object), bars: 4,
  });

  const produced = (() => {
    const listed = new Set(progression.items(settings));
    const seen = new Set<string>();
    for (let seed = 0; seed < SEEDS; seed += 1) {
      for (const item of progression.generate({ seed, settings }).items) {
        if (listed.has(item)) seen.add(item);
      }
    }
    return { listed, seen };
  })();

  it('is sweeping a list long enough for the question to mean anything', () => {
    expect(produced.listed.size).toBeGreaterThan(20);
    expect(produced.seen.size).toBeGreaterThan(20);
  });

  it('lists three numerals four-bar progressions cannot produce', () => {
      // Named, because a count would be a claim about the budget. Narrowing
      // `items` with the settings would leak how many chords are in play, so
      // the schedule must learn askable and reachable are different sets.
    for (const item of [
      'progression:major:#ivo',
      'progression:major:ii/IV',
      'progression:minor:V/VII',
    ]) {
      expect(produced.listed.has(item), `${item} is no longer even listed`).toBe(true);
      expect(produced.seen.has(item), `${item} is now reachable at four bars`).toBe(false);
    }
  });
});
