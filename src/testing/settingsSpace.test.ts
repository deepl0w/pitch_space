import { describe, expect, it } from 'vitest';
import { EXERCISE_TYPES } from '../exercises/registry';
import { optionIds, widestSettings, type AnyField } from './settingsSpace';

// Several sweeps vary one control from `widestSettings`, so a pool it fails
// to open is one none of them reach, and they all still pass. Fields are a
// list, not a dependency graph, so one control can widen another's options.

type MultiField = Extract<AnyField, { kind: 'multi' }>;

/** Every multi field across every exercise, with the exercise it came from. */
function multiFields(): Array<{ id: string; field: MultiField }> {
  return EXERCISE_TYPES.flatMap((type) => (type.settings.fields as AnyField[])
    .filter((field): field is MultiField => field.kind === 'multi')
    .map((field) => ({ id: `${type.id}.${field.id}`, field })));
}

describe('the widest settings a sweep can start from', () => {
  // The hazard exists only where one control constrains another's options.
  it('is answering a question some field actually poses', () => {
    const coupled = multiFields().filter(({ field }) => typeof field.options === 'function');
    expect(coupled.map((f) => f.id).length,
      'no field resolves its options from the settings, so nothing below is tested')
      .toBeGreaterThan(0);
  });

  it('has every toggle on', () => {
    const off: string[] = [];
    for (const type of EXERCISE_TYPES) {
      const widest = widestSettings(type);
      for (const field of type.settings.fields as AnyField[]) {
        if (field.kind !== 'toggle') continue;
        if (!field.selected(widest as never)) off.push(`${type.id}.${field.id}`);
      }
    }
    expect(off).toEqual([]);
  });

  it('leaves no option a field offers unselected', () => {
      // Asked of what the panel shows lit, since a field may store "none"
      // and mean "all", as the tonics do.
    const unopened: string[] = [];
    for (const type of EXERCISE_TYPES) {
      const widest = widestSettings(type);
      for (const field of type.settings.fields as AnyField[]) {
        if (field.kind !== 'multi') continue;
        const lit = new Set(field.selected(widest as never));
        const missing = optionIds(field, widest).filter((id) => !lit.has(id));
        if (missing.length > 0) unopened.push(`${type.id}.${field.id}: ${missing.join(' ')}`);
      }
    }
    expect(unopened).toEqual([]);
  });

  it('does not depend on the order the schema lists the fields in', () => {
      // Reversing the declaration order must not change the result; a single
      // pass fails this one way round or the other.
    for (const type of EXERCISE_TYPES) {
      const reversed = {
        ...type,
        settings: { ...type.settings, fields: [...type.settings.fields].reverse() },
      };
      expect(widestSettings(reversed), `${type.id} widens differently read backwards`)
        .toEqual(widestSettings(type));
    }
  });
});

describe('resolving a field whose options depend on the settings', () => {
  it('refuses without them, rather than failing inside the field', () => {
      // The message must name what is wanted, since the reader is whoever
      // added the coupled field, not the field itself.
    const coupled = multiFields().find(({ field }) => typeof field.options === 'function');
    expect(coupled, 'no coupled field to ask').toBeDefined();
    expect(() => optionIds(coupled!.field, undefined)).toThrow(/needs the settings/);
  });

  it('answers a static list without them, because it does not need them', () => {
    const plain = multiFields().find(({ field }) => typeof field.options !== 'function');
    expect(plain, 'no static multi field to ask').toBeDefined();
    expect(optionIds(plain!.field, undefined).length).toBeGreaterThan(0);
  });
});
