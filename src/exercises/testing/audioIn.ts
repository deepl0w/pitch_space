import type { AudioIn, Heard, PlayedNote } from '../types';

// Shared `AudioIn` doubles, kept beside the interface so a change to it
// breaks one file rather than every test.

/**
 * Gives the same take however it is asked. Ignores `enough` on purpose; use
 * {@link hearsOverTime} to exercise the continuous path.
 */
export function alwaysHears(take: Heard): AudioIn {
  return {
    listen: async () => take,
    listenUntil: async () => take,
  };
}

/** Heard nothing, because there was nothing to hear with. */
export const noMicrophone: AudioIn = alwaysHears({ heard: false, reason: 'unavailable' });

/**
 * A take that `listenUntil` reveals a note at a time, stopping when `enough`
 * says so; `polls` lets a test assert it stopped early.
 */
export function hearsOverTime(notes: readonly PlayedNote[]): AudioIn & { polls: () => number } {
  let polls = 0;
  return {
    polls: () => polls,
    listen: async () => ({ heard: true, notes }),
    listenUntil: async (enough) => {
      for (let n = 1; n <= notes.length; n += 1) {
        polls += 1;
        const sofar = notes.slice(0, n);
        if (enough(sofar)) return { heard: true, notes: sofar };
      }
      return { heard: true, notes };
    },
  };
}
