import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { analyse } from './listen';
import { decodeWav } from '../testing/wav';

/**
 * The capture path against recorded piano (ADR 0008's second tier): fetched,
 * and skipped with the remedy when absent. Real rooms, soundboards and
 * hammers mislead a detector in ways a modelled pluck does not.
 */

const DIR = 'fixtures/audio';
const REMEDY = 'tools/fetch-test-audio.sh';

/**
 * File name to the fundamental recorded in it. The library numbers octaves
 * one below scientific pitch, so its `A3` sounds 440 Hz.
 */
const HZ: Record<string, number> = {
  A1: 110, F2: 174.614, 'C#3': 277.183, A3: 440, 'D#4': 622.254, A5: 1760,
};

function recordings(): { note: string; path: string }[] {
  if (!existsSync(DIR)) return [];
  return readdirSync(DIR)
    .filter((f) => f.startsWith('piano_') && f.endsWith('.wav'))
    .map((f) => ({ note: f.slice('piano_'.length, -'.wav'.length), path: `${DIR}/${f}` }))
    .filter((r) => HZ[r.note] !== undefined)
    .sort((a, b) => HZ[a.note] - HZ[b.note]);
}

const found = recordings();

describe.skipIf(found.length === 0)('a recorded piano note', () => {
  it('is read as audio at all, whatever the file says it is', () => {
    // The decoder refuses unknown formats, so a failure here means the fetch
    // brought something other than PCM, not that the detector heard nothing.
    for (const { note, path } of found) {
      const wav = decodeWav(toArrayBuffer(readFileSync(path)));
      expect(wav.sampleRate, note).toBeGreaterThan(8000);
      expect(wav.samples.length, note).toBeGreaterThan(wav.sampleRate / 10);
      const peak = wav.samples.reduce((m, s) => Math.max(m, Math.abs(s)), 0);
      expect(peak, `${note} decoded to silence`).toBeGreaterThan(0.01);
    }
  });

  it('is named correctly, which is the claim the model cannot make', () => {
    // A semitone of tolerance: a real piano is stretch-tuned and inharmonic.
    const wrong: string[] = [];
    for (const { note, path } of found) {
      const wav = decodeWav(toArrayBuffer(readFileSync(path)));
      const heard = analyse(wav.samples, wav.sampleRate);
      const first = heard.notes[0];
      if (!first || first.frequencyHz === null) { wrong.push(`${note}: nothing heard`); continue; }
      const cents = 1200 * Math.log2(first.frequencyHz / HZ[note]);
      if (Math.abs(cents) > 100) wrong.push(`${note}: out by ${cents.toFixed(0)} cents`);
    }
    expect(wrong).toEqual([]);
  });

  it('is one note, not a cluster of them', () => {
    // A hammer strike makes repeated flux peaks over about a third of a second,
    // which note assembly must merge (ADR 0035, ADR 0012). Nothing may begin in
    // the first second except the first note.
    const wrong: string[] = [];
    for (const { note, path } of found) {
      const wav = decodeWav(toArrayBuffer(readFileSync(path)));
      const heard = analyse(wav.samples, wav.sampleRate);
      const early = heard.notes.filter((n) => n.startSeconds < 1);
      if (early.length !== 1) {
        wrong.push(`${note}: ${early.length} notes began in the first second`
          + ` (${heard.onsets.length} onsets)`);
      }
    }
    expect(wrong).toEqual([]);
  });

  it.fails('is one note for its whole length — A3 is not, and why is unresolved', () => {
    // Unsettled and kept failing: A3 is heard as two notes, the second a later
    // event on the same string. Its cause is unknown, so the rule is not widened
    // to fit it.
    for (const { note, path } of found) {
      const wav = decodeWav(toArrayBuffer(readFileSync(path)));
      const heard = analyse(wav.samples, wav.sampleRate);
      expect(heard.notes.length, `${note} heard as ${heard.notes.length}`).toBe(1);
    }
  });
});

describe.skipIf(found.length > 0)('the recorded tier', () => {
  it('is absent, and names a remedy that is actually there', () => {
    // A message naming a moved script is worse than none.
    expect(existsSync(REMEDY), `${REMEDY} is gone, so the message below is a lie`).toBe(true);
    console.log(`\n  No recordings in ${DIR}. Run ${REMEDY} to enable the recorded-audio tests.\n`);
  });
});

/** Node's Buffer is a view into a pooled ArrayBuffer; the slice is its own. */
function toArrayBuffer(buffer: Buffer): ArrayBuffer {
  return buffer.buffer.slice(
    buffer.byteOffset, buffer.byteOffset + buffer.byteLength,
  ) as ArrayBuffer;
}

// Outside both gates: a recording no case reads means the tier is quietly
// short, which neither block above can see.
describe('the recordings this tier reads', () => {
  it('leaves nothing in the directory unread', () => {
    const wavs = existsSync(DIR) ? readdirSync(DIR).filter((f) => f.endsWith('.wav')) : [];
    const read = new Set(found.map((r) => r.path.slice(DIR.length + 1)));
    expect(wavs.filter((f) => !read.has(f)),
      `in ${DIR} and read by nothing — the file names and the HZ table have drifted apart`)
      .toEqual([]);
  });
});
