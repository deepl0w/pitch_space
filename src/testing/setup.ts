/**
 * Test setup, loaded for every environment.
 *
 * jsdom has no canvas `getContext` without the native `canvas` package, and
 * VexFlow asks one for text metrics; a stub avoids a native build and floods
 * of "Not implemented" errors. ResizeObserver is stubbed so components that
 * measure themselves still draw.
 */
import { TestResizeObserver } from './resizeObserver';
import { installMatchMedia } from './colourScheme';
if (typeof HTMLCanvasElement !== 'undefined') {
  const approximate = { width: 0 } as TextMetrics;
  HTMLCanvasElement.prototype.getContext = function getContext() {
    return {
      measureText: (text: string) => ({ ...approximate, width: text.length * 8 }),
      font: '',
      fillText: () => {},
      strokeText: () => {},
      save: () => {},
      restore: () => {},
      beginPath: () => {},
      closePath: () => {},
      moveTo: () => {},
      lineTo: () => {},
      stroke: () => {},
      fill: () => {},
      scale: () => {},
      translate: () => {},
    } as unknown as CanvasRenderingContext2D;
  } as unknown as typeof HTMLCanvasElement.prototype.getContext;
}

if (typeof globalThis.ResizeObserver === 'undefined' && typeof document !== 'undefined') {
  globalThis.ResizeObserver = TestResizeObserver;
}

/**
 * jsdom has no `matchMedia`, which Score uses to redraw on theme change. The
 * stub starts light and keeps listeners, so tests can call `setDarkScheme`.
 */
if (typeof window !== 'undefined' && typeof window.matchMedia !== 'function') {
  installMatchMedia();
}
