import { useUI, type LeftTab } from '../uiStore';
import { IconButton, Icons } from '../components/primitives';
import { ErrorBoundary } from './ErrorBoundary';
import { ObjectBrowser } from './ObjectBrowser';
import { ScenarioLibrary } from './ScenarioLibrary';
import { AddBody } from './AddBody';

const TABS: { id: LeftTab; label: string; icon: React.ReactNode; tip: string }[] = [
  { id: 'objects', label: 'Objects', icon: Icons.list, tip: 'Object browser' },
  { id: 'scenarios', label: 'Experiments', icon: Icons.flask, tip: 'Scenario library' },
  { id: 'add', label: 'Add', icon: Icons.plus, tip: 'Add a body' },
];

/** Collapsed: a slim rail of three icons. Open: object browser, scenario library and body creation. */
export function LeftPanel() {
  const open = useUI((s) => s.leftOpen);
  const tab = useUI((s) => s.leftTab);
  const ui = useUI.getState();
  if (!open) {
    return (
      <nav className="rail panel" aria-label="Panels" data-tour="rail">
        {TABS.map((t) => (
          <span key={t.id} data-tour={`rail-${t.id}`}><IconButton tip={t.tip} tipPos="right" onClick={() => ui.showLeft(t.id)}>{t.icon}</IconButton></span>
        ))}
      </nav>
    );
  }
  return (
    <aside className="left-panel panel" aria-label="Browser">
      <div className="tabs" role="tablist">
        {TABS.map((t) => (
          <button key={t.id} type="button" role="tab" aria-selected={tab === t.id} className={tab === t.id ? 'on' : ''} onClick={() => ui.showLeft(t.id)} data-tour={`tab-${t.id}`}>{t.label}</button>
        ))}
        <IconButton tip="Collapse panel" tipPos="below" onClick={() => ui.set({ leftOpen: false })}>{Icons.chevronLeft}</IconButton>
      </div>
      <ErrorBoundary name="Browser panel" key={tab}>
        {tab === 'objects' && <ObjectBrowser />}
        {tab === 'scenarios' && <ScenarioLibrary />}
        {tab === 'add' && <AddBody />}
      </ErrorBoundary>
    </aside>
  );
}
