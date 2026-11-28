import { describe, expect, it } from 'vitest';
import { EXERCISE_TYPES } from './registry';
import { widestSettings } from '../testing/settingsSpace';
import type { AnyExerciseDefinition } from './types';

/**
 * The contract for `generate(spec, { prefer })`: a wish, not a command. A
 * definition declares `aims`:
 *
 * - `exact` — the item asked for is the item asked.
 * - `lossy` — the wish narrows the field without isolating it.
 * - `none` — the wish is not expressible (the item is an outcome of generation).
 *
 * Three-way, because a two-way split invites a plausible but inexact aim.
 * The failure that matters is claiming `exact` and returning something else,
 * which nothing downstream can detect.
 */

/** The shape `prefer` has, cast onto the registry's definitions. */
type Aiming = 'exact' | 'lossy' | 'none';
type Aimable = AnyExerciseDefinition & {
  aims?: Aiming;
  generate(spec: { seed: number; settings: unknown; prefer?: string }): { items: readonly string[] };
};

const aimable = () => EXERCISE_TYPES as unknown as Aimable[];

/**
 * Seeds per exercise: the measured number needed to see every item unaided,
 * with room to spare. A single budget would be wrong by an order of magnitude
 * at one end. `lossy` gets this ceiling so aiming that makes an item harder
 * to reach fails.
 */
const UNAIDED_CEILING: Record<string, number> = {
  'rhythm-id': 40, 'key-id': 150, 'scale-id': 200, 'degree-id': 200,
  'interval-id': 600, 'chord-id': 2500,
};
const FALLBACK_CEILING = 2500;

/** A multi-select's options, which may depend on the other settings. */
function resolved(
  field: { options: readonly { id: string }[] | ((s: never) => readonly { id: string }[]) },
  settings: unknown,
): readonly { id: string }[] {
  return typeof field.options === 'function' ? field.options(settings as never) : field.options;
}

/** The items a generator never asked for, having been asked for each of them. */
function unreached(
  type: { id: string; generate(spec: { seed: number; settings: unknown; prefer?: string }):
    { items: readonly string[] } },
  items: readonly string[], settings: unknown, budget: number,
): string[] {
  return items.filter((item) => {
    for (let seed = 0; seed < budget; seed += 1) {
      if (type.generate({ seed, settings, prefer: item }).items.includes(item)) return false;
    }
    return true;
  });
}

describe('asking for a particular item', () => {
  it('has something that claims it can aim', () => {
    // Guards everything below against passing over an empty set.
    expect(aimable().filter((d) => d.aims !== undefined && d.aims !== 'none').length)
      .toBeGreaterThan(0);
  });

  it('declares what it can do about a wish, or declares nothing yet', () => {
    // Exhaustive: a fourth value would be a promise nothing here knows how to hold.
    for (const type of aimable()) {
      if (type.aims === undefined) continue;
      expect(['exact', 'lossy', 'none'], `${type.id} declares an aim nothing understands`)
        .toContain(type.aims);
    }
  });

  it('asks exactly what was asked for, where it claims exact', () => {
    // The whole contract: a false `exact` makes the schedule record an aim
    // at an item the user was never asked.
    for (const type of aimable()) {
      if (type.aims !== 'exact') continue;
      const settings = widestSettings(type);
      for (const item of type.items(settings)) {
        const produced = type.generate({ seed: 7919, settings, prefer: item }).items;
        expect(produced, `${type.id} was asked for ${item} and did not ask it`)
          .toContain(item);
      }
    }
  });

  it('ignores a wish the current settings exclude, rather than widening to it', () => {
      // The schedule ranks by history, not current settings, so it will wish
      // for excluded items. The settings win (cf. ADR 0017).
    for (const type of aimable()) {
      if (type.aims !== 'exact') continue;
      const field = type.settings.fields.find(
        (f): f is Extract<typeof f, { kind: 'multi' }> =>
          f.kind === 'multi' && resolved(f, type.settings.defaults).length > 2,
      );
      if (field === undefined) continue;

      const [kept, excluded] = resolved(field, type.settings.defaults);
      const narrow = type.settings.coerce({
        ...(type.settings.defaults as object), [field.id]: [kept.id],
      });
      const allowed = new Set(type.items(narrow));
      expect(allowed.size, `${type.id} narrowed to nothing`).toBeGreaterThan(0);
      // Only the askable namespace: `exercise.items` also carries what the
      // question contained (ADR 0007).
      const askable = new Set(type.items(widestSettings(type)));

      for (const wish of askable) {
        if (allowed.has(wish)) continue;
        for (let seed = 0; seed < 20; seed += 1) {
          const asked = type.generate({ seed, settings: narrow, prefer: wish }).items
            .filter((i: string) => askable.has(i));
          expect(asked.length, `${type.id} asked nothing askable`).toBeGreaterThan(0);
          for (const item of asked) {
            expect(
              allowed.has(item),
              `${type.id} wished ${wish} with only ${kept.id} on, and asked ${item}`,
            ).toBe(true);
          }
        }
        break;
      }
      expect(excluded, `${type.id} has a second option to exclude`).toBeDefined();
    }
  });

  // Generalising the case below to unwished coverage (ADR 0044) needs the
  // mapping from a setting to the field it decides, and `rhythm-id` varies
  // no scalar field at all, so a naive guard gives false alarms.
  it('freezes only what the wish decides, and nothing else that was varying', () => {
      // A generator could satisfy every wish by freezing some other dimension.
      // Asked per field: a field constant within every unaimed item group is
      // decided by the item; anything else that varied must keep varying.
    for (const type of aimable()) {
      if (type.aims !== 'exact') continue;
      const settings = widestSettings(type);
      const wish = type.items(settings)[0];
      const SEEDS = 40;

      /** Field values across seeds, with the item each exercise produced. */
      const sweep = (prefer?: string) => {
        const rows: { item: string; fields: Record<string, string> }[] = [];
        for (let seed = 0; seed < SEEDS; seed += 1) {
          const exercise = type.generate({
            seed, settings, ...(prefer === undefined ? {} : { prefer }),
          }) as unknown as Record<string, unknown> & { items: readonly string[] };
          rows.push({
            item: [...exercise.items].sort().join(','),
            fields: Object.fromEntries(
              Object.entries(exercise).map(([k, v]) => [k, JSON.stringify(v)]),
            ),
          });
        }
        return rows;
      };

      const free = sweep();
      const aimed = sweep(wish);

      /** Fields the item decides: constant inside every group that shares one. */
      const byItem = new Map<string, typeof free>();
      for (const row of free) byItem.set(row.item, [...(byItem.get(row.item) ?? []), row]);
      const decided = (field: string) => [...byItem.values()]
        .every((group) => new Set(group.map((r) => r.fields[field])).size === 1);

      const collapsed: string[] = [];
      for (const field of Object.keys(free[0].fields)) {
        const variedFreely = new Set(free.map((r) => r.fields[field])).size > 1;
        const variesAimed = new Set(aimed.map((r) => r.fields[field])).size > 1;
        if (variedFreely && !variesAimed && !decided(field)) collapsed.push(field);
      }

      expect(collapsed, `${type.id} aimed at ${wish} stopped varying`).toEqual([]);
      // The sweep must have found something varying, or the loop compared nothing.
      expect(
        Object.keys(free[0].fields).filter((f) => new Set(free.map((r) => r.fields[f])).size > 1)
          .length,
        `${type.id} varies nothing at all over ${SEEDS} seeds`,
      ).toBeGreaterThan(1);
    }
  });

  it('reaches what was asked for, where it claims lossy', () => {
      // Weaker than `exact` on purpose. Nothing declares `lossy` today, so
      // the next case shows the predicate can fail (ADR 0032).
    for (const type of aimable()) {
      if (type.aims !== 'lossy') continue;
      const settings = widestSettings(type);
      const budget = UNAIDED_CEILING[type.id] ?? FALLBACK_CEILING;
      const missed = unreached(type, [...type.items(settings)], settings, budget);
      expect(missed, `${type.id} was asked for these and never asked them in ${budget} seeds`)
        .toEqual([]);
    }
  });

  it('is a check that can fail, which is what the empty case rests on', () => {
      // Against stand-ins: one ignores the wish, one honours it only past the
      // budget, which makes the item rarer than not aiming would.
    const items = ['a', 'b', 'c'];
    const stub = (
      id: string, reach: (seed: number, prefer: string | undefined) => string,
    ) => ({ id, generate: ({ seed, prefer }: { seed: number; prefer?: string }) =>
      ({ items: [reach(seed, prefer)] }) });

    const biasing = stub('biasing', (seed, prefer) =>
      (seed % 3 === 0 && prefer !== undefined ? prefer : 'a'));
    expect(unreached(biasing, items, null, 40),
      'a generator that biases towards the wish should satisfy the check').toEqual([]);

    const ignoring = stub('ignoring', () => 'a');
    expect(unreached(ignoring, items, null, 40),
      'a generator that ignores the wish should fail the check').toEqual(['b', 'c']);

    const dawdling = stub('dawdling', (seed, prefer) =>
      (seed >= 40 && prefer !== undefined ? prefer : 'a'));
    expect(unreached(dawdling, items, null, 40),
      'aiming that pushes an item past the unaided ceiling should fail the check')
      .toEqual(['b', 'c']);
    // The same stub passes on a forgiving budget, so the budget is doing the work.
    expect(unreached(dawdling, items, null, 60)).toEqual([]);
  });

  it('still generates something answerable when it ignores the wish', () => {
      // `none` must still accept the argument: the schedule passes one
      // without knowing which exercise it is talking to.
    for (const type of aimable()) {
      if (type.aims === undefined) continue;
      const settings = widestSettings(type);
      const asked = type.items(settings)[0];
      const produced = type.generate({ seed: 7919, settings, prefer: asked }).items;
      expect(produced.length, `${type.id} produced nothing when given a wish`)
        .toBeGreaterThan(0);
    }
  });
});
