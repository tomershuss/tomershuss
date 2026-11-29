import { useStore } from '../../app/store';
import { useUI } from '../uiStore';
import { fmtDate } from '../../app/units';
import { IconButton, Icons } from '../components/primitives';
import { ErrorBoundary } from './ErrorBoundary';
import { PhysicsPanel } from '../settings/PhysicsPanel';
import { ViewPanel } from '../settings/ViewPanel';
import { goToEvent } from './Toasts';

const TITLES = { view: 'View', physics: 'Physics', log: 'Event log' } as const;

function EventLog() {
  const events = useStore((s) => s.events);
  const epochJD = useStore((s) => s.stats.epochJD);
  if (!events.length) {
    return <div className="empty"><strong>Nothing has happened yet</strong>Collisions, tidal disruptions, captures, escapes and integrator switches are recorded here.</div>;
  }
  return (
    <div>
      {[...events].reverse().map((e) => (
        <button type="button" className="log-row" key={e.key} onClick={() => goToEvent(e)}>
          <span className={`ev-dot ${e.type}`} />
          <span>{e.message}<span className="when">{fmtDate(e.time, epochJD)}</span></span>
        </button>
      ))}
    </div>
  );
}

/** Drawer under the top bar for view settings, physics settings and the event log. */
export function Popovers() {
  const id = useUI((s) => s.popover);
  if (!id) return null;
  const close = () => useUI.getState().set({ popover: null });
  return (
    <aside className="popover panel" aria-label={TITLES[id]} style={id === 'log' ? { top: 'auto', bottom: 'calc(var(--timebar-h) + var(--gap) * 2)', right: 'var(--gap)', maxHeight: 420 } : undefined}>
      <div className="panel-head">
        <span className="panel-title grow">{TITLES[id]}</span>
        {id === 'log' && <button type="button" className="btn sm ghost" onClick={() => useStore.getState().clearEvents()}>Clear</button>}
        <IconButton tip="Close (Esc)" tipPos="left" onClick={close}>{Icons.close}</IconButton>
      </div>
      <div className="popover-body">
        <ErrorBoundary name={`${TITLES[id]} panel`} key={id}>
          {id === 'view' && <ViewPanel />}
          {id === 'physics' && <PhysicsPanel />}
          {id === 'log' && <EventLog />}
        </ErrorBoundary>
      </div>
    </aside>
  );
}
