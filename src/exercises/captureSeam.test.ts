import { describe, expect, it } from 'vitest';
import { analyse } from '../audio/capture/listen';
import { mix, pluckedString, silence, startingAt } from '../audio/testing/signals';
import { freqOf } from '../theory/pitch';
import { intervalPlayed } from './interval-id/intervals';
import type { AudioIn, PlayedNote } from './types';
import { alwaysHears } from './testing/audioIn';

// The capture seam. `AudioIn` is declared in `exercises/types.ts`, not
// imported from `audio/capture`, so the shapes can drift; the assignment
// below makes drift a type error. Test files do not count towards
// `appIsWiredToCapture`.

const RATE = 44_100;
const PLAYED = [440, 523.25, 659.25];

/** Three plucked notes, the fixture the capture tests already judge by. */
function threeNotes(): Float32Array {
  const note = (hz: number, at: number, seed: number) => startingAt(
    // Seeded, so a tolerance failure is reproducible.
    pluckedString({ frequencyHz: hz, seconds: 0.7, sampleRate: RATE, amplitude: 0.5, seed }),
    at, RATE,
  );
  return mix(note(PLAYED[0], 0.2, 1), note(PLAYED[1], 1.0, 2), note(PLAYED[2], 1.8, 3),
    silence(2.8, RATE));
}

// The adapter: typed as `AudioIn`, so this assignment is the test. It adds
// only the `heard` bit (ADR 0047), so a real `ListenResult` needs no
// per-field work and `PlayedNote` is a structural subset of `HeardNote`.
const microphone: AudioIn = alwaysHears({ heard: true, ...analyse(threeNotes(), RATE) });

/** The notes from a take that was heard, or a failure saying it was not. */
async function notesFrom(audio: AudioIn): Promise<readonly PlayedNote[]> {
  const take = await audio.listen(3);
  // Narrowing rather than a cast, so losing the bit stops compilation.
  if (!take.heard) throw new Error(`expected a heard take, got ${take.reason}`);
  return take.notes;
}

describe('what capture hands an exercise', () => {
  it('arrives as the interface describes it, with nothing in between', async () => {
    const notes = await notesFrom(microphone);

    // Population guard: a detector returning nothing would satisfy everything
    // below.
    expect(notes.length, 'capture produced no notes to check').toBe(PLAYED.length);
  });

  // The values survive the seam, not just the shape: an all-null note would
  // pass the assignment above.
  it('carries a time, a length and a pitch for each note', async () => {
    const notes = await notesFrom(microphone);

    notes.forEach((note, i) => {
      const where = `note ${i}`;
      expect(note.startSeconds, where).toBeGreaterThanOrEqual(0);
      expect(note.durationSeconds, where).toBeGreaterThan(0);
      expect(note.frequencyHz, where).not.toBeNull();
      // A quarter tone: wider than detector error, narrower than a semitone.
      const cents = 1200 * Math.log2(note.frequencyHz! / PLAYED[i]);
      expect(Math.abs(cents), `${where} is ${cents.toFixed(0)} cents out`).toBeLessThan(50);
    });

    // In order, because a prompt reads a performance as a sequence.
    const starts = notes.map((n) => n.startSeconds);
    expect([...starts].sort((a, b) => a - b)).toEqual(starts);
  });

  /** A prompt gets a frequency, not a MIDI number; the exercise layer converts. */
  it('gives a frequency an exercise can name, not a note it has already named', async () => {
    const notes = await notesFrom(microphone);
    const first: PlayedNote = notes[0];
    expect(typeof first.frequencyHz).toBe('number');
    expect(first.frequencyHz).toBeCloseTo(freqOf(69), -1);
  });
});

// ADR 0047: a refused microphone and a silent room cannot be confused,
// because the refused arm has no `notes` at all. `@ts-expect-error` asserts
// that negative, so flattening `Heard` fails typecheck.
describe('a take that was not heard', () => {
  const refused: AudioIn = alwaysHears({ heard: false, reason: 'refused' });
  const silentRoom: AudioIn = alwaysHears({ heard: true, notes: [] });

  it('offers no notes to read, so it cannot be scored as a silent one', async () => {
    const take = await refused.listen(3);
    // @ts-expect-error a take that was not heard has no notes
    void take.notes;
    expect(take.heard).toBe(false);
  });

  // Scoring a refusal as a silent take would reset the item's streak and drag
  // the home screen's figure.
  it('is not the same answer as a take that heard nothing', async () => {
    const nothing = await silentRoom.listen(3);
    const none = await refused.listen(3);

    expect(nothing.heard).toBe(true);
    expect(none.heard).toBe(false);
    // Through the same narrowing a consumer must do.
    if (!nothing.heard) throw new Error('a silent take should still be heard');
    expect(nothing.notes).toEqual([]);
    if (none.heard) throw new Error('a refused take should not be heard');
    expect(none.reason).toBe('refused');
  });

  /** The reason is a closed set a screen can branch on, not free text. */
  it('says why, in words a screen can act on', async () => {
    const take = await refused.listen(3);
    if (take.heard) throw new Error('expected a refused take');
    expect(['refused', 'unavailable']).toContain(take.reason);
  });
});

// A played unison must arrive as two notes, since `intervalPlayed` takes
// exactly two and ADR 0035's merge risks fusing the same pitch struck twice.
// Catches any change in the chain that collapses them.
describe('a unison answered by playing it', () => {
  const pluck = (hz: number, at: number, seed: number) => startingAt(
    pluckedString({ frequencyHz: hz, seconds: 0.7, sampleRate: RATE, amplitude: 0.5, seed }),
    at, RATE,
  );

  it.each([0.12, 0.25, 0.6, 1.2])('survives assembly when the two are %ss apart', (gap) => {
    const take = analyse(
      mix(pluck(440, 0.2, 1), pluck(440, 0.2 + gap, 2), silence(0.2 + gap + 1, RATE)),
      RATE,
    );

    expect(take.notes, `two strikes ${gap}s apart were merged into one`).toHaveLength(2);
    expect(intervalPlayed(take.notes), 'a played unison did not answer').toBe(0);
  });

  // The hesitation still arrives as three notes; if assembly merged the
  // re-strike, refusing on a count would guard nothing.
  it('is not what a re-struck note arrives as', () => {
    const take = analyse(
      mix(pluck(440, 0.2, 1), pluck(440, 1.1, 2), pluck(554.365, 2.0, 3), silence(3, RATE)),
      RATE,
    );

    // The durable half: a fact about assembly, not grading.
    expect(take.notes.length, 'the hesitation was merged, so no rule can see it')
      .toBeGreaterThan(2);

    // The half that may move: ignoring repeated attacks on one pitch is also
    // defensible and undecided. That would make this `toBe(4)`.
    expect(intervalPlayed(take.notes), 'three attacks were graded anyway').toBeNull();
  });
});

// What capture makes of a chord: a single subharmonic reading nobody played,
// not one of its notes. Relaxing the merge cannot fix that; playing chords
// needs a chroma feature `audio/dsp/` does not have (ADR 0035). Only the
// safety is asserted, not the frequency.
describe('a chord played into a monophonic chain', () => {
  const pluck = (hz: number, at: number, seed: number) => startingAt(
    pluckedString({ frequencyHz: hz, seconds: 0.9, sampleRate: RATE, amplitude: 0.4, seed }),
    at, RATE,
  );
  const TRIAD = [261.63, 329.63, 392.0];
  const near = (hz: number | null) => hz !== null
    && TRIAD.some((played) => Math.abs(1200 * Math.log2(hz / played)) < 50);

  it.each([
    ['struck together', 0],
    ['rolled, as a guitarist would', 0.06],
  ])('is not heard as the notes it contains when %s', (_name, spread) => {
    const take = analyse(
      mix(...TRIAD.map((hz, i) => pluck(hz, 0.2 + i * spread, i + 1)), silence(1.4, RATE)),
      RATE,
    );

    const readable = take.notes.filter((note) => note.frequencyHz !== null);
    expect(readable.length, 'the chain read every note of the chord')
      .toBeLessThan(TRIAD.length);
    expect(readable.filter((note) => near(note.frequencyHz)), 'a reading matched a played note')
      .toEqual([]);
  });

  /** A chord at an interval question is refused, like a hesitation. */
  it('is refused rather than graded on a pitch nobody played', () => {
    for (const spread of [0, 0.06]) {
      const take = analyse(
        mix(...TRIAD.map((hz, i) => pluck(hz, 0.2 + i * spread, i + 1)), silence(1.4, RATE)),
        RATE,
      );
      expect(intervalPlayed(take.notes), `spread ${spread}`).toBeNull();
    }
  });
});
