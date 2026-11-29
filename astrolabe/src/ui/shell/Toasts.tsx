import { useEffect, useRef, useState } from 'react';
import { useStore, type LoggedEvent } from '../../app/store';
import { useUI } from '../uiStore';
import { selectAndFocus } from './actions';

const EVENT_TTL = 7000;
const BURST_WINDOW = 5000;

/** Select and frame the first body an event refers to that still exists. */
export function goToEvent(ev: LoggedEvent): void {
  const bodies = useStore.getState().bodies;
  const id = ev.bodyIds?.find((b) => bodies.some((q) => q.id === b));
  if (id !== undefined) selectAndFocus(id, false);
}

/** Transient messages: simulation events (collisions, captures, …) and interface notices (undo, saved). */
export function Toasts() {
  const events = useStore((s) => s.events);
  const notices = useUI((s) => s.notices);
  const logOpen = useUI((s) => s.popover === 'log');
  const [shown, setShown] = useState<(LoggedEvent & { born: number })[]>([]);
  /** During a burst (many events in a few seconds) individual toasts give way to one running count. */
  const [burst, setBurst] = useState<{ count: number; last: number } | null>(null);
  const recent = useRef<number[]>([]);
  const seen = useRef(0);
  const [, tick] = useState(0);

  useEffect(() => {
    // A fresh universe clears the log: forget what was shown.
    if (events.length === 0) { seen.current = 0; recent.current = []; setShown([]); setBurst(null); return; }
    const fresh = events.filter((e) => e.key > seen.current);
    if (!fresh.length) return;
    seen.current = events[events.length - 1].key;
    const t = performance.now();
    recent.current = [...recent.current.filter((q) => t - q < BURST_WINDOW), ...fresh.map(() => t)];
    if (recent.current.length > 3) {
      setShown([]);
      setBurst((b) => ({ count: (b ? b.count : recent.current.length - fresh.length) + fresh.length, last: t }));
    } else {
      setShown((prev) => [...prev, ...fresh.map((e) => ({ ...e, born: t }))].slice(-3));
    }
  }, [events]);

  useEffect(() => {
    if (!shown.length && !notices.length && !burst) return;
    const h = window.setInterval(() => {
      const t = performance.now();
      setBurst((b) => (b && t - b.last > BURST_WINDOW ? null : b));
      setShown((prev) => (prev.some((e) => t - e.born > EVENT_TTL) ? prev.filter((e) => t - e.born <= EVENT_TTL) : prev));
      const ui = useUI.getState();
      for (const n of ui.notices) if (t - n.born > (n.ttl ?? 5000)) ui.dropNotice(n.key);
      tick((v) => v + 1);
    }, 500);
    return () => window.clearInterval(h);
  }, [shown.length, notices.length, burst]);

  if (((!shown.length && !burst) || logOpen) && !notices.length) return null;
  return (
    <div className="toasts" aria-live="polite">
      {!logOpen && burst && (
        <button type="button" className="toast" onClick={() => useUI.getState().set({ popover: 'log' })} title="Open the event log">
          <span className="ev-dot merge" /><span><span className="num">{burst.count}</span> events in quick succession — open the log</span>
        </button>
      )}
      {!logOpen && shown.map((e) => (
        <button type="button" key={`e${e.key}`} className="toast" onClick={() => goToEvent(e)} title="Click to go to this body">
          <span className={`ev-dot ${e.type}`} /><span>{e.message}</span>
        </button>
      ))}
      {notices.map((n) => (
        <div key={`n${n.key}`} className="toast" role="status">
          <span className={`ev-dot ${n.kind ?? 'info'}`} /><span>{n.text}</span>
          {n.actionLabel && <button type="button" className="btn sm" onClick={() => { n.onAction?.(); useUI.getState().dropNotice(n.key); }}>{n.actionLabel}</button>}
        </div>
      ))}
    </div>
  );
}
