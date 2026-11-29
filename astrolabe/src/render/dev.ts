/**
 * Development harness for the renderer: no React UI, just the canvas, driven by the query string.
 *   dev.html?scenario=solar-system&focus=Earth&dist=4e7&rate=3600&az=1&el=0.3&scale=true&paused=1
 *            &disable=overlays&select=Moon&view=orbits,grid,vectors,prediction,lagrange,spheres
 * `window.__astrolabe` exposes { client, renderer, store, runtime } for scripted screenshots.
 */
import * as runtime from '../app/runtime';
import { useStore } from '../app/store';

const q = new URLSearchParams(location.search);
const canvas = document.getElementById('c') as HTMLCanvasElement;
const disable = (q.get('disable') ?? '').split(',').filter(Boolean) as ('visuals' | 'overlays')[];
const renderer = runtime.attachRenderer(canvas, { disable, preserveDrawingBuffer: true });
(window as any).__astrolabe = { client: runtime.client, renderer, store: useStore, runtime };

let applied = false;
runtime.client.onStructure.on((s) => {
  if (!s.fresh || applied || s.bodies.length === 0) return; // the host announces an empty universe before the first load
  applied = true;
  // Apply overrides after the runtime has processed the fresh structure.
  queueMicrotask(() => {
    const st = useStore.getState();
    const id = (name: string | null) => (name ? s.bodies.find((b) => b.name === name)?.id ?? null : null);
    const focus = id(q.get('focus'));
    if (focus !== null) renderer.focusOn(focus, { instant: true });
    const cam: any = {};
    if (q.get('dist')) cam.distance = Number(q.get('dist'));
    if (q.get('az')) cam.azimuth = Number(q.get('az'));
    if (q.get('el')) cam.elevation = Number(q.get('el'));
    renderer.setCamera(cam, true);
    if (q.get('select')) st.set({ selectedId: id(q.get('select')) });
    if (q.get('scale')) st.setView({ scaleMode: q.get('scale') === 'true' ? 'true' : 'enhanced' });
    const flags = (q.get('view') ?? '').split(',').filter(Boolean);
    const patch: any = {};
    for (const f of flags) patch[f.replace(/^no-/, '')] = !f.startsWith('no-');
    st.setView(patch);
    if (q.get('rate')) runtime.setRate(Number(q.get('rate')));
    if (q.get('paused')) runtime.setPaused(q.get('paused') === '1');
    if (q.get('tool')) st.set({ tool: q.get('tool') as any });
  });
});
runtime.loadScenario(q.get('scenario') ?? 'solar-system');
