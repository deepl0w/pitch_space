// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SettingsPanel } from './SettingsPanel';
import type { SettingField } from '../../exercises/types';
import { EXERCISE_TYPES } from '../../exercises/registry';

// An invented settings shape, so the panel cannot quietly depend on a real
// exercise. Registered types are swept separately at the end.

declare global {
  // oxlint-disable-next-line no-var
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

interface Demo {
  size: string;
  colours: readonly string[];
  loud: boolean;
}

const START: Demo = { size: 'medium', colours: ['red', 'blue'], loud: false };

const FIELDS: readonly SettingField<Demo>[] = [
  {
    kind: 'choice', id: 'size', label: 'Size',
    options: [{ id: 'small', label: 'Small' }, { id: 'medium', label: 'Medium' }],
    selected: (s) => s.size,
    apply: (s, option) => ({ ...s, size: option }),
  },
  {
    kind: 'multi', id: 'colours', label: 'Colours',
    options: [
      { id: 'red', label: 'Red' }, { id: 'green', label: 'Green' }, { id: 'blue', label: 'Blue' },
    ],
    selected: (s) => s.colours,
    apply: (s, options) => (options.length === 0 ? s : { ...s, colours: options }),
  },
  {
    kind: 'toggle', id: 'loud', label: 'Loud',
    selected: (s) => s.loud,
    apply: (s, on) => ({ ...s, loud: on }),
  },
];

let container: HTMLDivElement;
let root: Root;
let settings: Demo;
let changes: Demo[];

beforeEach(() => {
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  settings = START;
  changes = [];
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

function render(fields: readonly SettingField<Demo>[] = FIELDS) {
  act(() => root.render(
    <SettingsPanel
      fields={fields}
      settings={settings}
      onChange={(next) => { changes.push(next); settings = next; render(fields); }}
    />,
  ));
}

const panel = () => container.querySelector('.panel') as HTMLElement;
// A field by its caption, or for a toggle by the chip's own text.
const fieldFor = (label: string) => [...container.querySelectorAll('.field')]
  .find((f) => (f.querySelector('span')?.textContent ?? f.textContent) === label) as HTMLElement;
const chip = (label: string) => [...container.querySelectorAll('.chip')]
  .find((b) => b.textContent === label) as HTMLButtonElement;

describe('the shape the stylesheet is written against', () => {
  it('is one panel, with a field for every setting', () => {
    render();
    expect(panel().tagName).toBe('SECTION');
    expect(container.querySelectorAll('.panel')).toHaveLength(1);
    expect(container.querySelectorAll('.field')).toHaveLength(3);
    // A toggle is a chip that says its own name, so it has no caption span.
    expect([...container.querySelectorAll('.field > span')].map((s) => s.textContent))
      .toEqual(['Size', 'Colours']);
    expect(container.querySelector('.field-toggle')?.textContent).toBe('Loud');
  });

  it('keeps every field in the panel\u2019s own flex flow', () => {
    // The flex-basis rules only reach a field directly inside the panel. Toggles
    // are the deliberate exception, in a `.chips-toggles` row inside a
    // `.chips-group`; anything deeper breaks the layout.
    render();
    for (const field of container.querySelectorAll('.field')) {
      const row = field.parentElement!;
      const ok = row === panel()
        || (row.matches('.chips-toggles')
          && row.parentElement?.matches('.chips-group') === true
          && row.parentElement.parentElement === panel());
      expect(ok, `${field.textContent} is nested where the stylesheet cannot reach it`)
        .toBe(true);
    }
  });

  it('puts the chip list inside the field, where the selector looks for it', () => {
    // Scoped, since single choices are chip rows too.
    render();
    const chips = fieldFor('Colours').querySelector('.chips') as HTMLElement;
    expect(chips.parentElement).toBe(fieldFor('Colours'));

    // Only a multi-select gets a full-width row; `chips-single` excludes the
    // single choice from that rule.
    const wide = '.panel .field:has(.chips:not(.chips-single))';
    expect(fieldFor('Colours').matches(wide)).toBe(true);
    expect(fieldFor('Size').matches(wide)).toBe(false);
    expect(fieldFor('Size').matches(':has(.chips-single)')).toBe(true);
    expect(fieldFor('Loud').matches(':has(.chips)')).toBe(false);
    expect(fieldFor('Loud').matches('.chips-toggles > .chip')).toBe(true);
    expect(fieldFor('Loud').closest('.chips-group')).not.toBeNull();
  });

  it('renders each kind of field as the control it describes', () => {
    render();
    expect(fieldFor('Size').querySelector('[role="radiogroup"]')).not.toBeNull();
    expect(fieldFor('Colours').querySelectorAll('.chip')).toHaveLength(3);
    // A pressable chip, not a checkbox, matching the multi-select.
    expect(fieldFor('Loud').getAttribute('aria-pressed')).toBe('false');
  });

  it('renders nothing but an empty panel for an exercise with no settings', () => {
    render([]);
    expect(panel()).not.toBeNull();
    expect(container.querySelectorAll('.field')).toHaveLength(0);
  });
});

// A single choice is a row of chips. Asserted through `role="radio"` and
// `aria-checked`, since the `on` class cannot express exactly-one-selected.
describe('a choice', () => {
  const chips = () => [...fieldFor('Size').querySelectorAll('[role="radio"]')];

  it('shows the option the settings are on, and only that one', () => {
    render();
    expect(chips().filter((c) => c.getAttribute('aria-checked') === 'true')
      .map((c) => c.textContent)).toEqual(['Medium']);
  });

  it('offers every option, labelled', () => {
    render();
    expect(chips().map((c) => c.textContent)).toEqual(['Small', 'Medium']);
  });

  it('applies the option that was picked', () => {
    render();
    act(() => { (chips()[0] as HTMLButtonElement).click(); });
    expect(changes).toEqual([{ ...START, size: 'small' }]);
  });

  it('does nothing when the chosen option is picked again', () => {
    // There is no none-selected state, so re-picking is not a toggle.
    render();
    act(() => { (chips()[1] as HTMLButtonElement).click(); });
    expect(changes).toEqual([]);
  });
});

describe('a multi-select', () => {
  it('marks the chosen options, and only those', () => {
    render();
    expect(chip('Red').className).toBe('chip on');
    expect(chip('Blue').className).toBe('chip on');
    expect(chip('Green').className).toBe('chip');
  });

  it('says what it is pressing, for a reader that cannot see the fill', () => {
    render();
    expect(chip('Red').getAttribute('aria-pressed')).toBe('true');
    expect(chip('Green').getAttribute('aria-pressed')).toBe('false');
  });

  it('adds an option without disturbing the others', () => {
    render();
    act(() => chip('Green').click());
    expect(changes).toEqual([{ ...START, colours: ['red', 'green', 'blue'] }]);
  });

  it('removes an option that was on', () => {
    render();
    act(() => chip('Red').click());
    expect(changes).toEqual([{ ...START, colours: ['blue'] }]);
  });

  it('stores the field’s own option order, not the order they were clicked', () => {
    // Otherwise equal sets round-trip as different lists and cannot be compared.
    render();
    act(() => chip('Red').click());
    act(() => chip('Red').click());
    expect(changes.at(-1)).toEqual({ ...START, colours: ['red', 'blue'] });
  });

  it('shows a refusal before the tap rather than after it', () => {
    // The field may reject an empty pool; the chip shows that as disabled
    // rather than silently ignoring the tap.
    settings = { ...START, colours: ['red'] };
    render();
    expect(chip('Red').disabled).toBe(true);
    expect(chip('Red').title).toMatch(/cannot be turned off/);

    act(() => chip('Red').click());
    expect(changes).toEqual([]);
    expect(chip('Red').className).toBe('chip on');
  });

  it('refuses only the chip that is actually holding the pool open', () => {
    render();
    for (const label of ['Red', 'Blue']) expect(chip(label).disabled).toBe(false);
    // An option that is off can always be turned on.
    expect(chip('Green').disabled).toBe(false);
  });

  it('frees the last chip again as soon as a second one is on', () => {
    settings = { ...START, colours: ['red'] };
    render();
    act(() => chip('Green').click());
    expect(chip('Red').disabled).toBe(false);
    expect(chip('Green').disabled).toBe(false);
  });

  it('leaves a field that refuses nothing entirely alone', () => {
    // The panel asks the field and imposes no non-empty rule of its own.
    const permissive: readonly SettingField<Demo>[] = [{
      kind: 'multi', id: 'colours', label: 'Colours',
      options: [{ id: 'red', label: 'Red' }, { id: 'blue', label: 'Blue' }],
      selected: (s) => s.colours,
      apply: (s, options) => ({ ...s, colours: options }),
    }];
    settings = { ...START, colours: ['red'] };
    render(permissive);
    expect(chip('Red').disabled).toBe(false);
    act(() => chip('Red').click());
    expect(changes).toEqual([{ ...START, colours: [] }]);
  });
});

describe('a toggle', () => {
  it('shows whether it is on, and applies a change either way', () => {
    render();
    const box = () => fieldFor('Loud');
    expect(box().getAttribute('aria-pressed')).toBe('false');

    act(() => (box() as HTMLButtonElement).click());
    expect(changes.at(-1)).toEqual({ ...START, loud: true });
    expect(box().getAttribute('aria-pressed')).toBe('true');

    act(() => (box() as HTMLButtonElement).click());
    expect(changes.at(-1)).toEqual({ ...START, loud: false });
  });
});

describe('every registered exercise type', () => {
  it('renders in this panel without the panel knowing anything about it', () => {
    expect(EXERCISE_TYPES.length).toBeGreaterThan(0);
    for (const definition of EXERCISE_TYPES) {
      act(() => root.render(
        <SettingsPanel
          fields={definition.settings.fields}
          settings={definition.settings.defaults}
          onChange={() => {}}
        />,
      ));
      // Only fields relevant at the defaults are drawn (`FieldRelevance`). The
      // filter has no settings-dependent branch, so one shape suffices here;
      // the predicates themselves are swept in `exercises/presentation.test.ts`.
      const shown = definition.settings.fields
        .filter((f) => f.relevant?.(definition.settings.defaults) !== false);
      expect(container.querySelectorAll('.field')).toHaveLength(shown.length);

      // Every control starts on a value the field offers.
      for (const field of shown) {
        if (field.kind !== 'multi') continue;
        const chosen = field.selected(definition.settings.defaults);
        expect(chosen.length).toBeGreaterThan(0);
        expect(fieldFor(field.label).querySelectorAll('.chip.on'))
          .toHaveLength(chosen.length);
      }
    }
  });
});
