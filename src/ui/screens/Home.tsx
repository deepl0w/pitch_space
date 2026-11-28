import { useMemo } from 'react';
import { EXERCISE_MENU, REFERENCE_MENU, type MenuEntry } from '../menu';
import { findFamily } from '../../exercises/registry';
import { PRESENTATION_LABELS } from '../../exercises/types';
import {
  lastLineAmong, tallyItems, useProgress, type ProgressStatus,
} from '../../state/progressStore';
import { completion } from '../../state/schedule';

/**
 * What a card says about how far you have got, or nothing. The log loads
 * asynchronously (ADR [0006](../../../docs/adr/0006-settings-in-localstorage-progress-in-indexeddb.md)),
 * so loading shows nothing rather than a zero that will change, and an
 * unreadable history is said in words rather than shown as "unseen".
 * `silent` covers both loading and never practised, deliberately.
 */
type CardProgress =
  | { kind: 'silent' }
  | { kind: 'unavailable' }
  | { kind: 'advanced'; fraction: number; presentation: string };

/**
 * The way in. Two halves, because the app does two different things: a
 * reference you poke at, and drills you work through.
 */
export function Home({ go }: { go: (route: string) => void }) {
  const status = useProgress((s) => s.status);
  const attempts = useProgress((s) => s.attempts);
  // One pass over the log, memoised, rather than a pass per card.
  const tally = useMemo(() => tallyItems(attempts), [attempts]);

  function progressFor(entry: MenuEntry): CardProgress {
    return cardProgress(entry, status, attempts, tally);
  }

  return (
    <>
      <header>
        <h1>Pitch Space</h1>
        {/* Says plainly which exercises can be answered by playing so far. */}
        <p className="lede">
          Exercises generated on the spot, following real patterns rather than
          random notes. Answer by naming what you hear, by tapping what you
          read, or — on intervals and scales so far — by playing it.
        </p>
      </header>

      <h2 className="section">Exercises</h2>
      <ul className="menu">
        {EXERCISE_MENU.map((entry) => (
          <MenuCard key={entry.route} entry={entry} go={go} progress={progressFor(entry)} />
        ))}
      </ul>

      <h2 className="section">Theory reference</h2>
      <ul className="menu">
        {REFERENCE_MENU.map((entry) => (
          <MenuCard key={entry.route} entry={entry} go={go} />
        ))}
      </ul>
    </>
  );
}

/**
 * The hue at which a line reads as strong. Deliberately short of pure green,
 * so no colour means "finished": a line's standing is not a completion.
 * Always paired with a word, since colour alone cannot carry meaning
 * (WCAG 1.4.1).
 */
export const GREENEST = 108;

/** Red at nothing, through to {@link GREENEST}. */
export function standingHue(fraction: number): number {
  return Math.max(0, Math.min(1, fraction)) * GREENEST;
}

/**
 * The bands, lowest first, as `[upTo, word]`. None of them means "done".
 */
const BANDS: readonly (readonly [number, string])[] = [
  [0.2, 'shaky'],
  [0.5, 'coming along'],
  [0.8, 'steady'],
  [Infinity, 'strong'],
];

export function standingWord(fraction: number): string {
  return BANDS.find(([upTo]) => fraction < upTo)?.[1] ?? 'strong';
}

/**
 * A card's figure, decided from the log: shown only for a line actually
 * practised, labelled with its presentation.
 */
function cardProgress(
  entry: MenuEntry,
  status: ProgressStatus,
  attempts: Parameters<typeof lastLineAmong>[0],
  tally: ReturnType<typeof tallyItems>,
): CardProgress {
  // Nothing while loading, rather than a figure that then corrects itself.
  if (status === 'loading') return { kind: 'silent' };
  if (status === 'unavailable') return { kind: 'unavailable' };

  const family = findFamily(entry.route);
  if (family === undefined) return { kind: 'silent' };
  const types = new Set(family.members.map((m) => m.id));
  const line = lastLineAmong(attempts, types);
  // Never practised is "nothing to say", not zero.
  if (line === undefined) return { kind: 'silent' };

  const fraction = completion(line, tally);
  if (fraction === null) return { kind: 'silent' };
  return {
    kind: 'advanced',
    fraction,
    presentation: PRESENTATION_LABELS[line.presentation],
  };
}

function MenuCard({ entry, go, progress }: {
  entry: MenuEntry;
  go: (route: string) => void;
  progress?: CardProgress;
}) {
  return (
    <li>
      <button className="card" onClick={() => go(entry.route)}>
        <span className="card-name">{entry.name}</span>
        <span className="card-blurb">{entry.blurb}</span>
        {progress?.kind === 'advanced' && (
          // Named, because the reading is only true of that presentation.
          <span className="card-progress">
            <span
              className="card-standing"
              style={{ background: `hsl(${standingHue(progress.fraction)} 62% 42%)` }}
              aria-hidden="true"
            />
            {standingWord(progress.fraction)} · {progress.presentation}
          </span>
        )}
        {progress?.kind === 'unavailable' && (
          <span className="card-progress card-progress-unknown">
            Your history could not be read
          </span>
        )}
      </button>
    </li>
  );
}
