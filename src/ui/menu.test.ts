import { describe, expect, it } from 'vitest';
import { EXERCISE_MENU, REFERENCE_MENU, entryFor } from './menu';

describe('the menu', () => {
  // Card-to-route coverage is checked in registry.test.ts, against the
  // filesystem, where it can actually fail.

  it('never lists a route twice, so a built exercise has no planned twin', () => {
    const routes = [...EXERCISE_MENU, ...REFERENCE_MENU].map((e) => e.route);
    expect(new Set(routes).size).toBe(routes.length);
  });

  it('gives every entry something to say', () => {
    for (const entry of [...EXERCISE_MENU, ...REFERENCE_MENU]) {
      expect(entry.name.length, entry.route).toBeGreaterThan(0);
      expect(entry.blurb.length, entry.route).toBeGreaterThan(0);
    }
  });

  // Reference screens read their own heading from here, so a missing lede is
  // an empty paragraph on the page rather than a type error.
  it('gives every reference screen a lede for its heading', () => {
    for (const entry of REFERENCE_MENU) {
      expect(entry.lede, entry.route).toBeTruthy();
    }
  });

  it('resolves a route, and says so loudly when it cannot', () => {
    expect(entryFor('scales').name).toBe('Scales');
    expect(() => entryFor('no-such-screen')).toThrow(/No menu entry/);
  });
});
