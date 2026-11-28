import { useEffect, useRef, useState } from 'react';
import { drawScore, type ScoreLayout, type ScoreSpec } from '../../exercises/render/toVexflow';

/**
 * A VexFlow stave. One effect owns the host node's children entirely, so React
 * never reconciles inside it and VexFlow never sees a node React will replace.
 */
export function Score({ spec, height, onLayout, cursorX, lit }: {
  spec: ScoreSpec;
  height?: number;
  /** Where the engraver put each note, after every draw including resizes; keep the newest. */
  onLayout?: (layout: ScoreLayout) => void;
  /**
   * Draw a playback cursor at this x, in `onLayout`'s pixels; null draws none.
   * Owned here because only this component knows the stave's height.
   */
  cursorX?: number | null;
  /** The note sounding now, by index, lit by a class rather than a redraw; null lights none. */
  lit?: number | null;
}) {
  const host = useRef<HTMLDivElement>(null);
  const placed = useRef<ScoreLayout['notes']>([]);
  const [stave, setStave] = useState<ScoreLayout['stave'] | null>(null);
  const [width, setWidth] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [scheme, setScheme] = useState(0);

  // Ink is read from the stylesheet at draw time (VexFlow's SVG cannot be
  // recoloured with CSS), so a theme change bumps `scheme` to force a redraw.
  useEffect(() => {
    const bump = () => setScheme((n) => n + 1);
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    media.addEventListener('change', bump);
    // An explicit theme choice sets `data-theme` and fires no media query.
    const root = new MutationObserver(bump);
    root.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-theme'],
    });
    return () => {
      media.removeEventListener('change', bump);
      root.disconnect();
    };
  }, []);

  // Redrawn at the measured width rather than scaled.
  useEffect(() => {
    const node = host.current;
    if (!node) return;
    const observer = new ResizeObserver(([entry]) => {
      setWidth(Math.max(320, Math.floor(entry.contentRect.width)));
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const node = host.current;
    if (!node || width === 0) return;
    const style = getComputedStyle(node);
    const token = (name: string) => style.getPropertyValue(name).trim();
    const colour = token('--score-ink') || undefined;
    // `var()` colours are resolved here: VexFlow writes presentation
    // attributes, which do not accept `var()`.
    const resolved = {
      ...spec,
      notes: spec.notes.map((note) => {
        const match = /^var\(\s*(--[\w-]+)\s*\)$/.exec(note.colour ?? '');
        return match ? { ...note, colour: token(match[1]) || undefined } : note;
      }),
    };
    try {
      const layout = drawScore(node, resolved, { width, height, colour });
      placed.current = layout.notes;
      onLayout?.(layout);
      // oxlint-disable-next-line react/set-state-in-effect
      setStave(layout.stave);
      // VexFlow is the external system this effect synchronises with.
      // oxlint-disable-next-line react/set-state-in-effect
      setError(null);
    } catch (cause) {
      // Shown on the page, not only the console.
      node.replaceChildren();
      // oxlint-disable-next-line react/set-state-in-effect
      setStave(null);
      // oxlint-disable-next-line react/set-state-in-effect
      setError(cause instanceof Error ? cause.message : String(cause));
    }
  }, [spec, width, height, scheme, onLayout]);

  // Re-run after every draw (`stave` is new each time), which drops the class.
  useEffect(() => {
    for (const note of placed.current) note.element?.classList.remove('score-lit');
    if (lit == null) return;
    placed.current[lit]?.element?.classList.add('score-lit');
  }, [lit, stave]);

  return (
    <div className="score">
      <div ref={host} className="score-host">
        {/* VexFlow owns this node and wipes it on each draw, so the cursor is a sibling. */}
      </div>
      {cursorX != null && stave && (
        <div
          className="score-cursor"
          style={{
            left: `${cursorX}px`,
            top: `${stave.top - 8}px`,
            height: `${stave.bottom - stave.top + 16}px`,
          }}
        />
      )}
      {error && <p className="score-error">Could not engrave: {error}</p>}
    </div>
  );
}
