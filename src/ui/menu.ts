import { EXERCISE_FAMILIES } from '../exercises/registry';

/**
 * What the home screen offers, and the single source of every title on it, so
 * a card and the screen it opens cannot drift apart.
 */
export interface MenuEntry {
  route: string;
  /** The card title, and the heading of the screen it opens. */
  name: string;
  /** One line on the card. */
  blurb: string;
  /** The longer line under the heading, where the screen wants one. */
  lede?: string;
  /** The route to go back to, when it is not the home screen. */
  parent?: string;
}

/** Blurbs are a property of the menu, not the exercise; the name comes from the family. */
const BLURBS: Record<string, string> = {
  'note-id': 'Name a note — by the distance to a reference, or by what it is '
    + 'doing in a key. By ear or on the staff.',
  // Signature only (ADR 0028).
  'key-id': 'Read a key signature and name the key it belongs to.',
  'progression-id': 'Hear a progression and name what each chord is doing in the key.',
  'scale-id': 'Name a scale from twenty types, in any key — by ear or off the staff.',
  'chord-id': 'Name a chord\u2019s quality, and its bass note if you want the harder question.',
  rhythm: 'Read or hear a rhythm, then tap it back in time. Scored per figure.',
};

/**
 * A card for each built family, not each way of asking; the way is chosen on
 * the practice screen.
 */
const BUILT: MenuEntry[] = EXERCISE_FAMILIES.map((family) => ({
  route: family.id,
  name: family.name,
  blurb: BLURBS[family.id] ?? family.members[0].description,
}));

/** What the home screen offers: what is built, and nothing that is not. */
export const EXERCISE_MENU: readonly MenuEntry[] = BUILT;

/**
 * Titles for settings and calibration, which are not drawn on the home screen.
 * Adding an entry here does not put it on screen; its route needs a way in.
 */
export const SETUP_MENU: readonly MenuEntry[] = [
  {
    route: 'settings',
    name: 'Settings',
    blurb: 'Theme, volume, audio calibration, and what the app knows about you.',
    lede: 'The preferences that are not about a particular exercise. What an '
      + 'exercise asks lives in its own panel, beside the question it changes.',
  },
  {
    route: 'calibration',
    parent: 'settings',
    name: 'Audio calibration',
    blurb: 'Measure what your device\'s microphone delay costs, so timing is judged fairly.',
    lede: 'Your device takes a moment to get sound from the microphone into '
      + 'the app, and it will not say how long. Measuring it once makes rhythm '
      + 'judged against what you played rather than against your hardware.',
  },
];

export const REFERENCE_MENU: readonly MenuEntry[] = [
  {
    route: 'intervals',
    name: 'Intervals',
    blurb: 'Every interval to the octave, up, down and together, with songs that have it.',
    lede: 'Every interval up to the octave, from any note, rising, falling or '
      + 'sounded together — spelled as the interval is named, with the songs '
      + 'that start with it.',
  },
  {
    route: 'scales',
    name: 'Scales',
    blurb: 'Twenty scale types in every key, spelled as the scale requires.',
    lede: 'Twenty scale types in every key, spelled the way the scale requires '
      + 'rather than by whichever accidental is nearer.',
  },
  {
    route: 'chords',
    name: 'Chords',
    blurb: 'Twenty-four chord types, any inversion, close or open voicing.',
    lede: 'Twenty-four chord types, in any inversion, on any root. The voicing '
      + 'shown is the one that sounds.',
  },
  {
    route: 'key-chords',
    name: 'Chords in a key',
    blurb: 'What each degree of a key supplies, numbered.',
    lede: 'Every chord the key supplies, numbered by degree. A minor key shows '
      + 'its natural form — the raised leading tone is a choice the harmony '
      + 'makes, not a property of the key.',
  },
  {
    route: 'circle',
    name: 'The circle of fifths',
    blurb: 'How the keys relate, and which chords each one supplies.',
    lede: 'Major keys outside, their relative minors inside, one sharp or one '
      + 'flat per step. Pick any key to see what stands next to it and what '
      + 'chords it gives you.',
  },
  {
    route: 'rhythms',
    name: 'Rhythms',
    blurb: 'Named patterns and the figures bars are built from, metre by metre.',
    lede: 'Pick a time signature to hear what it sounds like: the patterns '
      + 'players know by name, and the beat-level figures its bars are built '
      + 'from. Nothing here is generated — this is the stock itself.',
  },
];

/** The entry for a route, so a screen can title itself from the same object. */
export function entryFor(route: string): MenuEntry {
  const found = maybeEntryFor(route);
  if (!found) throw new Error(`No menu entry for route: ${route}`);
  return found;
}

/** The same lookup, for callers that have a route which may not be a screen. */
function maybeEntryFor(route: string): MenuEntry | undefined {
  return [...EXERCISE_MENU, ...REFERENCE_MENU, ...SETUP_MENU].find((e) => e.route === route);
}

/** Where a screen's back link goes, and what it is called. */
export function backFrom(route: string): { route: string; label: string } {
  const parent = maybeEntryFor(route)?.parent;
  const to = parent ? maybeEntryFor(parent) : undefined;
  return to ? { route: to.route, label: to.name } : { route: '', label: 'Everything' };
}
