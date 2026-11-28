import { Synth } from '../audio/output/synth';
import { eventStarts, schedule } from '../audio/output/schedule';
import { midiOf, type Pitch } from '../theory/pitch';

/**
 * The app's one synth, and so the one output AudioContext (capture holds its
 * own; ADR 0049's 18 October correction). A second instance would
 * be an audio graph `stopSound` cannot reach; an import test refuses
 * `new Synth()` anywhere else.
 */
export const appSynth = new Synth();

/** The app synth's playhead, for a page following what it plays. */
export function followSynth(): number | null {
  return appSynth.playhead();
}

/** Silence anything still scheduled. Called when a screen goes away. */
export function stopSound(): void {
  appSynth.stopAll();
}

export interface Sounded {
  pitches: readonly Pitch[];
}

/**
 * Play a sequence of events, cutting whatever is already sounding. Returns
 * each event's start in seconds, for a score that follows the sound.
 */
export function usePlayer() {
  return function play(
    events: readonly Sounded[], options: { rolled?: boolean; gap?: number } = {},
  ): number[] {
    appSynth.stopAll();

    const timed = events.map((e) => ({ midis: e.pitches.map(midiOf) }));
    const gap = options.gap ?? 0.62;
    const timing = {
      eventGap: gap,
      rollGap: options.rolled ? 0.14 : 0,
      hold: events.length === 1 ? 2.2 : Math.max(gap * 1.6, 0.5),
    };
    appSynth.play(schedule(timed, timing));
    return eventStarts(timed, timing);
  };
}

/** Play events that carry their own durations, such as a generated rhythm. */
export function usePulsePlayer() {
  return function play(events: ReadonlyArray<{ pitches: readonly Pitch[]; seconds: number }>) {
    appSynth.stopAll();
    let at = 0;
    const voices = [];
    for (const event of events) {
      for (const pitch of event.pitches) {
        // Held short of the next attack, so repeated notes sound separately.
        voices.push({ midi: midiOf(pitch), start: at, duration: Math.max(0.08, event.seconds * 0.9) });
      }
      at += event.seconds;
    }
    appSynth.play(voices);
  };
}
