/**
 * A sampled instrument, once its pack has arrived: the browser half of
 * `pack.ts`. Never on the path to a first note (ADR 0046): any failure here
 * just leaves the synthesised voice playing.
 */
import { checkManifest, nearestRecorded, parsePack, playbackRate } from './pack';
import type { PackHeader, PackManifest } from './pack';
import index from './packs.json';

/** Every pack the build produced: id, credit and content-addressed filename. */
export const PACKS = index as readonly (Omit<PackHeader, 'bytes'> & { notes: number })[];

/** Whether a recorded instrument exists for an id, without fetching anything. */
export function hasPack(id: string): boolean {
  return PACKS.some((p) => p.id === id);
}

/** Where a built pack is served from, matching `tools/build-instrument-pack.mjs`. */
const PACK_PATH = 'packs';

/** A decoded pack, keyed by the MIDI number actually recorded. */
export interface SampleBank {
  readonly manifest: PackManifest;
  readonly buffers: ReadonlyMap<number, AudioBuffer>;
}

/**
 * Fetch and decode a pack. Every note is decoded up front so no first note is
 * late. Each slice is copied because `decodeAudioData` detaches its buffer.
 */
export async function loadPack(id: string, context: AudioContext): Promise<SampleBank> {
  // Imported, not fetched, so settings can list and credit packs while offline.
  const entry = PACKS.find((e) => e.id === id);
  if (!entry) throw new Error(`no pack for ${id}`);

  const response = await fetch(`${PACK_PATH}/${entry.file}`);
  if (!response.ok) throw new Error(`pack ${entry.file}: ${response.status}`);
  const { manifest, audio } = parsePack(new Uint8Array(await response.arrayBuffer()));
  checkManifest(manifest);

  const buffers = new Map<number, AudioBuffer>();
  for (const note of manifest.notes) {
    const slice = audio.slice(note.offset, note.offset + note.bytes);
    buffers.set(note.midi, await context.decodeAudioData(slice.buffer as ArrayBuffer));
  }
  return { manifest, buffers };
}

/**
 * Sound one note from a bank, and return the source so it can be cut. Only a
 * short attack and release fade are applied; the recording has its own envelope.
 */
export function playSampled(
  context: AudioContext,
  destination: AudioNode,
  bank: SampleBank,
  voice: { midi: number; duration: number; gain?: number },
  at: number,
): AudioBufferSourceNode {
  const recorded = nearestRecorded(bank.manifest.notes, voice.midi);
  const buffer = bank.buffers.get(recorded.midi);
  if (!buffer) throw new Error(`pack has no decoded audio for ${recorded.midi}`);

  const source = context.createBufferSource();
  source.buffer = buffer;
  source.playbackRate.value = playbackRate(voice.midi, recorded.midi);

  const envelope = context.createGain();
  envelope.connect(destination);
  source.connect(envelope);

  const level = (voice.gain ?? 1) * bank.manifest.trim;
  // A short fade-in so a recording that starts at full level does not click.
  // Unconditional, since it does not harm percussive packs.
  const ATTACK = 0.004;
  // Resampling changes a recording's length, so divide its duration by the rate.
  const available = buffer.duration / source.playbackRate.value;
  const ends = at + Math.min(voice.duration, available);
  const FADE = 0.03;
  envelope.gain.setValueAtTime(0, at);
  envelope.gain.linearRampToValueAtTime(level, Math.min(at + ATTACK, ends));
  envelope.gain.setValueAtTime(level, Math.max(at + ATTACK, ends - FADE));
  envelope.gain.linearRampToValueAtTime(0, ends);

  source.start(at);
  source.stop(ends + 0.01);
  return source;
}
