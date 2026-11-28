import { describe, expect, it } from 'vitest';
import { createProgressStore, defaultAttemptLog, tallyItems, tallyKey } from './progressStore';
import type { ProgressLine } from './line';
import { memoryLog, type Log } from './persistence';
import type { ItemId } from '../exercises/types';
import { versioned } from './migrate';
import { ATTEMPT_SCHEMA, attemptRow, type Attempt, type AttemptRow } from './schema';

// Three states, not two: "not loaded yet" and "cannot load" both look like no
// attempts, and the difference is whether the user is about to lose something.

function attempt(over: Partial<Attempt> = {}): Attempt {
  return {
    id: 'a1',
    exerciseType: 'interval-id',
    seed: 1,
    settings: {},
    presentation: 'listen',
    startedAt: 1_000,
    answeredAt: 2_000,
    items: ['interval:m3:up'],
    // Every fixture declares a line, because the fold skips attempts without
    // one (ADRs 0041, 0042), and `has(key)` would then be false for everything.
    askable: ['interval:m3:up', 'interval:P5:up'],
    outcomes: [{ item: 'interval:m3:up', correct: true }],
    correct: true,
    ...over,
  };
}

/** The line every fixture above belongs to, which its tally hangs from. */
const LINE: ProgressLine = {
  exercise: 'interval-id',
  askable: ['interval:m3:up', 'interval:P5:up'] as ItemId[],
  presentation: 'listen',
};

/** A log that refuses everything, as a device with no storage quota does. */
function brokenLog(): Log<AttemptRow> {
  const refuse = () => Promise.reject(new Error('no storage'));
  // Durable, because the throw is the path under test; a volatile log would
  // be reported unavailable before reading.
  return { durable: true, append: refuse, all: refuse, count: refuse, clear: refuse };
}

describe('loading a history', () => {
  it('starts out loading, with nothing to show yet', () => {
    const store = createProgressStore(memoryLog<AttemptRow>());
    expect(store.getState().status).toBe('loading');
    expect(store.getState().attempts).toEqual([]);
    expect(store.getState().unreadable).toBe(0);
  });

  it('becomes ready and empty where there is nothing stored', async () => {
    // An empty history the user can trust is a different claim from one not yet read.
    const store = createProgressStore(memoryLog<AttemptRow>());
    await store.getState().load();
    expect(store.getState().status).toBe('ready');
    expect(store.getState().attempts).toEqual([]);
  });

  it('reads back what was stored', async () => {
    const stored = attempt();
    const store = createProgressStore(memoryLog([attemptRow(stored)]));
    await store.getState().load();
    expect(store.getState().attempts).toEqual([stored]);
  });

  it('sorts by the time answered rather than trusting the order it was handed', async () => {
    // A row written by a release that indexed differently could arrive out of order.
    const rows = [
      attemptRow(attempt({ id: 'c', answeredAt: 300 })),
      attemptRow(attempt({ id: 'a', answeredAt: 100 })),
      attemptRow(attempt({ id: 'b', answeredAt: 200 })),
    ];
    const store = createProgressStore(memoryLog(rows));
    await store.getState().load();
    expect(store.getState().attempts.map((a) => a.id)).toEqual(['a', 'b', 'c']);
  });

  it('skips a row it cannot read, keeps the rest, and says how many', async () => {
    // Surfaced: a non-zero count is the first evidence a migration is wrong.
    const rows = [
      attemptRow(attempt({ id: 'good', answeredAt: 100 })),
      versioned(ATTEMPT_SCHEMA, { id: 'half-written' }) as AttemptRow,
      { id: 'unversioned', answeredAt: 150 } as AttemptRow,
      attemptRow(attempt({ id: 'also-good', answeredAt: 200 })),
    ];
    const store = createProgressStore(memoryLog(rows));
    await store.getState().load();

    expect(store.getState().attempts.map((a) => a.id)).toEqual(['good', 'also-good']);
    expect(store.getState().unreadable).toBe(2);
    expect(store.getState().status).toBe('ready');
  });

  // A row from a newer release is intact; calling it unreadable invites the
  // user to clear the history, the one action that would destroy it.
  it('separates a row from a newer release from a row it cannot read', async () => {
    const rows = [
      attemptRow(attempt({ id: 'good', answeredAt: 100 })),
      versioned(ATTEMPT_SCHEMA + 1, attempt({ id: 'newer' })) as AttemptRow,
      versioned(ATTEMPT_SCHEMA + 9, attempt({ id: 'much-newer' })) as AttemptRow,
      { id: 'unversioned', answeredAt: 150 } as AttemptRow,
    ];
    const store = createProgressStore(memoryLog(rows));
    await store.getState().load();

    expect(store.getState().attempts.map((a) => a.id)).toEqual(['good']);
    expect(store.getState().fromNewerRelease).toBe(2);
    expect(store.getState().unreadable).toBe(1);
    expect(store.getState().status).toBe('ready');
  });

  it('forgets a newer-release count when a later load finds none', async () => {
    const store = createProgressStore(memoryLog([
      versioned(ATTEMPT_SCHEMA + 1, attempt({ id: 'newer' })) as AttemptRow,
    ]));
    await store.getState().load();
    expect(store.getState().fromNewerRelease).toBe(1);

    await store.getState().clear();
    expect(store.getState().fromNewerRelease).toBe(0);
  });

  it('says it is unavailable when the device will not answer', async () => {
    const store = createProgressStore(brokenLog());
    await store.getState().load();
    expect(store.getState().status).toBe('unavailable');
    expect(store.getState().attempts).toEqual([]);
  });

  it('forgets a previous reading rather than mixing it with a failed one', async () => {
    let fail = false;
    const inner = memoryLog([attemptRow(attempt())]);
    const store = createProgressStore({
      ...inner,
      all: () => (fail ? Promise.reject(new Error('gone')) : inner.all()),
    });
    await store.getState().load();
    expect(store.getState().attempts).toHaveLength(1);

    fail = true;
    await store.getState().load();
    expect(store.getState().status).toBe('unavailable');
    expect(store.getState().attempts).toEqual([]);
  });
});

describe('recording an attempt', () => {
  it('keeps it in the session and writes it to the device', async () => {
    const log = memoryLog<AttemptRow>();
    const store = createProgressStore(log);
    const recorded = attempt();
    await store.getState().record(recorded);

    expect(store.getState().attempts).toEqual([recorded]);
    expect(await log.all()).toEqual([attemptRow(recorded)]);
  });

  it('keeps the session even when the device refuses the write', async () => {
    // Losing a session's answers to a quota is worse than a history that
    // does not survive the tab.
    const store = createProgressStore(brokenLog());
    const recorded = attempt();
    await store.getState().record(recorded);

    expect(store.getState().attempts).toEqual([recorded]);
    expect(store.getState().status).toBe('unavailable');
  });

  it('appends in the order they were answered', async () => {
    const store = createProgressStore(memoryLog<AttemptRow>());
    await store.getState().record(attempt({ id: 'a', answeredAt: 100 }));
    await store.getState().record(attempt({ id: 'b', answeredAt: 200 }));
    expect(store.getState().attempts.map((a) => a.id)).toEqual(['a', 'b']);
  });
});

describe('clearing a history', () => {
  it('empties the device as well as the session', async () => {
    const log = memoryLog<AttemptRow>();
    const store = createProgressStore(log);
    await store.getState().record(attempt());
    await store.getState().clear();

    expect(store.getState().attempts).toEqual([]);
    expect(store.getState().unreadable).toBe(0);
    expect(await log.count()).toBe(0);
  });
});

describe('choosing where attempts go', () => {
  it('falls back to memory where there is no IndexedDB', async () => {
    // Node has none, like a browser with storage disabled: a session-long
    // history rather than a screen that will not load.
    const log = defaultAttemptLog();
    await log.append(attemptRow(attempt()));
    expect(await log.count()).toBe(1);
  });
});

describe('folding a history into per-item counts', () => {
  const m3 = 'interval:m3:up';
  const p5 = 'interval:P5:up';

  it('counts nothing from nothing', () => {
    expect(tallyItems([]).size).toBe(0);
  });

  it('counts how often each item was tested and how often it was right', () => {
    const tally = tallyItems([
      attempt({ outcomes: [{ item: m3, correct: true }] }),
      attempt({ outcomes: [{ item: m3, correct: false }] }),
      attempt({ outcomes: [{ item: p5, correct: true }] }),
    ]);
    // The streak is the field the schedule reads, and totals cannot give it.
    expect(tally.get(tallyKey(LINE, m3 as ItemId)))
      .toEqual({ seen: 2, correct: 1, lastSeenAt: 2000, streak: 0 });
    expect(tally.get(tallyKey(LINE, p5 as ItemId)))
      .toEqual({ seen: 1, correct: 1, lastSeenAt: 2000, streak: 1 });
  });

  it('counts every item one attempt tested, not just the first', () => {
    const tally = tallyItems([attempt({
      outcomes: [{ item: m3, correct: true }, { item: p5, correct: false }],
    })]);
    expect(tally.get(tallyKey(LINE, m3 as ItemId))?.correct).toBe(1);
    expect(tally.get(tallyKey(LINE, p5 as ItemId))?.correct).toBe(0);
    expect(tally.get(tallyKey(LINE, p5 as ItemId))?.seen).toBe(1);
  });

  it('credits only what was tested, never what the exercise merely contained', () => {
    // The whole claim: an item the user was not asked about must not be credited.
    const tally = tallyItems([attempt({
      items: [m3, p5],
      outcomes: [{ item: m3, correct: true }],
    })]);
    expect(tally.get(tallyKey(LINE, m3 as ItemId)))
      .toEqual({ seen: 1, correct: 1, lastSeenAt: 2000, streak: 1 });
    expect(tally.has(tallyKey(LINE, p5 as ItemId))).toBe(false);
  });

  it('remembers the most recent sighting, whatever order the attempts arrive in', () => {
    // Both orders, since keeping first and keeping last agree on sorted input.
    const seen = (times: number[]) => tallyItems(
      times.map((answeredAt) => attempt({ answeredAt, outcomes: [{ item: m3, correct: true }] })),
    ).get(tallyKey(LINE, m3 as ItemId))?.lastSeenAt;
    expect(seen([500, 100])).toBe(500);
    expect(seen([100, 500])).toBe(500);
  });
});

describe('tallying by eye and by ear', () => {
  const m3 = 'interval:m3:up' as ItemId;
  /** The same answer space, read rather than heard — a different line. */
  const READING: ProgressLine = { ...LINE, presentation: 'read' };

  // ADR 0010: progress is tracked per item and per sense, so being fluent by
  // eye must not mask being weak by ear.
  it('keeps a read attempt and a heard attempt at one item apart', () => {
    const tally = tallyItems([
      attempt({ id: 'r', presentation: 'read', outcomes: [{ item: m3, correct: true }] }),
      attempt({ id: 'l', presentation: 'listen', outcomes: [{ item: m3, correct: false }] }),
    ]);
    expect(tally.get(tallyKey(READING, m3 as ItemId)))
      .toEqual({ seen: 1, correct: 1, lastSeenAt: 2000, streak: 1 });
    expect(tally.get(tallyKey(LINE, m3 as ItemId)))
      .toEqual({ seen: 1, correct: 0, lastSeenAt: 2000, streak: 0 });
    expect(tally.size).toBe(2);
  });

  // Asserted as a suffix: the line half is `line.test.ts`'s business. Every id
  // contains colons, hence the two-colon join, so keys cannot collide.
  it('builds a key that keeps the item id intact', () => {
    expect(tallyKey(LINE, m3)).toMatch(/::interval:m3:up$/);
    expect(tallyKey(READING, m3)).toMatch(/::interval:m3:up$/);
    expect(tallyKey(LINE, m3), 'the two presentations share one key')
      .not.toBe(tallyKey(READING, m3));
  });
});

// A volatile log is not an empty history: a memory fallback answering `[]`
// would otherwise look exactly like a brand-new profile.
describe('a log that cannot keep anything', () => {
  it('reads as unavailable rather than as an empty history', async () => {
    const store = createProgressStore(memoryLog<AttemptRow>([], { durable: false }));
    await store.getState().load();
    expect(store.getState().status).toBe('unavailable');
    expect(store.getState().attempts).toEqual([]);
  });

  it('still reads as ready when the log is durable and simply empty', async () => {
    // The control, against a store that reports `unavailable` unconditionally.
    const store = createProgressStore(memoryLog<AttemptRow>());
    await store.getState().load();
    expect(store.getState().status).toBe('ready');
  });
});
