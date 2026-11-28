import { expect, it } from 'vitest';
import type { Log } from './persistence';

/**
 * What every {@link Log} promises, run against each implementation so the
 * in-memory fallback behaves like IndexedDB. Exports a suite; not collected on its own.
 */

/** The smallest record either implementation will store. */
export interface TestRecord {
  id: string;
  answeredAt: number;
  note: string;
}

export function record(id: string, answeredAt: number, note = id): TestRecord {
  return { id, answeredAt, note };
}

/**
 * @param make a log with nothing in it. Called per assertion, so an
 * implementation backed by a real database must be reset between them.
 */
export function logContract(make: () => Log<TestRecord>): void {
  it('starts empty, and says so rather than making the caller guess', async () => {
    const log = make();
    expect(await log.all()).toEqual([]);
    expect(await log.count()).toBe(0);
  });

  it('reads back what it was given', async () => {
    const log = make();
    await log.append(record('a', 1));
    expect(await log.all()).toEqual([record('a', 1)]);
  });

  it('appends rather than replacing', async () => {
    const log = make();
    await log.append(record('a', 1));
    await log.append(record('b', 2));
    await log.append(record('c', 3));
    expect(await log.all()).toEqual([record('a', 1), record('b', 2), record('c', 3)]);
  });

  it('counts what it holds', async () => {
    const log = make();
    expect(await log.count()).toBe(0);
    await log.append(record('a', 1));
    expect(await log.count()).toBe(1);
    await log.append(record('b', 2));
    expect(await log.count()).toBe(2);
  });

  it('returns the records oldest first', async () => {
    // The progress store relies on this order.
    const log = make();
    for (const [id, at] of [['a', 10], ['b', 20], ['c', 30]] as const) {
      await log.append(record(id, at));
    }
    expect((await log.all()).map((r) => r.answeredAt)).toEqual([10, 20, 30]);
  });

  it('hands out a snapshot, not its own list', async () => {
    const log = make();
    await log.append(record('a', 1));
    (await log.all()).push(record('ghost', 2));
    expect(await log.count()).toBe(1);
  });

  it('empties on clear, and is usable afterwards', async () => {
    const log = make();
    await log.append(record('a', 1));
    await log.append(record('b', 2));
    await log.clear();
    expect(await log.all()).toEqual([]);
    expect(await log.count()).toBe(0);

    await log.append(record('c', 3));
    expect(await log.all()).toEqual([record('c', 3)]);
  });

  it('clears an empty log without complaint', async () => {
    const log = make();
    await expect(log.clear()).resolves.toBeUndefined();
    expect(await log.count()).toBe(0);
  });
}
