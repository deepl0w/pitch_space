import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { checkManifest, nearestRecorded, parsePack } from './pack';
import index from './packs.json';

/**
 * The packs as shipped, rather than a manifest invented in a test.
 *
 * `pack.test.ts` asks what a pack has to be; this asks whether the files in
 * the repository are that. A missing pack is not an error (ADR 0046), so
 * nothing else would notice if none were committed. CI runs from a fresh
 * clone, so existence in the working tree is the whole claim.
 */

const PACKS = join(dirname(dirname(dirname(fileURLToPath(import.meta.url)))), '..', 'public', 'packs');

/** The shipped file for an index entry, read once. */
function bytesOf(file: string): Uint8Array {
  return new Uint8Array(readFileSync(join(PACKS, file)));
}

describe('the packs the app will fetch', () => {
  it('are listed by an index with something in it', () => {
    // An empty index would satisfy every case below by having nothing to check.
    expect(index.length).toBeGreaterThan(1);
  });

  it('each exist at the path the index names', () => {
    const missing = index
      .filter((pack) => !readdirSync(PACKS).includes(pack.file))
      .map((pack) => `${pack.id} wants ${pack.file}`);
    expect(missing, 'named in packs.json and not in public/packs/').toEqual([]);
  });

  // Nothing is shipped that the index does not name: a rebuilt pack is a new
  // file, so the old one survives unless removed.
  // An approximation recorded in
  // [ADR 0046](../../../docs/adr/0046-a-sampled-pack-is-fetched-on-use-not-precached.md):
  // a page open across a deploy may ask for a pack this deleted and fall back
  // to synthesis. If a sampled instrument ever becomes required, this needs
  // the real condition.
  it('are the only packs shipped', () => {
    const named = new Set(index.map((pack) => pack.file));
    const orphans = readdirSync(PACKS).filter((file) => file.endsWith('.pack') && !named.has(file));
    expect(orphans, 'in public/packs/ and not in packs.json — rebuilt and not swept up')
      .toEqual([]);
  });

  // Every shipped pack passes the runtime refusals, which a truncated file, a
  // Git LFS pointer or a hand-edited index would break.
  it('parse, and satisfy the rules a pack is refused by', () => {
    for (const entry of index) {
      const { manifest, audio } = parsePack(bytesOf(entry.file));
      expect(() => checkManifest(manifest), entry.id).not.toThrow();

      // The index repeats each pack's header so a downloaded pack is
      // self-describing, and duplicated fields can disagree.
      for (const field of ['id', 'name', 'source', 'licence', 'attribution', 'file', 'trim'] as const) {
        expect(manifest[field], `${entry.id}: ${field} differs from the index`)
          .toEqual(entry[field]);
      }

      // `bytes` is the audio, not the file: what a reader decides to download.
      expect(audio.length, `${entry.id}: declared size is not the audio`).toBe(entry.bytes);
      expect(manifest.notes).toHaveLength(entry.notes);
    }
  });

  // The filename is the content hash, which makes ADR 0046's immutable URL
  // structural. Recomputed the way `tools/build-instrument-pack.mjs` does it.
  it('are named after what is inside them', () => {
    for (const entry of index) {
      const { manifest, audio } = parsePack(bytesOf(entry.file));
      const header = {
        id: manifest.id,
        name: manifest.name,
        source: manifest.source,
        licence: manifest.licence,
        attribution: manifest.attribution,
      };
      const digest = createHash('sha256')
        .update(JSON.stringify({ header, notes: manifest.notes, trim: manifest.trim }))
        .update(audio)
        .digest('hex')
        .slice(0, 8);
      expect(entry.file, `${entry.id} is not named after its contents`)
        .toBe(`${entry.id}-${digest}.pack`);
    }
  });

  // No note is reached from further than two semitones away, the builder's own
  // rule in `tools/build-instrument-pack.mjs`.
  // The quantity is the shift, not the gap: the flute has a gap of five but no
  // shift over two. Asked through `nearestRecorded` so it tests the function
  // used at runtime.
  it('never shifts a recording further than the builder says it may', () => {
    // Semitones. Changing it is a listening decision.
    const FURTHEST = 2;

    for (const entry of index) {
      const { manifest } = parsePack(bytesOf(entry.file));
      const recorded = manifest.notes.map((note) => note.midi).sort((a, b) => a - b);

      // Within the pack's own range; outside it is `uncovered`'s question, asked in
      // `packCoverage.test.tsx`.
      for (let midi = recorded[0]; midi <= recorded[recorded.length - 1]; midi += 1) {
        const from = nearestRecorded(manifest.notes, midi).midi;
        expect(Math.abs(midi - from), `${entry.id}: ${midi} is reached from ${from}`)
          .toBeLessThanOrEqual(FURTHEST);
      }
    }
  });

  // Every note the table indexes is inside its audio; an offset past the end
  // decodes to silence.
  it('index only into audio they actually carry', () => {
    for (const entry of index) {
      const { manifest, audio } = parsePack(bytesOf(entry.file));
      for (const note of manifest.notes) {
        expect(note.offset + note.bytes, `${entry.id}: note ${note.midi} runs past the audio`)
          .toBeLessThanOrEqual(audio.length);
        expect(note.bytes, `${entry.id}: note ${note.midi} is empty`).toBeGreaterThan(0);
      }
    }
  });
});
