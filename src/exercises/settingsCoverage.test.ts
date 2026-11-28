// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, it } from 'vitest';
import { EXERCISE_TYPES } from './registry';
import type { AnyExerciseDefinition } from './types';
import { applyValue, valuesOf, widestSettings, type AnyField } from '../testing/settingsSpace';
import { noMicrophone } from './testing/audioIn';

/**
 * Every control does something, asked of every control there is.
 *
 * Enumerates `settings.fields`, so a new field is swept automatically. The
 * property is deliberately weak (something must differ): it cannot say a
 * control is right, only that it is connected. Whether the askable list and
 * the generator agree is `registry.test.ts`'s job.
 */

/** Enough seeds that a rarely-taken branch is not missed by luck. */
const SEEDS = Array.from({ length: 60 }, (_, i) => (i * 2654435761) % 0xffffffff);

/** The base to judge a field from: its defaults, or the widest if it is inert there. */
function baseFor(type: AnyExerciseDefinition, field: AnyField): unknown | null {
  for (const base of [type.settings.coerce(type.settings.defaults), widestSettings(type)]) {
    if (field.relevant?.(base) !== false) return base;
  }
  return null;
}

/**
 * What the user can be asked and shown, as one string: generation and the
 * askable list over a seed sweep, plus the first-rendered prompt for controls
 * that only change wording.
 */
function fingerprint(type: AnyExerciseDefinition, settings: unknown): string {
  const parts: string[] = [];
  for (const seed of SEEDS) {
    try {
      parts.push(JSON.stringify(type.generate({ seed, settings })));
    } catch (error) {
      parts.push(`threw: ${(error as Error).message}`);
    }
  }
  parts.push([...type.items(settings)].sort().join(','));
  parts.push(promptText(type, settings));
  return parts.join('|');
}

/** The prompt's text at one seed, for the controls that only change wording. */
function promptText(type: AnyExerciseDefinition, settings: unknown): string {
  const container = document.createElement('div');
  const root = createRoot(container);
  try {
    act(() => root.render(createElement(type.Prompt, {
      exercise: type.generate({ seed: 7919, settings }),
      settings,
      result: null,
      onRespond: () => {},
      audio: { play: () => {}, stopAll: () => {} },
      // Absent rather than silent: a silent room would hand each prompt an answer.
      audioIn: noMicrophone,
      capture: 'press' as const,
    })));
    return container.textContent ?? '';
  } catch (error) {
    return `threw: ${(error as Error).message}`;
  } finally {
    act(() => root.unmount());
  }
}

declare global {
  // oxlint-disable-next-line no-var
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

describe('every setting a user can reach', () => {
  it('is enumerated from the schema rather than listed here', () => {
    // If `valuesOf` meets a field kind it does not understand it returns nothing,
    // and the sweep would quietly stop covering that control.
    expect(EXERCISE_TYPES.length).toBeGreaterThan(0);
    for (const type of EXERCISE_TYPES) {
      expect(type.settings.fields.length, `${type.id} offers no settings at all`)
        .toBeGreaterThan(0);
      for (const field of type.settings.fields as AnyField[]) {
        expect(valuesOf(field, type.settings.defaults).length,
          `${type.id}.${field.id} enumerates no values`)
          .toBeGreaterThan(1);
      }
    }
  });

  it('changes something about what the user is asked or shown', () => {
    // A control that changes nothing anywhere it is relevant is a promise the
    // app does not keep. Judged where `relevant` says it applies.
    const inert: string[] = [];
    for (const type of EXERCISE_TYPES) {
      for (const field of type.settings.fields as AnyField[]) {
        const base = baseFor(type, field);
        // Irrelevant everywhere: the panel does not show it, so it promises nothing.
        if (base === null) continue;

        const seen = new Set<string>();
        for (const value of valuesOf(field, base)) {
          seen.add(fingerprint(type, type.settings.coerce(applyValue(field, base, value))));
        }
        if (seen.size <= 1) inert.push(`${type.id}.${field.id}`);
      }
    }
    expect(inert).toEqual([]);
  });
});
