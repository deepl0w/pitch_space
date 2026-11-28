import { useStore } from 'zustand';
import { createStore, type StoreApi } from 'zustand/vanilla';
import { localStorageSlot, type Slot } from './persistence';
import { migrate, versioned, type Versioned } from './migrate';
import {
  coerceSettings, settingsDefaults, SETTINGS_KEY, SETTINGS_MIGRATIONS, SETTINGS_SCHEMA,
  UNCALIBRATED, type AppearanceSettings, type LatencySource, type SettingsDoc,
} from './schema';

/*
  User preferences, hydrated synchronously from localStorage at module load so
  the first paint is already right (ADR 0006). The slot is injectable for tests.
*/

export interface SettingsState {
  doc: SettingsDoc;
  /** False when the stored document is from a later release; then nothing is written. */
  persisting: boolean;
  setExerciseSettings(exerciseId: string, settings: unknown): void;
  setLastExercise(exerciseId: string | null): void;
  /** Record the round-trip latency, or forget it with null — not a reset to zero (ADR 0018). */
  setInputLatency(latencyMs: number | null, source: LatencySource): void;
  /** Change one appearance or output preference, leaving the others alone. */
  setAppearance(change: Partial<AppearanceSettings>): void;
  reset(): void;
}

export type SettingsStore = StoreApi<SettingsState>;

export function createSettingsStore(
  slot: Slot<Versioned<unknown>> = localStorageSlot<Versioned<unknown>>(SETTINGS_KEY),
): SettingsStore {
  const outcome = migrate<SettingsDoc>(slot.read(), {
    current: SETTINGS_SCHEMA,
    steps: SETTINGS_MIGRATIONS,
    validate: coerceSettings,
  });

  const doc = outcome.ok ? outcome.value : settingsDefaults();
  const persisting = !(outcome.ok === false && outcome.reason === 'from-the-future');

  // Persist a migration once. An absent document stays absent, so first load
  // is distinguishable from a configured app.
  if (outcome.ok && outcome.migrated) slot.write(versioned(SETTINGS_SCHEMA, doc));

  const store = createStore<SettingsState>((set, get) => {
    function commit(next: SettingsDoc) {
      set({ doc: next });
      if (get().persisting) slot.write(versioned(SETTINGS_SCHEMA, next));
    }
    return {
      doc,
      persisting,
      /**
       * Merged into what was stored, not replacing it: `coerce` drops keys a
       * newer release wrote, and the stored blob is the only place they
       * survive (ADR 0038; see `a settings document with history in it`).
       */
      setExerciseSettings(exerciseId, settings) {
        const stored = get().doc.exercises[exerciseId];
        const kept = typeof stored === 'object' && stored !== null && !Array.isArray(stored)
          && typeof settings === 'object' && settings !== null && !Array.isArray(settings)
          ? { ...stored, ...settings }
          : settings;
        commit({ ...get().doc, exercises: { ...get().doc.exercises, [exerciseId]: kept } });
      },
      setLastExercise(exerciseId) {
        commit({ ...get().doc, lastExercise: exerciseId });
      },
      setInputLatency(latencyMs, source) {
        // Stamped here so every caller agrees on what "when" means.
        const audio = latencyMs === null
          ? { ...UNCALIBRATED }
          : { inputLatencyMs: latencyMs, source, measuredAt: Date.now() };
        commit({ ...get().doc, audio });
      },
      setAppearance(change) {
        commit({ ...get().doc, appearance: { ...get().doc.appearance, ...change } });
      },
      reset() {
        // Clearing is allowed even when not persisting; with the unreadable
        // document gone, writing resumes.
        slot.clear();
        set({ doc: settingsDefaults(), persisting: true });
      },
    };
  });
  return store;
}

/** The app's one store. Constructed at import, which is what makes it synchronous. */
export const settingsStore = createSettingsStore();

export function useSettings<T>(selector: (state: SettingsState) => T): T {
  return useStore(settingsStore, selector);
}
