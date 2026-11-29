import { useRef, useState } from 'react';
import { useStore } from '../../app/store';
import * as runtime from '../../app/runtime';
import { fmtDate, fmtElapsed } from '../../app/units';

const TIP = 'Timeline of stored snapshots. Drag back and release to restore an earlier moment — this can undo collisions, and discards what came after. To integrate the physics backwards instead, use the reverse button.';

/** Scrubber over the stored keyframes. Dragging previews a date; releasing restores that snapshot. */
export function Timeline() {
  const history = useStore((s) => s.stats.history);
  const time = useStore((s) => s.stats.time);
  const epochJD = useStore((s) => s.stats.epochJD);
  const ref = useRef<HTMLDivElement>(null);
  const [hover, setHover] = useState<{ x: number; t: number } | null>(null);
  const [drag, setDrag] = useState(false);

  const usable = !!history && history.count >= 2 && Math.max(history.end, time) > history.start;
  const t0 = history?.start ?? 0;
  const t1 = history ? Math.max(history.end, time) : 1;
  const span = t1 - t0 || 1;
  const frac = (t: number) => Math.max(0, Math.min(1, (t - t0) / span));
  const at = (clientX: number) => {
    const r = ref.current!.getBoundingClientRect();
    const f = Math.max(0, Math.min(1, (clientX - r.left) / r.width));
    return { x: f * r.width, t: t0 + f * span };
  };
  if (!usable) {
    return <div className="timeline empty" title="History appears here once the simulation has run for a moment."><div className="track" /></div>;
  }
  const headF = frac(time);
  return (
    <div
      className="timeline" ref={ref} title={hover ? undefined : TIP} data-tour="timeline" role="slider" aria-label="Simulation history" aria-valuemin={t0} aria-valuemax={t1} aria-valuenow={time}
      onPointerDown={(e) => { (e.target as HTMLElement).setPointerCapture?.(e.pointerId); setDrag(true); setHover(at(e.clientX)); }}
      onPointerMove={(e) => setHover(at(e.clientX))}
      onPointerLeave={() => { if (!drag) setHover(null); }}
      onPointerUp={(e) => {
        if (!drag) return;
        setDrag(false);
        const h = at(e.clientX);
        setHover(null);
        if (h.t < time) { runtime.setPaused(true); runtime.restoreTime(h.t); }
      }}
      onPointerCancel={() => { setDrag(false); setHover(null); }}
    >
      <div className="track">
        <div className="fill" style={{ width: `${headF * 100}%` }} />
        {drag && hover && hover.t < time && <div className="ghost" style={{ left: `${frac(hover.t) * 100}%`, right: `${(1 - headF) * 100}%` }} />}
      </div>
      <div className="head" style={{ left: `${headF * 100}%` }} />
      {hover && <div className="cursor" style={{ left: hover.x }} />}
      {hover && (
        <div className="timeline-tip" style={{ left: Math.max(90, Math.min((ref.current?.clientWidth ?? 400) - 90, hover.x)) }}>
          {fmtDate(hover.t, epochJD, span < 400 * 86400)}<span className="dim">{fmtElapsed(hover.t - time)}{drag ? ' · release to rewind' : ''}</span>
        </div>
      )}
    </div>
  );
}
