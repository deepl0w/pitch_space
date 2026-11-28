import type { Voice } from './synth';

/** Turn notated events into scheduled voices. Pure, so the arithmetic can be tested. */

export interface TimedEvent {
  /** MIDI numbers sounding at the same moment. Empty for a rest. */
  midis: readonly number[];
}

export interface ScheduleOptions {
  /** Seconds between successive events. */
  eventGap: number;
  /** Seconds between the pitches of one event; 0 strikes them together. */
  rollGap: number;
  /** How long each note rings. */
  hold: number;
}

export function schedule(
  events: readonly TimedEvent[], options: ScheduleOptions,
): Voice[] {
  const starts = eventStarts(events, options);
  return events.flatMap((event, e) => event.midis.map((midi, i) => ({
    midi, start: starts[e] + i * options.rollGap, duration: options.hold,
  })));
}

/**
 * When each event begins, in seconds from the passage's start. Shared with
 * `schedule` so a following cursor reads the same times the notes use.
 */
export function eventStarts(
  events: readonly TimedEvent[], options: ScheduleOptions,
): number[] {
  const starts: number[] = [];
  let at = 0;
  for (const event of events) {
    starts.push(at);
    // The next event waits for a roll to finish, which spans (n - 1) gaps.
    at += options.eventGap + Math.max(0, event.midis.length - 1) * options.rollGap;
  }
  return starts;
}
