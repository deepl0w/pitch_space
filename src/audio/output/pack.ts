/*
  The sampled instrument pack: its contents and how to read it. Implements
  `docs/instrument-pack-format.md`, which wins where they disagree. Pure, so
  the sample-selection arithmetic is testable off a browser. Packs are fetched
  on use, not precached (ADR 0046).
*/

/** One recorded semitone, as a slice of the pack's audio section. */
export interface PackNote {
  /** The MIDI number actually recorded, not one it stands in for. */
  midi: number;
  /** Bytes from the start of the audio section. */
  offset: number;
  bytes: number;
}

/**
 * Pack metadata, carried both in the bundled index (readable offline, before
 * download) and inside each pack (so it stays self-describing).
 */
export interface PackHeader {
  id: string;
  name: string;
  /** Where the recordings came from, so the credit can name it. */
  source: string;
  /** An SPDX identifier, never prose — see `LICENCES`. */
  licence: string;
  attribution: string;
  bytes: number;
  /** Content-addressed, so the URL is immutable without a version counter. */
  file: string;
}

export interface PackManifest extends PackHeader {
  notes: readonly PackNote[];
  /**
   * The level this pack sits at, measured from its own recordings. Never copied
   * from the synthesised voice, or the volume would jump when the pack swaps in.
   */
  trim: number;
}

/**
 * The licences a pack may carry, as SPDX ids: nothing non-commercial or
 * share-alike, so no licence reaches past the audio to the MIT app.
 */
export const LICENCES: readonly string[] = [
  'CC0-1.0',
  'CC-BY-3.0',
  'CC-BY-4.0',
  'MIT',
  'Apache-2.0',
  'BSD-3-Clause',
  'Unlicense',
];

export function licenceAllowed(spdx: string): boolean {
  return LICENCES.includes(spdx);
}

/** The compass a sampled instrument can be recorded over: A0 to C8. */
export const COMPASS = { lowest: 21, highest: 108 } as const;

/** `PSPACK` then a format version, so a later shape is a different file. */
export const PACK_MAGIC = 'PSPACK\u0000\u0001';

/**
 * Read a pack: magic, big-endian `uint32` manifest length, UTF-8 JSON manifest,
 * then raw audio with `offset` relative to it. Binary rather than base64 so
 * notes can be sliced without decoding or duplicating the whole payload.
 */
export function parsePack(bytes: Uint8Array): { manifest: PackManifest; audio: Uint8Array } {
  const magic = new TextDecoder().decode(bytes.subarray(0, PACK_MAGIC.length));
  if (magic !== PACK_MAGIC) {
    throw new Error(`not an instrument pack: magic was ${JSON.stringify(magic)}`);
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const length = view.getUint32(PACK_MAGIC.length, false);
  const start = PACK_MAGIC.length + 4;
  const manifest = JSON.parse(
    new TextDecoder().decode(bytes.subarray(start, start + length)),
  ) as PackManifest;
  return { manifest, audio: bytes.subarray(start + length) };
}

/**
 * Refuse a pack rather than play it wrong. An unmeasured trim is not defaulted
 * to 1, because 1 looks like a value and is the absence of one.
 */
export function checkManifest(manifest: PackManifest): void {
  if (!manifest.source) throw new Error(`pack ${manifest.id} names no source`);
  if (!licenceAllowed(manifest.licence)) {
    throw new Error(`pack ${manifest.id} has licence ${manifest.licence}, which is not allowed`);
  }
  if (typeof manifest.trim !== 'number' || !(manifest.trim > 0)) {
    throw new Error(`pack ${manifest.id} has no measured trim`);
  }
  if (manifest.notes.length === 0) throw new Error(`pack ${manifest.id} records no notes`);
}

/**
 * The nearest recorded note by semitone. Ties go to the lower recording: a
 * slightly dark shifted note is less noticeable than a slightly thin one.
 */
export function nearestRecorded(
  notes: readonly PackNote[], midi: number,
): PackNote {
  if (notes.length === 0) throw new Error('a pack with no notes cannot be played');
  return notes.reduce((best, note) => (
    Math.abs(note.midi - midi) < Math.abs(best.midi - midi) ? note : best
  ));
}

/**
 * How far a recording may be resampled and still sound like its instrument:
 * one octave. Beyond that the formants move too far to pass.
 */
export const FURTHEST_SHIFT = 12;

/** Whether a pack has a recording close enough to sound this note honestly. */
export function withinReach(notes: readonly PackNote[], midi: number): boolean {
  return Math.abs(nearestRecorded(notes, midi).midi - midi) <= FURTHEST_SHIFT;
}

/** How fast to play a recording to sound a different semitone. */
export function playbackRate(wanted: number, nearest: number): number {
  return 2 ** ((wanted - nearest) / 12);
}

/** The asked notes below and above a pack's recorded range, reported separately. */
export function uncovered(
  notes: readonly { midi: number }[],
  asked: readonly number[],
): { below: number[]; above: number[] } {
  const recorded = notes.map((n) => n.midi);
  const lowest = Math.min(...recorded);
  const highest = Math.max(...recorded);
  return {
    below: [...new Set(asked.filter((m) => m < lowest))].sort((a, b) => a - b),
    above: [...new Set(asked.filter((m) => m > highest))].sort((a, b) => a - b),
  };
}
