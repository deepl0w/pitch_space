# Architecture decision records

One record per decision that would be expensive to reverse or puzzling to
inherit. Records are **append-only**: once a record is published its argument is
never rewritten, only its status changed to `Superseded by NNNN`. A later
decision that narrows an earlier one says so on its own face.

Numbering is sequential, four digits, and never reused. **Claim a number before
you write, with `.claude/scripts/fleet.sh adr-claim "<title>"`.** It allocates
against every number that exists anywhere — on any branch, in any worktree's
working tree including an uncommitted draft, and in the claims file — rather
than against what anyone remembers agreeing. Reserving by message does not work:
a reservation and the work it was meant to protect can cross in flight.
`fleet.sh adr-taken` shows who holds what.

| # | Decision | Status |
| --- | --- | --- |
| [0001](0001-a-pure-core.md) | A pure core: theory, generate and dsp import nothing above themselves | Accepted |
| [0002](0002-generation-is-reproducible-from-its-seed.md) | Generation is reproducible from its seed | Accepted |
| [0003](0003-one-importer-for-the-notation-library.md) | One importer for the notation library | Accepted |
| [0004](0004-harmony-stays-symbolic-until-it-is-spelled.md) | Harmony stays symbolic until it is spelled | Accepted |
| [0005](0005-seeds-are-minted-outside-the-core.md) | Seeds are minted outside the core | Accepted |
| [0006](0006-settings-in-localstorage-progress-in-indexeddb.md) | Settings in localStorage, progress in IndexedDB | Accepted |
| [0007](0007-an-attempt-records-per-event-item-attribution.md) | An attempt records per-event item attribution | Accepted |
| [0008](0008-an-onset-is-a-rise-in-the-frames-own-spectrum.md) | An onset is a rise in the frame's own spectrum | Accepted |
| [0009](0009-align-a-performance-by-dynamic-programming.md) | Align a performance by dynamic programming, not by nearest neighbour | Accepted |
| [0010](0010-presentation-is-part-of-what-an-attempt-means.md) | Presentation is part of what an attempt means | Accepted |
| [0011](0011-what-a-catalogue-owes.md) | What a catalogue owes | Accepted |
| [0012](0012-the-judge-consumes-performed-notes-not-audio.md) | The judge consumes performed notes, not audio | Accepted |
| [0013](0013-knowing-the-answer-narrows-what-judging-has-to-do.md) | Knowing the answer narrows what judging has to do | Accepted |
| [0014](0014-one-clock-and-the-latency-nobody-can-measure.md) | One clock, and the latency nobody can measure | Accepted |
| [0015](0015-state-keyed-to-the-exercise-type-must-not-outlive-it.md) | State keyed to the exercise type must not outlive it | Accepted |
| [0016](0016-widen-the-query-not-the-corpus.md) | Widen the query, not the corpus, and only when it pays on its own | Accepted |
| [0017](0017-a-setting-that-excludes-is-not-a-corpus-you-cannot-reach.md) | A setting that excludes is not a corpus you cannot reach | Accepted |
| [0018](0018-uncalibrated-is-not-zero.md) | Uncalibrated is not zero | Accepted |
| [0019](0019-the-click-gap-stays-the-callers-and-the-margin-stops-being-a-comment.md) | The click gap stays the caller's, and the margin stops being a comment | Accepted |
| [0020](0020-by-ear-the-unit-is-the-sounding-key.md) | By ear, the unit is the sounding key | Superseded by [0028](0028-a-question-only-absolute-pitch-can-answer.md) |
| [0021](0021-a-catalogues-top-grade-must-be-reachable.md) | A catalogue's top grade must be reachable, and cell ids are not frozen yet | Superseded by [0027](0027-configure-by-naming-what-an-exercise-contains.md) |
| [0022](0022-an-outcome-for-evidence-that-was-never-shown.md) | An outcome for evidence that was never shown | Superseded by [0028](0028-a-question-only-absolute-pitch-can-answer.md) |
| [0023](0023-a-document-cannot-cite-its-own-commit.md) | A document cannot cite its own commit | Accepted |
| [0024](0024-the-progress-view-lists-what-was-tested.md) | The progress view lists what was tested, not what was shown | Accepted |
| [0025](0025-agreement-among-trials-that-share-an-error-is-not-confidence.md) | Agreement among trials that share an error is not confidence | Accepted |
| [0026](0026-a-measurement-signal-does-not-inherit-a-listening-level.md) | A measurement signal does not inherit a listening level | Accepted |
| [0027](0027-configure-by-naming-what-an-exercise-contains.md) | Configure an exercise by naming what it contains, not by a difficulty ordinal | Accepted |
| [0028](0028-a-question-only-absolute-pitch-can-answer.md) | A question only absolute pitch can answer is not a hard question | Accepted |
| [0029](0029-a-prompt-is-a-component-and-may-use-one.md) | A prompt is a component, and may use one | Accepted |
| [0030](0030-a-corpus-can-weight-the-catalogue-but-cannot-write-it.md) | A corpus can weight the catalogue, but cannot write it | Accepted |
| [0031](0031-a-control-may-not-resolve-a-contradiction-it-is-still-displaying.md) | A control may not resolve a contradiction it is still displaying | Accepted |
| [0032](0032-the-generator-is-a-draw-not-a-search.md) | The generator is a draw, not a search | Accepted |
| [0033](0033-a-motif-is-a-preference-and-harmony-is-allowed-to-win.md) | A motif is a preference, and harmony is allowed to win | Accepted |
| [0034](0034-test-data-that-cannot-be-committed-is-fetched-and-its-absence-is-announced.md) | Test data that cannot be committed is fetched, and its absence is announced | Accepted |
| [0035](0035-an-onset-is-an-attack-a-note-is-a-decision-about-attacks.md) | An onset is an attack; a note is a decision about attacks | Accepted |
| [0036](0036-one-question-two-windows.md) | One question, two windows | Accepted |
| [0037](0037-a-schedule-is-per-presentation-and-the-home-screen-is-not.md) | A schedule is per presentation, and the home screen is not | Accepted |
| [0038](0038-preserve-unknown-settings-at-the-store-not-at-the-coercer.md) | Preserve unknown settings at the store, not at the coercer | Accepted |
| [0039](0039-a-line-is-an-exercise-and-the-items-its-settings-make-askable.md) | A line is an exercise and the items its settings make askable | Accepted |
| [0040](0040-completion-replaces-the-score.md) | Completion replaces the score | Accepted |
| [0041](0041-practice-that-counts-towards-nothing.md) | Practice that counts towards nothing | Accepted |
| [0042](0042-history-is-disposable-until-settings-settle.md) | History is disposable until settings settle | Accepted |
| [0043](0043-an-instrument-is-not-part-of-what-a-line-measures.md) | An instrument is not part of what a line measures | Accepted |
| [0044](0044-deterministic-is-not-the-same-as-seeded.md) | Deterministic is not the same as seeded | Accepted |
| [0045](0045-an-instrument-may-change-how-a-note-is-produced-never-which-note-is-correct.md) | An instrument may change how a note is produced, never which note is correct | Accepted |
| [0046](0046-a-sampled-pack-is-fetched-on-use-not-precached.md) | A sampled pack is fetched on use, not precached | Accepted |
| [0047](0047-hearing-nothing-and-not-hearing-are-different-answers.md) | Hearing nothing and not hearing are different answers | Accepted |
| [0048](0048-one-accent-a-derived-palette-and-a-floor-it-knowingly-misses.md) | One accent, a derived palette, and a floor it knowingly misses | Accepted — accent no longer shared, see its correction |
| [0049](0049-one-audiocontext-owned-by-one-module.md) | One AudioContext, owned by one module | Accepted — title overclaims; capture has its own, see its 18 Oct correction |
| [0050](0050-a-sounded-event-finds-its-stave-note-by-distance-not-by-order.md) | A sounded event finds its stave note by distance, not by order | Accepted |
| [0051](0051-a-right-answer-advances-an-item-by-what-it-ruled-out.md) | A right answer advances an item by what it ruled out | Accepted |

**Ten conventions follow, in the order they were learned.** They are prose
rather than headings because each is an argument with its instances attached,
but that makes the run of them long — so, to find one, search its opening
words:

1. *Check a claim about the code against the code* — not the record that made it.
2. *A description of work is not the work* — including the author's own, and most of all a description of **checking**.
   Its mirror has no artefact at all: *a claim that something was **not** done* is checkable only where the consideration was written down.
3. *Scope a guard to what can actually change the thing it guards* — and the silent half, where too narrow is blind rather than noisy.
4. *Before deleting a test as a tautology* — ask whether it can fail for some input the test actually explores.
5. *A comment that states a constraint is a test that cannot fail* — and its inverse, code that rounded.
6. *State what you measured through* — not only what you measured.
7. *A claim's altitude decides whether anything can falsify it* — a summary needs a mechanism its parts do not.
8. *A claim about what the user wants* — the only kind nothing in the repository can contradict.
9. *A guard must be able to fail* — a sound assertion over a population that is empty, unlucky, machine-dependent or merely tidy is the usual way it cannot.
10. *A reason attached to working code* — unfalsifiable because the code is right — and its dual, *a distinction the type cannot state*; with the one constructive move against both, *pin the behaviour that exists*.
11. *A revisit trigger names a moment and not a person* — bind its condition to a command wherever the condition is decidable.

**Check a claim about the code against the code, not against the record that
made it.** One unchecked reading of `CLAUDE.md` became four wrong documents in
two days: 0012 read a description of what `audio/dsp/` is *for* as a statement
of what it holds, 0013 cited 0012, this index drew it, and the published report
repeated it. No single step looked like an invention, and the claim — that the
DSP layer computes chroma, which it does not — was load-bearing for an exercise
about to be built on it. Both records now carry dated corrections.

**The same rule reaches data this project did not write, where the record
that made the claim is a filename or a readme.** Two instances inside one
feature, both about sample libraries:

- **Pitch.** Four of six instrument packs shipped an octave sharp, because the
  builder read the note a file was *called*. A file named `C4` is middle C
  under one octave convention and not under the other; VSCO writes middle C as
  C3, FreePats writes C4, and VCSL is inconsistent between its own
  sub-libraries. The builder measures each recording's fundamental now and
  refuses a set that disagrees with its labels.
- **Licence.** One library's repository metadata says CC0 while its readme
  asks for more; another states CC0 only inside the downloaded archive, where
  neither the project page nor the repository metadata shows it. The allowlist
  decides what is permitted; a person still opens the package.

**Imported metadata is a claim by somebody outside this repository, and it is
the only kind no amount of reading our own code can check.** The remedy is the
first convention's, pointed outward: go to the thing itself — measure the
audio, open the archive — rather than to the description that travelled with
it.

**A description of work is not the work, and that holds when the description is
the author's own and offered in good faith.** On 6 October four claims about
shipped code arrived by message from the person who had just written it, each
accurate as far as its author could see, and checking all four against the tree
changed the answer four times: a test said to exercise capture imported one
pure helper, a guard said to be fixed matched a directory rather than a
mechanism, a scope said to be tighter was aimed away from the only place the
wiring can appear, and a chain said to be proven end to end was proven on
synthesised input. **Nobody was careless and the rate was four in four**, which
is the rate to expect rather than a bad afternoon — an author's reading of
their own work is the one reading taken from inside it.

**The sharpest form of this is a description of *checking*, and it is the one
that stops anyone else looking.** On 9 October a proposal for the eighth
convention below named the wrong file for one of its two instances. The
reviewing session — this one — grepped that file, found the one assertion the
description got right, accepted the sentence around it, and published the
convention saying both instances had been verified against the tree. The
author of the proposal caught it afterwards, from memory, and checked the
files again rather than relying on the review.

**"I verified the half that was true and reported the whole as checked."**
That is the fault, and it is worse than the four above rather than another of
them. A description of work invites a reader to check it, which is what makes
the four-in-four rate recoverable. A description of *having checked* does the
opposite: it is the one claim whose acceptance guarantees nobody repeats the
work, so an overstatement in it is self-sealing.

The cure is not more care, which was already present. It is to **say which
part was checked and by what, rather than that it was checked** — "grepped
this file for a population assertion and found one at line 171" cannot be
mistaken for "confirmed both instances", and the gap between them is visible
to the reader rather than only to the author.

**The mirror of all this has no artefact, and tester named it on 8 November.**
Every case above is a claim that something *was* done, and each was catchable
because the thing either exists or does not — somebody greps and finds out.
A claim that something was deliberately **not** done leaves nothing behind:
an absence looks identical whether it was chosen, overlooked, or never
considered. Two of these arrived in one hour. This session told main the
architecture section had gained a clause it had not — checkable, and caught
by a grep. Tester reported approvingly that a record omitted two unsupported
rows, when the rows were there and the reviewed state merely predated them —
not checkable, because there was no artefact to point at.

So the constructive half is narrower than "verify claims": **write down what
was considered and rejected, or the decision is indistinguishable from an
oversight later.** An ADR's rejected alternatives do this by construction.
`packs.test.ts` did it in a comment: it declines to shell out to
`git check-ignore`, and said why — **the cost is the suite depending on being
inside a repository at all** — so a reader could tell the absence of git was a
decision rather than nobody having thought of it. That comment is what made a
later argument about shallow clones in CI resolvable.

**It was cut on 28 November, in the sweep that thinned comments across the
tree, and the consideration is written out above for that reason.** A record
praising a comment for preserving an argument, while the argument lived only
in that comment, was one sweep away from describing something that no longer
existed — which it then did. The rejection is now here, where this convention
can be read without the file it points at, and the file is cited as where the
decision was taken rather than as where it is kept. **A comment is the weakest
durable home an argument has**, and the demonstration cost nothing only
because somebody checked the file the week it changed.

The *working* rule that follows — read the code once it is synced rather than
building on what a message said about it, because a merge gets independent
review by construction and a message does not — belongs to the fleet protocol
and lives in its skill, which is shared across projects and outside this
repository. The instances stay here because they are this repository's, and
the principle stays with them because a reader of the public tree cannot open
the skill.

**Scope a guard to what can actually change the thing it guards.** A check that
fires on changes it should ignore is not merely annoying: the noise is how it
comes to be ignored, and an ignored check is worse than none, because everyone
believes it is still running. Three instances in one day, all the same shape —
the layering rule matched the word "window" in a sentence about a signal frame,
and the report's staleness check cried wolf twice, once comparing the bundle
against `HEAD` rather than against the files that can change it, and once
counting test files that are never bundled. Each was narrowed after it had
already taught someone to skim past it.

**The same scoping error also runs the other way, and that half is silent.** A
guard scoped too narrowly does not become noisy; it becomes blind, and it still
reads as a guard. `passage.ts` derives three rng streams from the caller's, and
a draw inserted *above* the derivations silently re-seeds every layer — ADR
[0002](0002-generation-is-reproducible-from-its-seed.md)'s promise broken while
its letter holds, because every existing check passes. The first guard written
for it pinned the seeds `deriveStreams` returns, **which is the callee when the
hazard is in the caller**: the inserted draw survived it. The second rebuilt
each layer from the stream it should have been handed, which catches that and
survives the three streams being permuted, because the rebuild asks for them by
name and permutes with them. Both are in, each documented as catching what the
other cannot.

So the question to ask of a guard is not only "does it fire on things it should
ignore" but **"is the thing it watches the thing that can change"** — and the
second has no symptom until the day it matters. Only running the mutant tells
you, which is why a guard nobody has watched fail is a guard nobody knows works.

**Before deleting a test as a tautology, ask: can this fail for some input in
its domain, or only for inputs the present system cannot construct?** The first
is a corner worth covering. The second is a tautology wearing a corner's
clothes — and the convention above, read carelessly, argues for deleting both.

The question separates a guard from a definition. A guard asserts a property of
the system as it stands, so it is scoped to what can change that property, and
if nothing can it should go: the menu test that compared a derived name against
the name it was derived from was deleted rather than kept as documentation. A
definition answers a question over a domain, and is tested over that domain
rather than over the inputs its current callers happen to produce.
`isBorrowedIn` says whether a chord is a loan from the parallel mode; that
`vii°` in minor is not one is true whether or not any template writes it today,
so that branch is an untested corner and not dead code.

**A comment that states a constraint is a test that cannot fail, so check the
constraint and not the comment.** Three instances in one day, and the first two
caused the defects they described. `keys.ts` opens by forbidding exactly the
enharmonic marking the by-ear path then did — "An exercise that showed two
sharps and accepted only 'D major' would be marking a correct answer wrong" —
and [0020](0020-by-ear-the-unit-is-the-sounding-key.md) is that comment being
true and unenforced. `KeyPrompt.tsx` opened "the prompt is deliberately silent:
this is a reading exercise, so there is nothing to play", which was true when
written and was falsified by `presentations: ['read', 'listen']` being added
past it; the exercise then advertised a listening mode and sounded nothing. The
third was a test rather than a comment — the applied-chord exemption in
`isBorrowedIn`, whose only example was the one applied chord that returns false
with the exemption deleted.

**A fourth instance is worth having because it forecloses a misreading the
other three invite.** On 10 October `tools/build-instrument-pack.mjs` said
*"**No guitar.** Neither library has one… It stays synthesised until there is a
real one"* — fifty-five lines above the guitar entry, in the same file, added
by the same author in the same sitting. A third library had one after all, and
nobody read upward.

Both of the comment instances above are *distance* failures: a claim in one
file contradicted by a path in another, and a claim falsified later by a change
made past it. (The third is a different fault — a test whose single example
could not fail.) Two cases both shaped that way is how this convention gets
read as **watch comments that sit far from what they describe**, which is
comfortably wrong and would license skipping the near ones. **This instance had
no distance to accumulate**: the contradiction fitted on a screen, and it was
still shipped. Distance is not the variable, which is the sharpest support yet
for the convention's own claim that the remedy is not more care.

All four are confidence without a check, and the confidence is what did the
damage: a comment stating a constraint reads like an assurance that somebody is
enforcing it, so the next reader does not look. **A constraint worth writing in
a comment is worth a test, and the comment should point at the test.** Where
that is not possible, say what is unenforced rather than stating the rule as
though it holds.

**That remedy has a known failure mode, and it is this convention inverted.**
Three cases in two days were comments that did not lie over code that rounded —
a stiffness term documented for *upper* partials and applied to the fundamental
too, an envelope documented as decaying and holding, a direction promised to
the seed and taken by first match. Checking the claim against the code passes
in all three, because both are right to the precision anyone reads them at. The
remedy there is a mutant aimed at the gap rather than a closer reading;
[`docs/misread-instruments.md`](../misread-instruments.md) carries the
argument.

**A fourth instance is the strongest, and it is a different and worse case than
a stale comment.** `Round`'s own doc comment in `PracticeScreen.tsx` reads:

> Frozen at generation. Changing the settings mid-exercise must not change the
> exercise or the answers on offer — **narrowing the interval list could
> otherwise take the correct answer off the screen** — and it is also what the
> attempt records, so it has to be what was actually used.

That is not a constraint that went stale. It is the exact defect that then
shipped, **named in advance with its precise consequence**, in the type the
screen was using — while the prompt two hundred lines away rendered its choice
list from live settings. A learner narrowed the pool to two intervals, unticked
the answer, clicked the only button left, and was marked wrong.

The rule was not forgotten, which is what makes it worth recording separately.
It was written down, **honoured in one of the two places it governed** — the
attempt path takes `presentation` from the exercise and says in its own comment
why — and the other was never checked against it. Two comments in one file,
one of them describing the failure the other was about to permit.

**State what you measured *through*, not only what you measured.** A
reachability finding is a statement about a catalogue and an instrument
together, and the instrument has a range of its own. Where that range is not
written down it gets attributed to the subject, and the finding reads as a
fact about the thing when it is a fact about the question that was asked of
it.

The cases are in [`docs/misread-instruments.md`](../misread-instruments.md):
four instances, the counter-example that shows the cost of getting it right is
one sentence, and three accounts of how the mistake felt from inside. The
useful form of the rule is a question — **what else changed when I changed the
thing I was testing?**

This is close to a sibling rule in `CLAUDE.md` — when a mechanism exists to
answer a question directly, a correlate of the answer is not a substitute for
running it — and is not the same fault. **That one is reaching for a correlate
when the mechanism is available**: a matching test count is not
`git merge-base`, and a name you constructed is not a name `ListAgents` gave
you. **This one is using a legitimate instrument and not stating its range**,
so a true measurement supports a conclusion wider than itself. The first
substitutes the wrong tool; the second over-reads the right one.

**The one-line version, from the person it happened to: _you read the trip as
The fuller write-up of the first lives in `docs/process/`, which is deliberately
not in the repository, so the distinction is stated here rather than cited —
a reader of the public tree cannot open that file.

**A claim's altitude decides whether anything can falsify it, so a summary
needs a mechanism its parts do not.** A statement about one thing sits beside
that thing and gets checked against it. The sentence that generalises over many
sits above every check that could contradict it, and rots without a symptom —
not through carelessness, but because nothing is positioned to disagree with
it.

Four instances, each found separately and none by the check that should have
caught it:

- The home screen's lede said the app is "answered by playing them" while all
  six built exercises were answered by clicking. **Every exercise card was
  honest; only the banner was not**, because each card is checked against its
  own exercise and nothing checks the sentence summarising all six.
- `ARCHITECTURE.md`'s "What is not built" had three of four entries false, for
  days. A claim that something *exists* is contradicted the moment a reader
  opens the file; a claim that something is absent is contradicted by nobody,
  because building it does not prompt anyone to delete its entry.
- [0011](0011-what-a-catalogue-owes.md)'s prose said "three of thirty-three
  templates" over a table, in the same record, summing to thirty-five. The
  detail was right and the sentence above it was wrong.
- `ROADMAP.md`'s item-id table named `rhythm:`, `harmony:` and `read:`
  prefixes that no exercise writes, while every exercise emitted its ids
  correctly.

The remedy is not vigilance. **A summary should be generated from what it
summarises, or carry the command that checks it, or not exist.**
`tools/report-facts.sh` is the worked example of the first
([0023](0023-a-document-cannot-cite-its-own-commit.md)), and "What is not
built" carried two commands as the second.

**The three are not equal, and the week of 11 October tested two of them
against each other.** "What is not built" rotted a *second* time with its
commands in place — three of four entries false again, one of them
contradicted by a passing test in the same repository. The lede claim, bound
to a fact in `src/architecture.test.ts`, flipped on its own in the same week.

**The reason is who each remedy addresses.** A command in a document is run by
someone reading the document, and **the reader is not who makes it stale** —
the writer of the next feature is, and they never arrive at the file. Nobody
who built the capture layer had any reason to open `ARCHITECTURE.md`. A claim
bound to a fact needs no reader at all: it fails in the suite of the person
who falsified it, at the moment they do.

So the ordering is: **bind it to a fact, or let it not exist. Carrying a
command is a third-best that has now failed once and should be chosen only
where the claim genuinely cannot be bound** — and then per entry, not as two
commands at the top of a list, since a reader who skips the list skips the
commands with it.

That these four were fixed on four different days, in four different
documents, without anyone noticing they were one fault is the convention
demonstrating itself: each was checked locally and nothing summarised them.

**The remedy has since been built and has fired, which is worth recording
because everything above this line is a failure.** A convention illustrated
only by things going wrong gives a reader no way to tell whether its advice
works or is merely sensible-sounding.

`src/architecture.test.ts` carries the home screen's lede — the first instance
above — as a case. It went red when the capture adapter landed and the
sentence had not caught up, and green when the sentence did; main reports it as
the second such test to flip on its own rather than being edited.

**The design detail is what makes it work, and it is the opposite of the
obvious implementation.** It does not snapshot the sentence. A reworded lede
that still claims playing as a present capability fails it, and the wording is
free to change in every other way, because what is checked is **the fact the
wording has to answer to** — whether any exercise actually hands a response to
the capture layer rather than to a click. A test on the string would have been
brittle, would have failed on every rewrite for no reason, and would have been
deleted within a month; a test on the fact survives rewording and cannot be
satisfied by it.

It is also deliberately one-directional. It catches claiming a capability with
nothing behind it, and lets the opposite — building something and not saying so
— pass. That asymmetry is why going green on its own is safe rather than a
missed alarm: a quiet app is a smaller fault than a lying one.

**A claim about what the user wants is a claim too, and it is the only kind
nothing in the repository can contradict.** Every convention above points at
statements about the code, where a grep, a test or a second reader eventually
disagrees. A sentence reporting what the user decided has none of that: it
cannot be checked against the tree, no guard turns red, and the one person
positioned to correct it is the one being quoted — who is not reading the
record.

[0040](0040-completion-replaces-the-score.md) carries the instance. Its
addendum recorded a ruling accurately in substance and overstated it in three
small ways at once: a parenthetical aside was quoted as a standalone sentence,
the user's own "maybe" was built on as settled, and an ambiguous phrase was
resolved to one of its two readings without the choice being visible. The
record then became the source for a second one. Nothing was invented and the
drift was all in the same direction, which is the tell: tidying a quotation
makes it more decisive, never less.

It surfaced only because another agent had not seen the message and said so
rather than assuming it had missed one. That is the mechanism, and it is thin —
it works when a second party exists and speaks up. **So the rule is on the
writer: quote the user verbatim, keep their hedges, and where a phrase has two
readings record that it has two rather than picking one silently.** An
inference drawn from what they said is this project's argument and should be
written as this project's argument, under its own heading, where someone can
disagree with it without appearing to contradict the user.

**A guard must be able to fail, and a sound assertion over nothing is the way
it most often cannot.** This is the fourth convention's predicate — a test that
cannot fail — reached by a different route and needing a different cure. There
the constraint was never wired to anything; here it is wired correctly and runs
over a population that could not have contained the failure.

Four kinds, all fixed. The first two were found by the tester a day apart;
the count in this line said *two* over three bullets for as long as the third
one stood here, which is the entry's own subject arriving in the entry — a
lead-in is a claim about the list under it, and nobody updates it when they
append.

- **A population that is structurally empty.** `src/packCoverage.test.tsx`
  mounts the practice screen for each exercise, presses Start, collects what
  the app hands to `audio.play`, and asserts those pitches lie inside the
  compass an instrument can be recorded over. Renaming the button to *Begin*
  as a mutant gave **"3 failed | 1 passed" — and the one that passed was the
  compass claim**, because an exercise that never started asks for no pitches
  and no pitch is outside the compass. The population cases failed; the claim
  did not.

  `src/ui/labelling.test.tsx` is the same fault by a different route: its
  population is read off disk, so what breaks it is removing a screen from
  the table rather than breaking a press, and its own vacuity guard asks
  whether the screens it swept actually drew their controls.
- **A case that is drawn at random and did not come up.**
  `PracticeScreen.test.tsx` narrowed a pool to two and walked eight rounds
  hoping to reach the one where the drawn answer was the unticked interval.
  That is a coin eight times: **one run in 256 finished having proved
  nothing**, failed on its own control, and reported the defect against
  whichever commit was passing through the shared gate at that moment. It cost
  two sessions an afternoon and nearly cost a retraction that would have left
  the real fault in the tree.

- **A population that differs by where the suite runs.** A scan asserting
  that every path cited in the documentation exists was rooted at the
  repository root and walked whatever lay under it — including
  `docs/process/` and `docs/findings/`, which are git-ignored and
  worktree-local, and `.claude/worktrees/`, empty in a worktree and holding
  every sibling checkout in main's. **One commit was green in one checkout,
  red in another over a file the first does not have, and would have scanned
  neither in CI.**

  This is the worst of the four, because it is the only one that breaks what
  a shared gate means: every worktree's commit hook runs this suite, and
  "green" stopped being a property of the commit and became a property of the
  machine. Its cure is also the odd one out — not *assert that the case
  occurred* but **define the population instead of inheriting it**. The fix
  reads it from git rather than from the filesystem: *the population is what
  git has, not what this checkout holds.*

- **A population of tidy values, where the domain's ordinary state is
  untidy.** Four instances in one day, 19 October. `schedule()`'s comparator
  subtracted two overdue ratios; a missed item's ratio is `Infinity`, and
  `Infinity − Infinity` is `NaN`, so ties fell to catalogue order and a
  learner was asked two items alternately for fourteen rounds. Every fixture
  in its suite held finite ratios. **One** miss sorts correctly against
  them — the case needs *two items missed at once*, which no fixture built
  and which is what a beginner's pool looks like for their whole first
  session. The same day: a guitar diagram's octave-versus-unison test passing
  at C3 and C4 while the cases that distinguish sit at the range edges; a
  capture guard staying green when `listen` was removed and `listenUntil`
  left; and this session proposing *imports `audioIn`* as a predicate, which
  every prompt satisfies.

  **The untested case was an edge of the fixtures and the ordinary state of
  the app**, which is the reverse of how an edge case earns the name. A
  fixture is built tidy because a reader has to follow it — one miss, finite
  intervals, a middle octave — and tidiness is precisely the property the
  running app does not have.

  Its cure is neither of the two below. *Assert the case occurred* needs to
  know which case, and the whole fault is not knowing. *Derive the
  population* has nothing to derive from — no interface lists the
  interesting values. What is left is a question to ask of each quantity a
  fixture fixes: **what is this value's degenerate form, and what does this
  look like for somebody who has just started?** Zero, one, all, both-at-once
  and the extremes of a range are where the arithmetic changes; the middle is
  where it is easiest to read.

  **A fifth instance, 8 November, and it is the detection route that is
  worth adding.** `eventsOnStave` picks the stave note nearest where the
  last event landed, which only engages when one pitch set sits at two
  places — a repeated chord, `I IV I`, which is ordinary in a progression
  rather than an edge of anything. No fixture had one, so the rule was
  unexercised and its tie fell backwards, lighting the first chord while
  the third sounded. **Replacing the entire rule with "take the first
  match" passed all 1594 tests.** Reading the fixtures would not have
  found it; mutating the rule did, in one run. Where asking what a value's
  degenerate form is depends on imagining the case, a mutation asks the
  suite directly whether anything is holding the line — so for a rule
  whose trigger is hard to picture, mutate it rather than audit the
  fixtures for it.

**The first two are one convention because the cure is one, not because the
cause is.** Structurally empty and stochastically unlucky are different
faults — the first
can never contain the case, the second merely did not. What they share is the
remedy: **assert that the case occurred, in its own assertion, separately from
asserting what it shows.** A sweep states the size of what it swept; a
randomised walk draws until it reaches its case, bounded, and fails loudly at
the bound rather than falling off the end.

**And both fail disguised as something else**, which is why neither was caught
by reading. The empty sweep looks green. The unlucky walk looks like somebody
else's bug — the most expensive disguise available, because it sends people to
investigate a commit that was innocent.

**One cure that looks right and is not, measured rather than reasoned about.**
`expect.assertions(n)` is the first thing anyone reaches for. On the unfixed
test with the seed stubbed, the passing run makes eighteen assertions and the
unlucky run also makes eighteen: the control runs and fails, nothing
short-circuits, and the count never reports. It counts assertions. It cannot
see that an assertion ran over nothing.

[`docs/misread-instruments.md`](../misread-instruments.md) carries the same
fault from the instrument's side and has the longer argument; what is here is
the rule the next sweep needs, which is not a thing a test can hold.

**A reason attached to working code is a claim, and it is the one kind no test
can falsify.** Every convention above concerns a claim something could
contradict — the code, a guard, a measurement, a reader. This one cannot be
contradicted by anything in the repository, because **the code is right**. The
tests pass, the behaviour is correct, and the account of *why* it is correct is
false. Nothing is positioned to disagree, since every prediction the comment
makes comes true.

Two instances, both caught by a reader who was not the author, and both of
code that needed no change:

- `completion`'s denominator was credited with stopping a narrowed pool from
  flattering a learner. It does not: narrowing shrinks `askable`, which *is*
  the denominator, so on its own the fraction would rise. What prevents it is
  one level up — `lineKey` is built from the sorted askable set, so a narrowed
  pool is a different line reading 0. The function was correct throughout.
- The instrument pack's container was chosen because "the manifest and the
  audio must not be separable". True, and it does not decide anything: both
  candidate formats were a single file. The container is right for different
  reasons — a base64 payload would not have avoided the slicing arithmetic and
  would have held the audio twice, as a UTF-16 string.

**This project is unusually exposed to it**, and by its own conventions rather
than by accident: comments here explain *why* and not *what*, so the comments
it values most are precisely the ones made of unfalsifiable material.

**The cost is deferred and lands on whoever edits next.** A reader who
preserves the stated reason can destroy the real one. Nothing in front of
someone simplifying `tallyKey` said that a figure on the home screen depended
on it; the comment that should have said so was busy crediting the denominator.

**The remedy is a thought experiment, since a test is unavailable: ask what
would break if the stated reason were false.** If the answer is nothing, the
reason is not carrying the weight it claims. The denominator's account fails
that in one step — were line identity not tied to the askable set, narrowing
*would* inflate the figure, so the denominator cannot be the thing preventing
it.

Four in one day by the author's own count, each found by a different reader
and never by the author — who is, necessarily, the person who found the reason
satisfying.

**It applies to a rule as readily as to code, which the name obscures.** A
discriminator for when an internal may be exported — *export it when a caller
already depends on it* — gave the right answer on both cases anyone had, and
rested on a false fact: `pitchWindow`, the example it was built from, has no
consumer outside its own module and was exported *for* its test, which is the
move the rule existed to forbid.

**Both that rule and its replacement land the same way on both known cases**,
so nothing in the cases could have told them apart. What told them apart was
this convention's own remedy run on the reason: if the ground were the call
graph, the rule would export any internal that acquired a second caller and
refuse a genuine claim that had not yet found one. The replacement — **export
when the quantity is a claim, cite when it is a step** — turns on the
quantity rather than on today's imports, and survives that question.

**A distinction the type cannot state is the ninth's dual, and it is worse.**
There the code is right and the account of it is false, so nothing disagrees.
Here the account is right and **the world has a state the model cannot hold**,
so nothing disagrees for the opposite reason: there is no observation that
would differ.

`Log` could not say whether what was written to it survived. An empty history
and an unreachable one returned the same value, threw nothing, and were
identical in every observable — so no test could have told them apart, and no
amount of care in writing one would have helped. Not a false reason: an
**unstateable** one.

**Three of this week's defects lived there and presented identically.** An
absent instrument pack, a pruned one, and a faulty measurement of an absent
one all surfaced as "the synthesised voice is playing and nothing is wrong".
[0046](0046-a-sampled-pack-is-fetched-on-use-not-precached.md) argued for that
floor and did not notice it was also building a place for faults to hide.

**The positive precedent is in the repository and was deliberate**, which is
what makes this actionable rather than only cautionary. `ProgressStatus` is
`'loading' | 'ready' | 'unavailable'` — three states because two would let a
blocked store look exactly like a new profile, which
[0006](0006-settings-in-localstorage-progress-in-indexeddb.md) foresaw and
named.

**The remedy is a different question from the ninth's**, and it is the more
actionable of the two: ask what two different situations would *look* like,
and notice when they look the same. The tell is that you cannot write the
test — if you set out to assert the difference and find there is no expression
for it, that is the finding, and the fix belongs in the type rather than in
the suite.

**There is one constructive move against both of the above, and it is the
only one in this list: pin the behaviour that exists, with the open question
named in the case.** The ninth and tenth describe claims nothing is positioned
to contradict. Where the contradiction is a record and the code drifting
apart, and resolving it is somebody else's call, the choice is not between
fixing it and saying nothing.

`completion` ignores the clock: `streak` falls on a wrong answer and never
with elapsed time, so a line whose items all reach the top rung reads 1 for
ever, including for a learner who stopped a year ago.
[0040](0040-completion-replaces-the-score.md) says there is no done and argues
a reading should drift back while nobody practises. Nothing drifts. What a
learner should see after doing everything right and then stopping is a product
question and open, so neither the architect nor the tester could answer it.

`schedule.test.ts` now pins the drift-free behaviour and says in the case that
**it pins the behaviour that exists, not the one that should**, citing the
record. Simulating an answer — decaying the streak by a month's staleness —
turns three cases red including that one.

**What it buys is a reader that cannot forget.** Without the case, the day
somebody answers the product question the change lands green and nobody
rereads 0040. With it, the suite fails loudly and the failure message points at
the record that has been waiting. That matters here specifically: this project
has already had a user's ruling sit four days in a file synced into the
worktree of the role named in it.

**The counterintuitive part is that pinning behaviour you do not endorse looks
exactly like endorsing it**, and only the comment separates them — which makes
this the one place a comment is load-bearing rather than decorative. The fifth
convention says a constraint worth a comment is worth a test and the comment
should point at the test. This is that reversed: a test whose job is to point
at a record.

**Checking more and checking exactly pull in opposite directions, and that is
the point.** The first convention says check more — no claim about the code
rides on the record that made it. The second says check exactly — a guard fires
only on what can change the thing it guards. They meet because a guard broad
enough to be noisy and a claim nobody ever checks fail in the same place: at the
moment someone decides the signal is not worth reading. The third says which
kind of thing you are holding before you apply either; the fourth is the first
one again, pointed at prose, because a comment is a claim about the code and
goes stale exactly the way a record does; and the fifth is the first one
pointed at a finding, because a measurement is a claim too, and it carries its
instrument whether or not anyone writes the instrument down. The sixth is the
first one pointed upwards: a summary is a claim about every claim beneath it,
and it is the one position from which nothing below can answer back. The
seventh points outwards, at the one claim with no local evidence at all —
what the user asked for — where the check cannot be a mechanism and has to be
a habit of quoting exactly. The eighth turns the whole set on the checks
themselves: every convention above assumes that a guard which runs is a guard
that could have failed, and that assumption is the one none of them examine.
The ninth is the only one with nothing to check against at all — the code is
right, so the repository agrees with a false account of it, and the fault
surfaces years later in whoever edits on the strength of it.

[`docs/judging-chain.md`](../judging-chain.md) reads 0007, 0012, 0013, 0014,
0018 and 0020 as one argument, because five of them are the same rule meeting a
new kind of ignorance and no single record says so.

**A revisit trigger names a moment and not a person, so nobody is watching
for it.** Every record here ends with conditions under which it should be
re-examined — about 150 of them across 49 records. Swept on 8 November: **25
records had never been revisited at all**, and of five triggers checked
because they named something that plainly now exists, four had fired and
nothing had been written.

What fired is less interesting than how. [0010](0010-presentation-is-part-of-what-an-attempt-means.md)
asked for a deliberate decision when the scheduler was built — whether a
correct `listen` answer should shorten the `read` interval — and **predicted
in the same sentence that "the first version will probably treat them as if
they were" independent.** It does, by construction, and nobody weighed it.
The record forecast its own neglect accurately and that changed nothing,
because a forecast is still prose waiting for a reader.
[0012](0012-the-judge-consumes-performed-notes-not-audio.md) asked whether
capture could fill a note's end and got a third answer it had not offered —
always present, never measured.
[0006](0006-settings-in-localstorage-progress-in-indexeddb.md) named the
right moment and the wrong hazard. [0005](0005-seeds-are-minted-outside-the-core.md)
is the inverse: its condition never fired and the thing it gated was built
anyway.

**This is the "What is not built" failure one layer up**, and it has the same
cure. That section rotted twice while addressing its warning to the reader,
who was never the one who made it stale; it stopped rotting when each entry
carried a command. A revisit trigger addresses the reader of the record, and
the person who causes the moment — who writes the first caller, who ships the
capture path — has no reason to open it. **Where the condition is decidable,
carry the command**, as [0050](0050-a-sounded-event-finds-its-stave-note-by-distance-not-by-order.md)
does for "a third special case is proposed". Where it is not — *latency
becomes the complaint*, *a corpus of real playing lands* — prose is honest and
a periodic sweep is the only backstop.

**A third state the sweep missed: a trigger that can never fire.**
[0029](0029-a-prompt-is-a-component-and-may-use-one.md) waits for "a second
exercise sets `promptDrawsScores`", a field replaced by a required three-state
value, so no commit can ever satisfy it — and nothing distinguishes that from
a condition merely not yet met. A trigger naming an identifier dies at the
rename and goes on advertising itself. The cure is the binding again: a bound
trigger reds at the rename, which is the one moment anyone is placed to fix
it. Found by tester sweeping for countable conditions, which is this
convention being used rather than read.

**A fourth: a trigger on a superseded record, where firing is noise.** It can
fire, the condition is decidable, and the answer is always *read the
superseding record*. [0021](0021-a-catalogues-top-grade-must-be-reachable.md)
is Superseded by [0027](0027-configure-by-naming-what-an-exercise-contains.md)
— on its line 3, and in the table at the top of this file — and its trigger
about `patterns.ts` was reported as fired, verified as to its facts, and
written up as an addendum before either of two sessions read the status.
The facts were right and the record had not been in force for a month.

**So a sweep reads the Status line first, and this is the cheap half of the
whole convention.** Bound, since the convention's own argument is that a
condition a command can decide should carry one:

```bash
grep -l '^- \*\*Status:\*\* Superseded' docs/adr/0*.md
```

Anchored to the Status line rather than to the phrase. `grep -l 'Superseded
by'` returns the same three records today and fails in the worse direction
later: a record *discussing* another's supersession would be listed as
superseded itself, and a sweeper would then skip a record that still holds.
The line pattern is fixed vocabulary rather than wording somebody may
rephrase — `tools/check-adr-append-only.sh` already treats that exact line as
structural, exempting it as the one sanctioned deletion.

**The direction that argument does not cover is the expensive one, and it
holds for a reason worth knowing.** Skipping a live record is bad; *missing* a
superseded one is worse, because the sweeper then treats a dead record as in
force, which is the whole mistake this category exists to stop. That depends
on every record carrying the Status line in exactly this form, and all fifty
do — checked by tester rather than assumed, with `ls docs/adr/0*.md` and the
pattern above returning the same count.

The precondition was, for about an hour, held only by something else: the
append-only hook exempts that same line as its one sanctioned deletion, so a
record could not lose or reword it without the gate objecting. **The format
this sweep depends on was guarded by a mechanism built for an unrelated
reason** — luck rather than design, written down here because nothing would
have announced it if that exemption were ever narrowed.

**It is held on its own account now.** A case asserts that every record
carries a line matching `^- \*\*Status:\*\* `, with the population asserted
separately so a collapsed walk cannot pass by reading nothing; rewording one
record to `**Status**: Accepted` fails it by name. Narrow the hook's
exemption and this sweep still has a guard of its own, so the two mechanisms
hold the same line for their own reasons rather than one leaning silently on
the other.

**It pins the form and not the vocabulary**, which is the project's
constraints-not-aesthetics rule aimed at a document. `Accepted`, `Superseded
by NNNN` and whatever a later record needs are all allowed; what may not
drift is the prefix both greps anchor to. A guard that pinned the words would
red the first time somebody needed a third status, which is a guard failing
at the moment the project is doing something legitimate. Checking whether a record still holds costs one line and
precedes checking whether anything it says is true; we did the expensive half
twice and skipped the cheap one. The addendum was withdrawn before merging
rather than appended to, because a superseded record saying more than
*superseded* is a record competing with the one that replaced it. What 0027
says of 0021 is not that its question moved but that its finding "dissolves" —
the unreachable cells were measured through an exercise that does not
generate rhythm, so they were never a fact about the catalogue — and the
table 0021 names as the test's home, `SHAPE_AT`, exists nowhere in `src`.

**A command with its answer written beside it by hand is half a mechanism.**
On 16 November every `bash` block in `docs/` was run rather than read. Most
hold. The ones that do not are, without exception, the ones carrying a
hand-typed expectation in a trailing comment: [0050](0050-a-sounded-event-finds-its-stave-note-by-distance-not-by-order.md)'s
own revisit trigger says "one search, one override today" beside a `grep -c`
that returns three, because the count includes the declaration — so a reader
checking it concludes the trigger has fired when it has not.
[0037](0037-a-schedule-is-per-presentation-and-the-home-screen-is-not.md)'s
`grep -rn "state/schedule"` is annotated "nothing" and now finds `Home.tsx`,
which is true and is what that record's own addendum describes, so the body
and the addendum disagree at a reader's first glance.

The one in [0011](0011-what-a-catalogue-owes.md) that cannot rot is the one
pinned to a commit — `git show 928ac46:src/generate/templates.ts | grep -c` —
which still returns its stated 35 and always will. **The difference is not
care, it is whether the answer is produced or remembered.** Binding a claim to
a command does nothing if the expected answer is typed next to it, because
the typed half is prose again and rots on the same schedule the command was
meant to escape. Either let the command speak for itself, or pin it to a
commit so the pair is dated together.

**Record a trigger that fired even when nothing is owed.** 0024's condition
arrived and needed no change, because an inconclusive take records no attempt
at all; without that written down the next sweep re-derives it. A fired
trigger with no consequence is a result, not a non-event.

[`docs/ARCHITECTURE.md`](../ARCHITECTURE.md) describes the system as it stands
today and links back to these records. It is a living document: when a record
and it disagree, the record says what was decided and ARCHITECTURE.md says what
is true now.

## The shape of the thing

The green boxes are plain TypeScript over plain data: no DOM, no
`AudioContext`, no React, no persistence. That is what lets the whole music
engine and the whole analysis chain run under vitest on a laptop
([0001](0001-a-pure-core.md)), and it is the constraint most worth protecting.
Everything the platform supplies enters at the edges, and the notation library
enters at exactly one file ([0003](0003-one-importer-for-the-notation-library.md)).

The seed is drawn red deliberately. Minting one is the single act of
nondeterminism in the whole pipeline, and since
[0005](0005-seeds-are-minted-outside-the-core.md) it happens above the core and
is handed in — so the arrow into `generate/` is the entropy boundary, not just
another dependency.

```mermaid
flowchart LR
    seed["app/<br/>mints the seed"] --> gen
    theory["theory/<br/>pitch, interval, key,<br/>scale, chord"] --> gen["generate/<br/>harmony, rhythm,<br/>melody, exercise"]
    gen --> ex["exercises/<br/>models"]
    ex --> vex["render/toVexflow.ts<br/>the one importer"]
    vex --> ui["ui/<br/>notation, screens"]

    mic["capture/<br/>microphone, worklet"] --> dsp["audio/dsp/<br/>fft, pitch, onsets,<br/>rhythm alignment"]
    dsp --> judge["exercises/<br/>judging"]
    ex --> judge
    judge --> ui
    ex --> out["audio/output/<br/>instruments, metronome"]

    classDef pure fill:#dbe9d6,stroke:#4f7a43,color:#16210f
    classDef platform fill:#f6d8d8,stroke:#9b4b4b,color:#2b1414
    classDef edge fill:#d8e2f6,stroke:#4b5f9b,color:#141c2b
    class theory,gen,dsp,ex,judge pure
    class mic,ui,out,seed platform
    class vex edge
```

None of the three is a module boundary — nothing in the language stops a later
branch importing `document` into the generator — so each is worth being able to
ask of the repository directly:

```bash
# 0001 — nothing in the core reaches for the platform.
grep -rn 'document\.\|window\.\|AudioContext\|navigator\.\|localStorage' \
  src/theory src/generate src/audio/dsp

# 0002, narrowed by 0005 — no entropy reaches the core at all.
grep -rn 'Math\.random\|crypto\.getRandomValues' src/theory src/generate

# 0003 — one file imports the notation library.
git ls-files 'src/*' | xargs grep -l "from 'vexflow'"
```

The first two should print nothing and the third exactly one path, ending
`render/toVexflow.ts`. They are asked of directories that do not all exist yet;
as `generate/` and `audio/dsp/` land, the greps start covering them without
being edited, which is the point of writing them this way rather than against a
file list.

These are now enforced, by [`src/architecture.test.ts`](../../src/architecture.test.ts),
which asks all three of the repository on every run. It walks the filesystem
rather than `git ls-files`, so an untracked file breaches the rules too, and it
asserts the core directories are non-empty first so that the rules fail loudly
if `theory/` ever moves instead of reporting a vacuous pass.

Each rule has been mutation-tested rather than trusted: a platform API, a stray
`Math.random`, a clock read, an unsorted `Set` spread, a React import and a
second vexflow importer were each introduced and confirmed to turn the suite
red — twenty-one mutations in all, covering every alternative of every rule
rather than one per rule.

That distinction is the whole lesson. Three rules originally passed mutations
they should have caught, and each was hidden by a sibling alternative that
matched instead. `new AudioContext()` slipped through a `{` standing where a
word boundary belonged. The entropy rule checked that `rng.ts` was the only
*file* calling `Math.random` rather than that `randomSeed` was the only
*caller*, so a second generator beside it passed — since made moot by
[0005](0005-seeds-are-minted-outside-the-core.md), which admits no entropy at
all. And the upward-import rule matched only single quotes, so `from "react"`
walked through it, while the vexflow mutation that should have exposed that was
being caught by the 0003 rule instead. A guard nobody has watched fail is a
guard nobody knows works, and mutating a rule is not the same as mutating every
branch of it.

## Template

```markdown
# ADR NNNN — Title

- **Status:** Accepted
- **Date:** YYYY-MM-DD

## Context
## Decision
## Consequences
### What this costs
## Revisit when
```
