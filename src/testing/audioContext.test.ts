import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { installAudioContext, resetAudio } from './audioContext';

// The fake must answer every method the real code calls: a missing method
// shows up only as a path never taken, which no assertion reveals. Derived
// from the source, so new calls are compared automatically.

/** Every `context.<method>(` the shipped audio and UI code calls. */
function methodsCalled(): string[] {
  const roots = [join(process.cwd(), 'src', 'audio'), join(process.cwd(), 'src', 'ui')];
  const found = new Set<string>();
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) walk(path);
      else if (/\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name)) {
        for (const match of readFileSync(path, 'utf8').matchAll(/\bcontext\.([a-zA-Z]+)\s*\(/g)) {
          found.add(match[1]);
        }
      }
    }
  };
  roots.forEach(walk);
  return [...found].sort();
}

/** What the fake knowingly does not answer, each with a reason. */
const NOT_ANSWERED: Record<string, string> = {
  createMediaStreamSource: 'no test drives a live microphone through this fake yet',
};

describe('the fake audio context', () => {
  it('is asked for something, or this compares two empty lists', () => {
    // The population: a regex that stopped matching would compare two empty lists.
    expect(methodsCalled().length, 'no context calls found in the audio layer')
      .toBeGreaterThan(3);
  });

  it('answers every method the shipped code calls on a context', () => {
    resetAudio();
    installAudioContext();
    const context = new (globalThis as { AudioContext: new () => object }).AudioContext();

    const missing = methodsCalled()
      .filter((method) => !(method in NOT_ANSWERED))
      .filter((method) => typeof (context as Record<string, unknown>)[method] !== 'function');

    expect(missing, 'the fake cannot answer these, so any path through them is untestable')
      .toEqual([]);
  });

  /** An excuse left behind after the fake grew the method is as wrong as an omission. */
  it('excuses only what it really does not answer', () => {
    resetAudio();
    installAudioContext();
    const context = new (globalThis as { AudioContext: new () => object }).AudioContext();

    const stale = Object.keys(NOT_ANSWERED)
      .filter((method) => typeof (context as Record<string, unknown>)[method] === 'function');
    expect(stale, 'excused, but the fake answers it').toEqual([]);

    const unused = Object.keys(NOT_ANSWERED).filter((m) => !methodsCalled().includes(m));
    expect(unused, 'excused, but nothing calls it any more').toEqual([]);
  });
});
