import { describe, expect, it } from 'vitest';
import type { ItemId } from '../exercises/types';
import {
  ATTEMPT_MIGRATIONS, ATTEMPT_SCHEMA, SETTINGS_DEFAULTS, SETTINGS_MIGRATIONS,
  SETTINGS_SCHEMA, UNCALIBRATED, attemptRow, coerceAttempt, coerceSettings, settingsDefaults,
  type Attempt, type SettingsDoc,
} from './schema';
import { assertStepsCoverVersions, migrate, versioned } from './migrate';

// The two coercions, deliberately unalike: a preference repairs towards its
// default, while a recorded attempt throws rather than invent history.

const attempt: Attempt = {
  id: 'a1',
  exerciseType: 'interval-id',
  seed: 7919,
  settings: { difficulty: 2 },
  presentation: 'listen' as const,
  startedAt: 1_700_000_000_000,
  answeredAt: 1_700_000_004_000,
  items: ['interval:m3:up'],
  outcomes: [{ item: 'interval:m3:up', correct: true, latencyMs: 4000 }],
  correct: true,
};

/** `attempt` with one field replaced or removed, as it would arrive from storage. */
function broken(field: keyof Attempt, value: unknown): unknown {
  const copy: Record<string, unknown> = { ...attempt };
  if (value === undefined) delete copy[field];
  else copy[field] = value;
  return copy;
}

describe('coercing a settings document', () => {
  it('repairs anything at all into a usable document', () => {
    const rubbish = [undefined, null, 0, '', 'nonsense', [], true, () => {}];
    for (const value of rubbish) {
      // Against `settingsDefaults()` so that a schema addition does not break
      // this test for an unrelated reason.
      expect(coerceSettings(value)).toEqual(settingsDefaults());
    }
  });

  it('keeps settings belonging to exercise types this build does not have', () => {
    // Dropping them would wipe a user's settings whenever they opened an older release.
    const doc = coerceSettings({
      exercises: { 'interval-id': { difficulty: 4 }, 'not-yet-written': { x: 1 } },
      lastExercise: 'interval-id',
    });
    expect(doc.exercises).toEqual({
      'interval-id': { difficulty: 4 }, 'not-yet-written': { x: 1 },
    });
    expect(doc.lastExercise).toBe('interval-id');
  });

  it('forgets a last exercise that is not a string, rather than storing one', () => {
    for (const value of [undefined, null, 7, {}, ['interval-id']]) {
      expect(coerceSettings({ exercises: {}, lastExercise: value }).lastExercise).toBeNull();
    }
  });

  it('replaces an exercises map that is not a map', () => {
    for (const value of [undefined, null, 'none', 42]) {
      expect(coerceSettings({ exercises: value, lastExercise: null }).exercises).toEqual({});
    }
  });

  it('hands back a document nobody else holds a reference to', () => {
    // One caller editing the result in place must not change later first runs.
    const first = coerceSettings(null);
    first.exercises['interval-id'] = { difficulty: 5 };
    expect(coerceSettings(null).exercises).toEqual({});
    expect(SETTINGS_DEFAULTS.exercises).toEqual({});

    const source = { exercises: { a: 1 }, lastExercise: null };
    const copied = coerceSettings(source);
    copied.exercises.b = 2;
    expect(source.exercises).toEqual({ a: 1 });
  });

  it('agrees with the defaults it is paired with', () => {
    expect(coerceSettings(SETTINGS_DEFAULTS)).toEqual(SETTINGS_DEFAULTS);
    expect(settingsDefaults()).toEqual(SETTINGS_DEFAULTS);
    expect(settingsDefaults()).not.toBe(settingsDefaults());
  });
});

// The audio correction (ADR 0018): null means nobody measured, zero means
// measured as zero, and the distinction must survive a round trip.
describe('the input-latency correction', () => {
  it('starts out not known, rather than at zero', () => {
    const audio = settingsDefaults().audio;
    expect(audio.inputLatencyMs).toBeNull();
    expect(audio.source).toBeNull();
    expect(audio.inputLatencyMs).not.toBe(0);
  });

  it('keeps a measured zero, which is a different fact from no measurement', () => {
    const doc = coerceSettings({
      exercises: {}, lastExercise: null,
      audio: { inputLatencyMs: 0, source: 'measured', measuredAt: 1_700_000_000_000 },
    });
    expect(doc.audio.inputLatencyMs).toBe(0);
    expect(doc.audio.source).toBe('measured');
  });

  it('keeps a measurement and its provenance', () => {
    for (const source of ['measured', 'manual'] as const) {
      const doc = coerceSettings({
        exercises: {}, lastExercise: null,
        audio: { inputLatencyMs: 83.5, source, measuredAt: 42 },
      });
      expect(doc.audio).toEqual({ inputLatencyMs: 83.5, source, measuredAt: 42 });
    }
  });

  // The three fields are one fact: a latency with no provenance would make a
  // dragged slider indistinguishable from a measurement.
  it('resets the whole correction when any part of it is unusable', () => {
    const broken: unknown[] = [
      { inputLatencyMs: 80 },
      { inputLatencyMs: 80, source: 'guessed' },
      { source: 'measured' },
      { inputLatencyMs: '80', source: 'measured' },
      { inputLatencyMs: Number.NaN, source: 'measured' },
      { inputLatencyMs: Number.POSITIVE_INFINITY, source: 'measured' },
      // A negative correction would move a played note earlier than it was heard.
      { inputLatencyMs: -5, source: 'measured' },
      // Past what the estimator would ever return.
      { inputLatencyMs: 9000, source: 'measured' },
      'nonsense', 42, [], null, undefined,
    ];
    for (const audio of broken) {
      const doc = coerceSettings({ exercises: {}, lastExercise: null, audio });
      expect(doc.audio, JSON.stringify(audio)).toEqual(UNCALIBRATED);
    }
  });

  it('tolerates a measurement with no timestamp rather than discarding it', () => {
    // The time is for noticing a stale calibration; losing it is worth less
    // than losing the number it describes.
    const doc = coerceSettings({
      exercises: {}, lastExercise: null,
      audio: { inputLatencyMs: 40, source: 'manual' },
    });
    expect(doc.audio.inputLatencyMs).toBe(40);
    expect(doc.audio.measuredAt).toBeNull();
  });

  it('hands back a correction nobody else holds a reference to', () => {
    const first = settingsDefaults();
    first.audio.inputLatencyMs = 99;
    expect(settingsDefaults().audio.inputLatencyMs).toBeNull();
    expect(UNCALIBRATED.inputLatencyMs).toBeNull();
  });
});

describe('upgrading settings from v1 to v2', () => {
  const v1 = { exercises: { 'interval-id': { difficulty: 4 } }, lastExercise: 'interval-id' };

  it('gives a document written before the field existed one it can be read by', () => {
    const out = migrate<SettingsDoc>(versioned(1, v1), {
      current: SETTINGS_SCHEMA, steps: SETTINGS_MIGRATIONS, validate: coerceSettings,
    });
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    // Uncalibrated is what happened: there was nothing to calibrate with then.
    expect(out.value.audio).toEqual(UNCALIBRATED);
    expect(out.migrated).toBe(true);
  });

  it('leaves everything else about the document alone', () => {
    const out = migrate<SettingsDoc>(versioned(1, v1), {
      current: SETTINGS_SCHEMA, steps: SETTINGS_MIGRATIONS, validate: coerceSettings,
    });
    expect(out.ok).toBe(true);
    if (out.ok) {
      expect(out.value.exercises).toEqual({ 'interval-id': { difficulty: 4 } });
      expect(out.value.lastExercise).toBe('interval-id');
    }
  });
});

describe('coercing a recorded attempt', () => {
  it('accepts one it wrote itself, through a round trip in storage', () => {
    expect(coerceAttempt(JSON.parse(JSON.stringify(attempt)))).toEqual(attempt);
  });

  it('accepts an outcome with no latency, which not every exercise can measure', () => {
    const noLatency = broken('outcomes', [{ item: 'interval:P5:up', correct: false }]);
    expect(coerceAttempt(noLatency).outcomes).toEqual([{ item: 'interval:P5:up', correct: false }]);
  });

  it('accepts an attempt that tested none of the items it contained', () => {
    // A skipped exercise is evidence of nothing, and the schedule has to be
    // able to tell that from evidence of failure.
    expect(coerceAttempt(broken('outcomes', [])).outcomes).toEqual([]);
  });

  it('refuses anything that is not an object at all', () => {
    for (const value of [undefined, null, 0, 'attempt', []]) {
      expect(() => coerceAttempt(value)).toThrow();
    }
  });

  it('refuses a record with a field missing or of the wrong kind', () => {
    const rejected: Array<[keyof Attempt, unknown, RegExp]> = [
      ['id', undefined, /no id/],
      ['id', '', /no id/],
      ['id', 42, /no id/],
      ['exerciseType', undefined, /no exercise type/],
      ['exerciseType', 7, /no exercise type/],
      ['seed', undefined, /no seed/],
      ['seed', '7919', /no seed/],
      ['seed', Number.NaN, /no seed/],
      ['seed', Number.POSITIVE_INFINITY, /no seed/],
      ['startedAt', undefined, /no timestamps/],
      ['startedAt', Number.NaN, /no timestamps/],
      ['answeredAt', undefined, /no timestamps/],
      ['answeredAt', '2026-10-04', /no timestamps/],
      ['items', undefined, /no item list/],
      ['items', 'interval:m3:up', /no item list/],
      ['items', ['interval:m3:up', 3], /no item list/],
      ['outcomes', undefined, /unreadable outcomes/],
      ['outcomes', {}, /unreadable outcomes/],
      ['outcomes', [null], /unreadable outcomes/],
      ['outcomes', [{ correct: true }], /unreadable outcomes/],
      ['outcomes', [{ item: 'interval:m3:up' }], /unreadable outcomes/],
      ['outcomes', [{ item: 7, correct: true }], /unreadable outcomes/],
      ['outcomes', [{ item: 'i', correct: 'yes' }], /unreadable outcomes/],
      ['outcomes', [{ item: 'i', correct: true, latencyMs: 'fast' }], /unreadable outcomes/],
      ['correct', undefined, /no verdict/],
      ['correct', 1, /no verdict/],
    ];
    for (const [field, value, message] of rejected) {
      expect(() => coerceAttempt(broken(field, value)), `${field} = ${String(value)}`)
        .toThrow(message);
    }
  });

  it('keeps settings whatever shape they are, including absent', () => {
    // Only the exercise type can read them, so this file must not judge their shape.
    expect(coerceAttempt(broken('settings', undefined)).settings).toBeUndefined();
    expect(coerceAttempt(broken('settings', 'whatever')).settings).toBe('whatever');
  });

  it('copies the arrays out, so the caller cannot edit the stored row', () => {
    const stored = JSON.parse(JSON.stringify(attempt)) as Attempt;
    const read = coerceAttempt(stored);
    read.items.push('interval:P5:up');
    read.outcomes[0].correct = false;
    expect(stored.items).toEqual(['interval:m3:up']);
    expect(stored.outcomes[0].correct).toBe(true);
  });
});

describe('the stored row', () => {
  it('stamps the current schema version and lifts out what the store keys on', () => {
    const row = attemptRow(attempt);
    expect(row).toEqual({
      v: ATTEMPT_SCHEMA, data: attempt, id: attempt.id, answeredAt: attempt.answeredAt,
    });
  });

  it('lifts the key and the index out of the payload rather than beside it', () => {
    // An index on `data.answeredAt` would need an upgrade whenever the payload moved it.
    const row = attemptRow({ ...attempt, id: 'b2', answeredAt: 42 });
    expect(row.id).toBe('b2');
    expect(row.answeredAt).toBe(42);
  });

  // Bumping the version and teaching the writer the new field are two edits;
  // a row stamped current but unreadable is never revisited by a later step,
  // so it is refused before it is written.
  it('refuses to stamp the current version onto a row it could not read back', () => {
    const missing = { ...attempt } as Record<string, unknown>;
    delete missing.presentation;
    expect(() => attemptRow(missing as unknown as Attempt)).toThrow(/presentation/);
  });

  it('refuses any payload the reader would reject, not just that one', () => {
    for (const field of ['id', 'exerciseType', 'seed', 'startedAt', 'items', 'outcomes', 'correct'] as const) {
      expect(() => attemptRow(broken(field, undefined) as Attempt), field).toThrow();
    }
  });

  it('still writes a good attempt, and one that reads back identically', () => {
    const row = attemptRow(attempt);
    const read = migrate<Attempt>(row, {
      current: ATTEMPT_SCHEMA, steps: ATTEMPT_MIGRATIONS, validate: coerceAttempt,
    });
    expect(read.ok && read.value).toEqual(attempt);
  });
});

describe('the migration tables in this file', () => {
  it('cover every version short of the current one', () => {
    // Asserted at import too; here a bump without a step fails as a test, not
    // as an app that will not start.
    expect(() => assertStepsCoverVersions('settings', SETTINGS_SCHEMA, SETTINGS_MIGRATIONS))
      .not.toThrow();
    expect(() => assertStepsCoverVersions('attempt', ATTEMPT_SCHEMA, ATTEMPT_MIGRATIONS))
      .not.toThrow();
  });
});

describe('upgrading an attempt from v1 to v2', () => {
  // A migration that silently does nothing is worse than one that fails:
  // every reader sees a field that was never filled.
  const v1 = (over: Record<string, unknown> = {}) => ({
    id: 'old-1',
    exerciseType: 'interval-id',
    seed: 7,
    settings: { difficulty: 2 },
    startedAt: 1_000,
    answeredAt: 2_000,
    items: ['interval:m3:up'],
    outcomes: [{ item: 'interval:m3:up', correct: true }],
    correct: true,
    ...over,
  });

  const upgrade = (stored: unknown) =>
    migrate<Attempt>(versioned(1, stored), {
      current: ATTEMPT_SCHEMA,
      steps: ATTEMPT_MIGRATIONS,
      validate: coerceAttempt,
    });

  it('gives an attempt written before the field existed one it can be read by', () => {
    const out = upgrade(v1());
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    // 'listen' is what happened: no exercise offered reading when these rows were written.
    expect(out.value.presentation).toBe('listen');
    expect(out.migrated).toBe(true);
  });

  it('prefers a presentation the row already carried inside its settings', () => {
    const out = upgrade(v1({ settings: { difficulty: 2, presentation: 'read' } }));
    expect(out.ok).toBe(true);
    if (out.ok) expect(out.value.presentation).toBe('read');
  });

  it('leaves everything else about the attempt alone', () => {
    const out = upgrade(v1());
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(out.value.id).toBe('old-1');
    expect(out.value.seed).toBe(7);
    expect(out.value.outcomes).toEqual([{ item: 'interval:m3:up', correct: true }]);
    expect(out.value.correct).toBe(true);
  });

  // The check runs on migrated data, so a step that forgot the field has to
  // be refused rather than stored half-upgraded.
  it('refuses a v2 attempt that has no presentation at all', () => {
    expect(() => coerceAttempt(v1())).toThrow(/presentation/);
  });
});

describe('the wish an attempt was aimed at', () => {
  // A question is rebuilt from its seed, settings and the schedule's wish; a
  // wish absent from `items` is ADR 0037's declined wish, kept.
  it('reads a version-3 row with no wish, which is what every one of them was', () => {
    const out = migrate<Attempt>(versioned(3, { ...attempt, askable: ['interval:m3:up'] }), {
      current: ATTEMPT_SCHEMA,
      steps: ATTEMPT_MIGRATIONS,
      validate: coerceAttempt,
    });
    expect(out.ok).toBe(true);
    if (out.ok) expect('wished' in out.value).toBe(false);
  });

  it('keeps a wish through a write and a read, declined or not', () => {
    const declined = { ...attempt, wished: 'progression:major:V' as ItemId };
    expect(coerceAttempt(attemptRow(declined).data).wished).toBe('progression:major:V');
  });

  it('leaves an absent wish absent rather than writing an explicit undefined', () => {
    expect('wished' in coerceAttempt(attempt)).toBe(false);
  });

  it('refuses a row whose wish is not an id', () => {
    expect(() => coerceAttempt({ ...attempt, wished: 7 })).toThrow(/wish/);
  });
});
