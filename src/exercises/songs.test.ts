import { describe, expect, it } from 'vitest';
import { SONGS, songHint, songsFor } from './songs';
import {
  INTERVAL_DIRECTIONS, INTERVAL_SLUGS, intervalItemId,
} from './interval-id/intervals';

// The song table, held to what the exercises actually ask. Ids come from
// `intervalItemId`, the exercise's own function, so they cannot share a
// guessed slug with the table.

/** Every interval item an exercise can ask, from the exercise's own code. */
function askableIntervalItems(): string[] {
  const ids = new Set<string>();
  for (let semitones = 0; semitones < INTERVAL_SLUGS.length; semitones += 1) {
    for (const direction of INTERVAL_DIRECTIONS) {
      ids.add(intervalItemId(semitones, direction));
    }
  }
  return [...ids];
}

describe('the song table', () => {
  it('keys nothing an exercise cannot ask', () => {
    // An unreachable key, typed from memory of the slug format, may be the
    // only entry for a cell under a name no question looks up.
    const askable = new Set(askableIntervalItems());
    const stray = Object.keys(SONGS).filter((key) => !askable.has(key));
    expect(stray, 'keyed under an id no exercise writes').toEqual([]);
  });

  it('has a song for every interval an exercise can ask, in every direction', () => {
    // Harmonic resolves through the ascending row, so this asks the lookup a
    // learner meets rather than the table.
    const bare = askableIntervalItems().filter((item) => songsFor(item).length === 0);
    expect(bare, 'an interval a learner can miss with no song to point them at').toEqual([]);
  });

  it('is reaching enough ids to mean something', () => {
    // A walk that produced a handful would let the cases above check almost nothing.
    expect(askableIntervalItems().length).toBe(1 + 12 * 3);
  });
});

describe('a descending interval', () => {
  it('never borrows a rising tune', () => {
    // A rising tune for a descending interval points the ear at the opposite contour.
    for (let semitones = 1; semitones < INTERVAL_SLUGS.length; semitones += 1) {
      const up = new Set(songsFor(intervalItemId(semitones, 'up')).map((s) => s.title));
      const shared = songsFor(intervalItemId(semitones, 'down')).filter((s) => up.has(s.title));
      expect(shared.map((s) => s.title), `${INTERVAL_SLUGS[semitones]} down reuses a rising tune`)
        .toEqual([]);
    }
  });
});

describe('a harmonic interval', () => {
  it('reads the ascending row', () => {
    // Both notes at once: no contour to contradict, so the rising tune is
    // still the quickest way to the distance.
    expect(songsFor('interval:m3:harmonic')).toEqual(songsFor('interval:m3:up'));
  });
});

describe('the hint', () => {
  it('names two songs, with who wrote them, so a learner has a second chance to know one', () => {
    const hint = songHint('interval:m2:up', 0);
    expect(hint).toBe('Think of the Jaws theme (John Williams) or the Pink Panther theme (Henry Mancini)');
  });

  it('says where in the song the interval is, when it is not the opening', () => {
    expect(songHint('interval:P5:up', 0)).toContain('at the first "twinkle" to the second');
  });

  it('leaves out "traditional", which is not something anyone searches for', () => {
    expect(songHint('interval:M2:down', 0)).toBe('Think of Mary Had a Little Lamb or Three Blind Mice');
  });

  it('says nothing for an item with no songs, rather than a broken sentence', () => {
    expect(songHint('chord:dom7', 0)).toBe('');
  });
});

describe('a song as written', () => {
  it('carries one pair of brackets, holding everything about it', () => {
    // A bracketed title gains a second pair once its composer is appended.
    const bracketed = Object.values(SONGS).flat().filter((song) => /[()]/.test(song.title));
    expect(bracketed.map((song) => song.title)).toEqual([]);
  });
});

describe('which songs a learner is offered', () => {
  it('can show every song in every row, so none is verified for nothing', () => {
    // A verified song that no question can show claims coverage the learner
    // never meets. Seeds up to the row length cover every rotation window.
    const unreachable: string[] = [];
    for (const [item, songs] of Object.entries(SONGS)) {
      const shown = new Set<string>();
      for (let seed = 0; seed < songs.length; seed += 1) {
        for (const song of songs) if (songHint(item, seed).includes(song.title)) shown.add(song.title);
      }
      for (const song of songs) if (!shown.has(song.title)) unreachable.push(`${item}: ${song.title}`);
    }
    expect(unreachable, 'a verified song no question can show').toEqual([]);
  });

  it('offers the same pair again for the same question', () => {
    // A question reported by its seed has to reproduce its whole verdict,
    // hint included, or the report describes something nobody can see again.
    for (const seed of [0, 1, 7, 12_345]) {
      expect(songHint('interval:P4:up', seed)).toBe(songHint('interval:P4:up', seed));
    }
  });

  it('offers a different pair on a different question, where the row has more than two', () => {
    const pairs = new Set([0, 1, 2].map((seed) => songHint('interval:P4:up', seed)));
    expect(pairs.size, 'every question offered the same two songs').toBe(3);
  });
});
