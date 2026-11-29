import { useStore } from '../../app/store';
import { useUI } from '../uiStore';
import { IconButton, Icons } from '../components/primitives';
import { ErrorBoundary } from './ErrorBoundary';
import { Inspector } from '../inspector/Inspector';
import { ChartsPanel } from '../charts/ChartsPanel';

/** Is the inspector panel currently on screen? */
export function useInspectorVisible(): boolean {
  const mode = useUI((s) => s.inspectorMode);
  const hasSelection = useStore((s) => s.selectedId !== null);
  return mode === 'open' || (mode === 'auto' && hasSelection);
}

export function InspectorPanel() {
  const visible = useInspectorVisible();
  if (!visible) return null;
  return (
    <aside className="inspector-panel panel" aria-label="Inspector" data-tour="inspector">
      <div className="panel-head">
        <span className="panel-title grow">Inspector</span>
        <IconButton tip="Hide inspector (I)" tipPos="left" onClick={() => useUI.getState().set({ inspectorMode: 'closed' })}>{Icons.close}</IconButton>
      </div>
      <div className="inspector-body"><ErrorBoundary name="Inspector"><Inspector /></ErrorBoundary></div>
    </aside>
  );
}

export function ChartsDock() {
  const open = useUI((s) => s.chartsOpen);
  if (!open) return null;
  return (
    <section className="charts-dock" aria-label="Charts" data-tour="charts-dock">
      <button type="button" className="dock-tab" onClick={() => useUI.getState().toggleCharts(false)} title="Hide charts (C)">{Icons.chevronDown}<span>Hide</span></button>
      <div className="dock-body panel"><ErrorBoundary name="Charts"><ChartsPanel /></ErrorBoundary></div>
    </section>
  );
}
