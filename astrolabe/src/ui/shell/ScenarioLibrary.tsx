import { useMemo, useState } from 'react';
import { useStore } from '../../app/store';
import { SCENARIOS, type Scenario } from '../../data/scenarios';
import { Icons } from '../components/primitives';
import { loadScenarioFromUI } from './actions';

export function ScenarioLibrary() {
  const active = useStore((s) => s.scenarioId);
  const [query, setQuery] = useState('');
  const groups = useMemo(() => {
    const q = query.trim().toLowerCase();
    const out = new Map<string, Scenario[]>();
    for (const s of SCENARIOS) {
      if (q && !(`${s.title} ${s.summary} ${s.category}`.toLowerCase().includes(q))) continue;
      const list = out.get(s.category);
      if (list) list.push(s); else out.set(s.category, [s]);
    }
    return [...out.entries()];
  }, [query]);
  return (
    <div className="left-body" data-tour="scenarios">
      <div className="left-search">
        {Icons.search}
        <input className="field" placeholder="Find an experiment" value={query} spellCheck={false} aria-label="Filter scenarios" onChange={(e) => setQuery(e.target.value)} onKeyDown={(e) => { if (e.key === 'Escape') { setQuery(''); (e.target as HTMLInputElement).blur(); } e.stopPropagation(); }} />
      </div>
      <div className="left-scroll">
        {groups.length === 0 && <div className="empty"><strong>No experiments match “{query}”</strong>Try “moon”, “star” or “orbit”.</div>}
        {groups.map(([cat, list]) => (
          <div className="sc-group" key={cat}>
            <div className="panel-title">{cat}</div>
            {list.map((s) => (
              <button type="button" key={s.id} className={`sc-card${s.id === active ? ' active' : ''}`} onClick={() => loadScenarioFromUI(s.id)} data-scenario={s.id}>
                <div className="t"><span>{s.title}</span>{s.id === active && <span className="chip">Loaded</span>}</div>
                <div className="s">{s.summary}</div>
              </button>
            ))}
          </div>
        ))}
      </div>
      <div className="left-foot"><span>{SCENARIOS.length} experiments</span><span>each explains its limits</span></div>
    </div>
  );
}
