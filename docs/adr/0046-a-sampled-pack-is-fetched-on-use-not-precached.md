# ADR 0046 — A sampled pack is fetched on use, not precached

- **Status:** Accepted
- **Date:** 2026-10-09

How a recorded instrument reaches the device. The direction — recordings are
the aim, synthesis the floor — was settled elsewhere; this is the delivery
question left open with it.

## Context

Recorded instruments are now the aim, on the user's argument that an exercise
answered by ear trains recognition and recognition transfers from the timbre
you have actually played. Measurement put a pack at roughly **460 KiB an
instrument** — six of them around 2.8 MB, against an app shell of about 1.3 MB.

So the question is not whether packs are affordable. It is whether they belong
in the precache, and the app has already answered the general form of that
question for the notation font:

> The notation font is the reason offline is worth claiming at all — a cached
> shell that cannot draw a stave is a blank exercise — so the glyph formats are
> precached with everything else rather than left to a runtime cache.

**What is precached is what the app cannot work without.** That is the test,
and it is already applied.

## Decision

**Synthesis is precached and is the offline guarantee. A sampled pack is
runtime-cached on first use and never enters `globPatterns`.**

Synthesis is code: it is in the bundle already, it costs nothing extra, and it
means an instrument always sounds. A pack therefore fails the test above — the
app works without it, which is exactly what makes synthesis the floor rather
than a fallback nobody maintains. Precaching 2.8 MB to improve something that
already functions would roughly triple the first load for every user including
the ones who never change instrument.

**A pack is immutable and versioned in its URL**, so the service worker can
serve it cache-first with no revalidation: once fetched it is available offline
for good, and a changed pack is a different URL rather than a stale entry.

**Selecting an instrument whose pack is absent is not an error.** Synthesis
plays, the pack downloads in the background, and later notes are sampled. There
is nothing to block on and no spinner to design — which is the practical payoff
of keeping synthesis as a real floor rather than a stub.

## The index is generated, and that is what makes the credits honest

A CC-BY pack obliges the app to display attribution, and attribution the app
does not display is attribution the app has failed to make. So there must be a
credits surface, and it has to work **before** any pack is downloaded and
**while offline**.

**So the index ships in the bundle and the pack builder writes it.** A small
generated file naming every available pack with its source, licence and size:
small enough to precache without argument, complete enough for the settings
screen to list what is on offer and credit what is installed, and impossible to
drift from the packs because no one types it. Each pack also carries its own
copy, so a downloaded pack is self-describing even if the index moves on.

That is this repository's standing convention rather than a new idea — a
summary should be generated from what it summarises, or carry the command that
checks it, or not exist. A hand-maintained credits list is the version of this
that goes wrong silently, and it goes wrong in the direction of an unmet
licence obligation.

**The sequencing consequence is worth stating plainly**: CC0 packs can ship
before the credits screen exists; CC-BY packs cannot.

The format both files take is specified in
[`docs/instrument-pack-format.md`](../instrument-pack-format.md), written
before the builder so that the fields are settled while they are still cheap to
settle.

## What this costs

**The first note on a newly chosen instrument is the synthesised one.** A
learner who switches to the recorded piano hears the synthetic piano until the
download lands. That is the right failure and it is still a failure — the whole
argument for recordings is that the synthetic voice is not the instrument they
know, and the moment of switching is when they are most attending to the
difference.

**The obvious alternative is to precache the default instrument's pack only**,
which would make the app sound right from the first note at the cost of roughly
a third more first load. This record declines that because it is the first-load
cost paid by everyone for a benefit synthesis already covers passably, and
because the figure that would settle it does not exist: nobody has measured how
long 460 KiB actually takes on the connections this app is used on. **Measure
that before revisiting**, rather than arguing it again from the same two
intuitions.

## A tension this inherits rather than creates

The pedagogical argument for recordings — that recognition transfers from the
timbre you have actually played — is an argument that **timbre changes the
skill**. [0043](0043-an-instrument-is-not-part-of-what-a-line-measures.md)
ruled that an instrument is a property of playback and not part of what a line
measures, and accepted as a known cost that a learner who practises on one
voice and switches has a reading that overstates them on the new one.

Those two are in tension and neither is wrong. 0043's reasoning holds —
splitting a line six ways fragments progress into pieces too small to schedule
against — but the user's argument is the strongest statement yet of why that
limitation is real rather than theoretical. **Recordings make it sharper, not
milder**: a learner practising on a recorded piano and tested on a synthetic
one is further apart than two synthetic voices are.

Nothing here reverses 0043 and nothing should, on a delivery record. It is
flagged because the two were written days apart by different hands, the tension
is invisible from inside either, and the place it will surface is whenever
someone asks why switching instruments does not reset anything.

## Revisit when

**A measurement exists for how long a first pack download takes in use.** That
is the number that decides whether the default pack earns a place in the
precache, and it is the only thing that should reopen the question.

## Addendum, 10 October 2026 — the premise this record did not state

Packs were first shipped git-ignored. They existed in the checkout that built
them and nowhere else, so every other checkout, and the deployed app, silently
synthesised. **Found by the user role**, from outside, because from inside
everything worked.

**The decision above has an unstated premise: that the pack is there to
fetch.** Everything this record settles is about *when* a pack is loaded and
*what plays while it loads*. None of it holds if the artefact does not exist,
and the record reads as though existence were someone else's problem.

**Worse, the design in this record is what hid it.** "Selecting an instrument
whose pack is absent is not an error — synthesis plays, the download runs
behind it" is right for a pack that is still arriving and wrong for one that
will never arrive, and **the same silence covers both**. A graceful fallback is
a good thing that makes a class of fault invisible, and this record argued for
the fallback without saying so. The Consequences named the cost as hearing the
synthesised voice first; the real cost is that hearing it forever looks
identical.

**The fix is not to make it an error at runtime**, which would throw away the
property the fallback exists for and would fire on the ordinary case of a slow
connection. It is that **the index and the files must be checked to agree
before anything ships**. The index is generated by the builder, so this is
mechanical: if the index names a pack, a file by that name must be present. One
check, at build time, with no change to runtime behaviour.

That check does not exist yet. `PACKS` in `src/audio/output/sampled.ts` is
imported from the generated index and nothing compares it against
`public/packs/`, so the general form of this fault — an index naming a pack
that is not there — is still reachable by other routes than a `.gitignore`
entry.

**The narrow instance is closed**: the packs are committed and `.gitignore`
carries the reasoning for why they must be.

**What this says about the fallback generally.** Any design where the degraded
path is pleasant needs a separate way to tell *degraded* from *fine*, and the
place to put it is wherever the artefact is produced rather than wherever it is
consumed. The consumer cannot distinguish them — that is the whole point of the
fallback.

## Addendum, 10 October 2026 — the tool that will implement this defaults to the opposite

**`vite-plugin-pwa` sweeps `public/` into its precache by default.** The packs
live in `public/packs/`, so the unconsidered configuration of the very plugin
that implements this record inverts its central decision: 1.6 MB of recordings
enter the precache, the first load pays for all five instruments, and the
offline guarantee stops being synthesis.

**The current configuration is safe by omission rather than by intent**, which
is the part worth recording. `vite.config.ts` names an explicit extension list —
`js,css,html,svg,png,woff,woff2,otf` — and `.pack` is simply not in it. The
comment above it explains why the notation font is *included* and says nothing
about what is deliberately *excluded*. So the protection is real, undocumented,
and one generalisation away from gone: anyone adding a media type, switching to
the plugin's default glob, or reaching for `**/*` to fix an unrelated miss
inverts this record and the only symptom is a larger first load that nobody is
measuring.

**This belongs in the record rather than in a forward-plan entry**, which is
the question that prompted the addendum. `docs/IN-FLIGHT.md` entries are
removed once their work has merged and been reviewed — correctly, since they
describe work in flight. **The hazard outlives the work.** It is not a thing to
remember while wiring the plugin up; it is a standing property of the tool,
live for as long as the plugin is used and renewed by every upgrade.

The general form, which is why this is a Consequence and not a note: **when a
decision's implementing tool defaults to the opposite of it, the record carries
the hazard, because the warning is temporary and the default is permanent.**

What this asks of the configuration is one line saying the omission is
deliberate and pointing here. An exclusion with no stated reason is the
absent-claim problem the ADR index's sixth convention describes — nothing
contradicts it, so it gets tidied away by someone being helpful.

## Addendum, 10 October 2026 — an immutable URL is also a disappearing one

This record says a changed pack is a different URL rather than a stale entry,
and that is what makes cache-first safe. It does not say what happens to the
*old* file. The builder deletes it, because content-addressed names accumulate
otherwise, and the orphan sweep enforces that they are gone.

**So the two properties meet, and the question raised was whether they
conflict in production.** The hypothesis offered was that they do not: the
index ships inside the bundle, so a client with a stale index also has a stale
bundle, and the service worker updates atomically.

**That reasoning is wrong, and wrong in the reassuring direction.** The service
worker's atomicity versions the *client*; it does nothing about the *server*. A
stale bundle is perfectly self-consistent and that is exactly the problem — its
index names a pack file the deploy has deleted. **Being consistently old is
what makes the request fail, not what prevents it.**

So the case is reachable. Between a deploy and the moment the new service
worker takes control, a page already open holds the old index and asks for a
file that is gone.

**What it costs is small and self-healing, and worth stating precisely rather
than left as "reachable".** `vite.config.ts` sets `registerType: 'autoUpdate'`,
so the window closes by itself without a prompt or a user action — read from
the config and its comment; the service worker's internals are the plugin's
documented behaviour rather than something measured here. Inside that window
the fetch returns the SPA shell with 200 and `text/html`, `parsePack` rejects
it on the magic, the error is swallowed, and synthesis plays. A learner hears
the synthesised voice for part of one session and the recorded one afterwards.

**The pruning stays, and the orphan sweep stays.** Keeping the previous
release's packs would trade permanent complexity — a sweep that has to know
which indexes are still deployed — for a transient, mild, self-correcting
fault. That is the wrong trade today.

**What the sweep actually approximates is worth writing down**, because the
approximation is where this would first go wrong. The honest condition is *no
pack unreferenced by any index still deployed*; the sweep checks *no pack
unreferenced by the current index*. Those differ exactly across a deploy
window, which is the case above. The approximation is right while the failure
is a worse timbre for a few minutes. **It stops being right if sampled
instruments ever become required rather than preferred** — if an exercise
depends on a recording the synthesised voice cannot stand in for, this stops
being a downgrade and becomes a broken exercise, and the sweep needs the real
condition.

**And it is quiet, which is this feature's third instance of the same
pathology.** An absent pack, a faulty measurement of an absent pack, and now a
pruned pack all present as "the synthesised voice is playing and nothing is
wrong". The graceful floor keeps absorbing things it was not built for. That is
not an argument against the floor; it is the standing reason this feature's
faults are found by reproduction rather than by symptom, and the reason it cost
two false readings before anyone reproduced it deliberately.


## Addendum, 11 October 2026 — the floor is wider than this record described

Throughout, this record treats synthesis as what sounds when a pack has not
arrived: on first load, while a download runs, when a device cannot fetch one.
That is no longer the whole of it.

`FURTHEST_SHIFT` in `src/audio/output/pack.ts` limits a player to resampling
by at most an octave, and hands anything further to synthesis. **So synthesis
now also covers notes a pack *has* and should not stretch to** — a flute
recording dropped twenty semitones is not a flute, because the formants move
with the pitch, and the learner would be asked to identify a slow dark growl.

**This is not a new decision and does not want its own record.** It is
[0045](0045-an-instrument-may-change-how-a-note-is-produced-never-which-note-is-correct.md)'s
first tier — the note is right and only the timbre is at stake — with a
threshold on how far the timbre may be degraded before the honest answer is
the other voice. The fallback is the one this record already argues for,
reached for a second reason.

What is corrected here is only this record's description of when the floor
applies. A reader of 0046 alone would conclude that synthesis sounds exactly
when a pack is missing, and would be surprised to hear it for a note the
manifest plainly lists. The reasoning for the limit itself lives beside the
constant and in [`docs/instrument-pack-format.md`](../instrument-pack-format.md).

## Addendum, 15 November 2026 — the measurable half of the open question, measured

*What this costs* says the figure that would settle precaching "does not
exist: nobody has measured how long 460 KiB actually takes on the connections
this app is used on", and asks for a measurement before revisiting. That
question has two halves. The seconds are a fact about this app's audience and
are still unmeasured. **The bytes are a fact about this repository and are
measured here**, because they were sitting unmeasured while two documents
quoted figures for them.

Built at this record's date and read off `dist/`:

```bash
npm run build          # prints "precache N entries (… KiB)"
node -e 'const fs=require("fs"),z=require("zlib"),p=require("path");
const w=d=>fs.readdirSync(d,{withFileTypes:true}).flatMap(e=>e.isDirectory()?w(p.join(d,e.name)):[p.join(d,e.name)]);
for(const f of w("dist")){const b=fs.readFileSync(f);
console.log((b.length/1024).toFixed(0),"KiB raw",(z.gzipSync(b).length/1024).toFixed(0),"KiB gz",f);}'
```

| | raw | gzipped |
| --- | --- | --- |
| precache, 16 entries | 1270 KiB | — |
| the notation chunk, precached | 702 KiB | 378 KiB |
| the main bundle | 387 KiB | 124 KiB |
| largest pack (`piano`) | 396 KiB | 376 KiB |
| all six packs | 1808 KiB | 1715 KiB |

**This record's own figures.** "Roughly 460 KiB a pack" is high: the largest
pack in the tree is 396 KiB and the rest run 254–327 KiB. "A third more first
load" is **right** — 396 KiB against a 1270 KiB precache is 31% — provided
*first load* means the precache payload rather than time to interactive, which
is a distinction the sentence does not draw and which the research note of the
same date separates.

**The comment in `vite.config.ts` that enforces this decision has drifted
further.** It says precaching the recordings would be "1.6 MB" and would
"roughly triple the first load". They are 1.77 MiB, and the result is 2.4×,
not 3×. Neither error changes the decision and both are the shape this project
keeps writing down: a figure quoted in prose beside the thing it describes,
with nothing reading it back.

**One proportion worth seeing, which neither document mentions.** The notation
chunk is 702 KiB raw and is precached — 55% of the whole precache, and nearly
twice the pack this record declines. That is defensible, since a cached shell
that cannot draw a stave is a blank exercise and the glyphs are needed by every
exercise rather than by a preference. But it means "a third more" is a third
added to a payload already dominated by one large asset, and anybody revisiting
this should weigh the pack against that rather than against an abstract budget.

**What the open question now is.** Not whether the bytes are known — they are —
but what they cost the people using the app, which is a fact about their
connections that no published distribution answers.
[`2026-11-15-precaching-cost-and-when-it-is-paid.md`](../research/2026-11-15-precaching-cost-and-when-it-is-paid.md)
has the platform half: registration is deferred to the window's `load` event,
so the cost is bytes on a first visit rather than a slower start, and Chrome's
own Workbox guidance independently recommends keeping large assets out of a
precache — this record's decision, reached from a different argument.

## Note, 28 November 2026 — the drifted comment was fixed

The addendum above reports `vite.config.ts` quoting "1.6 MB" and "roughly
triple the first load" for the recordings. It no longer says either: the
comment now points at `du -cb public/packs` and quotes no size, on the
convention that a tracked document does not chase a figure the next commit
can change. Recorded because that addendum describes the comment in the
present tense and a reader checking it would find nothing of the kind — the
observation was true on its date and the fix is the point of having made it.
