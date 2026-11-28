import { describe, expect, it } from 'vitest';
import {
  CIRCLE, RELATION_LABELS, type Relation,
  neighboursOf, positionFor, relationBetween,
} from './circle';
import { ALL_KEYS, keyId, keyName, relativeKey } from './key';
import { pitchClass } from './pitch';

// The circle of fifths, checked against facts about the circle rather than
// this implementation. Everything derives from `accidentals % 12`, so
// property tests are cheap and snapshots useless.

const majorKeys = ALL_KEYS.filter((k) => k.mode === 'major');

describe('the wheel itself', () => {
  it('seats every key at exactly one position', () => {
    const seats = new Map<string, number[]>();
    for (const position of CIRCLE) {
      for (const key of [...position.major, ...position.minor]) {
        seats.set(keyId(key), [...(seats.get(keyId(key)) ?? []), position.index]);
      }
    }

    expect(CIRCLE, 'the circle is not twelve positions').toHaveLength(12);
    const twice = [...seats].filter(([, at]) => at.length > 1)
      .map(([id, at]) => `${id} at ${at.join(' and ')}`);
    expect(twice, 'a key seated in two places').toEqual([]);
    const unseated = ALL_KEYS.filter((k) => !seats.has(keyId(k))).map(keyName);
    expect(unseated, 'a key the wheel has nowhere to put').toEqual([]);
  });

  // A step clockwise rises a fifth. Asserted on pitch class, because the step
  // past seven sharps wraps.
  it('rises a fifth at every step, all the way round', () => {
    for (let index = 0; index < 12; index += 1) {
      const here = CIRCLE[index].major[0];
      const next = CIRCLE[(index + 1) % 12].major[0];
      expect(here, `position ${index} seats no major key`).toBeDefined();
      const step = (pitchClass(next.tonic) - pitchClass(here.tonic) + 12) % 12;
      expect(step, `${keyName(here)} to ${keyName(next)} is not a fifth`).toBe(7);
    }
  });

  // Enharmonic twins share a seat, plainer spelling first. Their signatures
  // differ, but that is not this module's business.
  it('seats an enharmonic pair together, plainer spelling first', () => {
    const shared = CIRCLE.filter((position) => position.major.length > 1);
    // Population guard: with no enharmonic pair, everything below is vacuous.
    expect(shared.length, 'no position seats two spellings').toBeGreaterThan(1);

    for (const position of shared) {
      const counts = position.major.map((k) => Math.abs(k.accidentals));
      expect([...counts].sort((a, b) => a - b), `position ${position.index} is out of order`)
        .toEqual(counts);
      const classes = new Set(position.major.map((k) => pitchClass(k.tonic)));
      expect(classes.size, `position ${position.index} seats two different sounds`).toBe(1);
    }
  });

  it('puts a key where positionFor says it is', () => {
    for (const key of ALL_KEYS) {
      const seat = positionFor(key);
      const seated = [...seat.major, ...seat.minor].map(keyId);
      expect(seated, `${keyName(key)} is not at the position it is given`).toContain(keyId(key));
    }
  });
});

describe('how one key stands to another', () => {
  /** Every ordered pair, which is what makes the symmetries checkable. */
  const pairs = ALL_KEYS.flatMap((a) => ALL_KEYS.map((b) => [a, b] as const));

  // Dominant and subdominant are one step read from opposite ends, so
  // independent computations could disagree; the rest are symmetric.
  it('names the inverse relation from the other end', () => {
    const seen: Record<string, number> = {};
    const broken: string[] = [];
    const inverse: Partial<Record<Relation, Relation>> = {
      dominant: 'subdominant',
      subdominant: 'dominant',
      relative: 'relative',
      parallel: 'parallel',
      enharmonic: 'enharmonic',
    };

    for (const [a, b] of pairs) {
      const forward = relationBetween(a, b);
      const wanted = inverse[forward];
      if (wanted === undefined) continue;
      seen[forward] = (seen[forward] ?? 0) + 1;
      const back = relationBetween(b, a);
      if (back !== wanted) {
        broken.push(`${keyName(a)} to ${keyName(b)} is ${forward}, back is ${back}`);
      }
    }

    // Every relation with an inverse must occur, or its row is a rule over
    // nothing. Enharmonic needs one of the six twinned positions.
    for (const relation of Object.keys(inverse)) {
      expect(seen[relation], `no pair is ${relation}, so its inverse is untested`)
        .toBeGreaterThan(0);
    }
    expect(broken).toEqual([]);
  });

  // Parallel and enharmonic are both symmetric, so the inverse rule cannot
  // tell them apart. Parallel: same pitch class, different mode. Enharmonic:
  // same pitch class, same mode, different spelling.
  it('tells a parallel key from an enharmonic one', () => {
    let parallels = 0;
    let enharmonics = 0;
    const wrong: string[] = [];

    for (const [a, b] of pairs) {
      if (keyId(a) === keyId(b)) continue;
      if (pitchClass(a.tonic) !== pitchClass(b.tonic)) continue;
      const relation = relationBetween(a, b);
      // A relative never shares its tonic, so the earlier branch shadows nothing.
      const wanted = a.mode === b.mode ? 'enharmonic' : 'parallel';
      if (wanted === 'parallel') parallels += 1; else enharmonics += 1;
      if (relation !== wanted) {
        wrong.push(`${keyName(a)} to ${keyName(b)} is ${relation}, not ${wanted}`);
      }
    }

    expect(parallels, 'no pair differs only in mode').toBeGreaterThan(0);
    expect(enharmonics, 'no pair is one sound spelled two ways').toBeGreaterThan(0);
    expect(wrong).toEqual([]);
  });

  // A key can fit several names at once (in C major, A minor is relative and
  // shares the seat); the first match is what a musician would say.
  it('prefers the name a musician would use when several fit', () => {
    for (const key of majorKeys) {
      expect(relationBetween(key, key), `${keyName(key)} against itself`).toBe('self');
      expect(relationBetween(key, relativeKey(key)), `${keyName(key)} to its relative minor`)
        .toBe('relative');
    }
  });

  it('agrees with the neighbours it hands out', () => {
    let listed = 0;
    for (const key of ALL_KEYS) {
      for (const neighbour of neighboursOf(key)) {
        listed += 1;
        expect(relationBetween(key, neighbour.key), `${keyName(key)} to ${keyName(neighbour.key)}`)
          .toBe(neighbour.relation);
        expect(neighbour.relation, 'a neighbour with no relation to point at').not.toBe('none');
        expect(keyId(neighbour.key), 'a key listed as its own neighbour').not.toBe(keyId(key));
      }
    }
    expect(listed, 'no neighbours anywhere, so the case above checks nothing')
      .toBeGreaterThan(ALL_KEYS.length);
  });

  /** Every reportable relation has a label; `none` is the one allowed blank. */
  it('has a label for every relation it can name', () => {
    const named = new Set<Relation>(['none']);
    for (const [a, b] of pairs) named.add(relationBetween(a, b));
    for (const relation of named) {
      expect(RELATION_LABELS, `no label for ${relation}`).toHaveProperty(relation);
      if (relation !== 'none') {
        expect(RELATION_LABELS[relation].length, `${relation} has an empty label`)
          .toBeGreaterThan(0);
      }
    }
    expect(named.size, 'the wheel reports fewer relations than it defines')
      .toBeGreaterThan(4);
  });
});
