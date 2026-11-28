import { midiOf, type Pitch } from '../theory/pitch';
import { schedule } from '../audio/output/schedule';
import type { Voice } from '../audio/output/synth';

/**
 * Sounding a cadence for the exercises that establish a key. Takes chords
 * already grouped, so a seventh chord is never mis-chunked into triads.
 */
export interface CadenceTiming {
  /** Seconds between the start of one chord and the next. */
  eventGap: number;
  /** How long each chord is held. */
  hold: number;
}

/** What a key-establishing cadence sounds like before the question. */
export const ESTABLISHING: CadenceTiming = { eventGap: 0.55, hold: 0.5 };

/** Voices for a sequence of block chords, in order. */
export function chordVoices(
  chords: readonly (readonly Pitch[])[], timing: CadenceTiming,
): Voice[] {
  return schedule(
    chords.map((pitches) => ({ midis: pitches.map(midiOf) })),
    { eventGap: timing.eventGap, rollGap: 0, hold: timing.hold },
  );
}
