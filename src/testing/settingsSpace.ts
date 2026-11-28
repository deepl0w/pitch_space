import type { AnyExerciseDefinition, SettingField } from '../exercises/types';

/**
 * The space of settings a user can reach, enumerated from the schema, so a
 * newly added field is swept without anyone widening a list by hand.
 * Test-only: production code should not depend on this enumeration.
 */

export type AnyField = SettingField<unknown>;

/**
 * Every value the panel can put a field on. A multi yields the whole set and
 * each option alone, rather than the power set.
 */
export function valuesOf(field: AnyField, settings: unknown): unknown[] {
  if (field.kind === 'toggle') return [true, false];
  if (field.kind === 'choice') return field.options.map((o) => o.id);
  const ids = optionIds(field, settings);
  return [ids, ...ids.map((id) => [id])];
}

/**
 * A multi-select's option ids, resolving those that depend on other settings
 * (one control can constrain another).
 */
export function optionIds(field: AnyField, settings: unknown): string[] {
  if (field.kind === 'toggle') return [];
  if (typeof field.options !== 'function') return field.options.map((o) => o.id);
  // Required: a settings-dependent field cannot answer without them.
  if (settings === undefined) {
    throw new Error('optionIds needs the settings: this field\'s options depend on them');
  }
  return field.options(settings).map((o) => o.id);
}

/** `field.apply`, with the value narrowed to what that kind of field takes. */
export function applyValue(field: AnyField, settings: unknown, value: unknown): unknown {
  if (field.kind === 'toggle') return field.apply(settings, value as boolean);
  if (field.kind === 'choice') return field.apply(settings, value as string);
  return field.apply(settings, value as readonly string[]);
}

/**
 * Every pool opened and every switch on, so fields conditional on another
 * field become visible. Choices are left as they are; use `valuesOf` for those.
 */
export function widestSettings(type: AnyExerciseDefinition, over: object = {}): unknown {
  const withOver = (s: unknown) => type.settings.coerce({ ...(s as object), ...over });
  let settings: unknown = withOver(type.settings.defaults);
  // Repeated until stable, since fields are not declared in dependency order
  // (one control can unlock another's options). Bounded by the field count.
  for (let pass = 0; pass <= type.settings.fields.length; pass += 1) {
    const before = JSON.stringify(settings);
    for (const field of type.settings.fields as AnyField[]) {
      const widest = field.kind === 'toggle' ? true
        : field.kind === 'multi' ? optionIds(field, settings)
          : undefined;
      if (widest === undefined) continue;
      // The caller's keys win on every pass, so dependent options resolve
      // against them rather than against the widened values.
      settings = withOver(applyValue(field, settings, widest));
    }
    if (JSON.stringify(settings) === before) break;
  }
  return settings;
}
