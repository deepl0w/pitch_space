import { useEffect, useRef, type ReactNode } from 'react';

/** Open layers, innermost last, so Escape closes only the one on top. */
const layers: object[] = [];

/**
 * A layer over whatever is on screen, so the exercise underneath keeps its
 * round and audio. Escape and the backdrop both close it.
 */
export function Overlay({ label, onClose, children }: {
  label: string;
  onClose(): void;
  children: ReactNode;
}) {
  const done = useRef<HTMLButtonElement>(null);
  // Through a ref, so a fresh `onClose` does not re-register the layer.
  const close = useRef(onClose);
  useEffect(() => { close.current = onClose; }, [onClose]);

  useEffect(() => {
    const token = {};
    layers.push(token);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && layers.at(-1) === token) close.current();
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      layers.splice(layers.indexOf(token), 1);
    };
  }, []);

  // Focus moves into the layer and comes back where it was.
  useEffect(() => {
    const before = document.activeElement;
    done.current?.focus();
    return () => {
      if (before instanceof HTMLElement && before.isConnected) before.focus();
    };
  }, []);

  /*
    Lock the page underneath, or a wheel over the backdrop scrolls it. The
    padding replaces the hidden scrollbar's measured width so centred
    content does not jump; nested layers restore in order.
  */
  useEffect(() => {
    const root = document.documentElement;
    const gap = window.innerWidth - root.clientWidth;
    const scroll = root.style.overflow;
    const pad = root.style.paddingRight;
    root.style.overflow = 'hidden';
    if (gap > 0) root.style.paddingRight = `${gap}px`;
    return () => { root.style.overflow = scroll; root.style.paddingRight = pad; };
  }, []);

  return (
    <div
      className="overlay"
      role="dialog"
      aria-modal="true"
      aria-label={label}
      /* The backdrop only, not a click that bubbled out of the panel. */
      onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
    >
      <div className="overlay-panel">
        <button type="button" className="overlay-close" ref={done} onClick={onClose}>Done</button>
        {children}
      </div>
    </div>
  );
}
