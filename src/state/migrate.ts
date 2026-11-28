/**
 * Versioned persisted documents, and the one function that brings them
 * forward.
 *
 * Built before any migration exists, so the path is ready before data is in
 * the field. Values are wrapped rather than versioned in place, so the
 * version is readable without knowing the shape and cannot clash with a field.
 */

export interface Versioned<T> {
  /** Schema version of `data`, counting from 1. */
  v: number;
  data: T;
}

/**
 * One step forward, from version `n` to version `n + 1`. Typed loosely
 * because the input is a shape the current release no longer has a type for.
 */
export type MigrationStep = (data: unknown) => unknown;

export type MigrationOutcome<T> =
  | { ok: true; value: T; migrated: boolean }
  /** Nothing stored, which is the ordinary first-run case rather than a fault. */
  | { ok: false; reason: 'absent' }
  /** Not a versioned document at all: hand-edited, truncated, or another app's key. */
  | { ok: false; reason: 'unreadable' }
  /**
   * Written by a later release (a downgrade, or two tabs on different
   * deploys). Refused, so a changed field is not written back over the good copy.
   */
  | { ok: false; reason: 'from-the-future'; found: number };

function isVersioned(value: unknown): value is Versioned<unknown> {
  return typeof value === 'object' && value !== null
    && 'v' in value && Number.isInteger((value as Versioned<unknown>).v)
    && 'data' in value;
}

/**
 * Bring a stored document up to `current`, applying `steps[n - 1]` to move
 * from version `n` to `n + 1`.
 *
 * `migrated` is reported so a caller can write the upgraded document back.
 * `validate` runs on every path, since reaching the right version does not
 * prove the right shape.
 */
export function migrate<T>(
  stored: unknown,
  options: {
    current: number;
    steps: readonly MigrationStep[];
    /**
     * Last check, on migrated data. Preferences repair towards their default;
     * a user's own record throws, so a caller can skip it rather than invent history.
     */
    validate: (data: unknown) => T;
  },
): MigrationOutcome<T> {
  if (stored === null || stored === undefined) return { ok: false, reason: 'absent' };
  if (!isVersioned(stored)) return { ok: false, reason: 'unreadable' };
  if (stored.v < 1) return { ok: false, reason: 'unreadable' };
  if (stored.v > options.current) {
    return { ok: false, reason: 'from-the-future', found: stored.v };
  }

  let data = stored.data;
  for (let v = stored.v; v < options.current; v++) {
    const step = options.steps[v - 1];
    if (!step) {
      // A gap in the table is a packaging mistake; fail rather than reset settings.
      throw new Error(`No migration from schema version ${v} to ${v + 1}`);
    }
    data = step(data);
  }
  return { ok: true, value: options.validate(data), migrated: stored.v !== options.current };
}

/** Wrap a document for storage at the current version. */
export function versioned<T>(v: number, data: T): Versioned<T> {
  return { v, data };
}

/**
 * The table has exactly one step per version short of the current one.
 * Checked at startup and in a test, not when an old document first loads.
 */
export function assertStepsCoverVersions(name: string, current: number, steps: readonly MigrationStep[]): void {
  if (steps.length !== current - 1) {
    throw new Error(
      `${name} is at schema version ${current} but has ${steps.length} migration step(s); expected ${current - 1}`,
    );
  }
}
