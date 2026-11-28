import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createSettingsStore } from './settingsStore';
import { memorySlot, type Slot } from './persistence';
import { versioned, type Versioned } from './migrate';
import { EXERCISE_TYPES, findExerciseType } from '../exercises/registry';
import {
  APPEARANCE_DEFAULTS, SETTINGS_DEFAULTS, SETTINGS_SCHEMA, UNCALIBRATED, type SettingsDoc,
} from './schema';

// Hydration happens at construction, so the store is tested without React.

type Stored = Versioned<unknown>;

/** A slot that counts its writes, so "wrote nothing" is assertable. */
function countingSlot(initial: Stored | null = null): Slot<Stored> & { writes: Stored[] } {
  const inner = memorySlot<Stored>(initial);
  const writes: Stored[] = [];
  return {
    writes,
    read: inner.read,
    write(value) { writes.push(value); inner.write(value); },
    clear() { inner.clear(); },
  };
}

const doc = (over: Partial<SettingsDoc> = {}): SettingsDoc => ({
  exercises: {}, lastExercise: null, audio: { ...UNCALIBRATED },
  appearance: { ...APPEARANCE_DEFAULTS }, ...over,
});

describe('hydrating the settings store', () => {
  it('starts on the defaults when the device holds nothing', () => {
    const store = createSettingsStore(memorySlot<Stored>());
    expect(store.getState().doc).toEqual(SETTINGS_DEFAULTS);
    expect(store.getState().persisting).toBe(true);
  });

  it('writes nothing on a first run', () => {
    // Writing defaults would make an unconfigured user look configured.
    const slot = countingSlot();
    createSettingsStore(slot);
    expect(slot.writes).toEqual([]);
    expect(slot.read()).toBeNull();
  });

  it('reads back what a previous session stored', () => {
    const stored = doc({ exercises: { 'interval-id': { difficulty: 4 } }, lastExercise: 'interval-id' });
    const store = createSettingsStore(memorySlot<Stored>(versioned(SETTINGS_SCHEMA, stored)));
    expect(store.getState().doc).toEqual(stored);
  });

  it('repairs a stored document rather than refusing to start', () => {
    const store = createSettingsStore(
      memorySlot<Stored>(versioned(SETTINGS_SCHEMA, { lastExercise: 42, junk: true })),
    );
    expect(store.getState().doc).toEqual(SETTINGS_DEFAULTS);
    expect(store.getState().persisting).toBe(true);
  });

  it('starts fresh on a document that is not a document, and still persists', () => {
    // Another app's key or a truncated write: nothing worth protecting.
    const slot = countingSlot({ nonsense: true } as unknown as Stored);
    const store = createSettingsStore(slot);
    expect(store.getState().doc).toEqual(SETTINGS_DEFAULTS);
    expect(store.getState().persisting).toBe(true);
    store.getState().setLastExercise('interval-id');
    expect(slot.read()).toEqual(versioned(SETTINGS_SCHEMA, doc({ lastExercise: 'interval-id' })));
  });

  it('owns the defaults it starts on', () => {
    const first = createSettingsStore(memorySlot<Stored>());
    first.getState().setExerciseSettings('interval-id', { difficulty: 5 });
    expect(createSettingsStore(memorySlot<Stored>()).getState().doc).toEqual(SETTINGS_DEFAULTS);
  });
});

describe('changing a setting', () => {
  it('keeps it, and writes it through at the current schema version', () => {
    const slot = countingSlot();
    const store = createSettingsStore(slot);
    store.getState().setExerciseSettings('interval-id', { difficulty: 4 });

    expect(store.getState().doc.exercises).toEqual({ 'interval-id': { difficulty: 4 } });
    expect(slot.read()).toEqual(versioned(SETTINGS_SCHEMA, store.getState().doc));
  });

  it('leaves other exercise types alone', () => {
    const store = createSettingsStore(memorySlot<Stored>());
    store.getState().setExerciseSettings('interval-id', { difficulty: 4 });
    store.getState().setExerciseSettings('rhythm', { bars: 2 });
    expect(store.getState().doc.exercises)
      .toEqual({ 'interval-id': { difficulty: 4 }, rhythm: { bars: 2 } });
  });

  it('remembers which exercise was last open, and can forget it again', () => {
    const store = createSettingsStore(memorySlot<Stored>());
    store.getState().setLastExercise('interval-id');
    expect(store.getState().doc.lastExercise).toBe('interval-id');
    store.getState().setLastExercise(null);
    expect(store.getState().doc.lastExercise).toBeNull();
  });

  it('replaces the document rather than editing it, so subscribers see a change', () => {
    const store = createSettingsStore(memorySlot<Stored>());
    const before = store.getState().doc;
    store.getState().setLastExercise('interval-id');
    expect(store.getState().doc).not.toBe(before);
    expect(before.lastExercise).toBeNull();
  });
});

describe('a document from a later release', () => {
  const future = versioned(SETTINGS_SCHEMA + 1, { exercises: { future: {} }, lastExercise: 'x' });

  it('is not read, and not overwritten either', () => {
    // A downgrade or a second tab mid-deploy: run on defaults, keep the newer data.
    const slot = countingSlot(future);
    const store = createSettingsStore(slot);
    expect(store.getState().doc).toEqual(SETTINGS_DEFAULTS);
    expect(store.getState().persisting).toBe(false);

    store.getState().setLastExercise('interval-id');
    expect(store.getState().doc.lastExercise).toBe('interval-id');
    expect(slot.writes).toEqual([]);
    expect(slot.read()).toEqual(future);
  });

  it('is thrown away only when the user asks, and then writing resumes', () => {
    const slot = countingSlot(future);
    const store = createSettingsStore(slot);
    store.getState().reset();

    expect(slot.read()).toBeNull();
    expect(store.getState().doc).toEqual(SETTINGS_DEFAULTS);
    expect(store.getState().persisting).toBe(true);

    store.getState().setLastExercise('interval-id');
    expect(slot.read()).toEqual(versioned(SETTINGS_SCHEMA, doc({ lastExercise: 'interval-id' })));
  });
});

describe('resetting', () => {
  it('clears the device as well as the session', () => {
    const slot = countingSlot();
    const store = createSettingsStore(slot);
    store.getState().setExerciseSettings('interval-id', { difficulty: 5 });
    store.getState().reset();

    expect(store.getState().doc).toEqual(SETTINGS_DEFAULTS);
    expect(slot.read()).toBeNull();
  });

  it('leaves a document nobody else is holding', () => {
    const store = createSettingsStore(memorySlot<Stored>());
    store.getState().reset();
    store.getState().doc.exercises['interval-id'] = { difficulty: 1 };
    expect(SETTINGS_DEFAULTS.exercises).toEqual({});
  });
});

// The full trip a returning user makes: storage, migration, then each
// exercise's `coerce`. The fixture is an aged version-1 profile.
describe('a settings document with history in it', () => {
  /** The oldest schema this app has, with a user's accumulated choices in it. */
  const aged = versioned(1, {
    exercises: {
      // ADR 0027 removed the grade dial; older documents still carry it.
      'interval-id': { grade: 7, clef: 'bass', directions: ['up'] },
      'rhythm-id': { difficulty: 4, tempo: 132, bars: 2 },
      // Kept by `coerceSettings`, so a different build still finds its settings.
      'not-yet-written': { whatever: [1, 2, 3] },
    },
    lastExercise: 'not-yet-written',
  });

  it('is readable, and migrated once rather than on every load', () => {
    const slot = countingSlot(aged);
    const store = createSettingsStore(slot);
    expect(store.getState().persisting).toBe(true);
    expect(slot.writes).toHaveLength(1);
    expect(slot.writes[0].v).toBe(SETTINGS_SCHEMA);
  });

  it('keeps the settings of an exercise this build does not have', () => {
    const store = createSettingsStore(countingSlot(aged));
    expect(store.getState().doc.exercises['not-yet-written'])
      .toEqual({ whatever: [1, 2, 3] });
  });

  it('gives every exercise something it can generate from', () => {
    // As `PracticeScreen` does: coerce, then generate, since settings that
    // coerce but cannot generate break the screen.
    const store = createSettingsStore(countingSlot(aged));
    const stored = store.getState().doc.exercises;
    for (const definition of EXERCISE_TYPES) {
      const settings = definition.settings.coerce(stored[definition.id]);
      expect(() => definition.generate({ seed: 7919, settings }), definition.id).not.toThrow();
      expect(definition.items(settings).length, `${definition.id} can ask nothing`)
        .toBeGreaterThan(0);
    }
  });

  it('does not delete a newer release\'s field when an older build writes', () => {
    // `coerce` drops unknown fields, so `setExerciseSettings` must merge over
    // the stored value rather than replace it (ADR 0038). The merge looks
    // redundant, which is why this pins it.
    const slot = countingSlot(versioned(SETTINGS_SCHEMA, {
      exercises: {
        'interval-id': { clef: 'bass', octaveRange: [3, 6] },
      },
      lastExercise: null,
    }));
    const store = createSettingsStore(slot);
    const intervals = findExerciseType('interval-id')!;

    // Exactly what the screen does: coerce on read, write back a change.
    const read = intervals.settings.coerce(store.getState().doc.exercises['interval-id']);
    expect(read, 'coerce kept a key it does not know, so this tests nothing')
      .not.toHaveProperty('octaveRange');
    store.getState().setExerciseSettings('interval-id', read);

    const after = store.getState().doc.exercises['interval-id'] as Record<string, unknown>;
    expect(after.octaveRange, 'a field from a newer release was deleted by this build')
      .toEqual([3, 6]);
    expect(after).toMatchObject(read as Record<string, unknown>);
  });

  it('lets the change the user just made win over what was stored', () => {
    // The merge's direction: only a value that differs from the stored one can
    // show which side wins.
    const slot = countingSlot(versioned(SETTINGS_SCHEMA, {
      exercises: { 'interval-id': { clef: 'bass', octaveRange: [3, 6] } },
      lastExercise: null,
    }));
    const store = createSettingsStore(slot);
    const intervals = findExerciseType('interval-id')!;

    const read = intervals.settings.coerce(store.getState().doc.exercises['interval-id']);
    const changed = { ...(read as Record<string, unknown>), clef: 'treble' };
    expect(changed.clef, 'the change is not a change').not.toBe(
      (store.getState().doc.exercises['interval-id'] as { clef: string }).clef,
    );
    store.getState().setExerciseSettings('interval-id', changed);

    const after = store.getState().doc.exercises['interval-id'] as Record<string, unknown>;
    expect(after.clef, 'the stored value overwrote the one the user chose').toBe('treble');
    expect(after.octaveRange, 'and the unknown field still survived').toEqual([3, 6]);
  });

  it('carries the choices that outlived the build that wrote them', () => {
    // Obsolete keys are dropped but the choices beside them survive.
    const store = createSettingsStore(countingSlot(aged));
    const stored = store.getState().doc.exercises;

    const intervals = findExerciseType('interval-id')!;
    expect((intervals.settings.coerce(stored['interval-id']) as { clef: string }).clef)
      .toBe('bass');

    const rhythm = findExerciseType('rhythm-id')!;
    const settings = rhythm.settings.coerce(stored['rhythm-id']) as
      { tempo: number; bars: number };
    expect(settings.tempo).toBe(132);
    expect(settings.bars).toBe(2);

    // The control: these are not the defaults, so surviving is a claim.
    expect((intervals.settings.defaults as { clef: string }).clef).not.toBe('bass');
    expect((rhythm.settings.defaults as { tempo: number }).tempo).not.toBe(132);
  });
});

describe('the appearance a device keeps', () => {
  // Read from the `Diagram` union, so widening the type fails here until the
  // hand-written repair is widened too.
  function diagramValues(): string[] {
    const source = readFileSync(join(process.cwd(), 'src', 'state', 'schema.ts'), 'utf8');
    const union = /export type Diagram =([^;]+);/.exec(source);
    if (union === null) throw new Error('could not find the Diagram union in schema.ts');
    return [...union[1].matchAll(/'([^']+)'/g)].map((m) => m[1]);
  }

  const hydrate = (appearance: unknown) => createSettingsStore(
    memorySlot<Stored>(versioned(SETTINGS_SCHEMA, { ...doc(), appearance })),
  ).getState().doc.appearance;

  it('keeps every diagram the type says a reader can choose', () => {
    const values = diagramValues();
    expect(values.length, 'the Diagram union came back empty').toBeGreaterThan(1);

    for (const diagram of values) {
      expect(hydrate({ ...APPEARANCE_DEFAULTS, diagram }).diagram,
        `a stored "${diagram}" did not survive being read back`).toBe(diagram);
    }
  });

  it('takes the default where a document predates the field', () => {
    const { diagram: _absent, ...older } = APPEARANCE_DEFAULTS;
    expect(hydrate(older).diagram).toBe(APPEARANCE_DEFAULTS.diagram);
  });

  it('repairs a diagram that is not one, rather than carrying it', () => {
    expect(hydrate({ ...APPEARANCE_DEFAULTS, diagram: 'tuba' }).diagram)
      .toBe(APPEARANCE_DEFAULTS.diagram);
    // And does not take the rest of the document down with it.
    expect(hydrate({ ...APPEARANCE_DEFAULTS, diagram: 'tuba' }).instrument)
      .toBe(APPEARANCE_DEFAULTS.instrument);
  });
});
