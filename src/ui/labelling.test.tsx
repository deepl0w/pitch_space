// @vitest-environment jsdom
import { act, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { notBuiltSection } from '../testing/readme';
import { readdirSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Calibration } from './screens/Calibration';
import { Chords } from './screens/Chords';
import { CircleOfFifths } from './screens/CircleOfFifths';
import { Home } from './screens/Home';
import { DiagramPicker, Fretboard, Keyboard } from './notation/InstrumentDiagram';
import { parsePitch } from '../theory/pitch';
import { Intervals } from './screens/Intervals';
import { KeyChords } from './screens/KeyChords';
import { PracticeScreen } from './screens/PracticeScreen';
import { Rhythms } from './screens/Rhythms';
import { Scales } from './screens/Scales';
import { Settings } from './screens/Settings';
import { SettingsPanel } from './components/SettingsPanel';
import { ExerciseBoundary } from './components/ExerciseBoundary';
import { Overlay } from './components/Overlay';
import { ReferenceOverlay } from './components/ReferenceOverlay';
import { REFERENCE_MENU } from './menu';
import type { ReferenceRoute } from './reference';
import { EXERCISE_TYPES } from '../exercises/registry';
import type { AudioOut } from '../exercises/types';

// A caption over a row of chips must not be a `<label>` wrapping them, or
// pressing any chip activates the first. Asked of every screen rather than
// of `Field`, since the component can be right while a call site omits
// `group`. Only wrapping labels are checked; `<label for>` cannot capture a
// second control.

declare global {
  // oxlint-disable-next-line no-var
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

// The labelable elements that do something when activated. `<output>`,
// `<meter>` and `<progress>` are left out, or the volume slider's value
// readout would be a false positive.
const INTERACTIVE = 'button, input, select, textarea';

/** Silent, so a practice round can start without an AudioContext. */
const silent: AudioOut = { play: () => {}, stopAll: () => {} };

// Every screen this rule is asked of, keyed by path so the guard below can
// fail on a screen in `src/ui` missing from here.
const SCREENS: Record<string, () => ReactElement> = {
  'components/ExerciseBoundary.tsx': () => (
    <ExerciseBoundary><p>nothing is wrong</p></ExerciseBoundary>
  ),
  'screens/Calibration.tsx': () => <Calibration />,
  'screens/Chords.tsx': () => <Chords />,
  'screens/CircleOfFifths.tsx': () => <CircleOfFifths />,
  'components/Overlay.tsx': () => (
    <Overlay label="A layer" onClose={() => {}}><p>nothing is wrong</p></Overlay>
  ),
  // Reference pages opened from the menu, so a new page is covered.
  'components/ReferenceOverlay.tsx': () => (
    <>
      {REFERENCE_MENU.map((entry) => (
        <ReferenceOverlay
          key={entry.route}
          target={{ route: entry.route as ReferenceRoute, focus: '' }}
          onClose={() => {}}
        />
      ))}
    </>
  ),
  'notation/InstrumentDiagram.tsx': () => {
    const triad = ['C4', 'E4', 'G4'].map(parsePitch);
    return (
      <>
        <DiagramPicker />
        <Keyboard pitches={triad} root={triad[0]} label="C major" />
        <Fretboard pitches={triad} root={triad[0]} label="C major" marking="map" />
      </>
    );
  },
  'screens/Home.tsx': () => <Home go={() => {}} />,
  'screens/Intervals.tsx': () => <Intervals />,
  'screens/KeyChords.tsx': () => <KeyChords />,
  'screens/Rhythms.tsx': () => <Rhythms />,
  'screens/Scales.tsx': () => <Scales />,
  'screens/Settings.tsx': () => <Settings go={() => {}} />,
};

// Swept over the registry rather than rendered once: `SettingsPanel` with
// each exercise's field list, and `PracticeScreen` with each exercise.
const SWEPT: Record<string, () => ReactElement[]> = {
  'components/SettingsPanel.tsx': () => EXERCISE_TYPES.map((definition) => (
    <SettingsPanel
      key={definition.id}
      fields={definition.settings.fields}
      settings={definition.settings.defaults}
      onChange={() => {}}
    />
  )),
  'screens/PracticeScreen.tsx': () => EXERCISE_TYPES.map((definition) => (
    <PracticeScreen key={definition.id} exerciseId={definition.id} audio={silent} />
  )),
};

/** Deliberate exemptions, each with its reason beside it. */
const NOT_A_SCREEN: Record<string, string> = {
  'controls.tsx': 'The primitives the rule is about. `Field` is pinned at the '
    + 'component by controls.test.tsx; what this file adds is the call sites.',
  'notation/Score.tsx': 'Draws a stave. It has no caption and no control, and '
    + 'mounting it would need a spec invented here for nothing to be asked of.',
  'components/DebugColours.tsx': 'A development workbench, removed from a '
    + 'production build by `import.meta.env.DEV`, so it is not a screen anybody '
    + 'using the app can reach. Its controls carry their own `aria-label` — the '
    + 'token they set — which is the one caption that would be useful here, and '
    + 'a shared one above a list of twelve different colours would not be.',
};

let root: Root | null = null;
let container: HTMLDivElement;

beforeEach(() => {
  container = document.createElement('div');
  document.body.append(container);
});

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  container.remove();
});

function render(node: ReactElement): HTMLElement {
  root ??= createRoot(container);
  act(() => root!.render(node));
  return container;
}

/** The captions that are a control for one of the things they caption. */
function remoteControls(host: HTMLElement): { caption: string; controls: number }[] {
  return [...host.querySelectorAll('label')]
    .map((label) => ({
      caption: label.querySelector('span')?.textContent
        ?? label.textContent?.trim().slice(0, 40)
        ?? '(unnamed)',
      controls: label.querySelectorAll(INTERACTIVE).length,
    }))
    .filter((found) => found.controls > 1);
}

describe('a caption over several controls', () => {
  for (const [file, screen] of Object.entries(SCREENS)) {
    it(`is a group, not a label, in ${file}`, () => {
      expect(remoteControls(render(screen()))).toEqual([]);
    });
  }

  for (const [file, screens] of Object.entries(SWEPT)) {
    it(`is a group, not a label, in ${file} for every exercise`, () => {
      const nodes = screens();
      // Population guard, so an empty registry cannot pass vacuously.
      expect(nodes.length).toBe(EXERCISE_TYPES.length);
      expect(EXERCISE_TYPES.length).toBeGreaterThan(1);
      for (const node of nodes) expect(remoteControls(render(node))).toEqual([]);
    });
  }

  /** The filesystem, not the hand-written list, decides what must be covered. */
  it('is asked of every screen in src/ui, or excused by name', () => {
    // `fileURLToPath`, not `new URL('.', import.meta.url).pathname`: under jsdom
    // the DOM's `URL` resolves against the document base and yields `/src/ui`.
    const here = dirname(fileURLToPath(import.meta.url));
    const found: string[] = [];
    const walk = (dir: string) => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const path = join(dir, entry.name);
        if (entry.isDirectory()) walk(path);
        else if (entry.name.endsWith('.tsx') && !entry.name.endsWith('.test.tsx')) {
          found.push(relative(here, path));
        }
      }
    };
    walk(here);

    const covered = new Set([
      ...Object.keys(SCREENS), ...Object.keys(SWEPT), ...Object.keys(NOT_A_SCREEN),
    ]);
    expect(found.filter((file) => !covered.has(file))).toEqual([]);
    // A rename must not leave a screen unchecked with every case green.
    expect([...covered].filter((file) => !found.includes(file))).toEqual([]);
  });

  /** Guard: a screen that rendered nothing would satisfy every case above. */
  it('is asked of screens that actually drew their controls', () => {
    for (const [file, screen] of Object.entries(SCREENS)) {
      const host = render(screen());
      if (file === 'components/ExerciseBoundary.tsx') continue; // Draws its child.
      expect(host.querySelectorAll(INTERACTIVE).length, `${file} drew no controls`)
        .toBeGreaterThan(0);
    }
  });
});

// Anything a keyboard or screen reader meets, native or not. Wider than
// `INTERACTIVE`: the circle's wedges are `path` elements with `role="button"`.
const CONTROLS = '[role="button"], [role="radio"], [role="checkbox"], [tabindex], '
  + 'button, input, select, textarea, a[href]';

/** Roles that take an element's subtree out of the accessibility tree with it. */
const HIDES_ITS_CHILDREN = ['img', 'presentation', 'none'];

// What a reader would hear this control called. A deliberate simplification
// of the accessible name computation: `aria-label`/`aria-labelledby`, then
// a wrapping label, then the element's own text.
function accessibleName(element: Element): string {
  const labelledBy = element.getAttribute('aria-labelledby');
  if (labelledBy) {
    const target = element.ownerDocument.getElementById(labelledBy);
    if (target?.textContent?.trim()) return target.textContent.trim();
  }
  const own = (element.getAttribute('aria-label')
    ?? element.getAttribute('title')
    ?? element.textContent
    ?? '').trim();
  if (own) return own;

  // A form control named by a wrapping `<label>`, e.g. inside `<Field>`.
  const wrapping = element.closest('label');
  if (wrapping?.textContent?.trim()) return wrapping.textContent.trim();
  if (element.id) {
    const forIt = element.ownerDocument.querySelector(`label[for="${element.id}"]`);
    if (forIt?.textContent?.trim()) return forIt.textContent.trim();
  }
  return '';
}

function controlsIn(host: HTMLElement): Element[] {
  return [...host.querySelectorAll(CONTROLS)];
}

// Every control must be reachable without a pointer: in the accessibility
// tree, focusable and named. `role="img"` over interactive content is the
// contradiction checked, not the role itself; the stave is correctly an img.
describe('a control a pointer is not required for', () => {
  // Rendered on first use: the shared container is made in `beforeEach`.
  /** A root per screen, so none of them outlives the file. */
  const rendered: Root[] = [];
  afterAll(() => { act(() => { for (const root of rendered.splice(0)) root.unmount(); }); });

  let screens: { file: string; controls: Element[] }[] | null = null;
  const hosts = () => {
    screens ??= Object.entries(SCREENS).map(([file, screen]) => {
      const host = document.createElement('div');
      document.body.append(host);
      const root = createRoot(host);
      // Kept for `afterAll`; the controls are read once and held.
      rendered.push(root);
      act(() => { root.render(screen()); });
      return { file, controls: controlsIn(host) };
    });
    return screens;
  };

  it('exists in numbers on the screens this is asked of', () => {
    // Population guard over controls, not screens: empty pages would pass.
    const total = hosts().reduce((sum, h) => sum + h.controls.length, 0);
    expect(total, 'no controls found at all — the selector or the screens broke')
      .toBeGreaterThan(50);
    // The wheel's custom controls are what no tag-name selector would see.
    const wheel = hosts().find((h) => h.file === 'screens/CircleOfFifths.tsx');
    expect(wheel?.controls.length, 'the circle of fifths has no reachable wedges')
      .toBeGreaterThan(20);
  });

  it('can be reached by a keyboard', () => {
    const unreachable = hosts().flatMap(({ file, controls }) => controls
      // An element given a role must also be given the tab stop.
      .filter((c) => !/^(button|input|select|textarea|a)$/i.test(c.tagName))
      .filter((c) => c.getAttribute('tabindex') === null)
      .map((c) => `${file}: <${c.tagName.toLowerCase()} role=${c.getAttribute('role')}>`));
    expect(unreachable, 'a control with a role and no tab stop').toEqual([]);
  });

  it('is called something', () => {
    const nameless = hosts().flatMap(({ file, controls }) => controls
      .filter((c) => accessibleName(c) === '')
      .map((c) => `${file}: <${c.tagName.toLowerCase()} role=${c.getAttribute('role')}>`));
    expect(nameless, 'a control a reader would hear announced as nothing').toEqual([]);
  });

  it('is not inside something that hides it', () => {
    const hidden = hosts().flatMap(({ file, controls }) => controls
      .filter((control) => {
        for (let at = control.parentElement; at; at = at.parentElement) {
          if (at.getAttribute('aria-hidden') === 'true') return true;
          const role = at.getAttribute('role');
          if (role && HIDES_ITS_CHILDREN.includes(role)) return true;
        }
        return false;
      })
      .map((c) => `${file}: ${accessibleName(c) || c.tagName.toLowerCase()}`));
    expect(hidden, 'a control inside an element that takes it out of the tree')
      .toEqual([]);
  });
});

// The README's "export and import are not built" claim, checked as the
// absence of such a control on any screen. Only the likely wordings are
// caught, so this is not proof that no export exists.
describe('what the README says is not built', () => {
  /** How a control offering to take your history away would most likely read. */
  const TAKES_HISTORY_AWAY = /\b(export|import|download|back ?up|restore)\b/i;

  it('offers no export or import, while it says it does not', () => {
    const offered = Object.entries(SCREENS).flatMap(([file, screen]) =>
      controlsIn(render(screen()))
        .map((control) => ({ file, name: `${control.textContent ?? ''} ${control.getAttribute('aria-label') ?? ''}`.trim() }))
        .filter(({ name }) => TAKES_HISTORY_AWAY.test(name)));

    const listed = /export and import/i.test(notBuiltSection());

    if (offered.length > 0) {
      expect(listed, `${offered[0].file} offers "${offered[0].name}" and the README still calls it unbuilt`)
        .toBe(false);
    } else {
      expect(listed, 'nothing offers export or import and the README no longer says so').toBe(true);
    }
  });

  it('is asking it of the screens, not of an empty list', () => {
    const controls = Object.values(SCREENS)
      .reduce((n, screen) => n + controlsIn(render(screen())).length, 0);
    expect(controls, 'no screen rendered a control, so the sweep asked nothing')
      .toBeGreaterThan(20);
  });
});
