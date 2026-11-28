import { useEffect, type ReactElement } from 'react';
import { Overlay } from './Overlay';
import { Intervals } from '../screens/Intervals';
import { Scales } from '../screens/Scales';
import { Chords } from '../screens/Chords';
import { KeyChords } from '../screens/KeyChords';
import { CircleOfFifths } from '../screens/CircleOfFifths';
import { Rhythms } from '../screens/Rhythms';
import { entryFor } from '../menu';
import { stopSound } from '../sound';
import type { ReferenceRoute, ReferenceTarget } from '../reference';

const PAGES: Record<
  ReferenceRoute, (props: { focus?: string; tonic?: string; mark?: string }) => ReactElement
> = {
  intervals: Intervals,
  scales: Scales,
  chords: Chords,
  'key-chords': KeyChords,
  circle: CircleOfFifths,
  rhythms: Rhythms,
};

/**
 * A reference page over the practice screen, opened on the thing just asked.
 * A layer rather than a route, so the question and session tally survive.
 */
export function ReferenceOverlay({ target, onClose }: {
  target: ReferenceTarget;
  onClose(): void;
}) {
  const Page = PAGES[target.route];
  // Stop what the page played, so it is not heard as part of the question.
  useEffect(() => () => stopSound(), []);
  return (
    <Overlay label={entryFor(target.route).name} onClose={onClose}>
      <Page focus={target.focus} tonic={target.tonic} mark={target.mark} />
    </Overlay>
  );
}
