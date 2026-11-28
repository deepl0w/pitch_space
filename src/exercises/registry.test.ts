import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { applyValue, optionIds, valuesOf, widestSettings, type AnyField } from '../testing/settingsSpace';
import { EXERCISE_FAMILIES, EXERCISE_TYPES, exerciseTypeOr, findExerciseType } from './registry';
import { RHYTHM_EXERCISE_ID as RHYTHM_ID } from './rhythm-id/rhythms';
import { itemLabel } from './itemLabel';
import { SCALE_TYPES } from '../theory/scale';
import { CHORD_TYPES } from '../theory/chord';
import type { AnyExerciseDefinition, ItemId } from './types';

/**
 * The contract every registered exercise type must meet: everything the
 * screen, settings panel and attempt log assume without checking.
 */

/** Seeds from both ends of what `makeRng` accepts, plus an ordinary one. */
const SEEDS = [0, 1, 7919, 0xffffffff];

/** The shape docs/ROADMAP.md gives: colon-joined, lower-case kind first. */
const ITEM_ID = /^[a-z]+(:[A-Za-z0-9_#+-]+)+$/;

const RUBBISH: unknown[] = [
  undefined, null, 0, '', 'nonsense', [], {}, { nothing: 'recognisable' },
];

function each(run: (definition: AnyExerciseDefinition) => void) {
  for (const definition of EXERCISE_TYPES) run(definition);
}

describe('the exercise registry', () => {
  it('has something in it', () => {
    // Otherwise every assertion below passes vacuously.
    expect(EXERCISE_TYPES.length).toBeGreaterThan(0);
  });

  it('gives every type a distinct id', () => {
    const ids = EXERCISE_TYPES.map((t) => t.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('keeps those ids in the form that is safe to store', () => {
    // An id names a settings slot and is stored on every attempt.
    each((d) => expect(d.id).toMatch(/^[a-z][a-z0-9-]*$/));
  });

  it('says what it is, for the screen that has to offer it', () => {
    each((d) => {
      expect(d.name.length).toBeGreaterThan(0);
      expect(d.description.length).toBeGreaterThan(0);
    });
  });

  it('finds a type by id, and does not invent one', () => {
    each((d) => expect(findExerciseType(d.id)).toBe(d));
    expect(findExerciseType('no-such-exercise')).toBeUndefined();
  });

  it('falls back rather than leaving the screen with nothing', () => {
    // A stored preference can name an exercise a later release removed.
    expect(exerciseTypeOr(null)).toBe(EXERCISE_TYPES[0]);
    expect(exerciseTypeOr('withdrawn-in-a-later-release')).toBe(EXERCISE_TYPES[0]);
    each((d) => expect(exerciseTypeOr(d.id)).toBe(d));
  });
});

describe('every exercise type’s settings', () => {
  it('coerces anything at all into something usable', () => {
    each((d) => {
      for (const stored of RUBBISH) expect(() => d.settings.coerce(stored)).not.toThrow();
    });
  });

  it('coerces an absent document to its own defaults', () => {
    each((d) => expect(d.settings.coerce(undefined)).toEqual(d.settings.defaults));
  });

  it('coerces its own defaults unchanged', () => {
    // Otherwise the first write after a first run rewrites the document.
    each((d) => expect(d.settings.coerce(d.settings.defaults)).toEqual(d.settings.defaults));
  });

  it('is idempotent, so a round trip through storage changes nothing', () => {
    each((d) => {
      for (const stored of RUBBISH) {
        const once = d.settings.coerce(stored);
        expect(d.settings.coerce(JSON.parse(JSON.stringify(once)))).toEqual(once);
      }
    });
  });

  // A document from another release, with unknown keys or missing ones.
  describe('a stored document from another release', () => {
    /** Every field moved off its default, so there is something to lose. */
    const configured = (d: AnyExerciseDefinition) =>
      widestSettings(d) as Record<string, unknown>;

    it('is worth asking, because coerce does not simply return what it was given', () => {
      // The control: if coerce were the identity, every case below would pass.
      each((d) => {
        // A value no field could legitimately hold.
        const wrecked = Object.fromEntries(
          Object.keys(configured(d)).map((key) => [key, 'not-a-value']),
        );
        expect(d.settings.coerce(wrecked), `${d.id} returned its input`).not.toEqual(wrecked);
      });
    });

    it('keeps every setting the user chose, whatever else is in the file', () => {
      each((d) => {
        const chosen = configured(d);
        const back = d.settings.coerce({
          ...chosen,
          // Withdrawn (ADR 0027's grade), renamed, and future keys.
          grade: 7,
          presentationMode: 'listen',
          somethingLater: { nested: true },
        }) as Record<string, unknown>;
        for (const key of Object.keys(chosen)) {
          expect(back[key], `${d.id}.${key} did not survive the unknown keys`)
            .toEqual(chosen[key]);
        }
      });
    });

    it('keeps the one field a document written before the others has', () => {
      // An old document is a new one minus most of it; asked a field at a time.
      // Unknown keys inside an exercise's settings are dropped (see `schema.test.ts`).
      each((d) => {
        const chosen = configured(d);
        for (const key of Object.keys(chosen)) {
          const back = d.settings.coerce({ [key]: chosen[key] }) as Record<string, unknown>;
          expect(back[key], `${d.id}.${key} was dropped when it stood alone`)
            .toEqual(chosen[key]);
        }
      });
    });
  });

  it('describes every field well enough for the generic panel to render it', () => {
    each((d) => {
      const ids = d.settings.fields.map((f) => f.id);
      expect(new Set(ids).size).toBe(ids.length);
      for (const field of d.settings.fields) {
        expect(field.label.length).toBeGreaterThan(0);
        if (field.kind === 'toggle') continue;
        // Resolved against the defaults: a multi-select's options may depend on
        // the other settings.
        const options = field.kind === 'multi' && typeof field.options === 'function'
          ? field.options(d.settings.defaults) : field.options as readonly { id: string; label: string }[];
        expect(options.length).toBeGreaterThan(0);
        const ids = options.map((o) => o.id);
        expect(new Set(ids).size).toBe(ids.length);
        for (const option of options) expect(option.label.length).toBeGreaterThan(0);
      }
    });
  });

  it('labels every option for a reader rather than for the parser', () => {
    // Ids are a storage format; labels may match them only where the id is
    // already how a musician writes it (numerals, plain numbers, `4/4`).
    const written = /^(ii|iii|vi|vii|[IVX]+o?|\d{1,3}|\d{1,2}\/\d{1,2})$/;
    each((d) => {
      for (const field of d.settings.fields) {
        if (field.kind === 'toggle') continue;
        for (const option of (field.kind === 'multi' && typeof field.options === 'function'
          ? field.options(d.settings.defaults) : field.options as readonly { id: string; label: string }[])) {
          if (option.label === option.id && written.test(option.id)) continue;
          expect(
            option.label,
            `${d.id}.${field.id} offers "${option.id}" as its own label`,
          ).not.toBe(option.id);
        }
      }
    });
  });

  it('starts every field on a value that is one of its own options', () => {
    // A select whose value matches no option renders blank.
    each((d) => {
      for (const field of d.settings.fields) {
        if (field.kind === 'choice') {
          expect(field.options.map((o) => o.id)).toContain(field.selected(d.settings.defaults));
        }
        if (field.kind === 'multi') {
          const known = optionIds(field, d.settings.defaults);
          for (const chosen of field.selected(d.settings.defaults)) expect(known).toContain(chosen);
        }
      }
    });
  });

  it('can read back what each of its controls writes', () => {
    each((d) => {
      for (const field of d.settings.fields) {
        if (field.kind !== 'choice') continue;
        for (const option of field.options) {
          const next = field.apply(d.settings.defaults, option.id);
          expect(field.selected(next)).toBe(option.id);
          // Must survive storage, or the control springs back on reopen.
          expect(field.selected(d.settings.coerce(next))).toBe(option.id);
        }
      }
    });
  });
});

describe('every exercise type’s generator', () => {
  it('is reproducible from its seed', () => {
    each((d) => {
      for (const seed of SEEDS) {
        const spec = { seed, settings: d.settings.defaults };
        expect(d.generate(spec)).toEqual(d.generate(spec));
      }
    });
  });

  // ADR 0002 under every setting, one field at a time: a reported seed is
  // rarely on the defaults.
  it('is reproducible under every setting, not only the defaults', () => {
    each((type) => {
      const base = type.settings.coerce(type.settings.defaults);
      for (const field of type.settings.fields as AnyField[]) {
        for (const value of valuesOf(field, base)) {
          const settings = type.settings.coerce(applyValue(field, base, value));
          for (const seed of SEEDS) {
            const spec = { seed, settings };
            expect(type.generate(spec), `${type.id} with ${field.id}=${JSON.stringify(value)}, seed ${seed}`)
              .toEqual(type.generate(spec));
          }
        }
      }
    });
  });

  // Stable given `prefer` too, whether the wish is aimed at or declined.
  it('is reproducible when the schedule wished for something, honoured or declined', () => {
    each((type) => {
      const settings = type.settings.coerce(type.settings.defaults);
      const askable = type.items(widestSettings(type));
      expect(askable.length, `${type.id} can ask nothing`).toBeGreaterThan(0);

      // A deterministic spread by stride: an exercise can ask hundreds, and a
      // random sample would make this flaky.
      const stride = Math.max(1, Math.ceil(askable.length / 6));
      const wishes: (ItemId | undefined)[] = askable.filter((_, i) => i % stride === 0);
      // A wish this type cannot possibly meet: the declined path.
      wishes.push('nonesuch:not-an-item' as ItemId);

      for (const prefer of wishes) {
        for (const seed of SEEDS) {
          const spec = { seed, settings, prefer };
          expect(type.generate(spec), `${type.id} wishing ${String(prefer)}, seed ${seed}`)
            .toEqual(type.generate(spec));
        }
      }
    });
  });

  it('is asking that of more than one setting per type', () => {
    /* Guards the sweep above against passing by walking nothing. */
    const swept = EXERCISE_TYPES.map((type) => {
      const base = type.settings.coerce(type.settings.defaults);
      return (type.settings.fields as AnyField[])
        .reduce((n, field) => n + valuesOf(field, base).length, 0);
    });
    expect(Math.min(...swept), 'some exercise type has no settings value to sweep')
      .toBeGreaterThan(1);
  });

  it('accepts every seed the app can mint', () => {
    each((d) => {
      for (const seed of SEEDS) {
        expect(() => d.generate({ seed, settings: d.settings.defaults })).not.toThrow();
      }
    });
  });

  it('generates from coerced rubbish as happily as from defaults', () => {
    each((d) => {
      for (const stored of RUBBISH) {
        const settings = d.settings.coerce(stored);
        expect(() => d.generate({ seed: 42, settings })).not.toThrow();
      }
    });
  });

  it('labels what it produced with its own id and the seed it was given', () => {
    each((d) => {
      for (const seed of SEEDS) {
        const exercise = d.generate({ seed, settings: d.settings.defaults });
        expect(exercise.type).toBe(d.id);
        expect(exercise.seed).toBe(seed);
      }
    });
  });

  it('reports the items it exercised, in the form the schedule will key on', () => {
    each((d) => {
      for (let seed = 0; seed < 100; seed++) {
        const { items } = d.generate({ seed, settings: d.settings.defaults });
        expect(items.length).toBeGreaterThan(0);
        for (const item of items) expect(item).toMatch(ITEM_ID);
      }
    });
  });

  it('produces no item the readout would have to show as a storage key', () => {
    // The readout lists `Exercise.items` directly, so an unnameable kind would
    // reach the learner as a raw key.
    each((d) => {
      for (let seed = 0; seed < 100; seed++) {
        for (const item of d.generate({ seed, settings: d.settings.defaults }).items) {
          expect(itemLabel(item), `${d.id} produces an unnameable item`).not.toBe(item);
        }
      }
    });
  });

  it('engraves an answer the renderer could accept, where it offers one', () => {
    each((d) => {
      if (!d.answerScore) return;
      for (let seed = 0; seed < 50; seed++) {
        const spec = d.answerScore(d.generate({ seed, settings: d.settings.defaults }));
        // A key signature alone is a complete answer for key identification.
        expect(
          spec.notes.length > 0 || spec.key !== undefined,
          `${d.id} seed ${seed}: nothing to engrave`,
        ).toBe(true);
        expect(['treble', 'bass', 'alto', 'tenor']).toContain(spec.clef);
      }
    });
  });
});

// `items(settings)` held to the generator both ways: everything generated
// is listed, and everything listed is generable (ADR 0011).
describe('the item namespace across exercises', () => {
  // `itemLabel` names an item with no exercise in hand, so each prefix
  // belongs to one exercise.
  it('gives no item to two exercises', () => {
    const owners = new Map<string, string[]>();
    for (const definition of EXERCISE_TYPES) {
      const everywhere = [
        definition.settings.coerce(definition.settings.defaults),
        widestSettings(definition),
      ];
      for (const settings of everywhere) {
        for (const item of definition.items(settings)) {
          const who = owners.get(item) ?? [];
          if (!who.includes(definition.id)) who.push(definition.id);
          owners.set(item, who);
        }
      }
    }

    const shared = [...owners.entries()]
      .filter(([, who]) => who.length > 1)
      .map(([item, who]) => `${item} is claimed by ${who.join(' and ')}`);
    expect(shared).toEqual([]);

    // The sweep must have looked at a real namespace.
    expect(owners.size, 'no exercise listed any item').toBeGreaterThan(100);
  });
});

describe('the verdict a grading reports', () => {
  // `correct` and `outcomes` agree for chosen answers. For rhythm an extra tap
  // belongs to no written cell, so only `correct` records it (ADR 0007).
  /** Response shapes a grader will accept, including one it should refuse. */
  function responsesFor(exercise: unknown): unknown[] {
    const shaped: unknown[] = [undefined, null, 'nonsense', [], {}];
    const asAny = exercise as { numerals?: readonly unknown[]; onsets?: readonly number[] };
    if (asAny.numerals) {
      shaped.push({ numerals: [...asAny.numerals] });
      shaped.push({ numerals: asAny.numerals.map(() => 'I') });
    }
    if (asAny.onsets && asAny.onsets.length > 0) {
      const written = [...asAny.onsets];
      shaped.push({ taps: written }, { taps: [] });
      // Every written note placed, plus one that was not.
      shaped.push({ taps: [...written, written[written.length - 1] + 0.37] });
    }
    return shaped;
  }

  const everyOutcomeRight = (result: { outcomes: readonly { correct: boolean }[] }) =>
    result.outcomes.length > 0 && result.outcomes.every((o) => o.correct);

  it('is exactly "every outcome correct", where the answer is chosen', () => {
    let compared = 0;
    for (const definition of EXERCISE_TYPES) {
      if (definition.id === RHYTHM_ID) continue;
      const settings = definition.settings.coerce(definition.settings.defaults);
      for (let seed = 0; seed < 20; seed += 1) {
        const exercise = definition.generate({ seed, settings });
        for (const response of responsesFor(exercise)) {
          let result;
          try { result = definition.grade(exercise, response); } catch { continue; }
          compared += 1;
          expect(result.correct, `${definition.id} seed ${seed}: verdict and outcomes disagree`)
            .toBe(everyOutcomeRight(result));
        }
      }
    }
    expect(compared, 'no response was gradeable anywhere').toBeGreaterThan(300);
  });

  it('carries what the outcomes cannot, where the answer is played', () => {
    // The disagreement is designed and only goes one way. The clean
    // performance is the control, so the failure is attributable to the tap.
    const rhythm = findExerciseType(RHYTHM_ID)!;
    const settings = rhythm.settings.coerce(rhythm.settings.defaults);
    let disagreed = 0;
    for (let seed = 0; seed < 6; seed += 1) {
      const exercise = rhythm.generate({ seed, settings }) as unknown as {
        onsets: readonly number[];
      };
      const written = [...exercise.onsets];

      const clean = rhythm.grade(exercise as never, { taps: written } as never);
      expect(clean.correct, `seed ${seed}: the performance was not clean to begin with`).toBe(true);

      const spurious = rhythm.grade(
        exercise as never,
        { taps: [...written, written[written.length - 1] + 0.37] } as never,
      );
      expect(everyOutcomeRight(spurious),
        `seed ${seed}: a written note went unplaced, so this is not the extra-tap case`).toBe(true);
      expect(spurious.correct, `seed ${seed}: an unwritten tap did not fail the round`).toBe(false);
      disagreed += 1;
    }
    expect(disagreed, 'no seed produced the case this is about').toBeGreaterThan(0);
  });
});

describe('every exercise type’s askable items', () => {
  const WIDE: Record<string, unknown> = {
    maxAccidentals: 7, window: 24, bars: 16,
    tuplets: true, rests: true, syncopation: 3, tempo: 60,
    modes: ['major', 'minor'], varyCadence: true, appliedDominants: true, borrowed: true,
    sevenths: true, diminished: true, picardy: true, neapolitan: true,
    degrees: [1, 2, 3, 4, 5, 6, 7], directions: ['up', 'down'],
    // Read off the catalogues so a new type widens this sweep by existing.
    types: [...SCALE_TYPES.map((t) => t.id), ...CHORD_TYPES.map((t) => t.id)],
    inversions: true,
  };
  /**
   * Sized from the largest askable set (chord identification) so missing a
   * reachable item by chance is far less likely than a real defect.
   */
  const SWEEP_SEEDS = Array.from({ length: 1500 }, (_, i) => i * 7919 + 1);

  /** The item kinds an exercise tests, as opposed to merely contains. */
  function tested(type: AnyExerciseDefinition, settings: unknown): Set<string> {
    const kinds = new Set<string>();
    for (const seed of SWEEP_SEEDS) {
      const exercise = type.generate({ seed, settings });
      for (const outcome of gradedOutcomes(type, exercise)) kinds.add(outcome);
    }
    return kinds;
  }

  /**
   * A wrong but well-formed answer per exercise, since grading reports tested
   * items either way. The next case fails if an exercise has no row.
   */
  const WRONG_ANSWER: Record<string, (exercise: { numerals?: readonly string[] }) => unknown> = {
    'degree-id': () => ({ degree: -1 }),
    'interval-id': () => ({ semitones: -1 }),
    'key-id': () => ({ keyId: 'not-a-key' }),
    'scale-id': () => ({ typeId: 'not-a-scale' }),
    'chord-id': () => ({ typeId: 'not-a-chord', inversion: -1 }),
    // Nothing tapped: every written note missed, which is a real answer.
    'rhythm-id': () => ({ taps: [] }),
    // One blank per slot, since the slots carry the numerals.
    'progression-id': (e) => ({ numerals: (e.numerals ?? []).map(() => '') }),
  };

  it('has a wrong answer written down for every exercise that ships', () => {
    expect(Object.keys(WRONG_ANSWER).sort()).toEqual(EXERCISE_TYPES.map((t) => t.id).sort());
  });

  /** What grading credits for an exercise, given a wrong answer to it. */
  function gradedOutcomes(type: AnyExerciseDefinition, exercise: { numerals?: string[] }): string[] {
    const answer = WRONG_ANSWER[type.id](exercise);
    return type.grade(exercise, answer).outcomes.map((o: { item: string }) => o.item);
  }

  /**
   * The union over every length: a template is quoted at its own length, so
   * no single setting reaches every item (ADR 0011).
   */
  function reachableAnyLength(type: AnyExerciseDefinition, base: Record<string, unknown>): Set<string> {
    const reached = new Set<string>();
    for (const bars of [2, 4, 6, 8, 12, 16]) {
      const settings = type.settings.coerce({ ...base, bars });
      for (const item of tested(type, settings)) reached.add(item);
    }
    return reached;
  }

  for (const presentation of ['read', 'listen'] as const) {
    for (const [label, over] of [['its defaults', {}], ['everything widened', WIDE]] as const) {
      it(`lists every item the generator tests, under ${label} (${presentation})`, () => {
        for (const type of EXERCISE_TYPES) {
          if (!type.presentations.includes(presentation)) continue;
          const settings = type.settings.coerce({
            ...type.settings.defaults, ...over, presentation,
          });
          const listed = new Set(type.items(settings));
          for (const item of tested(type, settings)) {
            expect(listed.has(item), `${type.id} tests ${item} and does not list it`).toBe(true);
          }
        }
      });

      it(`lists nothing the generator cannot test, under ${label} (${presentation})`, () => {
        for (const type of EXERCISE_TYPES) {
          if (!type.presentations.includes(presentation)) continue;
          const base = { ...type.settings.defaults, ...over, presentation };
          const reachable = reachableAnyLength(type, base);
          for (const item of type.items(type.settings.coerce(base))) {
            expect(reachable.has(item), `${type.id} lists ${item} and never tests it`).toBe(true);
          }
        }
      });
    }
  }

  it('narrows with the settings rather than listing everything always', () => {
    // Guards the pair above against passing over a list that ignores its
    // settings.
    const moved = EXERCISE_TYPES.filter((type) => {
      const narrow = type.items(type.settings.coerce(type.settings.defaults)).length;
      const wide = type.items(type.settings.coerce({ ...type.settings.defaults, ...WIDE })).length;
      return wide > narrow;
    });
    expect(moved.map((t) => t.id).sort()).toEqual(EXERCISE_TYPES.map((t) => t.id).sort());
  });
});

// Asked of the filesystem, since the registry cannot report what was never
// registered.
describe('every exercise on disk', () => {
  const EXERCISES = new URL('.', import.meta.url).pathname;

  /** A directory with an `index.ts` is an exercise; anything else is support. */
  function builtDirectories(): string[] {
    return readdirSync(EXERCISES, { withFileTypes: true })
      .filter((e) => e.isDirectory() && e.name !== 'render')
      .map((e) => e.name)
      .filter((name) => existsSync(join(EXERCISES, name, 'index.ts')));
  }

  it('finds the ones that are registered, so the scan is not looking at nothing', () => {
    expect(builtDirectories().length).toBeGreaterThanOrEqual(EXERCISE_TYPES.length);
  });

  it('is in a family, so nothing is built and unreachable', () => {
    const registry = readFileSync(join(EXERCISES, 'registry.ts'), 'utf8');
    for (const name of builtDirectories()) {
      expect(
        registry.includes(`from './${name}'`),
        `src/exercises/${name}/ has an index.ts and registry.ts does not import it`,
      ).toBe(true);
    }
  });
});

// Family ids are routes, so a duplicate shadows a card: `findFamily`
// returns the first match.
describe('family ids', () => {
  it('are distinct, so no card is shadowed by another on its route', () => {
    const ids = EXERCISE_FAMILIES.map((f) => f.id);
    expect(new Set(ids).size, `duplicate family id in ${ids.join(', ')}`).toBe(ids.length);
  });

  it('do not collide with a type id belonging to another family', () => {
    // A family may share its own member's id, but not another family's
    // member's, or `findFamily` resolves the route by declaration order.
    for (const family of EXERCISE_FAMILIES) {
      const owner = EXERCISE_FAMILIES.find((f) => f.members.some((m) => m.id === family.id));
      expect(owner === undefined || owner === family,
        `family ${family.id} shares its route with a member of ${owner?.id}`).toBe(true);
    }
  });

  it('are storable and linkable, like the type ids beside them', () => {
    for (const family of EXERCISE_FAMILIES) {
      expect(family.id, `${family.id} is not a usable route`).toMatch(/^[a-z][a-z0-9-]*$/);
      expect(family.name.length, `${family.id} has no name`).toBeGreaterThan(0);
      expect(family.members.length, `${family.id} has no members`).toBeGreaterThan(0);
    }
  });
});
