import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useStore } from '../../app/store';
import * as runtime from '../../app/runtime';
import { findPrimaryIndex, kindLabel } from '../../physics/analysis';
import type { BodyInfo } from '../../sim/protocol';
import { IconButton, Icons } from '../components/primitives';
import { removeWithUndo, selectAndFocus, selectBody } from './actions';

const ROW_H = 26;
/** Above this many bodies the O(N²) hierarchy search is skipped and everything hangs off the heaviest body. */
const HIERARCHY_LIMIT = 420;

interface Hierarchy { parent: Map<number, number | null>; order: Map<number, number> }

/** Who orbits whom, from the latest physics frame. Refreshed every two seconds and on structure changes. */
function useHierarchy(bodies: BodyInfo[], G: number): Hierarchy {
  const [h, setH] = useState<Hierarchy>({ parent: new Map(), order: new Map() });
  useEffect(() => {
    let lastKey = '';
    const compute = () => {
      const client = runtime.client;
      const f = client.frame;
      const n = bodies.length;
      const parent = new Map<number, number | null>();
      const order = new Map<number, number>();
      if (!f || f.n !== n || client.bodies !== bodies) return;
      let heavy = 0;
      for (let i = 1; i < n; i++) if (bodies[i].mass > bodies[heavy].mass) heavy = i;
      const m = new Float64Array(n), R = new Float64Array(n);
      for (let i = 0; i < n; i++) { m[i] = bodies[i].mass; R[i] = bodies[i].radius; }
      const view = { n, m, R, x: f.pos, v: f.vel };
      for (let i = 0; i < n; i++) {
        let p = -1;
        if (n <= HIERARCHY_LIMIT) {
          p = findPrimaryIndex(view, G, i).index;
          // Only heavier bodies count as parents here, so the tree has no cycles (binary stars are siblings).
          if (p >= 0 && !(m[p] > m[i] || (m[p] === m[i] && p < i))) p = -1;
        } else if (i !== heavy) p = heavy;
        parent.set(bodies[i].id, p >= 0 ? bodies[p].id : null);
        const q = p >= 0 ? p : heavy;
        order.set(bodies[i].id, p >= 0 ? Math.hypot(f.pos[i * 3] - f.pos[q * 3], f.pos[i * 3 + 1] - f.pos[q * 3 + 1], f.pos[i * 3 + 2] - f.pos[q * 3 + 2]) : -m[i]);
      }
      // Avoid re-rendering when nothing changed: compare the parent assignment only.
      let key = '';
      for (const b of bodies) key += `${b.id}:${parent.get(b.id) ?? ''},`;
      if (key === lastKey) return;
      lastKey = key;
      setH({ parent, order });
    };
    compute();
    const quick = window.setTimeout(compute, 250);
    const h2 = window.setInterval(compute, 2000);
    return () => { window.clearTimeout(quick); window.clearInterval(h2); };
  }, [bodies, G]);
  return h;
}

interface Row { body: BodyInfo; depth: number; children: number; open: boolean }

export function ObjectBrowser() {
  const bodies = useStore((s) => s.bodies);
  const G = useStore((s) => s.config.G);
  const selectedId = useStore((s) => s.selectedId);
  const hoverId = useStore((s) => s.hoverId);
  const focusId = useStore((s) => s.focusId);
  const particleCount = useStore((s) => s.stats.particleCount);
  const [query, setQuery] = useState('');
  const [closed, setClosed] = useState<Set<number>>(new Set());
  const [scrollTop, setScrollTop] = useState(0);
  const [viewH, setViewH] = useState(400);
  const scroller = useRef<HTMLDivElement>(null);
  const hier = useHierarchy(bodies, G);

  const rows = useMemo<Row[]>(() => {
    const q = query.trim().toLowerCase();
    if (q) {
      return bodies
        .filter((b) => b.name.toLowerCase().includes(q) || kindLabel(b.kind).toLowerCase().includes(q))
        .sort((a, b) => Number(!a.name.toLowerCase().startsWith(q)) - Number(!b.name.toLowerCase().startsWith(q)) || b.mass - a.mass)
        .map((body) => ({ body, depth: 0, children: 0, open: false }));
    }
    const kids = new Map<number | null, BodyInfo[]>();
    const known = new Set(bodies.map((b) => b.id));
    for (const b of bodies) {
      let p = hier.parent.get(b.id) ?? null;
      if (p !== null && !known.has(p)) p = null;
      const list = kids.get(p);
      if (list) list.push(b); else kids.set(p, [b]);
    }
    const ord = (b: BodyInfo) => hier.order.get(b.id) ?? -b.mass;
    for (const list of kids.values()) list.sort((a, b) => ord(a) - ord(b));
    const out: Row[] = [];
    const walk = (parent: number | null, depth: number) => {
      for (const b of kids.get(parent) ?? []) {
        const n = kids.get(b.id)?.length ?? 0;
        // Large families (debris, planetesimals) below the top level start folded.
        const open = n > 0 && !closed.has(b.id) && !(depth > 0 && n > 24 && !closed.has(-b.id));
        out.push({ body: b, depth, children: n, open });
        if (open) walk(b.id, depth + 1);
      }
    };
    walk(null, 0);
    return out;
  }, [bodies, hier, closed, query]);

  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setViewH(el.clientHeight));
    ro.observe(el);
    setViewH(el.clientHeight);
    return () => ro.disconnect();
  }, []);

  // Keep the selected body in view when the selection changes elsewhere (canvas, search).
  useEffect(() => {
    if (selectedId === null) return;
    const el = scroller.current;
    const idx = rows.findIndex((r) => r.body.id === selectedId);
    if (!el || idx < 0) return;
    const top = idx * ROW_H;
    if (top < el.scrollTop) el.scrollTop = top;
    else if (top + ROW_H > el.scrollTop + el.clientHeight) el.scrollTop = top + ROW_H - el.clientHeight;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedId]);

  const first = Math.max(0, Math.floor(scrollTop / ROW_H) - 4);
  const last = Math.min(rows.length, Math.ceil((scrollTop + viewH) / ROW_H) + 4);
  const set = useStore.getState().set;
  const toggle = (r: Row) => setClosed((prev) => {
    const next = new Set(prev);
    const big = r.depth > 0 && r.children > 24;
    if (big) { if (next.has(-r.body.id)) next.delete(-r.body.id); else next.add(-r.body.id); }
    else if (next.has(r.body.id)) next.delete(r.body.id); else next.add(r.body.id);
    return next;
  });

  return (
    <div className="left-body" data-tour="objects">
      <div className="left-search">
        {Icons.search}
        <input className="field" placeholder="Filter by name or type" value={query} spellCheck={false} aria-label="Filter bodies" onChange={(e) => setQuery(e.target.value)} onKeyDown={(e) => { if (e.key === 'Escape') { setQuery(''); (e.target as HTMLInputElement).blur(); } e.stopPropagation(); }} />
      </div>
      <div className="left-scroll" ref={scroller} onScroll={(e) => setScrollTop((e.target as HTMLDivElement).scrollTop)} onMouseLeave={() => { if (useStore.getState().hoverId !== null) set({ hoverId: null }); }}>
        {rows.length === 0 ? (
          <div className="empty">
            {bodies.length === 0 ? <><strong>Empty universe</strong>Add a body from the Add tab, or load a scenario.</> : <><strong>No bodies match “{query}”</strong>Clear the filter to see all {bodies.length}.</>}
          </div>
        ) : (
          <div className="obj-list" style={{ height: rows.length * ROW_H }} role="tree">
            {rows.slice(first, last).map((r, k) => {
              const b = r.body, i = first + k;
              const cls = `obj-row${b.id === selectedId ? ' selected' : ''}${b.id === hoverId ? ' hover' : ''}`;
              return (
                <div
                  key={b.id} className={cls} style={{ top: i * ROW_H, paddingLeft: 6 + r.depth * 13 }} role="treeitem" aria-selected={b.id === selectedId}
                  onClick={() => selectBody(b.id)} onDoubleClick={() => selectAndFocus(b.id, true)}
                  onMouseEnter={() => { if (useStore.getState().hoverId !== b.id) set({ hoverId: b.id }); }}
                >
                  {r.children > 0 ? (
                    <button type="button" className={`twist${r.open ? ' open' : ''}`} aria-label={r.open ? 'Collapse' : 'Expand'} onClick={(e) => { e.stopPropagation(); toggle(r); }} onDoubleClick={(e) => e.stopPropagation()}>{Icons.chevronRight}</button>
                  ) : <span className="twist" />}
                  <span className="dot" style={{ background: b.color, color: b.color }} />
                  <span className="name">{b.name}</span>
                  {b.id === focusId && <span className="focus-mark" title="Camera focus" />}
                  <span className="kind">{r.children > 0 && !r.open ? `${r.children} · ` : ''}{kindLabel(b.kind)}</span>
                  <span className="actions">
                    <IconButton tip="Focus camera" tipPos="left" onClick={() => selectAndFocus(b.id, true)}>{Icons.target}</IconButton>
                    <IconButton tip="Remove" tipPos="left" onClick={() => { void removeWithUndo(b.id); }}>{Icons.trash}</IconButton>
                  </span>
                </div>
              );
            })}
          </div>
        )}
      </div>
      <div className="left-foot num">
        <span>{bodies.length.toLocaleString('en-US')} {bodies.length === 1 ? 'body' : 'bodies'}</span>
        <span>{particleCount > 0 ? `${particleCount.toLocaleString('en-US')} test particles` : 'double-click to frame'}</span>
      </div>
    </div>
  );
}
