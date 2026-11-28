// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react';
import { Settings } from './Settings';

// Every root is unmounted after each test: a live root outlives jsdom's
// teardown and fails intermittently with `window is not defined`.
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

describe('the settings screen', () => {
  // The general rule (a caption over several controls is a group) is checked
  // for every screen in `../labelling.test.tsx`; this covers only this screen.
  it('captions Theme and Instrument as groups, not as labels', () => {
    const host = render(<Settings go={() => {}} />);
    expect(host.querySelectorAll('.field').length).toBeGreaterThan(3);
    const captions = [...host.querySelectorAll('.field[role="group"] > span')]
      .map((s) => s.textContent);
    expect(captions).toContain('Theme');
    expect(captions).toContain('Instrument');
  });
});
