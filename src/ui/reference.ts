import { ALL_KEYS, keyId, type Key, type Mode } from '../theory/key';
import { pitchName } from '../theory/pitch';
import { SCALE_TYPES } from '../theory/scale';
import { CHORD_TYPES } from '../theory/chord';
import { CELLS } from '../generate/cells';
import { INTERVAL_DIRECTIONS, INTERVAL_SLUGS } from '../exercises/interval-id/intervals';
import type { ItemId } from '../exercises/types';

/**
 * Where in the theory reference an answered item is explained, keyed on item
 * ids so exercises need know nothing about the reference. `focus` is in the
 * page's own terms. Lives in `ui/` because it names app routes (ADR 0029).
 */
export type ReferenceRoute = 'intervals' | 'scales' | 'chords' | 'key-chords' | 'circle' | 'rhythms';

export interface ReferenceTarget {
  readonly route: ReferenceRoute;
  readonly focus: string;
  /** The note a scale page starts on, when the question had a key. */
  readonly tonic?: string;
  /** The one thing on the page the question was about, such as a numeral among seven. */
  readonly mark?: string;
}

/** What a reference page is opened with: the target, less where it lives. */
export type PageProps = Partial<Omit<ReferenceTarget, 'route'>>;

/** The tonic a mode's page opens on, when the item names a mode and no key. */
const TONIC_KEY: Readonly<Record<Mode, string>> = { major: 'C_major', minor: 'A_minor' };
const MODE_SCALE: Readonly<Record<Mode, string>> = { major: 'major', minor: 'natural_minor' };
/** The metre a rhythm figure is shown in, by the kind of beat it fills. */
const KIND_METRE = { simple: '4/4', compound: '6/8' } as const;

function isMode(value: string | undefined): value is Mode {
  return value === 'major' || value === 'minor';
}

/** The asked key, if it is one and in the item's own mode. */
function askedIn(asked: string | undefined, mode: Mode): Key | undefined {
  return ALL_KEYS.find((k) => keyId(k) === asked && k.mode === mode);
}

/**
 * The reference page for an item, or null for an item with no page or an id
 * this release does not recognise.
 *
 * `asked` is the key the question was in; required though it may be
 * `undefined`, because leaving it out silently sent every look-up to C.
 */
export function referenceFor(item: ItemId, asked: string | undefined): ReferenceTarget | null {
  const [kind, ...rest] = item.split(':');
  switch (kind) {
    case 'interval': {
      const [slug, direction] = rest;
      if (!INTERVAL_SLUGS.includes(slug)) return null;
      if (direction !== undefined && !(INTERVAL_DIRECTIONS as readonly string[]).includes(direction)) {
        return null;
      }
      return { route: 'intervals', focus: direction === undefined ? slug : `${slug}:${direction}` };
    }
    case 'scale':
      return SCALE_TYPES.some((t) => t.id === rest[0]) ? { route: 'scales', focus: rest[0] } : null;
    case 'chord':
      return CHORD_TYPES.some((t) => t.id === rest[0])
        ? { route: 'chords', focus: rest.join(':') } : null;
    case 'degree':
      // The scale page labels each note with its degree.
      if (!isMode(rest[1])) return null;
      return {
        route: 'scales',
        focus: MODE_SCALE[rest[1]],
        ...withTonic(askedIn(asked, rest[1])),
      };
    case 'progression':
      // The asked key, or the mode's plainest one.
      if (!isMode(rest[0])) return null;
      return {
        route: 'key-chords',
        focus: keyIdOf(askedIn(asked, rest[0])) ?? TONIC_KEY[rest[0]],
        ...(rest[1] ? { mark: rest[1] } : {}),
      };
    case 'key':
      return ALL_KEYS.some((k) => keyId(k) === rest.join(':'))
        ? { route: 'circle', focus: rest.join(':') } : null;
    case 'signature': {
      const accidentals = Number(rest[0]);
      const major = ALL_KEYS.find((k) => k.mode === 'major' && k.accidentals === accidentals);
      return major ? { route: 'circle', focus: keyId(major) } : null;
    }
    case 'cell': {
      const cell = CELLS.find((c) => c.id === rest[0]);
      return cell ? { route: 'rhythms', focus: KIND_METRE[cell.kind] } : null;
    }
    default:
      return null;
  }
}

function withTonic(key: Key | undefined): { tonic?: string } {
  return key ? { tonic: pitchName(key.tonic, false) } : {};
}

function keyIdOf(key: Key | undefined): string | undefined {
  return key ? keyId(key) : undefined;
}
