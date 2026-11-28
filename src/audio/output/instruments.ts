/**
 * The voices the synth can speak in.
 *
 * Synthesised rather than sampled so the offline app need not download a
 * sample pack; an `Instrument` describes a sound, not how it is made, so
 * samples can come later behind the same seam. Each voice only has to be
 * told apart from the others, not mistaken for the real thing.
 */

export interface Instrument {
  /** Stored in settings, so a compatibility commitment once written. */
  readonly id: string;
  readonly name: string;
  /**
   * Relative amplitude of each harmonic, fundamental first. The length is
   * the oscillator count per note, and so the cost.
   */
  readonly partials: readonly number[];
  /**
   * How sharp the upper partials run, as a coefficient on `n²`. Without it a
   * stack of perfect harmonics sounds like an organ; zero suits pipes and air columns.
   */
  readonly inharmonicity: number;
  /** Seconds from silence to peak. A pluck is immediate; a bow is not. */
  readonly attack: number;
  /** Seconds from peak to {@link sustain}. */
  readonly decay: number;
  /** The fraction of peak the note has fallen to after {@link decay}. */
  readonly decayTo: number;
  /**
   * Whether the note then *stays* there while it is held (blown, bowed) or
   * keeps falling to silence (struck, plucked). A flag rather than inferred
   * from `decayTo`, because these are different curves.
   */
  readonly holds: boolean;
  /**
   * A level trim, measured rather than chosen, so switching instrument does
   * not feel like moving the volume. Re-measure if a voice's partials or
   * envelope change; the suite cannot check loudness.
   */
  readonly trim: number;
  /** Seconds from the note ending to silence. */
  readonly release: number;
}

/** Listed in the order a picker shows them. */
export const INSTRUMENTS: readonly Instrument[] = Object.freeze([
  {
    id: 'piano',
    name: 'Piano',
    // The original timbre, kept exactly: earlier listening tests were made against it.
    partials: [1, 0.5, 0.28, 0.16, 0.09, 0.05, 0.03],
    inharmonicity: 0.0004,
    attack: 0.008,
    decay: 0.18,
    decayTo: 0.3,
    holds: false,
    trim: 1,
    release: 0.25,
  },
  {
    id: 'electric-piano',
    name: 'Electric piano',
    // A strong fundamental with a loud high partial, for a Rhodes-like tine.
    partials: [1, 0.12, 0.06, 0.4, 0.04, 0.02],
    inharmonicity: 0.0009,
    attack: 0.004,
    decay: 0.35,
    decayTo: 0.22,
    holds: false,
    trim: 0.5,
    release: 0.4,
  },
  {
    id: 'guitar',
    name: 'Guitar',
    partials: [1, 0.6, 0.45, 0.2, 0.16, 0.08, 0.05, 0.03],
    inharmonicity: 0.0002,
    attack: 0.003,
    decay: 0.12,
    decayTo: 0.18,
    holds: false,
    trim: 0.75,
    release: 0.3,
  },
  {
    id: 'organ',
    name: 'Organ',
    // Harmonic, since a pipe has no stiffness, and short, since a held voice
    // keeps every partial sounding for the whole note.
    partials: [1, 0.7, 0.35, 0.5, 0.12],
    inharmonicity: 0,
    attack: 0.02,
    decay: 0.04,
    decayTo: 1,
    holds: true,
    trim: 0.2,
    release: 0.08,
  },
  {
    id: 'strings',
    name: 'Strings',
    // The slow attack is what stops it sounding like an organ.
    partials: [1, 0.8, 0.5, 0.4, 0.25, 0.18, 0.1, 0.06],
    inharmonicity: 0.0001,
    attack: 0.12,
    decay: 0.25,
    decayTo: 0.85,
    holds: true,
    trim: 0.3,
    release: 0.35,
  },
  {
    id: 'flute',
    name: 'Flute',
    // Nearly a sine on purpose: the plainest timbre makes intervals easiest to hear.
    partials: [1, 0.08, 0.04, 0.02],
    inharmonicity: 0,
    attack: 0.06,
    decay: 0.1,
    decayTo: 0.9,
    holds: true,
    trim: 0.22,
    release: 0.12,
  },
]);

const BY_ID = new Map(INSTRUMENTS.map((i) => [i.id, i]));

/** The one every setting falls back to. */
export const DEFAULT_INSTRUMENT_ID = 'piano';

/**
/**
 * Throws on an unknown id rather than falling back: a caller holding one has
 * a bug. Repairing stored values is settings coercion's job.
 */
export function instrument(id: string): Instrument {
  const found = BY_ID.get(id);
  if (!found) throw new Error(`Unknown instrument: ${id}`);
  return found;
}

export function isInstrumentId(id: unknown): id is string {
  return typeof id === 'string' && BY_ID.has(id);
}
