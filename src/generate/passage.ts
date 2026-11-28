import type { Rng } from '../theory/rng';
import { makeRng, rngInt } from '../theory/rng';
import type { Key } from '../theory/key';
import type { TimeSignature } from '../theory/meter';
import { generateHarmony, type Harmony, type HarmonyOptions } from './harmony';
import { planMotifs, type MotifOptions, type MotifPlan } from './motif';
import { generateMelody, type MelodyNote, type MelodySlot } from './melody';
import type { RhythmBar } from './rhythm';

/**
 * A whole piece of generated music: harmony, rhythm and a line over them.
 *
 * Harmony is planned first so the phrase has a shape, rhythm comes from
 * motifs so a phrase is one idea restated, and the melody comes last because
 * only it can be told what the other two decided. No difficulty,
 * presentation or grading here.
 */

export interface Passage {
  key: Key;
  timeSignature: TimeSignature;
  harmony: Harmony;
  /** The form, the ideas, and which bar restates which. */
  motifs: MotifPlan;
  /** Bars of rhythm, tiled from the motifs. */
  bars: readonly RhythmBar[];
  /** One note per written attack, in time order. */
  melody: readonly MelodyNote[];
}

export interface PassageOptions {
  key: Key;
  timeSignature: TimeSignature;
  bars: number;
  /** Inclusive MIDI bounds the line stays inside. */
  range: readonly [number, number];
  /** Passed through; everything optional there stays optional here. */
  harmony?: Omit<HarmonyOptions, 'key' | 'timeSignature' | 'bars'>;
  rhythm?: Omit<MotifOptions, 'timeSignature' | 'bars'>;
}

/**
 * Split the caller's stream into one per layer. Exported so a test can pin
 * the three seeds and catch a draw inserted before them.
 */
export function deriveStreams(rng: Rng): {
  harmonyRng: Rng;
  motifRng: Rng;
  melodyRng: Rng;
} {
  return {
    harmonyRng: makeRng(rngInt(rng, 1, 2_147_483_646)),
    motifRng: makeRng(rngInt(rng, 1, 2_147_483_646)),
    melodyRng: makeRng(rngInt(rng, 1, 2_147_483_646)),
  };
}

/**
 * Generate one, deterministically, each layer drawing from its own stream.
 *
 * Nothing may draw from `rng` before `deriveStreams`: it would silently remap
 * every seed to different music, breaking ADR 0002's reproducibility. Draw
 * inside a layer's own stream instead.
 */
export function generatePassage(rng: Rng, options: PassageOptions): Passage {
  const { harmonyRng, motifRng, melodyRng } = deriveStreams(rng);

  const harmony = generateHarmony(harmonyRng, {
    ...options.harmony,
    key: options.key,
    timeSignature: options.timeSignature,
    bars: options.bars,
  });

  const motifs = planMotifs(motifRng, {
    ...options.rhythm,
    timeSignature: options.timeSignature,
    bars: options.bars,
  });

  const melody = generateMelody(melodyRng, {
    harmony,
    slots: slotsOf(motifs.bars),
    range: options.range,
    shape: motifs.shape,
  });

  return {
    key: options.key,
    timeSignature: options.timeSignature,
    harmony,
    motifs,
    bars: motifs.bars,
    melody,
  };
}

/**
 * The attacks a melody has to fill. Rests and tied notes are not new sounds,
 * so they are not slots.
 */
export function slotsOf(bars: readonly RhythmBar[]): MelodySlot[] {
  return bars
    .flatMap((bar) => bar.events)
    .filter((event) => !event.isRest && !event.tiedFromPrevious)
    .map((event) => ({ startTick: event.startTick, durationTicks: event.durationTicks }));
}
