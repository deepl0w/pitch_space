/**
 * Songs that contain an interval, for a learner who just missed it.
 *
 * Pedagogy rather than theory, so not in `theory/`. Keyed on item ids
 * (`interval:m3:up`) so every entry is checkably something an exercise asks.
 * Every entry was checked against Wikipedia's interval recognition table, not
 * recalled: a wrong reference is worse than none.
 */

/** One song, findable: a title alone often is not. */
export interface SongReference {
  readonly title: string;
  /** Composer or the best-known performer — whichever a search will find. */
  readonly by: string;
  /** Where the interval is, when it is not the first two notes. */
  readonly at?: string;
}

/** For a song with no author worth searching for; said as nothing, not as this. */
export const TRADITIONAL = 'traditional';

/**
 * The table, by item id. Up and down are separate keys because they are
 * separate sounds. Harmonic intervals read the ascending row; see `songsFor`.
 */
export const SONGS: Readonly<Record<string, readonly SongReference[]>> = {
  'interval:unison': [
    { title: 'Jingle Bells', by: TRADITIONAL, at: 'the repeated "jingle bells"' },
  ],

  'interval:m2:up': [
    { title: 'the Jaws theme', by: 'John Williams' },
    { title: 'the Pink Panther theme', by: 'Henry Mancini' },
  ],
  'interval:m2:down': [
    { title: 'Für Elise', by: 'Ludwig van Beethoven' },
    { title: 'Joy to the World', by: TRADITIONAL },
  ],

  'interval:M2:up': [
    { title: 'Happy Birthday to You', by: TRADITIONAL, at: '"happy" to "birth-"' },
    { title: 'Frère Jacques', by: TRADITIONAL },
  ],
  'interval:M2:down': [
    { title: 'Mary Had a Little Lamb', by: TRADITIONAL },
    { title: 'Three Blind Mice', by: TRADITIONAL },
  ],

  'interval:m3:up': [
    { title: 'Greensleeves', by: TRADITIONAL },
    { title: 'Smoke on the Water', by: 'Deep Purple', at: 'the riff\'s first two notes' },
  ],
  'interval:m3:down': [
    { title: 'Hey Jude', by: 'The Beatles' },
    { title: 'Frosty the Snowman', by: TRADITIONAL },
  ],

  'interval:M3:up': [
    { title: 'When the Saints Go Marching In', by: TRADITIONAL },
    { title: 'Kumbaya', by: TRADITIONAL },
  ],
  'interval:M3:down': [
    { title: 'Swing Low, Sweet Chariot', by: TRADITIONAL },
    { title: 'the Fifth Symphony', by: 'Ludwig van Beethoven', at: 'the opening four notes' },
    { title: 'Summertime', by: 'George Gershwin' },
  ],

  'interval:P4:up': [
    { title: 'Here Comes the Bride', by: 'Richard Wagner' },
    { title: 'Amazing Grace', by: TRADITIONAL },
    { title: 'Auld Lang Syne', by: TRADITIONAL },
  ],
  'interval:P4:down': [
    { title: 'Eine kleine Nachtmusik', by: 'Wolfgang Amadeus Mozart' },
    { title: 'O Come, All Ye Faithful', by: TRADITIONAL, at: '"come" to "all"' },
  ],

  'interval:tritone:up': [
    { title: 'Maria, from West Side Story', by: 'Leonard Bernstein' },
    // Not The Simpsons: its first two notes are a major third, not the tritone.
  ],
  'interval:tritone:down': [
    { title: 'YYZ', by: 'Rush' },
    { title: 'Black Sabbath', by: 'Black Sabbath', at: 'the opening riff' },
  ],

  'interval:P5:up': [
    { title: 'Twinkle, Twinkle, Little Star', by: TRADITIONAL, at: 'the first "twinkle" to the second' },
    { title: 'the Star Wars main title', by: 'John Williams' },
  ],
  'interval:P5:down': [
    { title: 'the Flintstones theme', by: 'Hoyt Curtin' },
    { title: 'the Back to the Future theme', by: 'Alan Silvestri' },
  ],

  'interval:m6:up': [
    { title: 'In My Life', by: 'The Beatles' },
    { title: 'The Entertainer', by: 'Scott Joplin', at: 'the big leap after the opening run' },
  ],
  'interval:m6:down': [
    { title: 'the Love Story theme', by: 'Francis Lai' },
    { title: 'Call Me Maybe', by: 'Carly Rae Jepsen', at: 'the first two notes of the chorus' },
  ],

  'interval:M6:up': [
    { title: 'My Bonnie Lies over the Ocean', by: TRADITIONAL },
    { title: 'the NBC chimes', by: 'NBC' },
  ],
  'interval:M6:down': [
    { title: 'Nobody Knows the Trouble I\'ve Seen', by: TRADITIONAL },
    { title: 'Over There', by: 'George M. Cohan' },
    { title: 'Sweet Caroline', by: 'Neil Diamond' },
  ],

  'interval:m7:up': [
    { title: 'Somewhere, from West Side Story', by: 'Leonard Bernstein' },
    { title: 'the original Star Trek theme', by: 'Alexander Courage' },
  ],
  'interval:m7:down': [
    { title: 'Watermelon Man', by: 'Herbie Hancock' },
    { title: 'An American in Paris', by: 'George Gershwin' },
  ],

  'interval:M7:up': [
    { title: 'Take On Me', by: 'a-ha', at: 'the first two notes of the chorus' },
    { title: 'the Superman theme', by: 'John Williams' },
  ],
  'interval:M7:down': [
    { title: 'I Love You', by: 'Cole Porter' },
  ],

  'interval:P8:up': [
    { title: 'Over the Rainbow', by: 'Harold Arlen', at: '"some-where"' },
    { title: 'When You Wish Upon a Star', by: 'Leigh Harline' },
  ],
  'interval:P8:down': [
    { title: 'Willow Weep for Me', by: 'Ann Ronell' },
  ],
};

/**
 * The songs for an item, or none. A harmonic interval reads its ascending row;
 * a descending item never borrows it.
 */
export function songsFor(item: string): readonly SongReference[] {
  const direct = SONGS[item];
  if (direct !== undefined) return direct;
  const harmonic = /^(interval:[^:]+):harmonic$/.exec(item);
  return harmonic === null ? [] : SONGS[`${harmonic[1]}:up`] ?? [];
}

/**
 * The hint a wrong answer carries: two songs, as a sentence, or empty.
 *
 * Which two rotates with the seed, so every song in a row is reachable and a
 * reported seed reproduces the same pair. The seed is required so a caller
 * cannot silently fall back to always showing the first two.
 */
export function songHint(item: string, seed: number): string {
  const songs = songsFor(item);
  const start = songs.length === 0 ? 0 : Math.abs(Math.trunc(seed)) % songs.length;
  const turned = [...songs.slice(start), ...songs.slice(0, start)];
  const named = turned.slice(0, 2).map(describe);
  if (named.length === 0) return '';
  return `Think of ${named.join(' or ')}`;
}

/**
 * One song as a phrase, with the artist and moment inside its own brackets so
 * the moment cannot be read as belonging to the sentence.
 */
function describe(song: SongReference): string {
  const parts = [
    ...(song.by === TRADITIONAL ? [] : [song.by]),
    ...(song.at === undefined ? [] : [`at ${song.at}`]),
  ];
  return parts.length === 0 ? song.title : `${song.title} (${parts.join(', ')})`;
}
