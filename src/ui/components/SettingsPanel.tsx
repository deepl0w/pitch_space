import type { SettingField, SettingOption } from '../../exercises/types';
import { Field, OneOf, Panel, Toggle } from '../controls';

/**
 * One settings panel for every exercise type, rendered from a list of
 * {@link SettingField} descriptions, so a new type contributes a list rather
 * than a component. Chips sit inside a `Field` so `.panel .field:has(.chips)`
 * gives them their own row.
 */
export function SettingsPanel<S>({ fields, settings, onChange }: {
  fields: readonly SettingField<S>[];
  settings: S;
  onChange(next: S): void;
}) {
  return (
    <Panel>
      {/* A field that cannot affect the next question is hidden, not left inert. */}
      {runs(fields.filter((field) => field.relevant?.(settings) ?? true)).map((run, index) => (
        run[0].kind === 'toggle'
          // A run of toggles shares one row of chips. Not a `Field`: each
          // toggle already carries the `field` class, so this is only a layout group.
          ? (
            <div
              className="chips-group"
              key={`toggles-${index}`}
              role="group"
              aria-label={(run[0].kind === 'toggle' && run[0].group) || undefined}
            >
              {run[0].kind === 'toggle' && run[0].group && <span>{run[0].group}</span>}
            <div className="chips chips-toggles">
              {run.map((field) => (
                <Toggle
                  key={field.id}
                  label={field.label}
                  checked={field.kind === 'toggle' && field.selected(settings)}
                  onChange={(on) => {
                    if (field.kind === 'toggle') onChange(field.apply(settings, on));
                  }}
                />
              ))}
            </div>
            </div>
          )
          : run.map((field) => renderField(field))
      ))}
    </Panel>
  );

  function renderField(field: SettingField<S>) {
    switch (field.kind) {
      case 'choice':
        return (
          <Field key={field.id} label={field.label} group>
            <OneOf
              options={field.options}
              chosen={field.selected(settings)}
              onChange={(option) => onChange(field.apply(settings, option))}
            />
          </Field>
        );
      case 'multi':
        return (
          <Field key={field.id} label={field.label} group>
            <Chips
              options={typeof field.options === 'function'
                ? field.options(settings) : field.options}
              chosen={field.selected(settings)}
              onChange={(next) => onChange(field.apply(settings, next))}
              // Asked rather than assumed: some fields refuse a selection
              // (e.g. the last mode), and the chip should show that.
              accepts={(next) => {
                const after = field.selected(field.apply(settings, next));
                return after.length === next.length
                  && next.every((id) => after.includes(id));
              }}
            />
          </Field>
        );
      case 'toggle':
        // Rendered above, as part of its run.
        return null;
    }
  }
}

/** Consecutive fields of the same kind, so a run of toggles can share a row. */
function runs<S>(fields: readonly SettingField<S>[]): SettingField<S>[][] {
  const out: SettingField<S>[][] = [];
  for (const field of fields) {
    const last = out[out.length - 1];
    const sameRun = last !== undefined
      && (last[0].kind === 'toggle') === (field.kind === 'toggle');
    if (sameRun) last.push(field);
    else out.push([field]);
  }
  return out;
}

/**
 * Every option visible at once, since the size of the pool is what is chosen.
 * The selection follows option order, not click order.
 */
function Chips({ options, chosen, onChange, accepts }: {
  options: readonly SettingOption[];
  chosen: readonly string[];
  onChange(next: readonly string[]): void;
  /** Whether the field would actually take this selection. */
  accepts(next: readonly string[]): boolean;
}) {
  return (
    <div className="chips">
      {options.map((option) => {
        const on = chosen.includes(option.id);
        const next = options
          .map((o) => o.id)
          .filter((id) => (id === option.id ? !on : chosen.includes(id)));
        const refused = !accepts(next);
        return (
          <button
            key={option.id}
            type="button"
            className={on ? 'chip on' : 'chip'}
            aria-pressed={on}
            disabled={refused}
            // A screen reader says "unavailable" without saying why.
            title={refused ? `${option.label} cannot be turned off — something must stay on` : undefined}
            onClick={() => onChange(next)}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}
