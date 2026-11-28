// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react';
import { Field } from './controls';

// Every root this file mounts, unmounted after each test: a root left alive
// keeps React work scheduled past jsdom teardown and fails intermittently.
const mounted: Root[] = [];

afterEach(() => {
  act(() => { for (const root of mounted.splice(0)) root.unmount(); });
  document.body.replaceChildren();
});

function render(node: React.ReactElement): HTMLElement {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  mounted.push(root);
  act(() => { root.render(node); });
  return host;
}

describe('Field', () => {
  // `<label>` names exactly one control, so wrapping a row of chips made the
  // caption toggle the first chip.
  it('does not make its caption a control when it wraps a group', () => {
    const host = render(
      <Field label="Intervals" group>
        <button type="button">Unison</button>
        <button type="button">Minor 2nd</button>
      </Field>,
    );
    expect(host.querySelector('label')).toBeNull();
    const field = host.querySelector('.field')!;
    expect(field.getAttribute('role')).toBe('group');
    // Still named, and named for all of them rather than for the first.
    const labelledBy = field.getAttribute('aria-labelledby');
    expect(labelledBy).toBeTruthy();
    expect(host.querySelector(`#${CSS.escape(labelledBy!)}`)?.textContent).toBe('Intervals');
  });

  it('still uses a real label when it wraps one control', () => {
    const host = render(
      <Field label="Clef"><select><option>treble</option></select></Field>,
    );
    const label = host.querySelector('label');
    expect(label).not.toBeNull();
    expect(label!.querySelector('select')).not.toBeNull();
  });

  // The chip-row layout rule keys off `.panel .field:has(.chips)`.
  it('keeps the field class in both forms, which the layout rule needs', () => {
    for (const group of [true, false]) {
      const host = render(<Field label="x" group={group}><span className="chips" /></Field>);
      expect(host.querySelector('.field')).not.toBeNull();
    }
  });
});
