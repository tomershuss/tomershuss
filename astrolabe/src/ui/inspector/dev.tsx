/**
 * Development harness for the instruments (inspector, charts, physics and view settings), without
 * the application shell.
 *   instruments.html?scenario=solar-system&select=Earth&rate=86400&paused=0&panels=inspector,charts,physics,view
 *                    &units=si&mass=kg&charts=energy,element:Earth:a&canvas=0
 */
import { useEffect, useRef } from 'react';
import { createRoot } from 'react-dom/client';
import '../styles/tokens.css';
import * as runtime from '../../app/runtime';
import { useStore } from '../../app/store';
import { parseChartSpec, telemetry, useCharts } from '../../app/telemetry';
import { Inspector } from './Inspector';
import { bodyReport, getLive } from './report';
import { ChartsPanel } from '../charts/ChartsPanel';
import { PhysicsPanel } from '../settings/PhysicsPanel';
import { ViewPanel } from '../settings/ViewPanel';

const q = new URLSearchParams(location.search);
const panels = (q.get('panels') ?? 'inspector,charts,physics,view').split(',');
(window as any).__astrolabe = { client: runtime.client, store: useStore, runtime, telemetry, useCharts, bodyReport, getLive, get renderer() { return runtime.getRenderer(); } };

function Harness() {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    if (ref.current && q.get('canvas') !== '0') { try { runtime.attachRenderer(ref.current, { preserveDrawingBuffer: true }); } catch (e) { console.error(e); } }
    let applied = false;
    const off = runtime.client.onStructure.on((s) => {
      if (!s.fresh || applied || !s.bodies.length) return; // the host announces an empty universe before the first load
      applied = true;
      queueMicrotask(() => {
        const st = useStore.getState();
        const id = (name: string | null) => (name ? s.bodies.find((b) => b.name === name)?.id ?? null : null);
        if (q.get('select')) st.set({ selectedId: id(q.get('select')) });
        if (q.get('compare')) st.set({ compareId: id(q.get('compare')) });
        if (q.get('focus')) runtime.focusBody(id(q.get('focus')), !!q.get('fit'));
        if (q.get('units')) st.setUnits({ system: q.get('units') as any });
        if (q.get('mass')) st.setUnits({ mass: q.get('mass') as any });
        if (q.get('rate')) runtime.setRate(Number(q.get('rate')));
        if (q.get('paused')) runtime.setPaused(q.get('paused') === '1');
        if (q.get('charts')) {
          const specs = q.get('charts')!.split(',').map((c) => parseChartSpec(c, s.bodies)).filter((c) => c !== null);
          useCharts.getState().setCharts(specs as any);
        }
      });
    });
    runtime.loadScenario(q.get('scenario') ?? 'solar-system');
    return () => { off(); runtime.detachRenderer(); };
  }, []);
  const show = (p: string) => panels.includes(p);
  return (
    <div style={{ position: 'fixed', inset: 0, background: '#000' }}>
      <canvas ref={ref} style={{ display: 'block', width: '100%', height: '100%' }} />
      {(show('physics') || show('view')) && (
        <div style={{ position: 'absolute', left: 10, top: 10, bottom: show('charts') ? 280 : 10, display: 'flex', gap: 10 }}>
          {show('physics') && <div className="panel" style={{ width: 330, overflowY: 'auto' }}><PhysicsPanel /></div>}
          {show('view') && <div className="panel" style={{ width: 330, overflowY: 'auto' }}><ViewPanel /></div>}
        </div>
      )}
      {show('inspector') && (
        <div className="panel" style={{ position: 'absolute', right: 10, top: 10, bottom: show('charts') ? 280 : 10, width: 340, overflow: 'hidden' }}><Inspector /></div>
      )}
      {show('charts') && (
        <div className="panel" style={{ position: 'absolute', left: 10, right: 10, bottom: 10, height: 260, overflow: 'visible' }}><ChartsPanel /></div>
      )}
    </div>
  );
}

createRoot(document.getElementById('root')!).render(<Harness />);
