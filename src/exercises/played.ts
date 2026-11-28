import { pitchFromMidi, pitchName } from '../theory/pitch';
import type { PlayedNote } from './types';

/**
 * What a learner actually played, out of what the microphone reported.
 *
 * The detector reports every defensible attack, including clicks and buzzes;
 * this drops events too brief to be notes. It never discards a distinct pitch
 * to make a count come out (ADR 0047).
 */

/**
 * Shorter than this and it was not a note: between attack artefacts and the
 * shortest note played on purpose.
 */
export const BRIEFEST_NOTE_SECONDS = 0.05;

/** The notes an exercise should grade, in the order they were played. */
export function steadyNotes(notes: readonly PlayedNote[]): readonly PlayedNote[] {
  return notes.filter((note) => (
    note.frequencyHz !== null
    && note.frequencyHz > 0
    && note.durationSeconds >= BRIEFEST_NOTE_SECONDS
  ));
}

/*
  Two readings at one pitch are deliberately not merged here: pitch alone
  would destroy the played unison. `assemble` in `audio/capture/listen.ts`
  merges using loudness too, and any more generous merge belongs there.
*/

/** What was heard, named, so a refusal can say which notes it heard. */
export function namePlayed(notes: readonly PlayedNote[]): string {
  return notes
    .map((note) => pitchName(pitchFromMidi(midiOfHz(note.frequencyHz as number)), true))
    .join(' ');
}

function midiOfHz(hz: number): number {
  return Math.round(69 + 12 * Math.log2(hz / 440));
}
