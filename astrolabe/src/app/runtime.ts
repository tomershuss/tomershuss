/**
 * Runtime glue: the single SimClient, the Renderer instance, and the functions the UI calls to
 * control the simulation. Also forwards simulation frames into the store at a modest rate.
 */
import { SimClient } from '../sim/SimClient';
import { Renderer, type RendererOptions } from '../render/Renderer';
import { useStore, DEFAULT_VIEW } from './store';
import { scenarioById } from '../data/scenarios';
import type { BodyState, PhysicsConfig, UniverseState } from '../physics/types';
import type { NewBody } from '../physics/simulation';

export const client = new SimClient();
let renderer: Renderer | null = null;

export function attachRenderer(canvas: HTMLCanvasElement, opts?: RendererOptions): Renderer {
  renderer?.dispose();
  renderer = new Renderer(canvas, client, useStore, opts);
  return renderer;
}
export function detachRenderer(): void { renderer?.dispose(); renderer = null; }
export function getRenderer(): Renderer | null { return renderer; }

let lastStatsWall = 0;
let lastLedgerEpoch = -1;
let needBaseline = true;

client.onStructure.on((s) => {
  const st = useStore.getState();
  const patch: Partial<ReturnType<typeof useStore.getState>> = {
    ready: true, bodies: s.bodies, structureVersion: s.version, config: s.config, universeName: s.name, scenarioId: s.scenarioId ?? null,
  };
  if (s.fresh) {
    const v = s.view ?? {};
    const byName = (name?: string) => (name ? s.bodies.find((b) => b.name === name)?.id ?? null : null);
    const a = byName(v.focus), b = byName(v.rotatingWith);
    patch.focusId = a;
    patch.selectedId = byName(v.select);
    patch.compareId = null;
    patch.hoverId = null;
    patch.paused = v.paused ?? false;
    if (v.rate !== undefined) { patch.rate = Math.abs(v.rate); patch.direction = v.rate < 0 ? -1 : 1; }
    patch.view = {
      ...DEFAULT_VIEW, ...{ bloom: st.view.bloom, starBrightness: st.view.starBrightness, ambient: st.view.ambient, labels: st.view.labels, fov: st.view.fov },
      scaleMode: v.scaleMode ?? 'enhanced', trails: v.trails ?? true,
      rotating: a !== null && b !== null ? { a, b } : null,
    };
    patch.events = [];
    patch.diag = null; patch.diag0 = null;
    patch.tool = 'select';
    needBaseline = true;
  } else {
    // Drop references to bodies that no longer exist.
    const has = (id: number | null) => id !== null && s.bodies.some((b) => b.id === id);
    if (!has(st.selectedId)) patch.selectedId = null;
    if (!has(st.compareId)) patch.compareId = null;
    if (st.view.rotating && (!has(st.view.rotating.a) || !has(st.view.rotating.b))) patch.view = { ...st.view, rotating: null };
  }
  useStore.setState(patch);
});

client.onFrame.on((f) => {
  const nowMs = performance.now();
  const st = useStore.getState();
  if (f.ledgerEpoch !== lastLedgerEpoch) { lastLedgerEpoch = f.ledgerEpoch; needBaseline = true; }
  const patch: Partial<ReturnType<typeof useStore.getState>> = {};
  let any = false;
  if (f.diag) {
    if (needBaseline) { patch.diag0 = f.diag; needBaseline = false; }
    patch.diag = f.diag; any = true;
  }
  if (nowMs - lastStatsWall > 100) {
    lastStatsWall = nowMs;
    patch.stats = {
      time: f.time, epochJD: client.structure?.epochJD ?? 2451545, achievedRate: f.achievedRate, limited: f.limited, integrator: f.integrator, dt: f.dt,
      stepsPerSecond: f.stepsPerSecond, stepCount: f.stepCount, bodyCount: f.n, particleCount: f.particleCount, fps: renderer?.fps ?? 0, threaded: client.threaded,
      history: f.history ?? null,
    };
    if (st.paused !== f.paused) patch.paused = f.paused;
    any = true;
  }
  if (any) useStore.setState(patch);
});

client.onEvents.on((ev) => useStore.getState().pushEvents(ev));

/* ------------------------------------------ actions ----------------------------------------- */

export function loadUniverse(u: UniverseState): void { client.load(u); }

export function loadScenario(id: string): boolean {
  const sc = scenarioById(id);
  if (!sc) return false;
  client.load(sc.build());
  return true;
}

export function setPaused(paused: boolean): void { useStore.setState({ paused }); client.setPaused(paused); }
export function togglePause(): void { setPaused(!useStore.getState().paused); }

/** Speed magnitude in simulated seconds per real second. */
export function setRate(rate: number): void {
  const st = useStore.getState();
  useStore.setState({ rate });
  client.setRate(rate * st.direction);
}

export function setDirection(direction: 1 | -1): void {
  const st = useStore.getState();
  useStore.setState({ direction });
  client.setRate(st.rate * direction);
}

export function stepOnce(dir: 1 | -1 = 1): void { setPaused(true); client.step(1, dir); }
export function resetScenario(): void { client.reset(); }
export function restoreTime(time: number): void { client.restore(time); }

export function setConfig(patch: Partial<PhysicsConfig>): void {
  useStore.setState((s) => ({ config: { ...s.config, ...patch } }));
  client.setConfig(patch);
}

export function updateBody(id: number, patch: Partial<BodyState>): void { client.updateBody(id, patch); }
export function removeBody(id: number): void { client.removeBody(id); }
export function addBody(body: NewBody): Promise<number> { return client.addBody(body); }

/** Focus the camera on a body (and optionally frame it). */
export function focusBody(id: number | null, fit = false): void {
  if (renderer) renderer.focusOn(id, { fit });
  else useStore.setState({ focusId: id });
}
