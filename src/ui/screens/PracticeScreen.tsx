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
  AnyExerciseDefinition, AudioIn, AudioOut, BaseSettings, CaptureStyle, ExerciseBase, ItemId, Result,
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
 * One screen for every exercise type. It owns the loop: mint a seed,
 * generate, show the prompt, grade, record the attempt, show the answer.
 */

// The app's one synth, so `stopSound` can reach everything this plays.
const defaultSynth = appSynth;

// The app's microphone, replaceable from outside because jsdom has no
// `getUserMedia`.
const defaultMicrophone = appMicrophone;

interface Round {
  /** Also the attempt's id, so a recorded attempt is the round it came from. */
  id: string;
  exercise: ExerciseBase;
  /**
   * Frozen at generation, so changing settings mid-exercise cannot change the
   * question, and the attempt records what was actually used.
   */
  settings: unknown;
  /**
   * Everything those settings could have asked, frozen with them, so the
   * attempt is filed under the line actually practised (ADR 0039).
   */
  askable: readonly ItemId[];
  /**
   * The item the schedule asked this question to aim at, if any. Recorded
   * because the question depends on it as well as the seed (ADR 0037).
   */
  wished?: ItemId;
  startedAt: number;
  result: Result | null;
}

/**
 * The chrome, which outlives any one exercise type.
 *
 * The round lives in {@link ExerciseRound}, keyed by type, so changing type
 * remounts rather than resets it (ADR 0015).
 */
export function PracticeScreen({
  exerciseId, onSwitch, onBack, audio = defaultSynth, audioIn = defaultMicrophone,
}: {
  /**
   * Which exercise to run, from the route; the stored `lastExercise` is only
   * the fallback.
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
  // Subscribed so a change applies to the next round.
  const capture = useSettings((s) => s.doc.appearance.capture);
  /**
   * The family the route names, and the member within it. The route may name
   * either (older links carry member ids); within a family the stored
   * preference decides.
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

  // Coerced here because both the panel and the round need it; stored values
  // may come from an older release.
  const stored = useSettings((s) => s.doc.exercises[definition.id]);
  const settings = useMemo(() => definition.settings.coerce(stored), [definition, stored]);

  const status = useProgress((s) => s.status);
  const unreadable = useProgress((s) => s.unreadable);
  const fromNewerRelease = useProgress((s) => s.fromNewerRelease);
  const attempts = useProgress((s) => s.attempts);
  const tally = useMemo(() => tallyItems(attempts), [attempts]);

  useEffect(() => { void progressStore.getState().load(); }, []);

  return (
    <div className="practice-layout">
      {/* First in the document so it is first on a narrow screen too. */}
      <button className="back" onClick={onBack}>&larr; Everything</button>

      <div className="practice-main">
      <header>
        <h1>{family.name}</h1>
        <p className="lede">{definition.description}</p>
      </header>

      <div className="practice-body">
      {/* Keyed by type, so a change of type builds a new round (ADR 0015). */}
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
      {/* Not a warning: these rows are intact, just newer than this build.
          Calling them unreadable would invite clearing the history. */}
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
      {/* After the question in source order, so a single column and assistive
          tech meet the exercise first; `grid-column` places it on the left. */}
      <aside className="practice-settings">
        {/* Hidden for a family of one. */}
        {family.members.length > 1 && (
          <Field label="Exercise" group>
            <OneOf
              options={family.members.map((type) => ({ id: type.id, label: type.name }))}
              chosen={definition.id}
              onChange={(id) => {
                // Both: the route decides what runs, and the preference is the
                // fallback when there is no route.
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
 * One exercise type's round and everything scoped to it, keyed by type so it
 * is discarded wholesale when the type changes.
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
  // Per type, so two exercises never blend into one tally.
  const [session, setSession] = useState({ asked: 0, right: 0 });
  // Here rather than in the app, beside the round it must not discard.
  const [lookingUp, setLookingUp] = useState<ReferenceTarget | null>(null);

  function start() {
    // Minting the seed is an application event (ADR 0005); it is recorded so
    // an exercise can be reconstructed.
    const seed = newSeed();
    const fresh = definition.settings.coerce(
      settingsStore.getState().doc.exercises[definition.id],
    );
    const askable = definition.items(fresh);
    // Aimed at what is due only once the log has loaded; before that every
    // item looks unseen.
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
    A change of mode redraws an unanswered question in the new mode. Other
    settings apply from the next question (ADR 0031), but a reading question
    left up under Listening would show the stave a listening question withholds.
    Answered questions stay until Next.
  */
  const presentation = (settings as BaseSettings | null)?.presentation;
  useEffect(() => {
    if (round && !round.result && presentation !== undefined
      && round.exercise.presentation !== presentation) {
      // An effect because drawing a question mints a seed, which a render may not.
      // oxlint-disable-next-line react/set-state-in-effect
      start();
    }
    // Fires on a change of mode only, not on the new round it draws.
    // oxlint-disable-next-line exhaustive-deps
  }, [presentation]);

  function respond(response: unknown) {
    // Guarded here too: a second response would record a second attempt.
    if (!round || round.result) return;
    const result = definition.grade(round.exercise, response);
    setRound({ ...round, result });
    setSession((s) => ({ asked: s.asked + 1, right: s.right + (result.correct ? 1 : 0) }));

    const attempt = attemptFrom(round, definition.id, result, Date.now(), round.askable);
    void progressStore.getState().record(attempt);
  }

  // The same control: prominent before the first question, quieter afterwards.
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
        {/* Always rendered, blank until there is a tally, so its appearance
            does not shift the question. */}
        <span className="secondary" aria-hidden={session.asked === 0 || undefined}>
          {session.asked > 0
            ? `${session.right} of ${session.asked} this session`
            : '\u00a0'}
        </span>
      </div>

      {/* The button stays put; the question centres in the space below it. */}
      <div className="round-body">

      {round === null
        ? <div className="opening">{moveOn}</div>
        : (
          // Keyed by round, so a fresh seed gets a fresh boundary. "Next" sits
          // outside it, so a failed draw can always be skipped.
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
            {/* The outcomes, not `exercise.items` (ADR 0024): show what was
                judged, not merely contained (ADR 0007). Deduplicated, since a
                progression can grade the same chord twice. */}
            {[...new Set(round.result.outcomes.map((o) => o.item))].map((item) => {
              // Counted per line (ADR 0039), taken from the round since the
              // settings may have moved.
              const counts = tally.get(tallyKey(lineOfRound(definition.id, round), item));
              const target = referenceFor(item, round.exercise.keyId);
              const label = itemLabel(item);
              return (
                <li key={item}>
                  <span className="primary">{label}</span>
                  <span className="secondary">
                    {counts ? `${counts.correct} of ${counts.seen} right` : 'not recorded yet'}
                  </span>
                  {/* Per item, since each opens a different page; labelled for
                      screen readers. */}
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
 * The parts of a round that run an exercise type's own code, kept inside the
 * boundary because `questionScore` and `answerScore` can throw during render.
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
  /** The question on the staff, replaced by the answer once answered. */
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

  // The answer's stave lights each note as the prompt plays it, when the
  // passage matches the stave note for note; otherwise it plays unfollowed.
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
      {/* Above the prompt, where a listening question puts its sound box.
          Exercises wanting it inline use `staves: 'prompt'`. */}
      {definition.staves !== 'prompt' && questionScore && <Score spec={questionScore} />}
      {/* The answer's stave, unless the prompt places it. */}
      {definition.staves === 'screen' && answerStave}
      <Prompt
        // Remounting clears the prompt's state without a reset path.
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
