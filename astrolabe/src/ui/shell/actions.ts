/** Interface-level actions shared by the top bar, panels, search palette and keyboard shortcuts. */
import * as runtime from '../../app/runtime';
import { useStore, type ViewSettings } from '../../app/store';
import { useUI } from '../uiStore';
import { neighbourRate } from './speeds';
import { scenarioById } from '../../data/scenarios';

export function selectBody(id: number | null): void {
  useStore.getState().set({ selectedId: id });
}

/** Select a body and glide the camera to it; `fit` also frames it. */
export function selectAndFocus(id: number, fit = true): void {
  useStore.getState().set({ selectedId: id });
  runtime.focusBody(id, fit);
}

/**
 * Pause the simulation and wait until the paused state has arrived on this thread, so that body
 * states read from the client are exact rather than a frame old (at high time-warp a planet moves
 * hundreds of thousands of kilometres between frames). Resolves to a function that resumes.
 */
export function freeze(): Promise<() => void> {
  const wasPaused = useStore.getState().paused;
  if (wasPaused && runtime.client.frame?.paused) return Promise.resolve(() => undefined);
  runtime.setPaused(true);
  return new Promise((resolve) => {
    let done = false;
    const finish = () => {
      if (done) return;
      done = true; off(); window.clearTimeout(timer);
      resolve(() => { if (!wasPaused) runtime.setPaused(false); });
    };
    const off = runtime.client.onFrame.on((f) => { if (f.paused) finish(); });
    const timer = window.setTimeout(finish, 600);
  });
}

/**
 * Remove a body. Undo rewinds the whole universe to the instant of removal (a keyframe is stored
 * there), which is the only way to put the body back consistently once time has moved on.
 */
export async function removeWithUndo(id: number): Promise<void> {
  const info = runtime.client.byId(id);
  if (!info) return;
  const resume = await freeze();
  const t = runtime.client.frame?.time ?? 0;
  runtime.removeBody(id);
  const st = useStore.getState();
  if (st.selectedId === id) st.set({ selectedId: null });
  resume();
  useUI.getState().notify(`Removed ${info.name}`, {
    actionLabel: 'Undo', ttl: 9000,
    onAction: () => { runtime.restoreTime(t); },
  });
}

export async function duplicateBody(id: number): Promise<void> {
  const resume = await freeze();
  const s = runtime.client.bodyState(id);
  if (!s) { resume(); return; }
  // Offset the copy by a few radii along its direction of travel so the two do not start merged.
  const sp = Math.hypot(s.vel[0], s.vel[1], s.vel[2]) || 1;
  const off = Math.max(s.radius * 6, 1);
  const copy = { ...s, id: undefined, name: `${s.name} copy`, pos: [s.pos[0] + s.vel[0] / sp * off, s.pos[1] + s.vel[1] / sp * off, s.pos[2] + s.vel[2] / sp * off] as [number, number, number] };
  const nid = await runtime.addBody(copy);
  useStore.getState().set({ selectedId: nid });
  resume();
}

export function loadScenarioFromUI(id: string): void {
  const sc = scenarioById(id);
  if (!sc) return;
  useUI.getState().set({ experimentOpen: true, popover: null });
  try {
    runtime.loadScenario(id);
  } catch (err) {
    console.error(err);
    useUI.getState().notify(`Could not build "${sc.title}": ${err instanceof Error ? err.message : String(err)}`, { kind: 'warn', ttl: 9000 });
  }
}

export function stepRate(dir: 1 | -1): void {
  runtime.setRate(neighbourRate(useStore.getState().rate, dir));
}

export function toggleView(key: keyof ViewSettings): void {
  const st = useStore.getState();
  const cur = st.view[key];
  if (typeof cur === 'boolean') st.setView({ [key]: !cur } as Partial<ViewSettings>);
}

export function toggleReverse(): void {
  runtime.setDirection(useStore.getState().direction === 1 ? -1 : 1);
}

/** Save a PNG of the current view. */
export function downloadScreenshot(): void {
  const r = runtime.getRenderer();
  if (!r) return;
  try {
    const a = document.createElement('a');
    a.href = r.screenshot();
    a.download = `astrolabe-${new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)}.png`;
    document.body.appendChild(a); a.click(); a.remove();
  } catch (err) {
    useUI.getState().notify('Could not capture the view.', { kind: 'warn' });
    console.error(err);
  }
}
