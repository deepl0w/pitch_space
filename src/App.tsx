import { useEffect, useState } from 'react';
import { Overlay } from './ui/components/Overlay';
import type { PageProps } from './ui/reference';
import { CogIcon } from './ui/controls';
import { Home } from './ui/screens/Home';
import { Intervals } from './ui/screens/Intervals';
import { Scales } from './ui/screens/Scales';
import { Chords } from './ui/screens/Chords';
import { KeyChords } from './ui/screens/KeyChords';
import { Rhythms } from './ui/screens/Rhythms';
import { CircleOfFifths } from './ui/screens/CircleOfFifths';
import { Calibration } from './ui/screens/Calibration';
import { Settings } from './ui/screens/Settings';
import { PracticeScreen } from './ui/screens/PracticeScreen';
import { findFamily } from './exercises/registry';
import { backFrom } from './ui/menu';
import { appSynth, stopSound } from './ui/sound';
import { useSettings } from './state/settingsStore';
import { progressStore } from './state/progressStore';
import { DebugColours } from './ui/components/DebugColours';

// Hash routing: neither the PWA nor a Capacitor shell has a server to
// rewrite deep links back to index.html.
function useRoute(): [string, (route: string) => void] {
  const read = () => window.location.hash.replace(/^#\/?/, '');
  const [route, setRoute] = useState(read);
  useEffect(() => {
    const onChange = () => setRoute(read());
    window.addEventListener('hashchange', onChange);
    return () => window.removeEventListener('hashchange', onChange);
  }, []);
  return [route, (next: string) => { window.location.hash = next ? `#/${next}` : ''; }];
}

// Every screen takes `go`; reference pages also take a `focus` when opened
// from an answer (`ui/reference.ts`).
type ScreenProps = PageProps & { go(route: string): void };
const SCREENS: Partial<Record<string, (props: ScreenProps) => React.ReactElement>> = {
  intervals: Intervals,
  scales: Scales,
  chords: Chords,
  'key-chords': KeyChords,
  rhythms: Rhythms,
  circle: CircleOfFifths,
  calibration: Calibration,
  settings: Settings,
};

// Settings in a layer over the current screen. The caller's `go` closes the
// layer before navigating, so it never floats over the destination.
function SettingsOverlay({ onClose, go }: { onClose(): void; go(route: string): void }) {
  return (
    <Overlay label="Settings" onClose={onClose}>
      <Settings go={go} />
    </Overlay>
  );
}

export default function App() {
  const [route, go] = useRoute();
  const [settingsOpen, setSettingsOpen] = useState(false);
  const Screen = SCREENS[route];
  const appearance = useSettings((state) => state.doc.appearance);

  // `system` sets no attribute so the media query decides. Set here so it
  // holds on reload, when the settings screen is not rendered.
  useEffect(() => {
    const root = document.documentElement;
    if (appearance.theme === 'system') root.removeAttribute('data-theme');
    else root.setAttribute('data-theme', appearance.theme);
  }, [appearance.theme]);

  // Pushed into the engine because `audio/output/` may not import state.
  useEffect(() => { appSynth.setVolume(appearance.volume); }, [appearance.volume]);
  useEffect(() => { appSynth.setInstrument(appearance.instrument); }, [appearance.instrument]);
  // Accepts a family id or an older member id; both open the practice screen.
  const exercise = findFamily(route);

  // Scheduled notes outlive the screen that started them, so silence on every route change.
  useEffect(() => { stopSound(); }, [route]);

  // Hydrate the attempt log once at the root, so every screen (home included)
  // sees `loading` then `ready` rather than waiting on whoever asks first.
  useEffect(() => { void progressStore.getState().load(); }, []);

  return (
    // `shell` lets the practice grid own the viewport; other routes are ordinary pages.
    <main className={exercise ? 'shell' : undefined}>
      {/* Dev-only; compiled out of production builds. */}
      {import.meta.env.DEV && <DebugColours />}
      {/* One cog outside every screen; it opens an overlay so a practice round is not discarded. */}
      {route !== 'settings' && !settingsOpen && (
        <button
          type="button"
          className="cog app-cog"
          onClick={() => setSettingsOpen(true)}
          aria-label="Settings"
          title="Settings"
        >
          <CogIcon />
        </button>
      )}
      {Screen && !exercise && (
        <button className="back" onClick={() => go(backFrom(route).route)}>
          &larr; {backFrom(route).label}
        </button>
      )}
      {exercise
        ? (
          <PracticeScreen
            exerciseId={route}
            onSwitch={go}
            onBack={() => go('')}
          />
        )
        : Screen ? <Screen go={go} /> : <Home go={go} />}

      {settingsOpen && (
        <SettingsOverlay
          onClose={() => setSettingsOpen(false)}
          go={(next) => { setSettingsOpen(false); go(next); }}
        />
      )}
    </main>
  );
}
