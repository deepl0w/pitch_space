import { describe, expect, it } from 'vitest';
import { attemptFrom } from './attempt';
import { lineOf, tallyItems, tallyKey } from './progressStore';
import { dueAt } from './schedule';
import { coerceAttempt, type Attempt } from './schema';
import type { ExerciseBase, ItemId, Result } from '../exercises/types';
import { lineOfRound, type ProgressLine } from './line';

/**
 * The join between what the screen stamps and what the scheduler reads.
 * `tallyKey` composes presentation with item, so a mismatch gives a tally
 * that silently never moves.
 */

const round = (over: Partial<{ exercise: ExerciseBase; settings: unknown }> = {}) => ({
  id: 'round-1',
  startedAt: 1_000,
  settings: { clef: 'treble' },
  exercise: {
    type: 'interval-id',
    seed: 42,
    presentation: 'read' as const,
    items: ['interval:P5:up'],
  } as unknown as ExerciseBase,
  ...over,
});

/**
 * The askable set every tracked fixture declares. It is the line's identity
 * (ADR 0039); without it `tallyItems` skips the attempt as untracked.
 */
const POOL = ['interval:P5:up', 'interval:M3:up'] as ItemId[];
const LINE: ProgressLine = { exercise: 'interval-id', askable: POOL, presentation: 'read' };
/** The same answer space heard rather than read: a different line. */
const BY_EAR: ProgressLine = { ...LINE, presentation: 'listen' };

const result = (correct: boolean): Result => ({
  correct,
  feedback: correct ? 'Yes' : 'No',
  outcomes: [{ item: 'interval:P5:up', correct }],
});

describe('an attempt built the way the screen builds one', () => {
  it('survives the coercion the log puts it through', () => {
    // Round-trip through the validator, which could silently repair a field the
    // screen stamped in the wrong shape.
    const attempt = attemptFrom(round(), 'interval-id', result(true), 2_000, POOL);
    expect(coerceAttempt(attempt)).toEqual(attempt);
  });

  it('folds into a tally the schedule can find and read', () => {
    // A key the fold cannot find gives an empty map, not an error, so the
    // control below stops this passing on a tally never built.
    const attempt = attemptFrom(round(), 'interval-id', result(true), 2_000, POOL);
    const tallies = tallyItems([attempt]);

    expect(tallies.size, 'nothing was folded, so nothing below is asserted').toBe(1);
    const tally = tallies.get(tallyKey(LINE, 'interval:P5:up' as ItemId));
    expect(tally, 'the key the screen stamps is not the key the fold builds').toBeDefined();
    expect(tally).toMatchObject({ seen: 1, correct: 1, streak: 1 });
    expect(dueAt(tally!)).toBeGreaterThan(attempt.answeredAt);
  });

  it('keys on the presentation the exercise was asked in, not another', () => {
    // The same item heard and read are two skills (ADR 0010).
    const attempt = attemptFrom(round(), 'interval-id', result(true), 2_000, POOL);
    const tallies = tallyItems([attempt]);

    expect(tallies.get(tallyKey(BY_EAR, 'interval:P5:up' as ItemId))).toBeUndefined();
    expect(tallies.get(tallyKey(LINE, 'interval:P5:up' as ItemId))).toBeDefined();
  });

  it('copies the items, so the record cannot be edited by the round', () => {
    const items = ['interval:P5:up'];
    const exercise = { ...round().exercise, items } as unknown as ExerciseBase;
    const attempt = attemptFrom(round({ exercise }), 'interval-id', result(true), 2_000, POOL);

    items.push('interval:m3:down');
    expect(attempt.items, 'the attempt shares the round’s array').toEqual(['interval:P5:up']);
  });

  it('carries the round’s own verdict, which no fold recomputes', () => {
    // Nothing downstream derives `correct` from the outcomes, so only this
    // catches it being wrong.
    expect(attemptFrom(round(), 'interval-id', result(true), 2_000, POOL).correct).toBe(true);
    expect(attemptFrom(round(), 'interval-id', result(false), 2_000, POOL).correct).toBe(false);
  });

  it('records a wrong answer as seen but not correct, and resets the streak', () => {
    const wrong = attemptFrom(round(), 'interval-id', result(false), 2_000, POOL);
    const tally = tallyItems([wrong]).get(tallyKey(LINE, 'interval:P5:up' as ItemId));
    expect(tally).toMatchObject({ seen: 1, correct: 0, streak: 0 });
  });
});

// `streak` is the only tally field that depends on order, and `dueAt` reads it.
describe('several attempts on one item', () => {
  const KEY = tallyKey(LINE, 'interval:P5:up' as ItemId);

  /** One attempt per verdict, a minute apart, in the order given. */
  const sequence = (verdicts: readonly boolean[]) => verdicts.map((correct, i) =>
    attemptFrom(
      { ...round(), id: `round-${i}` },
      'interval-id',
      result(correct),
      10_000 + i * 60_000,
      POOL,
    ));

  it('builds a streak the schedule spaces on', () => {
    const tally = tallyItems(sequence([true, true, true]));
    const entry = tally.get(KEY)!;
    expect(entry.seen).toBe(3);
    expect(entry.correct).toBe(3);
    expect(entry.streak).toBe(3);

    const one = tallyItems(sequence([true])).get(KEY)!;
    expect(dueAt(entry)).toBeGreaterThan(dueAt(one));
  });

  it('brings the item straight back when the last answer is wrong', () => {
    const tally = tallyItems(sequence([true, true, false])).get(KEY)!;
    expect(tally.seen, 'a wrong answer is still a sighting').toBe(3);
    expect(tally.correct, 'and still only two of them were right').toBe(2);
    expect(tally.streak).toBe(0);
    expect(dueAt(tally)).toBeLessThanOrEqual(tally.lastSeenAt);
  });

  it('reads the order off the clock, not off the array', () => {
    // Asserted both ways round, since a fold ignoring the sort would agree with
    // one of them.
    const [first, second, third] = sequence([true, true, false]);
    expect(tallyItems([third, first, second]).get(KEY)!.streak,
      'a wrong answer last in time did not end the streak').toBe(0);

    const [early, middle, late] = sequence([false, true, true]);
    expect(tallyItems([late, early, middle]).get(KEY)!.streak,
      'a wrong answer first in time ended a streak it precedes').toBe(2);
  });

  it('keeps the same item separate under each presentation', () => {
    const byEar = sequence([true, true]).map((a) => ({ ...a, presentation: 'listen' as const }));
    const onPaper = sequence([true]);
    const tally = tallyItems([...byEar, ...onPaper]);

    expect(tally.get(tallyKey(BY_EAR, 'interval:P5:up' as ItemId))!.streak).toBe(2);
    expect(tally.get(KEY)!.streak).toBe(1);
    expect(tally.size, 'the two presentations folded into one entry').toBe(2);
  });
});

// Practice that counts towards nothing: a recorded attempt with no outcomes
// ([ADR 0041](../../docs/adr/0041-practice-that-counts-towards-nothing.md)).
// What matters is that it does not disturb what tracked attempts built.
describe('an attempt that counts towards nothing', () => {
  const KEY = tallyKey(LINE, 'interval:P5:up' as ItemId);

  /** What 0041 describes: what it contained, crediting nothing. */
  const untracked = (answeredAt: number) => ({
    ...attemptFrom({ ...round(), id: `untracked-${answeredAt}` }, 'interval-id',
      { correct: false, feedback: '', outcomes: [] }, answeredAt),
  });

  it('still records what the rendering contained', () => {
    // Still recorded (0041): an attempt is also how a defect is reported by seed.
    const attempt = untracked(5_000);
    expect(attempt.items).toEqual(['interval:P5:up']);
    expect(attempt.outcomes).toEqual([]);
    expect(coerceAttempt(attempt), 'the log would not carry it').toEqual(attempt);
  });

  it('folds into no tally at all', () => {
    expect(tallyItems([untracked(5_000)]).size).toBe(0);
  });

  it('folds nothing from history written before lines existed', () => {
    // Untracked attempts have no outcomes, so they cannot show the skip matters.
    // Pre-line history can: a v2 attempt has outcomes and no askable set (0042),
    // and inventing a line would file it under the empty answer space.
    const preLine = {
      ...attemptFrom({ ...round(), id: 'v2' }, 'interval-id', result(true), 9_000, POOL),
    } as Partial<Attempt>;
    delete preLine.askable;

    expect(preLine.outcomes, 'the fixture has nothing to fold, so this proves nothing')
      .toHaveLength(1);
    expect(tallyItems([preLine as Attempt]).size).toBe(0);

    // Control: with its set the same attempt is folded.
    expect(tallyItems([preLine as Attempt, ...sequenceOne()]).size).toBe(1);
  });

  /** One ordinary tracked attempt, for the control above. */
  function sequenceOne() {
    return [attemptFrom({ ...round(), id: 'tracked' }, 'interval-id', result(true), 9_500, POOL)];
  }

  it('leaves a tracked line exactly where it was', () => {
    // An untracked attempt after tracked ones must change neither streak, count,
    // nor `lastSeenAt`, which `dueAt` builds on.
    const tracked = [10_000, 70_000, 130_000].map((at, i) => attemptFrom(
      { ...round(), id: `tracked-${i}` }, 'interval-id', result(true), at, POOL,
    ));

    const before = tallyItems(tracked).get(KEY)!;
    const after = tallyItems([...tracked, untracked(200_000)]).get(KEY)!;

    expect(after).toEqual(before);
    expect(dueAt(after), 'untracked practice moved when the item is next due')
      .toBe(dueAt(before));
    // Control: the tracked attempts did build something.
    expect(before.streak).toBe(3);
  });
});

// History written before a line existed. By the user's ruling it need not
// survive a release, but a v2 attempt is kept, with no askable set, so a
// future porting step has something to port.
describe('an attempt from before the askable set existed', () => {
  const v2 = {
    id: 'old-1',
    exerciseType: 'interval-id',
    seed: 7,
    settings: { semitones: [1, 2] },
    presentation: 'read' as const,
    startedAt: 1_000,
    answeredAt: 2_000,
    items: ['interval:m2:up'],
    outcomes: [{ item: 'interval:m2:up', correct: true }],
    correct: true,
  };

  it('is read rather than rejected, and keeps everything it had', () => {
    const read = coerceAttempt(v2);
    expect(read.askable, 'a set was invented for a row that has none').toBeUndefined();
    expect(read.outcomes, 'the history itself was dropped').toEqual(v2.outcomes);
  });

  it('does not acquire an empty set, which would be a line of its own', () => {
    // `askable: []` would key to the real empty line, folding all pre-line
    // history into one bucket.
    expect('askable' in coerceAttempt(v2)).toBe(false);
  });

  it('stays absent through the serialisations storage actually uses', () => {
    // Both storage routes: IndexedDB keeps a key holding `undefined` and JSON
    // drops it, so only checking both would catch a stray key.
    const read = coerceAttempt(v2);
    expect('askable' in JSON.parse(JSON.stringify(read))).toBe(false);
    expect('askable' in structuredClone(read)).toBe(false);

    // An explicit `undefined` in must not become a key out.
    expect('askable' in coerceAttempt({ ...v2, askable: undefined })).toBe(false);

    const withSet = coerceAttempt({ ...v2, askable: ['interval:m2:up'] });
    expect(JSON.parse(JSON.stringify(withSet)).askable).toEqual(['interval:m2:up']);
    expect(structuredClone(withSet).askable).toEqual(['interval:m2:up']);
  });

  it('refuses a row whose set is there but unreadable', () => {
    // Absent is about when it was written; malformed is untrustworthy and throws.
    expect(() => coerceAttempt({ ...v2, askable: 'interval:m2:up' })).toThrow(/askable/);
    expect(() => coerceAttempt({ ...v2, askable: [1, 2] })).toThrow(/askable/);
  });

  it('keeps a set that is there', () => {
    const read = coerceAttempt({ ...v2, askable: ['interval:m2:up', 'interval:M2:up'] });
    expect(read.askable).toEqual(['interval:m2:up', 'interval:M2:up']);
  });
});

// The answer space an attempt belongs to. It identifies the line (ADR 0039);
// an attempt without one joins no line (ADR 0041).
describe('the askable set an attempt carries', () => {
  const pool = ['interval:m2:up', 'interval:M2:up'];

  it('is kept, so a line can be identified without reading settings', () => {
    const a = attemptFrom(round(), 'interval-id', result(true), 2_000, pool);
    expect(a.askable).toEqual(pool);
  });

  it('is copied, so the caller cannot edit a stored record', () => {
    const live = [...pool];
    const a = attemptFrom(round(), 'interval-id', result(true), 2_000, live);
    live.push('interval:m3:up');
    expect(a.askable).toEqual(pool);
  });

  it('is absent rather than empty when there is none', () => {
    // `[]` is a real answer space, so absent is the only encoding of "no line".
    // No fifth argument, deliberately: this case is the omission itself.
    const a = attemptFrom(round(), 'interval-id', result(true), 2_000);
    expect('askable' in a).toBe(false);
  });

  it('survives the coercion the log puts it through', () => {
    const a = attemptFrom(round(), 'interval-id', result(true), 2_000, pool);
    expect(coerceAttempt(a)).toEqual(a);
  });
});

// `PracticeScreen` looks up "N of M right" under the round's line;
// `tallyItems` files under the attempt's line. If they disagree the readout
// silently says "not recorded yet" for ever.
describe('the line a readout asks under', () => {
  it('is the line the attempt from that round is filed under', () => {
    // Both presentations, since a fixture whose sides already agree cannot see
    // which one was used.
    for (const presentation of ['read', 'listen'] as const) {
      const playing = {
        ...round({ exercise: { ...round().exercise, presentation } as ExerciseBase }),
        askable: POOL,
      };
      const attempt = attemptFrom(playing, 'interval-id', result(true), 2_000, playing.askable);

      expect(lineOfRound('interval-id', playing), presentation).toEqual(lineOf(attempt));
      expect(lineOfRound('interval-id', playing).presentation).toBe(presentation);
    }
  });

  it('finds what the round just wrote, which is the whole point', () => {
    // Through the key, since `lineKey` sorts and order must not matter.
    const playing = { ...round(), askable: [...POOL].reverse() };
    const attempt = attemptFrom(playing, 'interval-id', result(true), 2_000, POOL);

    const tallies = tallyItems([attempt]);
    const asked = tallyKey(lineOfRound('interval-id', playing), 'interval:P5:up' as ItemId);

    expect(tallies.get(asked), 'the readout looked under a line the fold never wrote')
      .toBeDefined();
    expect(tallies.get(asked)!.seen).toBe(1);
  });

  it('is a different line once the round is, so the figure is not a mixture', () => {
    const wide = { ...round(), askable: POOL };
    const narrow = { ...round(), askable: [POOL[0]] };
    const attempt = attemptFrom(wide, 'interval-id', result(true), 2_000, wide.askable);

    const tallies = tallyItems([attempt]);
    expect(tallies.get(tallyKey(lineOfRound('interval-id', wide), POOL[0]))).toBeDefined();
    expect(tallies.get(tallyKey(lineOfRound('interval-id', narrow), POOL[0])),
      'a narrower pool read the wider pool\'s history').toBeUndefined();
  });
});
