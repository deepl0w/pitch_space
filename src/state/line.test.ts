import { describe, expect, it } from 'vitest';
import { lineKey, lineOfRound, sameLine, type ProgressLine } from './line';
import { EXERCISE_TYPES } from '../exercises/registry';
import { applyValue, valuesOf, widestSettings, type AnyField } from '../testing/settingsSpace';
import type { AnyExerciseDefinition, ItemId, Presentation } from '../exercises/types';

// What makes two stretches of practice the same line (ADR 0039): the answer
// space decides, so changing the pool is a different line and nothing else is.

const line = (over: Partial<ProgressLine> = {}): ProgressLine => ({
  exercise: 'interval-id',
  askable: ['interval:m2:up', 'interval:M2:up'],
  presentation: 'read',
  ...over,
});

describe('the identity of a progression line', () => {
  it('does not depend on the order the items arrive in', () => {
    // Otherwise one pool listed in a different order would split a learner's history.
    expect(lineKey(line({ askable: ['interval:M2:up', 'interval:m2:up'] })))
      .toBe(lineKey(line()));
  });

  it('separates a widened pool from the pool it grew from', () => {
    const wider = line({ askable: ['interval:m2:up', 'interval:M2:up', 'interval:m3:up'] });
    expect(sameLine(wider, line())).toBe(false);
  });

  it('returns to the original line when a pool is narrowed back', () => {
    // Identity is the set, not a history of edits, so narrowing back returns
    // to the original line.
    const wider = line({ askable: ['interval:m3:up', 'interval:M2:up', 'interval:m2:up'] });
    const back = line({ askable: ['interval:M2:up', 'interval:m2:up'] });
    expect(sameLine(wider, back)).toBe(false);
    expect(sameLine(back, line())).toBe(true);
  });

  it('separates the same pool read from the same pool heard', () => {
    // ADR 0010: two skills, and `items(settings)` does not vary with it,
    // so presentation has to be carried rather than derived.
    expect(sameLine(line({ presentation: 'listen' }), line())).toBe(false);
  });

  it('separates two exercises that offer the same item', () => {
    // No two exercises share an item id today, but the key must not rely on
    // it: ADR 0041 has curated and generated rhythm both credit `cell:<id>`.
    expect(sameLine(line({ exercise: 'rhythm-generated' }), line())).toBe(false);
  });

  it('is unchanged by a setting that leaves the askable set alone', () => {
    // Clef, range, tonic and tempo do not change what can be asked, so there
    // is no field here for them to change.
    expect(lineKey(line())).toBe(lineKey(line()));
    expect(Object.keys(line()).sort()).toEqual(['askable', 'exercise', 'presentation']);
  });

  it('is readable, because an export is organised by it', () => {
    expect(lineKey(line())).toBe('interval-id|read|interval:M2:up,interval:m2:up');
  });
});

// `lineKey` joins with `|` and `,`, which is only a key if neither can appear
// inside a component. Checked both ways: none does, and one that did would collide.
describe('the separators the key is joined with', () => {
  it('appear in no exercise id, presentation or item the app can produce', () => {
    // Swept over the settings space, not the defaults, since a separator
    // could arrive with an option nobody has turned on.
    const offending: string[] = [];
    let ids = 0;
    for (const definition of EXERCISE_TYPES) {
      if (/[|,]/.test(definition.id)) offending.push(`exercise id ${definition.id}`);
      const widest = widestSettings(definition);
      const space: unknown[] = [definition.settings.coerce(definition.settings.defaults), widest];
      for (const field of definition.settings.fields as AnyField[]) {
        for (const value of valuesOf(field, widest)) {
          space.push(definition.settings.coerce(applyValue(field, widest, value)));
        }
      }
      for (const settings of space) {
        for (const item of definition.items(settings)) {
          ids += 1;
          if (/[|,]/.test(item)) offending.push(`${definition.id}: ${item}`);
        }
      }
    }
    for (const presentation of ['listen', 'read']) {
      if (/[|,]/.test(presentation)) offending.push(`presentation ${presentation}`);
    }

    expect(offending).toEqual([]);
    expect(ids, 'no item was examined, so nothing was checked').toBeGreaterThan(1_000);
  });

  it('would collide if one ever did, which is why the case above matters', () => {
    // Without this the sweep is a fact about today's ids, not about the key.
    // A comma merges two items; a bar in the exercise id takes the
    // presentation's place.
    const asTwo = lineKey({ exercise: 'x', presentation: 'read', askable: twoItems() });
    const asOne = lineKey({ exercise: 'x', presentation: 'read', askable: oneJoinedItem() });
    expect(asOne, 'a comma inside an item id does not merge the set')
      .toBe(asTwo);

    const barInExercise = lineKey({
      exercise: 'x|read', presentation: 'read', askable: ['q' as ItemId],
    });
    const barInPresentation = lineKey({
      exercise: 'x', presentation: 'read|read' as never, askable: ['q' as ItemId],
    });
    expect(barInExercise, 'a bar in one part does not take another part\'s place')
      .toBe(barInPresentation);
  });
});

/** `['a', 'b']`, built here so the pair below cannot drift apart. */
function twoItems(): ItemId[] { return ['a', 'b'] as ItemId[]; }
/** The same characters with the separator inside one id. */
function oneJoinedItem(): ItemId[] { return ['a,b'] as ItemId[]; }

// ADR 0039's rule over the settings space: a setting is part of a line's
// identity if and only if it changes `items(settings)`, with presentation as
// ADR 0010's one exception. A new field is swept automatically.
describe('what a line is allowed to turn on', () => {
  // The whole settings object as the round's exercise: a narrower hand-built
  // fixture could not see a field `lineOfRound` wrongly passed through.
  const lineFor = (type: AnyExerciseDefinition, settings: unknown) => lineOfRound(type.id, {
    askable: [...type.items(settings)] as ItemId[],
    exercise: settings as { readonly presentation: Presentation },
  });

  it('turns on the askable set, and on presentation by the exception 0010 names', () => {
    let compared = 0;
    const wrong: string[] = [];

    for (const type of EXERCISE_TYPES) {
      const base = widestSettings(type);
      for (const field of type.settings.fields as AnyField[]) {
        if (field.relevant?.(base) === false) continue;
        for (const value of valuesOf(field, base)) {
          const changed = applyValue(field, base, value);
          const itemsMoved = [...type.items(base)].sort().join(',')
            !== [...type.items(changed)].sort().join(',');
          const lineMoved = lineKey(lineFor(type, base)) !== lineKey(lineFor(type, changed));
          compared += 1;

          if (lineMoved && !itemsMoved && field.id !== 'presentation') {
            wrong.push(`${type.id}: ${field.id} splits a line without changing what it asks`);
          }
          if (itemsMoved && !lineMoved) {
            wrong.push(`${type.id}: ${field.id} changes what it asks without splitting the line`);
          }
        }
      }
    }

    // A settings space that enumerated nothing would satisfy the rule vacuously.
    expect(compared, 'no field values compared at all').toBeGreaterThan(50);
    expect([...new Set(wrong)]).toEqual([]);
  });

  // Presentation must actually need the exemption, or the clause above
  // would pass with it removed.
  it('exempts presentation for a reason it actually needs', () => {
    const exempted = EXERCISE_TYPES.filter((type) => {
      const base = widestSettings(type);
      const field = (type.settings.fields as AnyField[]).find((f) => f.id === 'presentation');
      if (!field) return false;
      return valuesOf(field, base).some((value) => {
        const changed = applyValue(field, base, value);
        const itemsSame = [...type.items(base)].sort().join(',')
          === [...type.items(changed)].sort().join(',');
        return itemsSame && lineKey(lineFor(type, base)) !== lineKey(lineFor(type, changed));
      });
    });

    expect(exempted.map((t) => t.id).length,
      'no exercise splits a line on presentation alone, so the exemption is unused')
      .toBeGreaterThan(0);
  });
});
