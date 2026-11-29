import { useEffect, useMemo, useRef, useState } from 'react';
import { useStore } from '../../app/store';
import { useUI } from '../uiStore';
import { SCENARIOS } from '../../data/scenarios';
import { kindLabel } from '../../physics/analysis';
import { Icons } from '../components/primitives';
import { loadScenarioFromUI, selectAndFocus, toggleView } from './actions';
import * as runtime from '../../app/runtime';

interface Item { key: string; group: string; name: string; sub?: string; color?: string; icon?: React.ReactNode; run: () => void }

function score(name: string, q: string): number {
  const n = name.toLowerCase();
  if (n === q) return 0;
  if (n.startsWith(q)) return 1;
  const i = n.indexOf(q);
  if (i >= 0) return n[i - 1] === ' ' ? 2 : 3;
  return -1;
}

/** Command palette: jump to any body, load any scenario, or run a common command. */
export function SearchPalette() {
  const bodies = useStore((s) => s.bodies);
  const [q, setQ] = useState('');
  const [sel, setSel] = useState(0);
  const listRef = useRef<HTMLDivElement>(null);
  const close = () => useUI.getState().set({ searchOpen: false });

  const items = useMemo<Item[]>(() => {
    const ui = useUI.getState();
    const query = q.trim().toLowerCase();
    const commands: Item[] = [
      { key: 'c-pause', group: 'Commands', name: 'Play / pause', sub: 'Space', icon: Icons.play, run: () => runtime.togglePause() },
      { key: 'c-reset', group: 'Commands', name: 'Reset scenario', icon: Icons.reset, run: () => runtime.resetScenario() },
      { key: 'c-trails', group: 'Commands', name: 'Toggle trails', sub: 'T', icon: Icons.orbit, run: () => toggleView('trails') },
      { key: 'c-orbits', group: 'Commands', name: 'Toggle orbit lines', sub: 'O', icon: Icons.orbit, run: () => toggleView('orbits') },
      { key: 'c-labels', group: 'Commands', name: 'Toggle labels', sub: 'L', icon: Icons.eye, run: () => toggleView('labels') },
      { key: 'c-grid', group: 'Commands', name: 'Toggle ecliptic grid', sub: 'G', icon: Icons.layers, run: () => toggleView('grid') },
      { key: 'c-charts', group: 'Commands', name: 'Open charts', sub: 'C', icon: Icons.chart, run: () => ui.toggleCharts(true) },
      { key: 'c-physics', group: 'Commands', name: 'Physics settings', icon: Icons.atom, run: () => ui.set({ popover: 'physics' }) },
      { key: 'c-view', group: 'Commands', name: 'View settings', icon: Icons.eye, run: () => ui.set({ popover: 'view' }) },
      { key: 'c-save', group: 'Commands', name: 'Save or load universe', icon: Icons.folder, run: () => ui.openDialog('save') },
      { key: 'c-add', group: 'Commands', name: 'Add a body', icon: Icons.plus, run: () => ui.showLeft('add') },
      { key: 'c-tour', group: 'Commands', name: 'Start the guided tour', icon: Icons.book, run: () => ui.set({ tutorialStep: 0 }) },
      { key: 'c-help', group: 'Commands', name: 'Help and physics notes', icon: Icons.help, run: () => ui.openDialog('help') },
    ];
    const bodyItems: (Item & { rank: number })[] = [];
    for (const b of bodies) {
      const r = query ? score(b.name, query) : (b.gen > 0 ? -1 : 2);
      if (r < 0) continue;
      bodyItems.push({ key: `b${b.id}`, group: 'Bodies', name: b.name, sub: kindLabel(b.kind), color: b.color, rank: r + (b.gen > 0 ? 2 : 0), run: () => selectAndFocus(b.id, true) });
    }
    bodyItems.sort((a, b) => a.rank - b.rank);
    const scItems: (Item & { rank: number })[] = [];
    for (const s of SCENARIOS) {
      const r = query ? Math.min(...[score(s.title, query), s.summary.toLowerCase().includes(query) ? 4 : -1, s.category.toLowerCase().includes(query) ? 4 : -1].filter((v) => v >= 0), 99) : 2;
      if (r === 99) continue;
      scItems.push({ key: `s${s.id}`, group: 'Scenarios', name: s.title, sub: s.category, icon: Icons.flask, rank: r, run: () => loadScenarioFromUI(s.id) });
    }
    scItems.sort((a, b) => a.rank - b.rank);
    const cmd = query ? commands.filter((c) => score(c.name, query) >= 0) : commands.slice(0, 4);
    return [...bodyItems.slice(0, query ? 14 : 9), ...scItems.slice(0, query ? 10 : 6), ...cmd];
  }, [q, bodies]);

  useEffect(() => { setSel(0); }, [q]);
  useEffect(() => {
    listRef.current?.querySelector('.palette-item.on')?.scrollIntoView({ block: 'nearest' });
  }, [sel]);

  const run = (it: Item | undefined) => { if (!it) return; close(); it.run(); };
  let lastGroup = '';
  return (
    <div className="scrim top" onMouseDown={(e) => { if (e.target === e.currentTarget) close(); }}>
      <div className="palette panel" role="dialog" aria-label="Search">
        <div className="palette-input">
          {Icons.search}
          <input
            autoFocus value={q} placeholder="Search bodies, scenarios and commands" spellCheck={false} aria-label="Search"
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown') { e.preventDefault(); setSel((s) => Math.min(items.length - 1, s + 1)); }
              else if (e.key === 'ArrowUp') { e.preventDefault(); setSel((s) => Math.max(0, s - 1)); }
              else if (e.key === 'Enter') { e.preventDefault(); run(items[sel]); }
              else if (e.key === 'Escape') { e.preventDefault(); close(); }
              e.stopPropagation();
            }}
          />
          <span className="kbd">Esc</span>
        </div>
        <div className="palette-list" ref={listRef}>
          {items.length === 0 && <div className="empty"><strong>No matches</strong>Try a body name such as “Titan”, or a topic such as “Roche”.</div>}
          {items.map((it, i) => {
            const head = it.group !== lastGroup ? <div className="palette-group panel-title" key={`g-${it.group}`}>{it.group}</div> : null;
            lastGroup = it.group;
            return (
              <div key={it.key}>
                {head}
                <button type="button" className={`palette-item${i === sel ? ' on' : ''}`} onMouseEnter={() => setSel(i)} onClick={() => run(it)}>
                  {it.color ? <span className="dot" style={{ background: it.color }} /> : it.icon}
                  <span className="nm">{it.name}</span>
                  {it.sub && <span className="sub">{it.sub}</span>}
                </button>
              </div>
            );
          })}
        </div>
        <div className="palette-foot"><span><span className="kbd">↑</span> <span className="kbd">↓</span> navigate</span><span><span className="kbd">Enter</span> go</span><span className="grow" /><span>Bodies are selected and framed</span></div>
      </div>
    </div>
  );
}
