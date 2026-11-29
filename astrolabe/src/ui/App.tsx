import { useEffect } from 'react';
import './styles/tokens.css';
import './styles/shell.css';
import * as runtime from '../app/runtime';
import { readAutosave, startAutosave } from '../app/persistence';
import { fmtDate } from '../app/units';
import { useUI } from './uiStore';
import { ErrorBoundary } from './shell/ErrorBoundary';
import { Viewport } from './shell/Viewport';
import { TopBar } from './shell/TopBar';
import { LeftPanel } from './shell/LeftPanel';
import { ExperimentCard } from './shell/ExperimentCard';
import { ChartsDock, InspectorPanel, useInspectorVisible } from './shell/Docks';
import { Popovers } from './shell/Popovers';
import { TimeBar } from './shell/TimeBar';
import { Toasts } from './shell/Toasts';
import { SearchPalette } from './shell/SearchPalette';
import { SaveLoadDialog } from './shell/SaveLoadDialog';
import { HelpDialog } from './shell/HelpDialog';
import { Tutorial } from './tutorial/Tutorial';
import { installShortcuts } from './shell/shortcuts';
import { useStore } from '../app/store';

/** Shell-level wiring that is not tied to one component. */
function useAppWiring(): void {
  useEffect(() => {
    const ui = useUI.getState();
    const q = new URLSearchParams(location.search);
    const wanted = q.get('scenario');
    const fromLink = !!wanted && runtime.loadScenario(wanted);
    if (fromLink) ui.set({ experimentOpen: true });
    else runtime.loadScenario('solar-system');

    // Offer to resume the previous session instead of silently replacing the default scene.
    const auto = fromLink ? null : readAutosave();
    if (auto && auto.universe.bodies.length > 0 && Date.now() - auto.savedAt < 30 * 86400_000) {
      ui.notify(`Resume “${auto.universe.name}” from your last session (${fmtDate(auto.universe.time, auto.universe.epochJD, false)})?`, {
        actionLabel: 'Resume', ttl: 14000, onAction: () => { ui.set({ experimentOpen: false }); runtime.loadUniverse(auto.universe); },
      });
    }
    const stopAutosave = startAutosave(runtime.client);
    const stopKeys = installShortcuts();

    // A freshly loaded scenario that suggests charts opens the dock; a new selection re-opens a dismissed inspector.
    const offStructure = runtime.client.onStructure.on((s) => {
      if (s.fresh && s.view?.charts?.length) useUI.getState().toggleCharts(true);
    });
    const offSelect = useStore.subscribe((s) => s.selectedId, (id) => {
      if (id !== null && useUI.getState().inspectorMode === 'closed') useUI.getState().set({ inspectorMode: 'auto' });
    });
    return () => { stopAutosave(); stopKeys(); offStructure(); offSelect(); };
  }, []);
}

export function App() {
  useAppWiring();
  const leftOpen = useUI((s) => s.leftOpen);
  const chartsOpen = useUI((s) => s.chartsOpen);
  const searchOpen = useUI((s) => s.searchOpen);
  const dialog = useUI((s) => s.dialog);
  const inspectorOpen = useInspectorVisible();
  // Tell the renderer how much of the window the panels cover, so it centres the scene in the rest.
  useEffect(() => {
    useStore.getState().set({ viewInsets: { left: leftOpen ? 320 : 64, right: inspectorOpen ? 360 : 0, top: 44, bottom: chartsOpen ? 356 : 84 } });
  }, [leftOpen, inspectorOpen, chartsOpen]);
  const cls = ['app', leftOpen ? 'left-open' : '', inspectorOpen ? 'inspector-open' : '', chartsOpen ? 'charts-open' : ''].filter(Boolean).join(' ');
  return (
    <div className={cls}>
      <ErrorBoundary name="3D view"><Viewport /></ErrorBoundary>
      <ErrorBoundary name="Top bar"><TopBar /></ErrorBoundary>
      <ErrorBoundary name="Browser" silent><LeftPanel /></ErrorBoundary>
      <ErrorBoundary name="Experiment notes" silent><ExperimentCard /></ErrorBoundary>
      <InspectorPanel />
      <ChartsDock />
      <Popovers />
      <ErrorBoundary name="Time bar"><TimeBar /></ErrorBoundary>
      <ErrorBoundary name="Notifications" silent><Toasts /></ErrorBoundary>
      {searchOpen && <ErrorBoundary name="Search" silent><SearchPalette /></ErrorBoundary>}
      {dialog === 'save' && <ErrorBoundary name="Save dialog" silent><SaveLoadDialog /></ErrorBoundary>}
      {dialog === 'help' && <ErrorBoundary name="Help" silent><HelpDialog /></ErrorBoundary>}
      <ErrorBoundary name="Tour" silent><Tutorial /></ErrorBoundary>
    </div>
  );
}
