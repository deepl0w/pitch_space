import { entryFor } from '../menu';
import { Field, OneOf, Panel, Slider } from '../controls';
import { INSTRUMENTS } from '../../audio/output/instruments';
import { PACKS, hasPack } from '../../audio/output/sampled';
import { appSynth } from '../sound';
import { settingsStore, useSettings } from '../../state/settingsStore';

const entry = entryFor('settings');

/** The packs this build produced, in the order the picker shows them. */
const RECORDED = PACKS;

/**
 * What picking an instrument plays: a C major triad struck together, inside
 * every pack's recorded range.
 */
const DEMO_CHORD = [
  { midi: 60, start: 0, duration: 1.1 },
  { midi: 64, start: 0, duration: 1.1 },
  { midi: 67, start: 0, duration: 1.1 },
] as const;

/** Whether every instrument on offer has a recording behind it. */
const ALL_RECORDED = INSTRUMENTS.every((i) => hasPack(i.id));

/**
 * The preferences that are not about a particular exercise; those live in
 * each exercise's own panel.
 */
export function Settings({ go }: { go(route: string): void }) {
  const appearance = useSettings((s) => s.doc.appearance);
  const audio = useSettings((s) => s.doc.audio);
  const persisting = useSettings((s) => s.persisting);

  function setTheme(theme: string) {
    if (theme !== 'system' && theme !== 'light' && theme !== 'dark') return;
    settingsStore.getState().setAppearance({ theme });
  }

  function setCapture(style: string) {
    if (style !== 'press' && style !== 'continuous') return;
    settingsStore.getState().setAppearance({ capture: style });
  }

  function setInstrument(id: string) {
    settingsStore.getState().setAppearance({ instrument: id });
    // Stored so it survives a reload, pushed so the next note uses it.
    appSynth.setInstrument(id);
    // Sounded, because an instrument picked in silence tells you nothing.
    // Awaited so the preview is the chosen voice; `readyForPreview` is bounded.
    void appSynth.readyForPreview().then(() => appSynth.play(DEMO_CHORD));
  }

  function setVolume(volume: number) {
    settingsStore.getState().setAppearance({ volume });
    // Pushed as well as stored, so the change is audible on the next sound.
    appSynth.setVolume(volume);
  }

  const latency = audio.inputLatencyMs === null
    ? 'Not measured'
    : `${Math.round(audio.inputLatencyMs)} ms`;

  return (
    <>
      <header>
        <h1>{entry.name}</h1>
        {entry.lede && <p className="lede">{entry.lede}</p>}
      </header>

      {!persisting && (
        <p className="warning">
          Your saved settings were written by a later version of this app, so
          nothing changed here will be kept. Everything still works for this
          session.
        </p>
      )}

      <Panel>
        <Field label="Theme" group>
          <OneOf
            options={[
              { id: 'system', label: 'System' },
              { id: 'light', label: 'Light' },
              { id: 'dark', label: 'Dark' },
            ]}
            chosen={appearance.theme}
            onChange={setTheme}
          />
        </Field>
      </Panel>

      <Panel>
        <Field label="Volume">
          <Slider
            label="Volume"
            value={appearance.volume}
            onChange={setVolume}
            format={(v) => `${Math.round(v * 100)}%`}
          />
        </Field>
      </Panel>

      <Panel>
        <Field label="Audio calibration">
          <p className="secondary">
            What your device&rsquo;s microphone delay costs, so rhythm is judged
            against what you played. Currently: <strong>{latency}</strong>.
          </p>
        </Field>
        <div className="actions">
          <button type="button" onClick={() => go('calibration')}>
            Measure it
          </button>
        </div>
      </Panel>

      <Panel>
        <Field label="Answering by playing" group>
          <OneOf
            options={[
              { id: 'press', label: 'Listen for a few seconds' },
              { id: 'continuous', label: 'Stop when I have played' },
            ]}
            chosen={appearance.capture}
            onChange={setCapture}
          />
          <p className="secondary">
            {appearance.capture === 'press'
              ? `After you press Play your answer, the microphone listens for a
                 fixed few seconds and then reads what it heard.`
              : `After you press Play your answer, the microphone stops as soon
                 as you have played enough to answer, rather than waiting out
                 the rest.`}
          </p>
        </Field>
      </Panel>

      <Panel>
        <Field label="Instrument" group>
          <OneOf
            // Marks recorded instruments only while some are not recorded.
            options={INSTRUMENTS.map((i) => ({
              id: i.id,
              label: ALL_RECORDED || !hasPack(i.id) ? i.name : `${i.name} \u00b7 recorded`,
            }))}
            chosen={appearance.instrument}
            onChange={setInstrument}
          />
          {/*
            No repository paths or unmeasured costs in user-facing copy here.
            Credits sit behind `details` but are never conditionally rendered:
            a pack's licence may require attribution.
          */}
          <details className="more">
            <summary>Details</summary>
            <p className="secondary">
              {ALL_RECORDED
                ? `Real recordings, downloaded once and kept. Picking one plays
                   a chord.`
                : `Recorded instruments play real recordings, downloaded once and
                   kept. The rest are generated as they play. Picking one plays
                   a chord.`}
            </p>
            {/* Read off the generated pack index, so a pack cannot ship without its credit. */}
            <ul className="credits">
              {RECORDED.map((pack) => (
                <li key={pack.id}>
                  {pack.name}: {pack.attribution} ({pack.licence}).
                </li>
              ))}
            </ul>
          </details>
        </Field>
      </Panel>

      <Panel>
        <Field label="Your history">
          <p className="secondary">
            Attempts are recorded on this device and nowhere else. Taking them
            with you is planned, and waits on the spaced repetition that would
            make them worth carrying.
          </p>
        </Field>
      </Panel>
    </>
  );
}
