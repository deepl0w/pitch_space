import { SIMPLE_INTERVAL_NAMES } from '../theory/interval';
import { ALL_KEYS, keyId, keyName } from '../theory/key';
import { CADENCE_NAMES, type CadenceType } from '../theory/roman';
import { SCALE_TYPES } from '../theory/scale';
import { CHORD_TYPES, INVERSION_LABELS } from '../theory/chord';
import { CELLS } from '../generate/cells';
import { INTERVAL_SLUGS } from './interval-id/intervals';
import type { ItemId } from './types';

/**
 * An item id, said out loud.
 *
 * Ids are permanent slugs (ADR 0007) and not for reading, so the translation
 * lives here for every view that lists items, in the same words as the
 * buttons that answered them.
 */

function signatureLabel(accidentals: number): string {
  if (accidentals === 0) return 'No sharps or flats';
  const n = Math.abs(accidentals);
  return `${n} ${accidentals > 0 ? 'sharp' : 'flat'}${n > 1 ? 's' : ''}`;
}

function intervalLabel(slug: string, direction?: string): string {
  const semitones = INTERVAL_SLUGS.indexOf(slug);
  if (semitones < 0) return '';
  const name = SIMPLE_INTERVAL_NAMES[semitones];
  // A unison is stored without a direction.
  if (direction === 'up') return `${name}, ascending`;
  if (direction === 'down') return `${name}, descending`;
  return name;
}

/**
 * What to print for one item, or the id itself when nothing better is known.
 *
 * Falls back to the id rather than throwing, so an item kind from a newer
 * release still shows in the user's history.
 */
export function itemLabel(item: ItemId): string {
  const [kind, ...rest] = item.split(':');
  switch (kind) {
    case 'interval':
      return intervalLabel(rest[0], rest[1]) || item;
    case 'key': {
      const key = ALL_KEYS.find((k) => keyId(k) === rest.join(':'));
      return key ? keyName(key) : item;
    }
    case 'signature': {
      const accidentals = Number(rest[0]);
      return Number.isInteger(accidentals) ? signatureLabel(accidentals) : item;
    }
    case 'degree':
      return rest[1] ? `Degree ${rest[0]} in ${rest[1]}` : item;
    case 'progression':
      return rest[1] ? `${rest[1]} in ${rest[0]}` : item;
    case 'cadence':
      return CADENCE_NAMES[rest[0] as CadenceType] ?? item;
    case 'chord': {
      // `chord:dom7` and `chord:dom7:inv2` are different items: quality and
      // bass note are different skills.
      const type = CHORD_TYPES.find((t) => t.id === rest[0]);
      if (!type) return item;
      const inv = rest[1]?.startsWith('inv') ? Number(rest[1].slice(3)) : 0;
      return inv > 0 && INVERSION_LABELS[inv]
        ? `${type.name}, ${INVERSION_LABELS[inv]}`
        : type.name;
    }
    case 'cell':
      return CELLS.find((c) => c.id === rest[0])?.name ?? item;
    case 'scale':
      return SCALE_TYPES.find((t) => t.id === rest[0])?.name ?? item;
    default:
      return item;
  }
}
