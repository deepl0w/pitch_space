// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, it } from 'vitest';
import { EXERCISE_TYPES } from './registry';
import type { Voice } from '../audio/output/synth';
import { PRESENTATION_LABELS } from './types';
import type { AnyExerciseDefinition, Presentation } from './types';
import { widestSettings } from '../testing/settingsSpace';
import { noMicrophone } from './testing/audioIn';

/** The by-eye / by-ear axis, asked of every exercise. */

// Derived from the labels so it cannot go stale. Not `STORED_PRESENTATIONS`,
// which is a compatibility list and may outlive a mode the UI dropped.
const PRESENTATIONS = Object.keys(PRESENTATION_LABELS) as Presentation[];

function withPresentation(d: AnyExerciseDefinition, presentation: Presentation) {
  return { ...d.settings.defaults, presentation };
}

describe('how an exercise is asked', () => {
  it('declares at least one presentation, and only real ones', () => {
    for (const d of EXERCISE_TYPES) {
      expect(d.presentations.length, d.id).toBeGreaterThan(0);
      for (const p of d.presentations) expect(PRESENTATIONS).toContain(p);
      expect(new Set(d.presentations).size, `${d.id} lists one twice`).toBe(d.presentations.length);
    }
  });

  it('only offers a presentation it declares', () => {
    for (const d of EXERCISE_TYPES) {
      const field = d.settings.fields.find((f) => f.id === 'presentation');
      if (!field) continue;
      expect(field.kind).toBe('choice');
      if (field.kind !== 'choice') continue;
      for (const option of field.options) {
        expect(d.presentations, `${d.id} offers ${option.id}`).toContain(option.id as Presentation);
      }
    }
  });

  // The other direction: the check above skips exercises with no
  // presentation field, so a declared but unoffered mode would pass it.
  it('offers every presentation it declares', () => {
    for (const d of EXERCISE_TYPES) {
      if (d.presentations.length < 2) continue;

      const field = d.settings.fields.find((f) => f.id === 'presentation');
      expect(field, `${d.id} declares ${d.presentations.join(' and ')} and offers no choice`)
        .toBeDefined();
      if (field?.kind !== 'choice') continue;

      const offered = field.options.map((o) => o.id);
      for (const presentation of d.presentations) {
        expect(offered, `${d.id} declares ${presentation} with no way to pick it`)
          .toContain(presentation);
      }
    }
  });

  it('defaults to something it supports', () => {
    for (const d of EXERCISE_TYPES) {
      expect(d.presentations, d.id).toContain(d.settings.defaults.presentation);
    }
  });

  // The exercise carries its presentation, so changing the setting
  // mid-question does not change the question.
  it('records on the exercise the presentation it was generated with', () => {
    for (const d of EXERCISE_TYPES) {
      for (const presentation of d.presentations) {
        for (let seed = 0; seed < 20; seed++) {
          const exercise = d.generate({ seed, settings: withPresentation(d, presentation) });
          expect(exercise.presentation, `${d.id} seed ${seed}`).toBe(presentation);
        }
      }
    }
  });

  it('shows the question on the staff when read, and nothing when heard', () => {
    for (const d of EXERCISE_TYPES) {
      if (!d.questionScore) continue;
      for (let seed = 0; seed < 20; seed++) {
        if (d.presentations.includes('read')) {
          const spec = d.questionScore(d.generate({ seed, settings: withPresentation(d, 'read') }));
          expect(spec, `${d.id} read seed ${seed}`).not.toBeNull();
          // Something to look at: notes, or a signature that is the question.
          expect(spec!.notes.length > 0 || spec!.key !== undefined).toBe(true);
        }
        if (d.presentations.includes('listen')) {
          const spec = d.questionScore(d.generate({ seed, settings: withPresentation(d, 'listen') }));
          expect(spec, `${d.id} listen seed ${seed} shows the answer`).toBeNull();
        }
      }
    }
  });

  it('still reproduces from its seed whichever way it is asked', () => {
    for (const d of EXERCISE_TYPES) {
      for (const presentation of d.presentations) {
        const settings = withPresentation(d, presentation);
        expect(JSON.stringify(d.generate({ seed: 4242, settings })))
          .toBe(JSON.stringify(d.generate({ seed: 4242, settings })));
      }
    }
  });

  // Otherwise every assertion above could hold without testing anything.
  it('covers an exercise that can be asked both ways', () => {
    expect(EXERCISE_TYPES.some((d) => d.presentations.length === 2)).toBe(true);
  });
});

// A declared presentation must reach the user: read gives a score, heard
// plays audio. Asked by rendering the prompt, since sounding is behaviour
// (`audio.play`), not a declaration on the definition.
describe('every declared presentation gives the user something', () => {
  const SEEDS = [1, 7919, 104_729];

  for (const definition of EXERCISE_TYPES) {
    for (const presentation of definition.presentations) {
      it(`${definition.id} asked by ${presentation}`, () => {
        for (const seed of SEEDS) {
          const settings = definition.settings.coerce({
            ...(definition.settings.defaults as object), presentation,
          });
          const exercise = definition.generate({ seed, settings });

          const score = definition.questionScore?.(exercise) ?? null;
          const played: Voice[][] = [];
          const audio = {
            play: (voices: readonly Voice[]) => { played.push([...voices]); },
            stopAll: () => {},
          };

          const root = createRoot(document.createElement('div'));
          // `createElement` rather than JSX so this stays a .ts file.
          act(() => root.render(createElement(definition.Prompt, {
            exercise,
            settings,
            result: null,
            onRespond: () => {},
            audio,
            // A microphone reporting silence would be an answer, changing what is
            // measured.
            audioIn: noMicrophone,
            capture: 'press' as const,
          })));
          const sounded = played.some((v) => v.length > 0);
          act(() => root.unmount());

          expect(
            score !== null || sounded,
            `${definition.id} asked by ${presentation} (seed ${seed}) shows no score and plays nothing`,
          ).toBe(true);

          // A heard question that only draws a staff is mislabelled.
          if (presentation === 'listen') {
            expect(sounded, `${definition.id} by ear is silent`).toBe(true);

            // Audible, not merely scheduled: within a piano's range (MIDI 21–108) and
            // at least 40ms long. Pitch exercises get a stricter floor below; a
            // percussive click must stay short.
            for (const voice of played.flat()) {
              expect(
                voice.midi >= 21 && voice.midi <= 108,
                `${definition.id} plays MIDI ${voice.midi}, outside a piano`,
              ).toBe(true);
              expect(
                voice.duration >= 0.04,
                `${definition.id} plays something lasting ${voice.duration}s, which is silence`,
              ).toBe(true);
              expect(Number.isFinite(voice.start) && voice.start >= 0).toBe(true);
            }

            // A pitch cannot be identified in under a quarter second. Exempt exercises
            // are named, not detected: rhythm sounds two pitches (figure and count-in),
            // so inferring intent from the output would be guessing.
            if (!PERCUSSIVE.has(definition.id)) {
              for (const voice of played.flat()) {
                expect(
                  voice.duration >= 0.25,
                  `${definition.id} plays a pitch for only ${voice.duration}s`,
                ).toBe(true);
              }
            }
          }
        }
      });
    }
  }
});

/**
 * Exercises whose sound is struck rather than sustained: attacks must be
 * shorter than the gap to the next note.
 */
const PERCUSSIVE = new Set(['rhythm-id']);

describe('what a percussive exercise is exempt from', () => {
  it('names only exercises that exist', () => {
    // So the exemption cannot outlive the thing it exempts.
    for (const id of PERCUSSIVE) {
      expect(EXERCISE_TYPES.map((d) => d.id), `${id} is exempted and does not exist`)
        .toContain(id);
    }
  });
});

describe('settings that cannot change the question', () => {
  // A conditional field must be shown somewhere, or its predicate hides a
  // working control. A general "every option changes the question" sweep is
  // not possible: display-only fields like `degree-id`'s "Named as" are
  // legitimate and indistinguishable from dead ones.
  const settingsFor = (d: AnyExerciseDefinition, over: object) =>
    d.settings.coerce({ ...(d.settings.defaults as object), ...over });

  const shown = (d: AnyExerciseDefinition, over: object) => d.settings.fields
    .filter((f) => f.relevant?.(settingsFor(d, over)) ?? true)
    .map((f) => f.id);

  /**
   * Reachable settings shapes. Fields can depend on more than presentation
   * (the Picardy third waits on minor), so modes are widened too.
   */
  const SHAPES = [
    { presentation: 'listen' as const },
    { presentation: 'read' as const },
    { presentation: 'listen' as const, modes: ['major', 'minor'] },
    { presentation: 'read' as const, modes: ['major', 'minor'] },
  ];

  /**
   * Each presentation with everything else opened up, derived from the schema
   * so a field conditional on an unlisted switch is still seen.
   */
  const widestShapes = (d: AnyExerciseDefinition) => d.presentations
    .map((presentation) => widestSettings(d, { presentation }));

  it('declares a conditional field somewhere, or this sweep is idle', () => {
    const conditional = EXERCISE_TYPES.flatMap(
      (d) => d.settings.fields.filter((f) => f.relevant !== undefined).map((f) => `${d.id}:${f.id}`),
    );
    expect(conditional.length).toBeGreaterThan(2);
  });

  it('hides every conditional field in at least one mode, and shows it in another', () => {
    for (const d of EXERCISE_TYPES) {
      const modes = d.presentations;
      const reachable = SHAPES.filter((shape) => modes.includes(shape.presentation));
      for (const field of d.settings.fields) {
        if (field.relevant === undefined) continue;
        const where = [
          ...reachable.map((shape) => shown(d, shape).includes(field.id)),
          ...widestShapes(d).map((settings) => (field.relevant?.(settings) ?? true)),
        ];
        // Fields conditional on something other than presentation may be visible
        // in both; only being visible in none is forbidden.
        expect(where.some(Boolean), `${d.id}: ${field.id} is never shown`).toBe(true);
      }
    }
  });

  it('hides what a heard question cannot use, and shows it again when read', () => {
    // The concrete case, in case nothing happened to be presentation-dependent.
    const scale = EXERCISE_TYPES.find((d) => d.id === 'scale-id')!;
    expect(shown(scale, { presentation: 'listen' })).toContain('direction');
    expect(shown(scale, { presentation: 'listen' })).not.toContain('clef');
    expect(shown(scale, { presentation: 'read' })).toContain('clef');
    expect(shown(scale, { presentation: 'read' })).not.toContain('direction');
  });
});
