import type { ReactNode } from 'react';
import { useEffect, useMemo, useState } from 'react';
import { Score } from '../notation/Score';
import { eventsOf, eventsOnStave, usePlayAlong } from '../notation/follow';
import { midiOf } from '../../theory/pitch';
import { SettingsPanel } from '../components/SettingsPanel';
import { Field, OneOf } from '../controls';
import { ExerciseBoundary } from '../components/ExerciseBoundary';
import { ReferenceOverlay } from '../components/ReferenceOverlay';
import { referenceFor, type ReferenceTarget } from '../reference';
import { EXERCISE_FAMILIES, findFamily, memberOr } from '../../exercises/registry';
import { itemLabel } from '../../exercises/itemLabel';
import { newAttemptId, newSeed } from '../../exercises/seed';
import type {
  AnyExerciseDefinition, AudioIn, AudioOut, CaptureStyle, ExerciseBase, ItemId, Result,
} from '../../exercises/types';
import { appSynth } from '../sound';
import { appMicrophone } from '../microphone';
import { settingsStore, useSettings } from '../../state/settingsStore';
import { lineOfRound } from '../../state/line';
import {
  progressStore, tallyItems, tallyKey, useProgress,
  type ItemTally, type TallyKey,
} from '../../state/progressStore';
import { attemptFrom } from '../../state/attempt';
import { nextWish } from '../../state/wish';

/**
 * One screen for every exercise type.
 *
 * It knows the registry, the `ExerciseDefinition` contract and the two
 * stores, and nothing about intervals — so the sixth exercise type does not
 * touch this file. What it owns is the loop: mint a seed, generate, show the
 * prompt, grade what comes back, record the attempt, show the answer.
 */

/**
 * The app's one synth, not a second of its own.
 *
 * Building one here gave the exercise path an audio graph that `stopSound`
 * could not reach, so an interval played on over the home screen after the
 * user pressed back.
 */
const defaultSynth = appSynth;

/**
 * The app's microphone, defaulted in the same way and for the same reason.
 *
 * A test renders this screen under jsdom, which has no `getUserMedia`, so
 * the real one has to be replaceable from outside — and the exercise layer
 * must not reach for it directly, which is what `AudioIn` being declared in
 * `exercises/types.ts` is for. `ui/microphone.ts` is the only file that
 * knows a microphone is involved at all.
 */
const defaultMicrophone = appMicrophone;

interface Round {
  /** Also the attempt's id, so a recorded attempt is the round it came from. */
  id: string;
  exercise: ExerciseBase;
  /**
   * Frozen at generation.
   *
   * Changing the settings mid-exercise must not change the exercise or the
   * answers on offer — narrowing the interval list could otherwise take the
   * correct answer off the screen — and it is also what the attempt records,
   * so it has to be what was actually used.
   */
  settings: unknown;
  /**
   * Everything those settings could have asked, frozen with them.
   *
   * Computed here rather than at answering time so there is no live
   * `settings` in scope to reach for by mistake. ADR 0039 keys a
   * progression line on this set, and taking it from the panel after the
   * learner has changed something would file the attempt under a line
   * they were never practising — which is the stale-settings defect
   * again, in the one place it would corrupt stored history rather than
   * a drawing.
   */
  askable: readonly ItemId[];
  /**
   * The item the schedule asked this question to aim at, if any.
   *
   * Recorded with the attempt for two reasons: the question is a function of
   * the seed, the settings *and* this, so a seed reported without it does not
   * rebuild the same question; and a wish the exercise could not meet is the
   * evidence ADR 0037 asks to be kept.
   */
  wished?: ItemId;
  startedAt: number;
  result: Result | null;
}

/**
 * The chrome, which outlives any one exercise type.
 *
 * The heading and the type selector live here and the round lives in
 * {@link ExerciseRound} below, keyed by type, so changing type *remounts*
 * rather than reassigns. That split is the fix for a defect that shipped
 * twice over: the round and the session tally both used to survive a change
 * of type, so the incoming exercise's code ran against the outgoing
 * exercise's question — four of the six ordered pairs threw, from four
 * different files — and the tally silently blended two exercises' answers
 * into one "7 of 9 this session".
 *
 * Discarding by remount rather than by a reset path is deliberate (ADR 0015).
 * A reset path is a list of fields that has to be kept in step with the state
 * it clears, and the evidence here is that such a list is not kept in step:
 * the crash and the tally were the same defect, and only the loud half was
 * noticed. A key cannot fall behind, so the type that adds state next gets
 * this for free — which is what the registry's "one import and one array
 * entry" promise needs in order to be true of the screen as well.
 */
// The back control lives in this screen's own sidebar rather than above it.
// Every other route keeps the router's, which is still the only one on the
// page — the shell moved it, it did not add a second.
export function PracticeScreen({
  exerciseId, onSwitch, onBack, audio = defaultSynth, audioIn = defaultMicrophone,
}: {
  /**
   * Which exercise to run. The route decides, so the menu card and the URL
   * both mean something; the stored `lastExercise` is only the fallback for
   * arriving here without one.
   */
  exerciseId?: string;
  /** Change which exercise is running. The router owns that, not this screen. */
  onSwitch?: (exerciseId: string) => void;
  /** Leave for the home screen. The router owns that too. */
  onBack?: () => void;
  audio?: AudioOut;
  audioIn?: AudioIn;
}) {
  const lastExercise = useSettings((s) => s.doc.lastExercise);
  // Subscribed rather than read once: a learner who changes how answers
  // are taken while a round is open should have the next one taken that
  // way, not the next session.
  const capture = useSettings((s) => s.doc.appearance.capture);
  /**
   * The family the route names, and the member within it.
   *
   * The route may name either — a family id is what the menu links to now,
   * and a member id is what older links and bookmarks carry — so both
   * resolve. Within the family the stored preference decides, which is what
   * makes "the way I practise this" stick without making it a separate
   * route.
   */
  const family = useMemo(
    () => findFamily(exerciseId ?? '') ?? findFamily(lastExercise ?? '') ?? EXERCISE_FAMILIES[0],
    [exerciseId, lastExercise],
  );
  const definition = useMemo(
    () => memberOr(family, exerciseId && family.members.some((m) => m.id === exerciseId)
      ? exerciseId
      : lastExercise),
    [family, exerciseId, lastExercise],
  );

  /*
    Coerced here rather than in `ExerciseRound`, because the panel that
    writes these and the round that reads them are now in different
    columns and both need the same value. Coerced rather than trusted:
    what comes back from storage was written by whichever release the
    user last ran.
  */
  const stored = useSettings((s) => s.doc.exercises[definition.id]);
  const settings = useMemo(() => definition.settings.coerce(stored), [definition, stored]);

  const status = useProgress((s) => s.status);
  const unreadable = useProgress((s) => s.unreadable);
  const fromNewerRelease = useProgress((s) => s.fromNewerRelease);
  const attempts = useProgress((s) => s.attempts);
  const tally = useMemo(() => tallyItems(attempts), [attempts]);

  useEffect(() => { void progressStore.getState().load(); }, []);

  return (
    /*
      No `main` of its own. This rendered one while `App` was already
      rendering one around it, which is two `main` elements on every
      practice page — invalid, and the reason the shell below could not
      own the viewport until it was noticed.
    */
    <div className="practice-layout">
      {/*
        Leaving the page, first in the document because it is first on the
        screen.

        It lived inside the settings sidebar, which was fine while the
        sidebar came first — and stopped being fine the moment the sidebar
        moved after the main column so that one column opens on the
        exercise. On a phone the way back out of the screen ended up below
        the whole question. Reported from a phone.

        Hoisted rather than ordered: it is navigation, it belongs at the
        top for a reader of the document as much as for a reader of the
        page, and the two-column layout puts it back in the sidebar's
        corner by naming its track.
      */}
      <button className="back" onClick={onBack}>&larr; Everything</button>

      <div className="practice-main">
      <header>
        {/* No "practice" tag. You are on the practice screen; saying so
            is the heading telling you where you already are. */}
        <h1>{family.name}</h1>
        <p className="lede">{definition.description}</p>
      </header>

      <div className="practice-body">
      {/*
        Keyed by type, which is the whole fix: a change of type builds a new
        component rather than handing this one a question it did not generate.
        Nothing below has to remember to reset, now or when it grows.
      */}
      <ExerciseRound
        key={definition.id}
        definition={definition}
        audio={audio}
        audioIn={audioIn}
        capture={capture}
        tally={tally}
        settings={settings}
      />

      {status === 'unavailable' && (
        <p className="warning">
          Progress is not being saved — this device would not let the app open its
          database. Practice still works; the history will not outlast the tab.
        </p>
      )}
      {unreadable > 0 && (
        <p className="warning">
          {unreadable} stored {unreadable === 1 ? 'attempt' : 'attempts'} could not be
          read back and {unreadable === 1 ? 'is' : 'are'} being ignored.
        </p>
      )}
      {/*
        Said separately from the one above, and deliberately not as a warning
        about the data: these rows are intact. This build is older than they
        are, which happens between two tabs on different deploys or after a
        downgrade. Telling the user it "could not be read" invites them to
        clear the history, which is the only thing here that would really lose
        it.
      */}
      {fromNewerRelease > 0 && (
        <p className="note">
          {fromNewerRelease} stored {fromNewerRelease === 1 ? 'attempt was' : 'attempts were'} written
          by a newer version of the app, so {fromNewerRelease === 1 ? 'it is' : 'they are'} not shown
          here. Nothing has been lost — {fromNewerRelease === 1 ? 'it' : 'they'} will read again once
          this device is up to date. Clearing the history would delete
          {fromNewerRelease === 1 ? ' it' : ' them'}.
        </p>
      )}
      </div>
      </div>
      {/*
        **The question comes before the settings in the document, not only
        on the page.** This sidebar used to be first in source order, which
        is invisible while there are two columns and wrong the moment
        there is one: at portrait widths the entire settings panel sat
        above the exercise's own title, so the screen opened on its
        controls rather than on what it is for. Reported from a
        phone-shaped window.

        Moved rather than reordered with `order`, which would have shifted
        the picture and left a keyboard or screen-reader user meeting the
        settings first — the same fault with nobody left to notice it.
        Source order is the reading order; the two columns are placed by
        `grid-column` instead, which is also why neither needs to come
        first to sit on the left.
      */}
      {/*
        The sidebar: where you are, and what you are being asked. The
        panel is rendered here rather than inside `ExerciseRound` so the
        column can be the height of the window — inside, it began below
        the heading and the grid could only be as tall as what was left.
        Both read the same store, so hoisting it drills no props.
      */}
      <aside className="practice-settings">
        {/*
          Which way to practise this family, in the sidebar with every
          other thing you set about the exercise — and as bubbles, like
          them. It was a dropdown under the heading, which made it look
          like part of the title rather than a setting, and made it the
          one control on the screen you had to open to see your options.

          Hidden for a family of one: a control with a single option is a
          label pretending to be a choice.
        */}
        {family.members.length > 1 && (
          <Field label="Exercise" group>
            <OneOf
              options={family.members.map((type) => ({ id: type.id, label: type.name }))}
              chosen={definition.id}
              onChange={(id) => {
                // Both: the route decides which exercise runs, and the
                // stored preference is what a later visit with no route
                // falls back to. Setting only the preference left the
                // control snapping back to the routed id.
                settingsStore.getState().setLastExercise(id);
                onSwitch?.(id);
              }}
            />
          </Field>
        )}

        <SettingsPanel
          fields={definition.settings.fields}
          settings={settings}
          onChange={(next) => settingsStore.getState().setExerciseSettings(definition.id, next)}
        />
      </aside>
    </div>
  );
}

/**
 * One exercise type's round, and everything scoped to it.
 *
 * Separate from the chrome above so that it can be keyed by type. Everything
 * here — the round, the session tally, and whatever a later exercise type
 * needs — is discarded wholesale when the type changes, because this
 * component stops existing rather than being told to tidy up.
 */
function ExerciseRound({ definition, audio, audioIn, capture, tally, settings }: {
  definition: AnyExerciseDefinition;
  audio: AudioOut;
  audioIn: AudioIn;
  capture: CaptureStyle;
  tally: Map<TallyKey, ItemTally>;
  /** Coerced once by the screen, which also renders the panel that sets it. */
  settings: unknown;
}) {

  const [round, setRound] = useState<Round | null>(null);
  // Per type, because that is what the number means. It used to be one
  // counter for the screen, so answering three intervals and switching to
  // keys kept counting into the same "of" — two exercises blended under one
  // name, with nothing on screen to say so.
  const [session, setSession] = useState({ asked: 0, right: 0 });
  // Here rather than in the app, beside the round it must not discard.
  const [lookingUp, setLookingUp] = useState<ReferenceTarget | null>(null);

  function start() {
    // Minting the seed is an application event and belongs here rather than
    // in the core (ADR 0005). It is recorded with the attempt, so an
    // exercise a user complains about can be reconstructed exactly.
    const seed = newSeed();
    const fresh = definition.settings.coerce(
      settingsStore.getState().doc.exercises[definition.id],
    );
    const askable = definition.items(fresh);
    /*
      Aimed at what is due, once there is a history to say what that is.

      Only when the log has loaded: while it is loading, or cannot be read,
      every item looks unseen, and steering on that would walk a returning
      learner through the catalogue from the top as if they had never
      practised — the home screen's "cannot say I do not know" problem
      arriving as behaviour instead of as a number.
    */
    const now = Date.now();
    const wished = progressStore.getState().status === 'ready'
      ? nextWish(
        { exercise: definition.id, askable, presentation: fresh.presentation },
        tally, now, round?.wished ?? round?.exercise.items[0],
      )
      : undefined;
    setRound({
      id: newAttemptId(),
      exercise: definition.generate({ seed, settings: fresh, prefer: wished }),
      settings: fresh,
      askable,
      ...(wished === undefined ? {} : { wished }),
      startedAt: now,
      result: null,
    });
  }

  /*
    A change of mode redraws an unanswered question in the new mode.

    Every other setting applies from the next question (ADR 0031: a control
    is true of the next question), and that leaves the one on screen
    untouched without anything on screen contradicting the panel. The mode
    is different in kind: it is *how* the question is asked, so a reading
    question left up after the panel says Listening keeps its stave on show
    — the exact thing a listening question exists to withhold. Found by the
    user role and pinned as a known failure until now.

    Only while unanswered. Nothing is recorded for the question replaced,
    because nothing was asked of it; an answered one stays until Next, since
    discarding the answer a learner is reading would be a worse surprise
    than a stave in the wrong mode for one more question.
  */
  const presentation = (settings as { presentation?: string } | null)?.presentation;
  useEffect(() => {
    if (round && !round.result && presentation !== undefined
      && round.exercise.presentation !== presentation) {
      start();
    }
    // `round` and `start` are read, not watched: this answers a change of
    // mode, and must not fire again because the round it drew is new.
    // oxlint-disable-next-line exhaustive-deps
  }, [presentation]);

  function respond(response: unknown) {
    // Guarded rather than only disabled in the prompt: a second response is
    // a second attempt at an exercise the user has already seen the answer
    // to, and recording it would tell the schedule something untrue.
    if (!round || round.result) return;
    const result = definition.grade(round.exercise, response);
    setRound({ ...round, result });
    setSession((s) => ({ asked: s.asked + 1, right: s.right + (result.correct ? 1 : 0) }));

    const attempt = attemptFrom(round, definition.id, result, Date.now(), round.askable);
    void progressStore.getState().record(attempt);
  }

  /*
    Before a question exists there is one thing to do, so it is the only
    thing on the screen and it looks like it. Afterwards the same control
    is a way past a question rather than the point of the screen, so it
    goes into the prompt's own row of actions, at the end and quieter —
    asked for in those terms.
  */
  const moveOn = (
    <button
      type="button"
      className={round === null ? 'begin' : 'move-on'}
      onClick={start}
    >
      {round === null ? 'Start' : round.result ? 'Next' : 'Skip'}
    </button>
  );

  return (
    <>
      <div className="actions">
        {/*
          Always on the page, blank until there is a tally to put in it.

          It used to appear with the first answer, and appearing is a
          layout change: it pushed everything below it down 27px, which
          is most of what remained of the question jumping when you
          answered. The line above this one holds the question still
          against anything *below* it; nothing could hold it against a
          sibling that was not there a moment ago.

          Measured at 27px on every exercise and at both widths, which
          is what identified it — a shift that did not vary with the
          answer's height was never the answer's doing.
        */}
        <span className="secondary" aria-hidden={session.asked === 0 || undefined}>
          {session.asked > 0
            ? `${session.right} of ${session.asked} this session`
            : '\u00a0'}
        </span>
      </div>

      {/*
        Everything except the button that asks for a question.

        The button stays where it is between states and the question
        centres in the room below it. Centring the whole body instead
        moved the button as content appeared under it — "Start" and
        "Skip" are the same control one press apart and
        they landed in different places, which the user noticed before
        any of us did.
      */}
      <div className="round-body">

      {round === null
        /*
          The button, where the sentence about it used to be.

          It read "Nothing yet — press Start for your first question." while
          Start sat in the row above, which spends a line of prose pointing
          at a control already on screen. The control in that place says the
          same thing and is the thing, so the sentence is gone rather than
          moved — asked for in those terms.
        */
        ? <div className="opening">{moveOn}</div>
        : (
          /*
            Keyed by round as well as wrapped: a boundary that kept its error
            would leave the exercise broken for good, where a fresh seed
            deserves a fresh attempt. "Next" sits outside it, so a user whose
            question failed to draw can always ask for another one.
          */
          <ExerciseBoundary key={round.id} seed={round.exercise.seed} wished={round.wished}>
            <RoundView
              definition={definition}
              round={round}
              settings={settings}
              onRespond={respond}
              audio={audio}
              audioIn={audioIn}
              capture={capture}
              moveOn={moveOn}
            />
          </ExerciseBoundary>
        )}

      {round?.result && (
        <section className="readout">
          <h2>How this has gone</h2>
          <ol className="items">
            {/*
              **The outcomes, not `exercise.items`.** ADR 0024, decided on
              4 October and built now — the gap is itself the point, since
              the comment that used to sit here already said "the readout
              is a list of what was practised" while the code listed what
              was *shown*.

              The difference is a row that can never fill. An item in
              `items` and not in `outcomes` is contained-and-not-tested,
              which ADR 0007 keeps two lists to express: degree
              identification shows `key:Ab_major` and grades only the
              degree, so a learner read "Ab major — not recorded yet"
              after every attempt and reasonably concluded they were
              failing to practise something. Nothing they could do would
              clear it.

              `items` is for the scheduler and `outcomes` is for the
              learner. The scheduler wants to know what was exercised; the
              reader wants to know what was judged.

              Distinct, still, for the reason the old comment gave: a
              progression names the same chord twice as often as not —
              ii–V–V–I grades `progression:major:V` in two of its four
              slots — and the same card printed twice says nothing the
              first one did not, under a React key that is no longer
              unique.
            */}
            {[...new Set(round.result.outcomes.map((o) => o.item))].map((item) => {
              /*
                Counted per line (ADR 0039), so the figure is for the pool
                the learner was actually practising — not for this item
                across every pool they have ever had it in. The line comes
                off the round rather than the panel for the same reason
                the attempt's does: the settings may have moved since.
              */
              const counts = tally.get(tallyKey(lineOfRound(definition.id, round), item));
              const target = referenceFor(item, round.exercise.keyId);
              const label = itemLabel(item);
              return (
                <li key={item}>
                  <span className="primary">{label}</span>
                  <span className="secondary">
                    {counts ? `${counts.correct} of ${counts.seen} right` : 'not recorded yet'}
                  </span>
                  {/*
                    On the item and not on the verdict, because a round can
                    grade several and each opens a different page. Named for
                    a screen reader with what it looks up, since five rows of
                    "Look it up" say nothing out of context.
                  */}
                  {target && (
                    <button
                      type="button"
                      className="look-up"
                      onClick={() => setLookingUp(target)}
                      aria-label={`Look it up: ${label}`}
                    >
                      Look it up
                    </button>
                  )}
                </li>
              );
            })}
          </ol>
          {/*
            No seed here. It was printed on every answered round for a
            reader who has no use for it — generation is reproducible
            from `(seed, settings)`, which matters when something has
            gone wrong and never otherwise. `ExerciseBoundary` still
            names it when a round fails to draw, which is the one moment
            it is worth a line, so nothing that made it worth showing has
            been lost.
          */}
        </section>
      )}
      </div>
      {lookingUp && (
        <ReferenceOverlay target={lookingUp} onClose={() => setLookingUp(null)} />
      )}
    </>
  );
}

/**
 * The parts of a round that run an exercise type's own code.
 *
 * Separate from {@link ExerciseRound} so that all of it sits *inside* the
 * boundary. `questionScore` and `answerScore` call into the definition during
 * render, and two of the four transition crashes came from there rather than
 * from a prompt — so computing them in the parent would put the most
 * likely throw above the thing meant to catch it.
 */
function RoundView({
  definition, round, settings, onRespond, audio, audioIn, capture, moveOn,
}: {
  definition: AnyExerciseDefinition;
  round: Round;
  settings: unknown;
  onRespond: (response: unknown) => void;
  audio: AudioOut;
  audioIn: AudioIn;
  capture: CaptureStyle;
  moveOn: ReactNode;
}) {
  /**
   * The question on the staff, for an exercise being read rather than heard.
   *
   * Shown before the answer and replaced by it afterwards, so a reading
   * exercise has exactly one stave on screen at a time rather than the
   * question and its answer stacked.
   */
  const questionScore = useMemo(
    () => (!round.result && definition.questionScore
      ? definition.questionScore(round.exercise)
      : null),
    [round, definition],
  );

  const answerScore = useMemo(
    () => (round.result && definition.answerScore
      ? definition.answerScore(round.exercise)
      : null),
    [round, definition],
  );

  /*
    The answer's stave follows what the prompt plays, once there is one.

    The prompt plays through `audio` and knows nothing of the stave; the
    stave is the screen's. So the screen hands the prompt a wrapper that
    plays as before and, when the passage it was given is on the answer's
    stave note for note, lights each note as it sounds. A passage that is
    not — a wrong answer's replay, a cadence the stave does not show — is
    played and not followed, which is `eventsOnStave` declining rather than
    guessing.
  */
  const follow = usePlayAlong(() => audio.playhead?.() ?? null);
  const { along, stop } = follow;
  const following = useMemo<AudioOut>(() => ({
    play(voices) {
      audio.play(voices);
      const { starts, midis } = eventsOf(voices);
      const onStave = answerScore
        && eventsOnStave(midis, answerScore.notes.map((n) => n.pitches.map(midiOf)));
      if (onStave) along(starts, onStave);
      else stop();
    },
    stopAll: () => { audio.stopAll(); stop(); },
    ...(audio.spectrum ? { spectrum: (into) => audio.spectrum!(into) } : {}),
    ...(audio.playhead ? { playhead: () => audio.playhead!() } : {}),
  }), [audio, answerScore, along, stop]);
  const answerStave = answerScore && (
    <Score
      spec={answerScore}
      lit={follow.lit}
      cursorX={follow.cursorX}
      onLayout={follow.onLayout}
    />
  );

  const Prompt = definition.Prompt;

  return (
    <>
      {/*
        The staff above the prompt, where a listening question puts its
        sound box — so the two modes of one exercise agree about where the
        question is and where the answers are. Reported as the opposite:
        "the listening box is above the answers, the reading one is below".

        Before the prompt rather than inside it, because the prompt is the
        exercise's own and the stave is the screen's. The exercises that do
        want it inline say `staves: 'prompt'` and get it as a prop; for
        the rest this is the slot.
      */}
      {definition.staves !== 'prompt' && questionScore && <Score spec={questionScore} />}
      {/*
        The answer's stave, unless the prompt is placing it.

        A listening question's answer belongs inside the sound box, in
        place of the wave — asked for in those terms, after answering grew
        a second panel above a box that was still showing a wave with
        nothing left to draw. The prompt is the only thing that can put it
        there, so a definition that says so gets it as a prop instead and
        this slot stays empty.
      */}
      {definition.staves === 'screen' && answerStave}
      <Prompt
        // A fresh exercise is a fresh component: remounting is what clears
        // the prompt's own state without a reset path that has to be kept in
        // step with it.
        key={round.id}
        exercise={round.exercise}
        settings={settings}
        result={round.result}
        onRespond={onRespond}
        audio={following}
        audioIn={audioIn}
        capture={capture}
        moveOn={moveOn}
        answerStaff={definition.staves === 'answer-in-prompt' && answerStave
          ? answerStave
          : undefined}
        scores={definition.staves === 'prompt' ? { questionScore, answerScore } : undefined}
      />
    </>
  );
}
