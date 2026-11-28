# Roadmap

What is planned but not built. Decisions that turn out to be expensive to
reverse graduate from here into `docs/adr/`; everything else stays here until
it ships or is dropped.

## Contents

- [Spaced repetition](#spaced-repetition)
  - [What an item is](#what-an-item-is)
  - [The problem that is not in the textbooks](#the-problem-that-is-not-in-the-textbooks)
  - [The algorithm](#the-algorithm)
  - [How it meets the generator](#how-it-meets-the-generator)
  - [Storage and honesty](#storage-and-honesty)
  - [Whether a session should mix exercise types](#whether-a-session-should-mix-exercise-types)
- [Following the music on the staff](#following-the-music-on-the-staff)
  - [How it has to work](#how-it-has-to-work)
  - [What is left, now the reference pages follow](#what-is-left-now-the-reference-pages-follow)
- [Importing sheet music](#importing-sheet-music)
  - [What a score is for, once it is in](#what-a-score-is-for-once-it-is-in)
  - [The parts that will actually be hard](#the-parts-that-will-actually-be-hard)
- [Learning the catalogues from real music](#learning-the-catalogues-from-real-music)
  - [Practising on a song you chose](#practising-on-a-song-you-chose)
  - [A workbench for the corpus, once there is one](#a-workbench-for-the-corpus-once-there-is-one)
  - [Recordings to go with them](#recordings-to-go-with-them)
- [A practice count that is believable](#a-practice-count-that-is-believable)
- [A settings screen — built](#a-settings-screen--built)
- [Taking your progress with you](#taking-your-progress-with-you)
- [Bringing your own material](#bringing-your-own-material)
- [Instruments that play like themselves](#instruments-that-play-like-themselves)
- [A wrong answer that points at a song you know](#a-wrong-answer-that-points-at-a-song-you-know)
- [A way from the answer to the reference](#a-way-from-the-answer-to-the-reference)
  - [Nothing is left of this one](#nothing-is-left-of-this-one)
- [Sight reading — backlog, and possibly dropped](#sight-reading--backlog-and-possibly-dropped)
- [Also planned, not yet designed](#also-planned-not-yet-designed)

[`roadmap-readiness.md`](roadmap-readiness.md) reviews this plan against the
code as it stands, gap by gap, and says of each whether it is closed. The
count is not repeated here, because it moves whenever a gap is added or
closed and this sentence would not:

```bash
grep -c '^## G' docs/roadmap-readiness.md; grep -c '^\*\*Closed' docs/roadmap-readiness.md
```

## Spaced repetition

The app currently generates exercises from a difficulty setting and a set of
constraints. Both are things the user chooses. Neither knows what the user is
actually bad at, so practice is spread evenly over material that does not need
it evenly — which is the usual reason a practice app stops being used.

Spaced repetition replaces the uniform sample with a schedule: each practisable
atom carries its own review history, and the generator is steered towards the
ones that are due.

**The schedule steers practice as of 19 October.** Each new question asks
`src/state/wish.ts` for the item most worth asking — unseen first in the
catalogue's order, then the most overdue, never the item just asked while
anything else is due — and hands it to the generator as `prefer`. The
attempt records the wish (attempt schema 4), because a question is now a
function of seed, settings *and* wish, and because a wish absent from the
attempt's items is 0037's declined wish, kept. Progression and rhythm answer
`aims: 'none'`, so for them the record is all there is.

What is still not done is everything this section calls distinctive:
latency plays no part, the ladder is not SM-2 or FSRS, and nothing on screen
says what is due. Records
[0039](adr/0039-a-line-is-an-exercise-and-the-items-its-settings-make-askable.md)
to [0044](adr/0044-deterministic-is-not-the-same-as-seeded.md) settled the
questions below that have been settled; where this section and a record
disagree, the record is right and this text has not caught up.

### What an item is

The unit the schedule tracks. These are not exercises — an exercise is a
*rendering* of several items at once.

| Kind | Example ids |
| --- | --- |
| Interval | `interval:m3:up`, `interval:tritone:down` |
| Chord quality | `chord:m7b5`, `chord:dom7:inv2` |
| Key | `key:Eb_major`, `key:C#_minor` |
| Key signature | `signature:-2`, `signature:3` |
| Scale degree | `degree:1:major`, `degree:5:minor` |
| Scale | `scale:harmonic_minor` |
| Rhythmic cell | `cell:dotted_e_s`, `cell:e_q_e` |
| Progression | `progression:major:V`, `progression:minor:iv` |
| Note reading | not yet written; sight reading is unbuilt |

**The ids above are enumerated from the code, not invented here**, because
history is already accruing against them and the code is what it accrues
against.

This table has now been wrong twice, in two different ways, and the second
is the instructive one. It first named `rhythm:`, `harmony:` and `read:`
prefixes that no exercise writes — which is how a migration gets planned
against a vocabulary that does not exist. Those were corrected by reading
the code. But *reading* found the wrong entries and could not find the
**missing** ones: `signature:` and `degree:` were absent entirely, and an
absent row looks exactly like a kind that does not exist.

They were found by running `items()` over every exercise at its widest
settings and printing what came back, which is the only method that can
answer "what is the whole vocabulary" rather than "is this entry right".
Correct this table that way or not at all.

Ids must be stable across releases, because they key a user's history. That
makes them the same kind of commitment as the preset ids in the sibling tuner,
and probably the thing in this feature most worth an ADR.

### The problem that is not in the textbooks

Flashcard scheduling assumes one item per review with one graded outcome. Music
practice does not work that way: a single sight-reading bar in E♭ exercises a
key signature, half a dozen intervals, several rhythmic cells and a clef range
simultaneously, and the user plays it once. Attribution is many-to-many.

Getting this wrong in either direction is bad. Credit every item in the bar for
a clean read and a user coasts on easy material carried by one hard note;
blame every item for one wrong note and the schedule punishes six things
because of one.

The way out is that the app can see *where* in the bar the error was. Grading
already works in the same tick space the exercise was generated in, so a wrong
pitch or a late attack localises to a specific note — and from the note back to
the items that produced it. Attribution should therefore be per-event rather
than per-exercise, with items the user demonstrably got right credited even
when the exercise as a whole was failed. Items an exercise merely *contained*
without testing — a key signature in a bar with no accidentals — should get
nothing.

**It is not in the flashcard textbooks, but it is in the literature.** SM-2 and
FSRS do both assume one item per review, so the framing above is right about
them. The field that does address many-to-many attribution is knowledge
tracing, where an exercise is an *item* tagged with several *knowledge
components* and a single graded response updates all of them — the Additive
Factors Model and Performance Factors Analysis lineage, and most directly
[DAS3H](https://arxiv.org/abs/1905.06873), which added memory decay to
multi-skill tagging and allows the learning and forgetting curves to differ
from one skill to another.

Two things follow, neither of which changes the plan. The design arrived at
above — per-event attribution, per-item state, credit only for what was
actually tested — is the same shape that literature converged on, which is
reassurance rather than a reason to adopt a model that needs a large review
corpus nobody has yet. And per-skill curves are the evidence for
[ADR 0010](adr/0010-presentation-is-part-of-what-an-attempt-means.md): if
forgetting rates differ by skill, then reading a third and hearing one are two
skills with two curves, not one skill seen twice.

Starting with SM-2 remains right. The note is here so that whoever revisits the
algorithm knows the prior art exists and does not re-derive it.

### The algorithm

Planned as **SM-2**. **What shipped is a Leitner ladder** — a fixed sequence
of intervals in `INTERVALS_MS`, indexed by the count of consecutive correct
answers, with no ease factor and no lapse count. Simpler than the plan and
enough to schedule against; the paragraph below describing per-item ease and
lapse counts was the plan and is not the code.

Scheduler state is per item and per line: `seen`, `correct`, `lastSeenAt` and
`streak`. The ladder is read at `streak`, so an item that lapses falls back
down it rather than having an ease penalty applied.

**FSRS is now the named successor rather than a someday.**
[0040](adr/0040-completion-replaces-the-score.md) needs a continuous quantity
to read a line's state from, and FSRS's *retrievability* — the decaying
probability of recall now — is the one it was reaching for;
`docs/research/2026-10-07-spaced-repetition.md` has the sources. Tuning it
still needs a review corpus that does not exist, so the ladder stays until one
does.

**Latency matters more here than in flashcards.** A musician who plays the
right note after two seconds of thought has not learned it. Grade on
correctness *and* time-to-attack relative to the tempo, so hesitation shortens
the next interval even when nothing was wrong.

### How it meets the generator

This is the part the current architecture already supports, and the reason to
write it down before the generator hardens.

Constraints prune candidate pools before any random draw. A scheduler adds a
third input alongside difficulty and constraints: a **weighting** over the
pools, raising the probability of due items without ever making an excluded one
reachable. So the order is constraints first (hard filter), then scheduling
weights (soft preference), then the seeded draw.

Both consequences below have since landed, and are kept here because the
reasoning is what makes the next one obvious rather than because they are
outstanding:

- The generator must be able to report **which items an exercise actually
  exercised**, which means emitting item ids alongside the notes. It already
  emits a `role` per note for the same kind of reason.
- A due item may be unreachable under the user's constraints — a `m7b5` that is
  due when the settings allow triads only. The schedule should say so rather
  than silently never showing it, the same way an empty pool surfaces as a
  typed error rather than an infinite loop.

### Storage and honesty

Review history is user data and lives in IndexedDB.
**It does not get a versioned migration yet, and that is a ruling rather than
an omission**: [0042](adr/0042-history-is-disposable-until-settings-settle.md)
makes history disposable while the settings schemas are still moving, with the
porting system owed once they settle. The sentence that stood here demanded a
migration from the first release and was written before that was decided. It is also the first thing in the app whose
loss would actually matter to someone, which makes export worth having early.

A "due today" count on the home screen is the whole visible surface of this
feature, and it should be honest: no streaks, no manufactured urgency. That has
since hardened into a decision: 0040 removes completion altogether, so there is
no finished state to dramatise even if someone wanted to. If
nothing is due, say so and offer free practice.

### Whether a session should mix exercise types

**This is a question, not a plan, and it is the user's.** It is here because
the app now has an answer to it that nobody chose.

A practice session is pinned to one exercise type: the screen takes a
definition from the route and the stored preference, and `nextWish` draws from
one `ProgressLine`, which is `(exercise, presentation, askable)`. So items
*within* a type are interleaved — the schedule aims at what is most overdue and
will not re-ask the item just asked while anything else is due — and exercise
types are **blocked**, one per sitting, unless the learner navigates away. That
arrangement was never decided; it fell out of the practice screen being
per-family, which fell out of the routes.

```bash
grep -n 'memberOr(family' src/ui/screens/PracticeScreen.tsx
grep -n 'line: ProgressLine' src/state/wish.ts
```

**The evidence runs against the blocked half, and it is music-specific.**
[`2026-10-07-spaced-repetition.md`](research/2026-10-07-spaced-repetition.md)
records that interleaved practice impedes performance during training and
improves long-term learning, with sources for music rather than for cards.
That note said "nothing in this project has decided whether a session draws
from one line or several, and it is a scheduler question rather than a
presentational one" — written on 7 October, when there was no scheduler
calling anything. There is one now, so the question has stopped being
hypothetical.

**Two things make this worth asking rather than building.** The finding says
the version that *feels* worse during a session is the one that teaches — the
same shape as this file's refusal of streaks and manufactured urgency, and the
kind of thing that gets tuned away by whoever watches a learner look
frustrated. And mixing types is not a scheduler tweak: a mixed session needs a
screen that is not one exercise's screen, which is a larger change than the
schedule choosing differently.

So: left as asked. What a practice session should feel like is what a score
means by another route, and [0036](adr/0036-one-question-two-windows.md) puts
that with the user.

## Following the music on the staff

While something plays, the note sounding should be lit and a cursor should
travel the stave. It is the difference between a reference that shows you a
scale and one that teaches you to read it — the eye learns where it is by
being shown, repeatedly, where it is.

The same machinery serves the thing that matters more: **marking a
performance against the score.** Grading already works in the integer tick
space the exercise was generated in, so a wrong pitch or a late attack
localises to one note; colouring that note is the honest way to say so, and
it is the same "find the note at tick *t* and change how it looks" operation
as the cursor.

### How it has to work

- **Time comes from the AudioContext clock**, never from counting animation
  frames. The scheduler already runs against it and a cursor driven by
  anything else drifts away from the sound it is meant to be following —
  which is worse than no cursor, because it teaches the wrong thing.
- **`toVexflow` has to return a tick-to-position map.** VexFlow knows each
  note's bounding box only after it has laid the stave out, so the adapter is
  the only place that can report it. That is a real extension to its return
  type, which currently returns nothing at all.
- **Do not redraw to highlight.** Re-engraving a stave per frame is far too
  slow; the drawn SVG already has a group per note, so highlighting is a
  class on a group and the cursor is one line moved by a transform. That also
  keeps the per-frame work out of React entirely.
- **A tuplet and a tie make "the note at tick t" ambiguous**, and a repeat
  makes it ambiguous twice over. The map should be from a note's identity to
  its position rather than from a tick, with the caller holding the sequence.

### What is left, now the reference pages follow

Half of this shipped on 6 November: the four reference pages that sound a
passage light the sounding note and move a cursor, timed from the audio
clock. That half is built, so it is described in
[`ARCHITECTURE.md`](ARCHITECTURE.md#what-a-reference-page-does) and not here —
this file is what is planned, and a built thing described in it is a
current-state claim in a document nobody reads for current truth.

What is still planned is the larger half, and shipping the first half did not
make it smaller:

- **An exercise follows only a replay of what is on its answer's stave.**
  Since 8 November the practice screen lights the answer's notes when a
  prompt replays them — the right answer's chip, say — and follows nothing
  when the passage is not all on the stave: a wrong answer's replay, a
  degree's establishing cadence, a falling melodic minor whose lowered
  notes the ascending stave does not show. Partial following — the cadence
  played, then the stave lit from its first note — is the planned half.
- **The rhythm prompt's cursor runs on `performance.now()`**, for the reason
  its own file gives, so the one exercise that already draws a moving cursor
  is the one not reading the audio clock.
- **Marking a *performance* note by note is untouched**, and is the half that
  matters: colouring what the learner played against what was written needs
  the alignment, not just the schedule. Worth building with the first
  exercise that grades a performance rather than an answer — sight reading or
  rhythm — because that is when the colouring stops being decoration.

## Importing sheet music

Exercises are generated. The obvious thing they cannot do is use the piece
you are actually learning, and a learner practising a Bach prelude wants
sight-reading drilled on *that*, not on a plausible imitation of it.

**MusicXML, not `.mscz`.** MuseScore's own format is a zipped container whose
internals follow its releases; MusicXML is the interchange format it and
every other notation program export, it is documented, and a parser written
against it keeps working. Accept `.musicxml` and compressed `.mxl`, and say
plainly in the UI that MuseScore exports both.

### What a score is for, once it is in

Not a new exercise type — a *source* the existing ones draw on. The engine
already speaks in spelled pitches, integer ticks, keys and roman numerals,
which is exactly what a score parses into. So:

- **Sight reading** takes bars from the piece instead of from the generator.
  The grading path does not change at all.
- **Rhythm** takes a bar's rhythm and drops its pitches.
- **Key and chord identification** can take real cadences out of real music,
  which is more convincing than anything synthesised.
- **The spaced-repetition items are the same items.** A B♭ major scale
  passage in bar 12 of a sonata exercises `key:Bb_major` like any other.

### The parts that will actually be hard

- **MusicXML is enormous and most of it does not matter here.** Parse a small
  subset deliberately — notes, rests, ties, time and key signatures, repeats —
  and *report* what was ignored rather than failing or pretending. A file
  with four staves of orchestral cues should import the flute line and say so.
- **Real music modulates.** The key signature at the top is not the key of
  bar 40. Key-identification exercises drawn from a score need either an
  analysis pass or a user saying which bars are in which key; the honest first
  version asks.
- **A score is copyrighted.** Imports stay on the device, are never uploaded,
  and nothing is shared between users. That is a privacy and a legal
  constraint at once and it should be stated in the UI, not just honoured.
- **Pickup bars, repeats, first and second endings, and voices** all break the
  assumption that bar *n* of the file is bar *n* of the music. The tick model
  can represent all of it; the importer has to be the thing that knows.

Worth doing after the six generated exercise types work, because every one of
them is the consumer, and a source with nothing to feed is not useful.

## A practice count that is believable

The home screen briefly carried a per-card count of what was waiting —
"16 to practise" — and it was removed within the hour. Two sweeps found
it misleading in three independent ways, and all three have the same
shape: **the arithmetic was right and the sentence was wrong.**

- **It could not say "I do not know".** With storage blocked, the
  numbers came back byte-identical to a brand-new profile, because with
  no readable history every item is unseen and unseen is due. A user
  could not tell "we cannot read your history" from "you have not
  started", and the first of those is the one worth saying.
- **It moved with the settings, not only with practice.** Re-including
  two intervals that had never been practised put the count back to its
  fresh-profile figure, which reads as having lost the work already
  done — the per-item tally underneath still had it, correctly.
- **It summed a family.** The note-identification card adds intervals
  and scale degrees together, so a learner who narrowed to one interval
  and answered it correctly twelve times running watched the count go
  from five to four. The remaining four were scale-degree items that no
  amount of interval practice can clear, and nothing on the card said so.

What a believable version needs, from those three:

- **A figure that cannot read as going backwards.** "Due" falls when you
  practise and rises when you widen the pool, and the second is
  indistinguishable from losing progress. Something cumulative — how
  much you have met, out of how much is in scope — only ever rises with
  effort, and widening adds to the denominator without touching the
  numerator.
- **An explicit unreadable state**, not silence that looks like zero.
  [ADR 0006](adr/0006-settings-in-localstorage-progress-in-indexeddb.md)
  already requires deciding what the first frame shows while the log
  loads; this is the same decision for a log that will never load.
- **A number scoped to what the card opens.** A family card that sums
  two exercises is promising work the user cannot do from that card
  without first changing which exercise is running.

Until then nothing on screen counts what is due. The schedule acts
instead of reporting — it chooses the next question — which needs none of
the three properties above, because it never has to tell the learner a
number.

## Learning the catalogues from real music

The templates in `src/generate/templates.ts` and the cells in `cells.ts` are
hand-written, and `CLAUDE.md` calls the template catalogue the actual musical
asset. The question is whether a corpus of real repertoire could be analysed
to derive or check them. The corpora have been surveyed and the licences read
at source rather than inferred, because this repository is public and MIT.

**The usable set covers classical, baroque, pop, rock and rhythm, and does
not cover folk, jazz, blues or flamenco.** That is worse than expected and
it is not a copyright problem: the Essen Folksong Collection, the obvious
folk source, ships the CCARH MuseData agreement, which says in terms that
the data may not "be embedded or included in teaching materials for
commercial or non-commercial distribution". This app is teaching material
distributed free, so that is fatal independently of everything else. The
Humdrum bulk download pulls the same repository and inherits it. Jazz is
non-commercial (the Jazz Harmony Treebank is CC BY-NC-SA, widely miscited as
CC BY) or ODbL (Weimar); flamenco's COFLA/TONAS forbids redistribution; for
blues there is no annotated corpus at all. Those four tags stay hand-written.

What is clean, in the order worth taking:

| Corpus | Licence of the files downloaded | Gives |
| --- | --- | --- |
| [Rock Corpus RS200](http://rockcorpus.midside.com/) | CC BY 4.0, commercial use stated outright | 200 songs as roman numerals, with timings |
| [McGill Billboard](https://ddmal.ca/research/The_McGill_Billboard_Project_(Chord_Analysis_Dataset)/) | CC0 | 740 songs: chords, key, metre, sections, phrases |
| OpenScore Lieder and String Quartets | CC0-1.0 | 1,300 songs and 100+ quartets, scores |
| [Groove MIDI](https://magenta.tensorflow.org/datasets/groove) | CC BY 4.0 | 22,000 measures of played rhythm |
| [haydn_op20_harm](https://github.com/napulen/haydn_op20_harm) | Apache-2.0 | six quartets with functional analysis |

**The DCML corpora are the best fit and their licence contradicts itself.**
They are the only source carrying roman numerals, key, phrase *and* cadence
labels together, which is exactly the shape of `PhrasePlan` — and the
aggregate Zenodo deposit says CC BY 4.0 while the component deposits and the
GitHub repositories say CC BY-NC-SA 4.0. The conservative reading is NC,
which rules them out of anything shipped. It is also cheap to resolve by
asking them, and worth asking, because annotated cadences and phrases are
worth more here than anything else on offer.

**Share-alike is a separate problem from non-commercial and survives a
favourable answer on everything else.** A `templates.ts` derived from a
CC BY-SA corpus would arguably have to carry CC BY-SA inside an MIT
repository. The way round it is to derive from the CC0 OpenScore encodings
rather than reuse CC BY-SA analyses of the same works.

**The question the whole plan turns on is whether a derived template is a
derivative work at all.** A chord progression as such is generally treated as
an unprotectable building block and a specific melody is not, so `I–vi–IV–V`
with a style tag is probably not something a licence can attach to. That is a
position and not a certainty, and nothing here is legal advice.

**And one argument against the premise, which is the most useful thing in the
survey.** The templates earn their place by being recognisable whole forms —
the twelve-bar blues, rhythm changes, the axis, La Folía. A frequency count
over a corpus does not produce those; it produces common two- and three-chord
joins, which is the Markov chain `templates.ts` already argues against at
length and for the right reason. Finding whole-phrase forms needs
repeated-sequence mining at phrase length, which is harder than parsing the
corpora.

That argument is now a decision rather than a survey note:
[ADR 0030](adr/0030-a-corpus-can-weight-the-catalogue-but-cannot-write-it.md)
settles that a corpus may set weights and may not add or remove entries, with
rhythm cells as the stated exception. The rest of this section is the plan it
constrains.

So the first phase is **measuring the hand-written catalogue rather than
replacing it**: is the royal road really a thing in 1960s pop, does the axis
dominate rock the way the comment asserts, and which templates are flat
weights that the corpus would weight differently. That ships nothing derived
from the corpus at all, which sidesteps most of the licensing above. The
rhythm cells are the exception where counting genuinely produces the right
object, because a beat-sized figure *is* a frequent short pattern — Groove
MIDI is the source, and the caveat is that it is overwhelmingly 4/4, so it
does nothing for the additive metres this file already names as thin.

### Practising on a song you chose

The corpus above is material someone else picked. The thing a learner
actually asks for is "build me exercises from *this* song" — the one they
are learning, or the one stuck in their head. Two routes, and they are not
equally available.

**A file the user already has** is the one that can work. It stays on the
device, is decoded with the Web Audio API the app already owns, and never
uploads — which makes the licensing question disappear, because nothing is
copied or distributed. It needs the polyphonic side of the analysis chain
that is designed and not built: chroma, a chord recogniser over it, beat
tracking. `docs/ARCHITECTURE.md` says plainly that the chord exercise needs
chroma written first, and this needs the same thing plus a beat grid.

Expect it to be worse than the generator for a while, and say so in the UI
rather than discovering it in a review: chord recognition on a dense mix is
materially harder than on the clean synthesised triads the detector will
first be tested against, and a wrong chord presented as the answer teaches
the wrong thing with the app's authority behind it.

**A streaming service is probably not available at all**, and this is worth
recording before someone spends a week on it. The major services do not hand
an application decodable audio: playback SDKs are DRM-protected by design,
so the samples never reach code that could analyse them, and the terms
generally forbid it even where a path exists. Spotify also withdrew the
audio-features and audio-analysis endpoints from new applications, which
were the obvious way to get a tempo and a key without touching the audio —
**that should be checked rather than taken from this file**, since it is the
kind of fact that changes. What a service realistically offers is
*identification and metadata*: which song, its tempo, maybe its key. That is
enough to look a song up in a corpus or to set a metronome, and not enough
to derive a progression from.

So the honest shape is: import a file, analyse locally, and treat any
service connection as a way of *finding* a song rather than of hearing one.

### A workbench for the corpus, once there is one

Wanted as soon as material is imported rather than after: **a tool for
looking at the database and the relations in it** — which excerpts, scores
and recordings exist, what has been extracted from each, and, the part that
is actually hard to get any other way, **where each part is used**. A
template derived from bar 9 of a quartet should be traceable back to it, and
the quartet should be able to say which templates, cells and audio excerpts
came out of it.

And **editing by hand**: labelling and relabelling. Any analysis of real
music is partly wrong — MusicNet's own authors estimate a 4% labelling error
rate, a derived cadence type is an inference, and a style tag is a judgement
rather than a measurement. A corpus that can only be regenerated is one
where every correction has to be expressed as a better algorithm. Being able
to say "this is a half cadence, not an imperfect authentic one" and have it
stick is what makes a corpus improve instead of merely change.

Two things follow that are worth deciding before any of it is built. A hand
correction has to survive re-importing the source, so corrections live apart
from the extraction rather than being written back into it. And a derived
entry should carry its provenance — which file, which bars, which extraction
run — because that is the same field the usage view reads and the same one
that makes a licence question answerable later rather than archaeological.

Not a user-facing screen. This is a maintainer's tool over the build-time
corpus, in the same family as `tools/report-facts.sh`.

### Recordings to go with them

Separate from the sampled instruments above, and with a trap one layer worse:
a public-domain *work* says nothing about a *recording* of it, because the
performance and the master are their own rights. Bach dying in 1750 does not
free a 1998 recording of him.

- **Short real examples** — a cadence, a rhythm — want
  [MusicNet](https://zenodo.org/records/5120004), CC BY 4.0, 330 classical
  recordings with over a million note labels giving every onset, instrument
  and metrical position. Those labels are what make it possible to cut bar 12
  of a quartet and know exactly where it begins. 11.1 GB, a build-time input;
  a two-second excerpt is about 8 KB as mono Opus, so forty of them is the
  same order as the piano pack and precaches the same way. The authors
  estimate 4% labelling error, so a cut phrase wants listening to.
- **Whole performances against a score** want the **Open Goldberg
  Variations** and the **Open Well-Tempered Clavier** (Kimiko Ishizaka), which
  are the rare case of **CC0 on the recording and CC0 on the score** — the
  combination that defeats the trap. No note alignment shipped, but the onset
  and pitch detectors already exist and DTW against a CC0 score is known work.
- **Aligned but non-commercial, so build-time at best:** ASAP/MAESTRO
  (CC BY-NC-SA 4.0, widely miscited as CC BY), PHENICX-Anechoic. URMP states
  no licence anywhere, which is a finding rather than a gap.

Prefer **CC0 for anything that ships**, since it carries no notice into the
bundle, and CC BY for anything that stays at build time.

## A settings screen — built

Everything about the app rather than about an exercise now lives behind the
cog in the home header: the theme, the volume, the instrument, how a played
answer is taken, and audio calibration.

**The entry that stood here said calibration "currently has a card on the home
screen of its own", and that stopped being true before this was noticed.**
`SETUP_MENU`'s own comment records the change — the two cards offered the same
destination twice, since Settings links to calibration and names it in its own
blurb — so the document describing the plan was contradicted by a comment in
the code implementing it, which is the ordinary direction for this to go.

```bash
grep -n 'calibration' src/ui/menu.ts
```

## Taking your progress with you

Export and import of the attempt log, so a learner's history survives a
device.

**After spaced repetition is doing real work, not before.** Until the
schedule reads the log for something a user can feel, an export is a
backup of a scoreboard — and the shape of what is worth exporting is
decided by what the schedule turns out to need. Exporting the wrong
record and then having to migrate it is more work than waiting.

[ADR 0006](adr/0006-settings-in-localstorage-progress-in-indexeddb.md)
already names this as one of its revisit conditions, and says why it is
the hard one: export and import read the whole log and write it back,
which is the first operation large enough for the record-at-a-time
migration to be the wrong granularity, and the first where a partial
failure has to mean something.

## Bringing your own material

Scales, chords and progressions a user adds, for the niche material no
catalogue will cover.

The catalogues are already the right shape for this and that is not an
accident — a `ScaleType` is a list of semitones with the staff steps that
spell it, a `ChordType` the same, and a `Template` a list of degrees with
a cadence and some tags. None of them references anything outside itself,
so a user-supplied entry is data of the same kind rather than a plugin.

Three things will be the work, and none of them is the parsing:

- **Spelling.** The staff-step array is what makes a C blues print G♭ and
  not F♯, and it is the part a user will not want to type. It has to be
  derivable from something they would write, or inferred and shown back
  for correction.
- **Ids.** An item id keys a user's history for good
  ([ADR 0007](adr/0007-an-attempt-records-per-event-item-attribution.md)), so a custom entry
  needs an id that cannot collide with a built-in one this release has
  never heard of.
- **Validation at the boundary.** `template()` and `cell()` already throw
  on a corpus that does not add up, which is right for data written by a
  contributor and wrong for data arriving from a file. An import needs to
  refuse an entry and say why, not take the app down.

## A way from the answer to the reference

From the user: after answering a question there should be a small button
taking you to information on **that specific thing** in the theory reference —
which also needed an intervals page, because there was not one.

### Nothing is left of this one

The button shipped on 19 October and the last gap — *Chords in a key* not
singling out the numeral that was asked — closed on 15 November, when
`ReferenceTarget` gained `mark`. Both are described in
[`ARCHITECTURE.md`](ARCHITECTURE.md#two-tables-keyed-on-the-item-id) rather
than here, this file being what is planned.

Kept as a heading rather than deleted so the section above it, which argues
why the route exists at all, does not read as still waiting on something.

## A wrong answer that points at a song you know

From the user: more helpful song recommendations on the `Think …` hints — **a
list of songs and artists for different intervals and chord progressions**,
shipped with the app. No links.

### Built for intervals, 18 October

**The interval half is done** — `src/exercises/songs.ts`, keyed on item ids,
title and composer or performer, two or three songs per interval and a
separate row for each direction. A wrong answer names two of them, with the
moment in the song where the interval falls when it is not the opening.
`INTERVAL_MNEMONICS` is gone from `theory/`.

Descending intervals were the reason it came first. The old table rose
throughout, and for a while the honest answer for a falling interval was to
say nothing, since every tune available pointed the ear the wrong way. They
have falling rows of their own now. Every song was checked against
Wikipedia's interval recognition table rather than recalled: the cost of a
wrong reference is the defect itself, and one source consulted while
building it got its own arithmetic wrong.

**What is not built: chords and progressions.** The shape below covers them
and the ids exist, but reference songs for a chord quality or a progression
are a much less settled body of knowledge than interval mnemonics — there is
no Wikipedia table to check them against, and a guessed one is the failure
this whole section is about. They want a source before they want code.

### The shape

**Key it on item ids.** `interval:m3:up`, `progression:major:V`,
`chord:dom7` — the ids already exist, are stable, and are what an exercise
knows about itself. Inventing a second key for the same things is the kind of
near-duplicate that drifts, and keying on ids makes 0011's reachability
obligation a one-line check: every key is something some exercise can ask.

**Artist alongside title**, because a title alone is often not findable —
*Take On Me* wants a-ha to be looked up with confidence; *Jaws* does not. The
current table has titles only.

**Not `theory/`.** A song reference is pedagogy, not a fact about music, and
the table will grow past intervals to chords and progressions.

**Several entries per item, not one.** A single reference that happens not to
be a song you know is no help at all, and the cost of a second row is a line.

## Instruments that play like themselves

From the user, deferred by them rather than asked for now. The guitar first:

> guitar sound is weird because the chords are still piano chords with reverb,
> in the future they should be real guitar chords with strumming

and then the general form of it, which is the actual scope:

> the guitar is the thing i noticed but should have in mind the
> characteristics of all the different instruments and adapt how the sound is
> adapted for each when playing the notes

[0045](adr/0045-an-instrument-may-change-how-a-note-is-produced-never-which-note-is-correct.md)
sets the limit this work operates under: an instrument may change how a note is
produced and may not change which notes are correct. Everything in the table
below is articulation, and therefore free, except where it is marked otherwise.

**The diagnosis is right and the code agrees with it in writing.** Chord voices
come from `voiceChord` in `theory/chord.ts`, which is pianistic on purpose —
its own comment on drop-2 says it is "the voicing a pianist actually plays".
Selecting the guitar timbre changes the oscillators and nothing about which
notes are chosen, so the chord is already a piano's before any sound is made.

**There is no reverb, and that matters because removing it is the obvious
reading.** There is no convolver, no delay and no effects node anywhere in
`src/audio/output/`. What is audible as a wash is the guitar's own envelope
tail — a 0.12 s decay to 0.18 of peak and a 0.3 s release — across notes that
all start at the same instant. Nothing to remove; something to stagger.

### What each of the six actually does differently

`Instrument` carries partials, inharmonicity and an envelope, and one
behavioural field: `holds`, which its own comment calls "a fact about the
instrument rather than a level". That field is the precedent — the rest of this
is more of the same kind.

| Voice | Idiom not yet modelled | Tier |
| --- | --- | --- |
| Piano, electric piano | Already the implicit default: struck together, pianistic voicing, notes decaying away. | — |
| Guitar | Strummed, 15–30 ms low string upwards. Fretboard shapes, open strings, octave doubling. | 2 and **3** |
| Organ | Simultaneous attack and no velocity: it is the one voice for which a block chord is honest. | 2 |
| Strings | Bowed — slow attack already present, but also swell within a note and slurring between them. | 2 |
| Flute | **Monophonic.** It cannot play a chord, and the app currently renders one as a stack of flute tones. | **3** |

The two marked tier 3 are the two that reach what a learner is graded on, and
0045 is about exactly them. The rest can be built whenever anyone wants a more
convincing sound, in any order, with no record needed.

**The flute is the one worth doing something about soonest**, not because it is
hard but because it is the only entry here that is currently *dishonest* rather
than merely unconvincing. Everything else sounds approximate; this sounds like
an instrument that does not exist.

### The two halves are not the same size, and not in the same layer

That second point is the reason to sequence them, more than the cost is.

**Strumming is cheap and changes only the sound.** A `Voice` already carries
its own `start`, and `playVoice` takes the time to schedule at, so spreading a
chord's voices by 15–30 ms from the lowest string upwards needs no new theory
and no new data. It lives entirely in `audio/output/`, below the platform edge,
where nothing above it can observe the difference — which means no exercise's
answer can change as a result.

**Guitar voicings are expensive and change what is correct.** A real chord is a
fretboard shape: six strings, open strings ringing, notes doubled an octave
apart, and a bass note that is whatever the shape puts there rather than
whatever the inversion asked for. That is a new catalogue in `theory/` keyed by
shape rather than inversion, and `voiceChord` is not only a sound — the
chord-identification exercise and the chords screen both call it, so its output
is part of what a learner is graded against. Changing it is a change to the
question, not to its presentation.

**So strumming first**, and not merely because it is smaller. It is reversible,
invisible to every test above `audio/output/`, and improves the thing the user
actually complained about first hearing. The voicing work can then be taken as
what it is — a theory change with exercise consequences — rather than smuggled
in beside an audio tweak.

**One open question it should not pretend to settle**: whether a guitar voicing
is the same item as the piano voicing of the same chord.
[0043](adr/0043-an-instrument-is-not-part-of-what-a-line-measures.md) ruled
that an instrument is a property of playback and not part of what a line
measures, which is right while the instrument changes only timbre. A fretboard
shape changes the notes, so it would reach `items(settings)` and the ruling
would not cover it. That is 0039's escape clause territory and wants deciding
before the catalogue is written, not after.

## Sight reading — backlog, and possibly dropped

**Deferred by the user, and not as a sequencing note.** Asked on 18 October:
sight reading should be "a very late thing, everything else should be in an
advanced stage", and "might even drop the sight reading feature later". So
it is not next and not merely later — it is the one item on this roadmap
whose existence is in question, and it should be read that way rather than
as a queue position.

**What is already built, so the decision costs nothing to defer.** The
generation side is finished and tested: `generatePassage` in
`src/generate/passage.ts` draws melody, harmony and rhythm together, and the
pitch detector, onset detector and dynamic-programming rhythm alignment
exist in `src/audio/dsp/`. Nothing outside `generate/` calls
`generatePassage` — the engine is complete and disconnected. Dropping the
feature would leave that code with no caller, which is the question to
answer then rather than now.

**How much code that is, measured rather than described**, because *the
engine* is vague and the decision turns on the size of it. Exactly three
modules under `generate/` have no caller outside it — `melody`, `motif` and
`passage`, **878 lines of source and 1,821 with their tests.** Everything
else there survives a drop: `harmony`, `patterns` and `templates` each have
one external caller, `rhythm` two, `cells` and `tonicize` three.

So the question deferred is not *whether to delete the generator* but
whether to keep three of its nine modules. Run it rather than trust this
paragraph, which is a figure the next commit can change:

```bash
for f in src/generate/*.ts; do case "$f" in *.test.ts) continue;; esac
  n=$(basename "$f" .ts)
  echo "$(grep -rln "from '.*generate/$n'" src/ | grep -v '^src/generate/' | grep -v '\.test\.' | wc -l) $n"
done | sort -n
```

**Removed from the interface, 18 October.** The home screen listed it as a
greyed card marked "not built yet" — the only unbuilt entry ever on it — and
the README opened "Ear training and sight reading". Both promised something
that may not come, and both were withdrawn with it.

## Also planned, not yet designed

- **Guitar tablature** via VexFlow's `TabStave`, for fretted instruments.
- **Sampled instruments — built, and this entry is kept for the part that is
  still reference.** Six packs ship, all CC0, listed with their source and
  licence in `src/audio/output/packs.json`;
  [`docs/instrument-pack-format.md`](instrument-pack-format.md) specifies the
  artefact and
  [ADR 0046](adr/0046-a-sampled-pack-is-fetched-on-use-not-precached.md) how
  one reaches the device. Those are the live facts and this entry does not
  repeat them.

  **The recommendation that stood here was not what shipped**, which is worth
  leaving visible rather than quietly correcting: it named FreePats' upright
  piano, and the piano came from VCSL. FreePats supplied the guitar, the one
  instrument neither other library had.

  **One line of it was actively dangerous and is removed.** It listed, as an
  obligation, "an audio extension added to the workbox `globPatterns` in
  `vite.config.ts` — the line that turns a sampled instrument from a download
  into something the offline app actually has". **0046 forbids exactly that.**
  A pack must never enter the precache; synthesis is the offline guarantee and
  the packs are runtime-cached on first use, so that instruction would have
  inverted the record while reading like a checklist item. The config comment
  now says the omission of `.pack` is deliberate, and 0046 carries the hazard
  because the plugin defaults the same wrong way.

  **What stays, because it is still reference for the next library**: the
  exclusions, each with its reason. Philharmonia forbids redistribution "as
  is", which is exactly shipping it as a pack; WebAudioFont is GPL-3.0;
  MusyngKite and FatBoy are CC-BY-SA; FreePats' own General MIDI set is GPL.
  Two are worse than excluded — GeneralUser GS says in its own licence that
  its author "cannot be 100% sure where all of the samples originated", and
  the Splendid Grand Piano's public-domain claim rests on a secondhand
  assertion about Akai with no primary source. **An unverifiable licence is a
  finding, not a gap.** MuseScore_General.sf3 remains the candidate if a wider
  choice of instrument is ever wanted: MIT, acknowledgements spelled out,
  38 MB whole or trimmed to a few presets at build time.

  **And the cost this entry predicted was paid exactly as written.**
  `src/testing/audioContext.ts` implemented only the surface `Synth` used, and
  the sampled branch could not be tested at all until it gained
  `createBufferSource` — found when a guard that looked like coverage turned
  out to be pointed at a path that could not run.
- **Real recordings as pitch-detector fixtures**, which is a different need
  from playback and wants a different source. `src/audio/testing/signals.ts`
  already names what it lacks — "there is no room, no body resonance and no
  second note" — and a playback sample is normalised, close-miked and dry,
  which is the opposite of a hard test. **VCSL** is CC0 and already stored as
  individual notes named by pitch, velocity and round robin, so a dozen
  trimmed to two seconds are committable at 50–100 KB each with no
  attribution obligation at all. **TinySOL** (CC-BY 4.0, 2,913 isolated notes
  from Ircam, 1.0 GB) is the better corpus for a downloaded run outside the
  unit suite. The Iowa MIS recordings say they may be used "without
  restrictions" on a web page, which is a statement and not a licence
  instrument; usable, but record it as that.
- **Multi-system scores**, which is when `drawScore` gets a real measured
  height to return rather than the caller's guess echoed back.
- **More named rhythm patterns**, and patterns for the metres that have one or
  none — 2/2, 3/8, 9/8, 5/8. The catalogue in `src/generate/patterns.ts` is
  the musical asset there, the way the progression templates are for harmony,
  and twenty correct ones are worth more than any cleverness.
- **Rhythm figures the generator cannot yet place**: a figure that spans a
  whole bar rather than one or two beats, and ties across the barline, which
  `cells.ts` can represent and `rhythm.ts` does not yet choose.
