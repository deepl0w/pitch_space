import { Fragment, useEffect, useRef, useState } from 'react';
import { settingsStore, useSettings } from '../../state/settingsStore';

/**
 * A colour picker for every token the app paints with, in development only.
 *
 * `import.meta.env.DEV` is compile-time, so a production build drops this
 * component and its styles (held here, not in `index.css`, for that reason).
 * Tokens are read from the live stylesheet rather than listed, so a new
 * colour appears without editing this file.
 */
// Tokens an edit applies to both themes at once. Empty: the palettes are
// independent, so by default an edit reaches only the theme on screen.
const SHARED: readonly string[] = [];

type Painted = 'light' | 'dark';
type Overrides = Record<Painted, Record<string, string>>;

/**
 * Storage key for the workbench state, so edits survive a reload.
 * Both overrides and slider positions are kept: an HSL triple does not
 * round-trip through an 8-bit hex.
 */
const KEPT = 'pitch-space.debug-colours';

interface Kept { overrides: Overrides; dialled: Record<string, Hsl> }

const NOTHING: Kept = { overrides: { light: {}, dark: {} }, dialled: {} };

function readKept(): Kept {
  try {
    const raw = localStorage.getItem(KEPT);
    if (raw === null) return NOTHING;
    const got = JSON.parse(raw) as Partial<Kept>;
    return {
      overrides: {
        light: got.overrides?.light ?? {},
        dark: got.overrides?.dark ?? {},
      },
      dialled: got.dialled ?? {},
    };
  } catch {
    // Private windows and blocked site data both throw.
    return NOTHING;
  }
}

/** The same record without one key. */
function omit<T>(from: Record<string, T>, key: string): Record<string, T> {
  const { [key]: _gone, ...rest } = from;
  return rest;
}

/**
 * The overrides as CSS, mirroring how `index.css` declares its palettes:
 * a theme is reached both by `data-theme` and by the media query.
 */
function sheetFor(overrides: Overrides): string {
  const body = (which: Painted) => Object.entries(overrides[which])
    .map(([name, value]) => `${name}: ${value};`)
    .join(' ');
  const light = body('light');
  const dark = body('dark');
  return [
    light && `:root[data-theme="light"] { ${light} }`,
    light && `@media (prefers-color-scheme: light) { :root:not([data-theme="dark"]) { ${light} } }`,
    dark && `:root[data-theme="dark"] { ${dark} }`,
    dark && `@media (prefers-color-scheme: dark) { :root:not([data-theme="light"]) { ${dark} } }`,
  ].filter(Boolean).join('\n');
}

const STYLE = `
.debug-open {
  position: fixed; inset-block-end: 1rem; inset-inline-start: 1rem;
  z-index: 50; opacity: 0.55; font-size: 0.75rem;
}
.debug-open:hover { opacity: 1; }
.debug-panel {
  position: fixed; inset-block-end: 1rem; inset-inline-start: 1rem;
  z-index: 50; max-block-size: 70vh; overflow-y: auto;
  inline-size: min(30rem, calc(100vw - 2rem));
  background: var(--surface); border: 1px solid var(--line);
  border-radius: 10px; padding: 0.8rem;
  box-shadow: 0 8px 28px rgb(0 0 0 / 0.28);
}
.debug-head { display: flex; align-items: center; gap: 0.5rem; flex-wrap: wrap; }
.debug-head > strong { margin-inline-end: auto; }
.debug-head button { font-size: 0.75rem; padding: 0.3rem 0.6rem; }
.debug-themes { display: flex; gap: 0.2rem; }
.debug-themes button {
  font-size: 0.7rem; padding: 0.25rem 0.45rem;
  background: transparent; color: var(--muted); border-color: var(--line);
}
.debug-themes button.on { background: var(--accent); color: var(--bg); border-color: transparent; }
.debug-tokens { list-style: none; margin: 0.6rem 0 0; padding: 0; }
.debug-tokens > li {
  display: flex; align-items: center; gap: 0.5rem; padding-block: 0.25rem;
}
.debug-tokens code { font-size: 0.78rem; color: var(--muted); white-space: nowrap; }
/* Nothing in the panel may make it wider than it is: a horizontal scrollbar
   under a column of colours is a scrollbar nobody will find. */
.debug-panel, .debug-tokens > li { overflow-x: hidden; }
.debug-panel .debug-tokens input[type="color"] {
  flex: none; inline-size: 2rem; block-size: 1.6rem; padding: 0;
  border: 1px solid var(--line); border-radius: 4px; background: none;
}
/* Specific enough to beat the stylesheet's own input rules, which carry an
   attribute selector and therefore outrank a single class. A plain
   .debug-hex was being ignored entirely — the field kept the app's font and
   width and clipped the last character of every colour. */
.debug-panel input.debug-hex {
  inline-size: 8rem; flex: none;
  font-family: ui-monospace, monospace; font-size: 0.78rem;
  padding: 0.2rem 0.35rem;
}
.debug-name {
  background: none; border: none; padding: 0; margin: 0;
  color: inherit; cursor: pointer; text-align: start;
  margin-inline-end: auto;
}
/* .debug-tokens > li is the more specific selector and was flexing these
   sideways, so the three sliders sat in a row and the last one left the
   panel. Matched at the same specificity plus the class, so this wins. */
.debug-tokens > li.debug-sliders { display: block; padding: 0.2rem 0 0.6rem; }
.debug-sliders label {
  display: flex; align-items: center; gap: 0.5rem;
  font-size: 0.72rem; color: var(--muted);
  padding-block: 0.1rem;
}
.debug-sliders label > span { inline-size: 1rem; }
.debug-sliders input[type="range"] { flex: 1 1 auto; min-inline-size: 0; }
.debug-sliders output { inline-size: 3rem; text-align: end; }
`;

export function DebugColours() {
  const [open, setOpen] = useState(false);
  // Through the store, so the toggle uses the same mechanism as Settings and
  // the app's own effect does not undo it.
  const theme = useSettings((s) => s.doc.appearance.theme);
  const [tokens, setTokens] = useState<readonly string[]>([]);
  const [values, setValues] = useState<Record<string, string>>({});
  /**
   * Half-typed text for the field with the cursor. Holds at most one field;
   * every other field follows the page, or the panel goes stale.
   */
  const [typed, setTyped] = useState<Record<string, string>>({});

  /** Which field has the cursor, so its half-typed text is not thrown away. */
  const editing = useRef<string | null>(null);
  const [tuning, setTuning] = useState<string | null>(null);
  // The slider positions per theme and token. A hex cannot hold them without
  // re-quantising untouched sliders. Dropped when the hex field is typed into.
  const [dialled, setDialled] = useState<Record<string, Hsl>>(() => readKept().dialled);
  const [overrides, setOverrides] = useState<Overrides>(() => readKept().overrides);

  // Written on every change, because the reload that loses them is often accidental.
  useEffect(() => {
    try {
      localStorage.setItem(KEPT, JSON.stringify({ overrides, dialled }));
    } catch { /* see `readKept` */ }
  }, [overrides, dialled]);
  // Under `system`, an edit belongs to whichever palette the device shows.
  const showing: Painted = theme === 'system'
    ? (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light')
    : theme;

  useEffect(() => {
    if (!open) return undefined;
    // Read after a frame: a child's effects run before its parent's, so
    // reading now would catch the previous theme still applied.
    const frame = requestAnimationFrame(() => {
      const names = colourTokens();
      setTokens(names);
      const current = Object.fromEntries(
        names.map((name) => [name, currentValue(name) ?? '#000000']),
      );
      setValues(current);
      // Only the field with the cursor keeps its text; see `typed`.
      const held = editing.current;
      setTyped((was) => (held !== null && held in was ? { [held]: was[held] } : {}));
    });
    return () => { cancelAnimationFrame(frame); };
    // `overrides` too, because the palette is derived and other tokens follow.
  }, [open, theme, overrides]);

  /**
   * Apply an override to the theme being looked at. Kept per theme and emitted
   * as a stylesheet, since an inline style on `:root` would hit both themes.
   */
  function change(name: string, value: string) {
    setOverrides((was) => (SHARED.includes(name)
      ? {
        light: { ...was.light, [name]: value },
        dark: { ...was.dark, [name]: value },
      }
      : { ...was, [showing]: { ...was[showing], [name]: value } }));
    setTyped((was) => ({ ...was, [name]: value }));
  }

  /** Where a token's sliders stand: what was dialled, or the colour it is. */
  function dialOf(name: string): Hsl {
    return dialled[`${showing}:${name}`] ?? hslOf(values[name] ?? '#000000');
  }

  /**
   * Move one slider, keeping the other two exactly where they were.
   * The triple is stored, not recomputed from the hex, so the others do not drift.
   */
  function turn(name: string, part: keyof Hsl, to: number) {
    const next = { ...dialOf(name), [part]: to };
    setDialled((was) => ({ ...was, [`${showing}:${name}`]: next }));
    change(name, hexOfHsl(next));
  }

  /** What is in the hex field, which may not yet be a colour. */
  function type(name: string, text: string) {
    setTyped((was) => ({ ...was, [name]: text }));
    const full = text.startsWith('#') ? text : `#${text}`;
    if (!/^#[0-9a-f]{6}$/i.test(full)) return;
    // A typed colour wins, so the sliders move to it.
    setDialled((was) => omit(was, `${showing}:${name}`));
    change(name, full);
  }

  function reset() {
    setOverrides({ light: {}, dark: {} });
    setDialled({});
    try { localStorage.removeItem(KEPT); } catch { /* see `readKept` */ }
  }

  if (!open) {
    return (
      <>
        <style>{STYLE}</style>
        {/* Painted while closed too: closing the panel is not undoing it. */}
        <style>{sheetFor(overrides)}</style>
        <button type="button" className="debug-open" onClick={() => { setOpen(true); }}>
          Colours
        </button>
      </>
    );
  }

  return (
    <div className="debug-panel">
      <style>{STYLE}</style>
      <style>{sheetFor(overrides)}</style>
      <div className="debug-head">
        <strong>Colours</strong>
        <span className="debug-themes" role="group" aria-label="Theme">
          {(['system', 'light', 'dark'] as const).map((option) => (
            <button
              key={option}
              type="button"
              className={option === theme ? 'on' : undefined}
              aria-pressed={option === theme}
              onClick={() => { settingsStore.getState().setAppearance({ theme: option }); }}
            >
              {option}
            </button>
          ))}
        </span>
        <button type="button" onClick={reset}>Reset</button>
        <button type="button" onClick={() => { void copy(values); }}>Copy CSS</button>
        <button type="button" onClick={() => { setOpen(false); }}>Close</button>
      </div>
      <p className="secondary">
        Development only. Changes are kept on this device and survive a
        reload; Reset puts the palette back.
      </p>
      <ul className="debug-tokens">
        {tokens.map((name) => (
          <Fragment key={name}>
          <li>
            <input
              type="color"
              value={values[name] ?? '#000000'}
              onChange={(e) => { change(name, e.target.value); }}
              aria-label={name}
            />
            {/* Applied only once it parses, so the token does not blank mid-typing. */}
            <input
              type="text"
              className="debug-hex"
              value={typed[name] ?? values[name] ?? ''}
              spellCheck={false}
              onFocus={() => { editing.current = name; }}
              // Half-typed text belongs to the field only while it has focus; see `typed`.
              onBlur={() => {
                if (editing.current === name) editing.current = null;
                setTyped((was) => omit(was, name));
              }}
              onChange={(e) => { type(name, e.target.value); }}
              aria-label={`${name} hex`}
            />
            <button
              type="button"
              className="debug-name"
              onClick={() => { setTuning(tuning === name ? null : name); }}
              aria-expanded={tuning === name}
            >
              <code>{name}</code>
            </button>
          </li>
          {tuning === name && (
            <li className="debug-sliders">
              {HSL_PARTS.map(({ key, label, max, unit }) => (
                <label key={key}>
                  <span>{label}</span>
                  <input
                    type="range"
                    min={0}
                    max={max}
                    value={Math.round(dialOf(name)[key])}
                    onChange={(e) => { turn(name, key, Number(e.target.value)); }}
                  />
                  <output>{Math.round(dialOf(name)[key])}{unit}</output>
                </label>
              ))}
            </li>
          )}
          </Fragment>
        ))}
      </ul>
    </div>
  );
}

/** The three parts of a colour anyone adjusts by hand. */
const HSL_PARTS = [
  { key: 'h', label: 'H', max: 360, unit: '\u00b0' },
  { key: 's', label: 'S', max: 100, unit: '%' },
  { key: 'l', label: 'L', max: 100, unit: '%' },
] as const;

interface Hsl { h: number; s: number; l: number }

/** `#rrggbb` to hue, saturation and lightness. */
function hslOf(hex: string): Hsl {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  const span = max - min;
  if (span === 0) return { h: 0, s: 0, l: l * 100 };
  const s = span / (1 - Math.abs(2 * l - 1));
  const h = max === r
    ? ((g - b) / span + (g < b ? 6 : 0))
    : max === g ? (b - r) / span + 2 : (r - g) / span + 4;
  return { h: h * 60, s: s * 100, l: l * 100 };
}

/** And back, so a slider's value becomes a token the page can use. */
function hexOfHsl({ h, s, l }: Hsl): string {
  const sat = s / 100;
  const light = l / 100;
  const c = (1 - Math.abs(2 * light - 1)) * sat;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = light - c / 2;
  const [r, g, b] = h < 60 ? [c, x, 0]
    : h < 120 ? [x, c, 0]
      : h < 180 ? [0, c, x]
        : h < 240 ? [0, x, c]
          : h < 300 ? [x, 0, c] : [c, 0, x];
  return `#${[r, g, b]
    .map((v) => Math.round((v + m) * 255).toString(16).padStart(2, '0'))
    .join('')}`;
}

/**
 * Every custom property declared on `:root` whose value is a colour.
 * Cross-origin sheets throw on `cssRules`, so each is tried separately.
 */
function colourTokens(): string[] {
  const names = new Set<string>();
  for (const sheet of [...document.styleSheets]) {
    let rules: CSSRuleList;
    try {
      rules = sheet.cssRules;
    } catch {
      continue;
    }
    for (const rule of [...rules]) collect(rule, names);
  }
  return [...names].filter(isColour).sort();
}

function collect(rule: CSSRule, into: Set<string>): void {
  if (rule instanceof CSSStyleRule) {
    for (const property of [...rule.style]) {
      if (property.startsWith('--')) into.add(property);
    }
  }
  // Media blocks hold the dark palette, so walk into them.
  if (rule instanceof CSSGroupingRule) {
    for (const inner of [...rule.cssRules]) collect(inner, into);
  }
}

function isColour(name: string): boolean {
  return currentValue(name) !== null;
}

/**
 * The colour a token comes out as, painted and read back, or null if it is
 * not a colour. Asked of the browser rather than parsed, because most tokens
 * are `color-mix` expressions; a canvas turns the result into sRGB bytes.
 */
function currentValue(name: string): string | null {
  // Painted under two different inherited colours: an invalid `var()` falls
  // back to inherit, so a non-colour (e.g. a length) differs between them.
  const painted = paintedUnder(name, 'rgb(1, 2, 3)');
  if (painted === null) return null;
  if (painted !== paintedUnder(name, 'rgb(254, 253, 252)')) return null;

  const canvas = document.createElement('canvas');
  canvas.width = 1;
  canvas.height = 1;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (ctx === null) return null;
  // A non-colour leaves `fillStyle` at its default.
  ctx.fillStyle = '#000000';
  ctx.fillStyle = painted;
  ctx.fillRect(0, 0, 1, 1);
  const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data;
  return `#${[r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('')}`;
}

/** What `var(name)` computes to inside a parent of the given colour. */
function paintedUnder(name: string, inherited: string): string | null {
  const parent = document.createElement('span');
  parent.style.color = inherited;
  const probe = document.createElement('span');
  probe.style.color = `var(${name})`;
  parent.append(probe);
  document.body.append(parent);
  const painted = getComputedStyle(probe).color;
  parent.remove();
  return painted === '' || painted === 'rgba(0, 0, 0, 0)' ? null : painted;
}

async function copy(values: Record<string, string>): Promise<void> {
  const css = Object.entries(values).map(([name, value]) => `  ${name}: ${value};`).join('\n');
  try {
    await navigator.clipboard.writeText(`:root {\n${css}\n}`);
  } catch {
    // No clipboard permission in some contexts; the values are on screen.
  }
}
