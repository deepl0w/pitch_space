import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { Voice } from '../audio/output/synth';
// From the leaf that holds the contract, not from the module that owns the
// `AudioContext`: `import type` is erased and a value import is not.
import { SPECTRUM_BANDS } from '../audio/output/spectrum';

/**
 * The listening half of a question, in the same box the reading half uses.
 *
 * The bars draw the real output (or the microphone while answering) through
 * a band-level callback, so nothing here touches an `AudioContext`. Without
 * an analyser the CSS keyframe animation is the fallback.
 */
export function SoundBox({
  voices, onPlay, onStop, playedAt, spectrum, staff, label = 'Play it', note,
  listening = false, listenSpectrum,
}: {
  /** The passage about to sound, read only for how long it lasts. */
  voices: readonly Voice[];
  onPlay: () => void;
  onStop: () => void;
  /**
   * Changes every time the passage is sounded, including by the screen.
   * The box cannot own "is it playing": a question also sounds itself on Start.
   */
  playedAt: number;
  /** The answer's stave, once there is one, shown in place of the wave. */
  staff?: ReactNode;
  /** Fills an array with the output's band levels, or returns false if it cannot. */
  spectrum?: (into: Uint8Array<ArrayBuffer>) => boolean;
  /** A take is open: the box draws the player's input instead of the output. */
  listening?: boolean;
  /** The input's band levels while `listening`; see `AudioIn.spectrum`. */
  listenSpectrum?: (into: Uint8Array<ArrayBuffer>) => boolean;
  label?: string;
  /** A word about the question — "ascending", "two octaves" — beside the bars. */
  note?: string;
}) {
  const [playing, setPlaying] = useState(false);
  const until = useRef<ReturnType<typeof setTimeout> | null>(null);
  const wave = useRef<HTMLDivElement | null>(null);
  const [bars, setBars] = useState(MIN_BARS);
  const [drawn, setDrawn] = useState(false);

  // Refs, not dependencies: prompts build `voices` inline, so depending on it
  // restarted the wave on every re-render.
  const latest = useRef(voices);
  const tap = useRef(spectrum);
  useEffect(() => {
    latest.current = voices;
    tap.current = listening ? listenSpectrum : spectrum;
  });

  const drawing = playing || listening;

  // As many bars as the row fits. A ResizeObserver, because the row changes
  // width when a neighbouring panel opens, which no window resize reports.
  useEffect(() => {
    const element = wave.current;
    if (element === null || typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(([entry]) => {
      const width = entry.contentRect.width;
      setBars(Math.max(MIN_BARS, Math.floor(width / BAR_PITCH)));
    });
    observer.observe(element);
    return () => { observer.disconnect(); };
  }, []);

  // A new press starts the wave in this render; the effect only ends it.
  const [seenPlay, setSeenPlay] = useState(0);
  if (seenPlay !== playedAt) {
    setSeenPlay(playedAt);
    if (playedAt !== 0) setPlaying(true);
  }

  useEffect(() => {
    if (playedAt === 0) return undefined;
    const timer = setTimeout(() => { setPlaying(false); }, lasts(voices) * 1000);
    until.current = timer;
    // Cleared on replay, or the earlier press's timer ends the new wave early.
    return () => { clearTimeout(timer); };
    // `playedAt` alone: see `latest` above.
    // oxlint-disable-next-line exhaustive-deps
  }, [playedAt]);

  /**
   * Draw the levels straight onto the bars through the DOM, not state, so
   * the prompt is not re-rendered every frame; `scaleY` keeps it compositor-only.
   */
  useEffect(() => {
    const element = wave.current;
    const read = listening ? listenSpectrum : tap.current;
    if (!drawing || element === null || read === undefined) return undefined;
    if (typeof requestAnimationFrame !== 'function') return undefined;

    const bands = new Uint8Array(SPECTRUM_BANDS);
    let frame = 0;
    let live = true;
    // Set only when it changes, to avoid a setState per frame.
    let showing = false;

    const paint = () => {
      if (!live) return;
      frame = requestAnimationFrame(paint);
      if (!read(bands)) {
        // No analyser: hand the row back to the keyframe.
        if (showing) { showing = false; setDrawn(false); }
        return;
      }
      if (!showing) { showing = true; setDrawn(true); }
      const spans = element.children;
      for (let i = 0; i < spans.length; i += 1) {
        const band = bands[Math.floor((i * SPECTRUM_BANDS) / spans.length)] ?? 0;
        const span = spans[i] as HTMLElement;
        span.style.transform = `scaleY(${1 + (band / 255) * (TALLEST / SHORTEST - 1)})`;
      }
    };
    frame = requestAnimationFrame(paint);

    return () => {
      live = false;
      cancelAnimationFrame(frame);
      setDrawn(false);
      for (const span of [...element.children]) (span as HTMLElement).style.transform = '';
    };
    // `listening` too, so switching source restarts the loop on the new one.
    // oxlint-disable-next-line exhaustive-deps
  }, [drawing, listening, bars]);

  function stop() {
    onStop();
    if (until.current !== null) clearTimeout(until.current);
    setPlaying(false);
  }

  return (
    <div
      className={`sound${drawing ? ' sound-playing' : ''}${drawn ? ' sound-drawn' : ''}`
        + (listening ? ' sound-listening' : '')}
    >
      {/* Once answered, the stave replaces the row so the box keeps its size. */}
      {staff ?? (
      <div className="sound-row">
        <div className="sound-wave" ref={wave} aria-hidden="true">
          {/* Staggered delays so the bars do not rise together. */}
          {Array.from({ length: bars }, (_, i) => (
            <span key={i} style={{ animationDelay: `${(i % 9) * 0.09}s` }} />
          ))}
        </div>
        <button
          type="button"
          className="sound-play"
          onClick={playing ? stop : onPlay}
          aria-label={listening ? 'Listening to your answer' : playing ? 'Stop' : label}
          /*
            Not while answering: the question would play into the open
            microphone, and there is deliberately no echo cancellation.
          */
          disabled={listening}
        >
          <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
            {playing
              ? <rect x="7" y="7" width="10" height="10" rx="1.5" />
              /* Nudged right: a centred triangle reads as sitting left. */
              : <path d="M9 6.5 18 12l-9 5.5z" />}
          </svg>
        </button>
      </div>
      )}
      {note !== undefined && <span className="secondary">{note}</span>}
    </div>
  );
}

/** The resting height of a bar, matching `.sound-wave > span` in the CSS. */
const SHORTEST = 6;

/** What a band at full scale reaches, matching the keyframe's peak. */
const TALLEST = 40;

/** One bar plus its gap, in pixels, matching the stylesheet. */
const BAR_PITCH = 7;

/** Enough to read as a wave on the narrowest phone, and the floor if the
 *  row cannot be measured. */
const MIN_BARS = 12;

/** How long the passage lasts: the last note's end, since notes overlap. */
function lasts(voices: readonly Voice[]): number {
  return voices.reduce((end, voice) => Math.max(end, voice.start + voice.duration), 0);
}
