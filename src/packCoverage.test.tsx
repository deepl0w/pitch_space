// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, it } from 'vitest';
import { PracticeScreen } from './ui/screens/PracticeScreen';
import { EXERCISE_TYPES } from './exercises/registry';
import type { AudioOut } from './exercises/types';
import {
  COMPASS, FURTHEST_SHIFT, nearestRecorded, parsePack, uncovered, withinReach,
} from './audio/output/pack';
import type { PackNote } from './audio/output/pack';
import { PACKS } from './audio/output/sampled';

// What a sample pack will have to cover, measured by driving the app rather
// than written down. A pack too narrow does not fail, it resamples a long way
// and the learner is marked down for what they heard. This samples seeds, so
// it is a floor, not a ceiling.

declare global {
  // oxlint-disable-next-line no-var
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

// Each built pack's note table, read from the binary in `public/packs/`
// because the index carries only a count.
const PACK_NOTES: Record<string, readonly PackNote[]> = Object.fromEntries(
  PACKS.map((pack) => [
    pack.id,
    parsePack(new Uint8Array(readFileSync(join('public', 'packs', pack.file)))).manifest.notes,
  ]),
);

/** How many rounds to draw per exercise. Each mount is a fresh seed. */
const ROUNDS = 4;

// Every pitch the app asked to be sounded, by exercise. Chips are pressed as
// a user would, so a field that refuses a selection refuses it here too.
function pitchesAsked(): Map<string, { midi: number[]; offersListening: boolean }> {
  const byExercise = new Map<string, { midi: number[]; offersListening: boolean }>();

  for (const definition of EXERCISE_TYPES) {
    const midi: number[] = [];
    let offersListening = false;
    for (let round = 0; round < ROUNDS * 2; round += 1) {
      // Half the rounds as the exercise starts, half widened: widening the
      // rhythm exercise leaves it asking for no pitches at all.
      const widen = round % 2 === 1;
      const audio: AudioOut = {
        play: (voices) => { for (const voice of voices) midi.push(voice.midi); },
        stopAll: () => {},
      };
      const host = document.createElement('div');
      document.body.append(host);
      const root = createRoot(host);
      act(() => root.render(
        <PracticeScreen exerciseId={definition.id} audio={audio} />,
      ));

      const press = (match: (text: string) => boolean) => {
        const button = [...host.querySelectorAll('button')]
          .find((b) => match(b.textContent ?? ''));
        if (button) act(() => button.click());
      };

      // Heard rather than read: a question nobody listens to asks for no pitches.
      offersListening ||= [...host.querySelectorAll('button')]
        .some((b) => b.textContent === 'Listening');
      press((text) => text === 'Listening');

      // Twice, because turning one chip on can offer new chips. Not to a
      // fixed point, which would hide a field that oscillated.
      for (let pass = 0; widen && pass < 2; pass += 1) {
        for (const chip of [...host.querySelectorAll('.chips button')]) {
          const button = chip as HTMLButtonElement;
          if (button.getAttribute('aria-pressed') === 'false' && !button.disabled) {
            act(() => button.click());
          }
        }
      }

      press((text) => text === 'Start');
      act(() => root.unmount());
      host.remove();
    }
    byExercise.set(definition.id, { midi, offersListening });
  }
  return byExercise;
}

describe('the range a sampled pack will have to cover', () => {
  const asked = pitchesAsked();
  const everything = [...asked.values()].flatMap((a) => a.midi);

  // Every case below passes on an empty population, so it is asserted first.
  it('is measured from exercises that actually asked for pitches', () => {
    // An exercise offering a Listening chip and playing nothing is a silent
    // question or a broken sweep; either way this must not pass on a smaller
    // population than it thinks it has.
    const silent = [...asked]
      .filter(([, a]) => a.offersListening && a.midi.length === 0)
      .map(([id]) => id);
    expect(silent, 'offers listening and played nothing').toEqual([]);
    expect([...asked].filter(([, a]) => a.midi.length > 0).length).toBeGreaterThan(4);
    expect(everything.length).toBeGreaterThan(100);
  });

  // A note outside the compass is one no pack can serve.
  it('is inside the compass an instrument can be recorded over', () => {
    const outside = [...asked].flatMap(([id, { midi }]) => midi
      .filter((m) => m < COMPASS.lowest || m > COMPASS.highest)
      .map((m) => `${id} asked for MIDI ${m}`));
    expect([...new Set(outside)]).toEqual([]);
  });

  // A sweep collapsed to a single note would satisfy every case above.
  it('spans more than an octave', () => {
    expect(Math.max(...everything) - Math.min(...everything)).toBeGreaterThan(12);
  });

  // Both directions, since a pack short at one end is often generous at the other.
  it('is the thing a note table will be compared against', () => {
    const lowest = Math.min(...everything);
    const highest = Math.max(...everything);

    // Every third semitone, which is what the format says VCSL gives.
    const table = (from: number, to: number) => {
      const notes = [];
      for (let midi = from; midi <= to; midi += 3) notes.push({ midi });
      return notes;
    };

    expect(uncovered(table(lowest - 3, highest + 3), everything))
      .toEqual({ below: [], above: [] });

    const short = uncovered(table(lowest + 12, highest + 12), everything);
    expect(short.below.length, 'a pack an octave too high covers the bottom')
      .toBeGreaterThan(0);
    expect(short.above, 'and has room to spare at the top').toEqual([]);
  });

  // Against the packs that shipped, not tables built here. A pack may stop
  // where its instrument stops, so the property is that every note it claims
  // is within `FURTHEST_SHIFT` of a recording.
  it('either reaches a note honestly or declines it', () => {
    expect(PACKS.length, 'no packs are built').toBeGreaterThan(0);
    const overreaching = PACKS.flatMap((pack) => everything
      .filter((midi) => withinReach(PACK_NOTES[pack.id], midi))
      .filter((midi) => Math.abs(nearestRecorded(PACK_NOTES[pack.id], midi).midi - midi)
        > FURTHEST_SHIFT)
      .map((midi) => `${pack.id} claims MIDI ${midi}`));
    expect([...new Set(overreaching)]).toEqual([]);

    // Both halves of `withinReach` must be live: a pack declines nothing
    // inside its own range, and every pack declines something across the compass.
    for (const pack of PACKS) {
      const notes = PACK_NOTES[pack.id];
      const recorded = notes.map((n) => n.midi).sort((a, b) => a - b);

      // Table spacing is asserted in `packs.test.ts`, so this fails only if
      // `withinReach` breaks or a rebuilt table develops a large hole.
      const unreachable = [];
      for (let midi = recorded[0]; midi <= recorded[recorded.length - 1]; midi += 1) {
        if (!withinReach(notes, midi)) unreachable.push(midi);
      }
      expect(unreachable, `${pack.id} declines notes inside its own range`).toEqual([]);

      // The app can ask for notes no pack holds, which is why the synthesised
      // floor is still needed.
      const declined = [];
      for (let midi = COMPASS.lowest; midi <= COMPASS.highest; midi += 1) {
        if (!withinReach(notes, midi)) declined.push(midi);
      }
      expect(declined.length, `${pack.id} reaches the whole compass, so nothing falls through`)
        .toBeGreaterThan(0);
    }
  });
});
