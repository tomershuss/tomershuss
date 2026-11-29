/**
 * SimClient: main-thread facade over the physics host. Owns the latest frame and the body list,
 * and exposes promise-based requests. Rendering reads `sample()` every animation frame; the UI
 * subscribes to structure/frame/event callbacks.
 */
import type { BodyState, PhysicsConfig, SimEvent, UniverseState } from '../physics/types';
import type { NewBody } from '../physics/simulation';
import type { BodyInfo, Frame, FromHost, Prediction, Structure, ToHost } from './protocol';
import { SimHost } from './SimHost';
import SimWorker from './sim.worker.ts?worker&inline';

type Listener<T> = (v: T) => void;

class Emitter<T> {
  private ls = new Set<Listener<T>>();
  on(l: Listener<T>): () => void { this.ls.add(l); return () => this.ls.delete(l); }
  emit(v: T): void { for (const l of this.ls) l(v); }
}

export interface Sample {
  /** Number of bodies. */
  n: number;
  /** Display time (s): frame time extrapolated to "now". */
  time: number;
  /** Positions extrapolated to the display time (3n, metres, inertial). */
  pos: Float64Array;
  vel: Float64Array;
  acc: Float64Array;
  frame: Frame;
}

export class SimClient {
  bodies: BodyInfo[] = [];
  structure: Structure | null = null;
  frame: Frame | null = null;
  /** True if physics runs in a Web Worker (false = main-thread fallback). */
  threaded = false;

  readonly onStructure = new Emitter<Structure>();
  readonly onFrame = new Emitter<Frame>();
  readonly onEvents = new Emitter<SimEvent[]>();

  private worker: Worker | null = null;
  private local: SimHost | null = null;
  private nextRequest = 1;
  private pending = new Map<number, (v: any) => void>();
  private idIndex = new Map<number, number>();
  private samplePos = new Float64Array(0);
  private sampleOut: Sample | null = null;
  /** Latest particle tags (kept across frames). */
  particleTags: Uint8Array = new Uint8Array(0);

  constructor() {
    try {
      this.worker = new SimWorker();
      this.worker.onmessage = (e: MessageEvent<FromHost>) => this.receive(e.data);
      this.worker.onerror = (e) => { console.error('Physics worker error', e.message ?? e); };
      this.threaded = true;
    } catch (err) {
      console.warn('Web Worker unavailable; running physics on the main thread.', err);
      this.startLocal();
    }
  }

  private startLocal(): void {
    this.threaded = false;
    const host = new SimHost((msg) => queueMicrotask(() => this.receive(msg)));
    host.budget = 6;
    this.local = host;
    const loop = () => { if (this.local !== host) return; const d = host.tick(); setTimeout(loop, Math.max(d, 4)); };
    loop();
  }

  dispose(): void {
    this.worker?.terminate();
    this.worker = null;
    this.local = null;
  }

  private send(msg: ToHost): void {
    if (this.worker) this.worker.postMessage(msg);
    else this.local?.handle(msg);
  }

  private receive(msg: FromHost): void {
    switch (msg.type) {
      case 'ready': break;
      case 'structure': {
        this.structure = msg.structure;
        this.bodies = msg.structure.bodies;
        this.idIndex.clear();
        this.bodies.forEach((b, i) => this.idIndex.set(b.id, i));
        this.onStructure.emit(msg.structure);
        break;
      }
      case 'frame': {
        const f = msg.frame;
        f.receivedAt = performance.now();
        if (f.particleTags) this.particleTags = f.particleTags;
        this.frame = f;
        this.onFrame.emit(f);
        if (f.events?.length) this.onEvents.emit(f.events);
        break;
      }
      case 'prediction': this.resolve(msg.prediction.requestId, msg.prediction); break;
      case 'universe': this.resolve(msg.requestId, msg.universe); break;
      case 'bodyAdded': this.resolve(msg.requestId, msg.id); break;
    }
  }

  private resolve(id: number, v: unknown): void {
    const r = this.pending.get(id);
    if (r) { this.pending.delete(id); r(v); }
  }

  private request<T>(make: (id: number) => ToHost): Promise<T> {
    const id = this.nextRequest++;
    return new Promise<T>((res) => { this.pending.set(id, res); this.send(make(id)); });
  }

  /* -------------------------------------- queries ----------------------------------------- */

  /** Index of a body in the current frame arrays, or −1. */
  indexOf(id: number | null | undefined): number {
    if (id === null || id === undefined) return -1;
    return this.idIndex.get(id) ?? -1;
  }

  byId(id: number | null | undefined): BodyInfo | undefined {
    const i = this.indexOf(id);
    return i >= 0 ? this.bodies[i] : undefined;
  }

  byName(name: string): BodyInfo | undefined { return this.bodies.find((b) => b.name === name); }

  /**
   * Latest state extrapolated to the current wall-clock time, so motion is smooth even though
   * physics frames arrive asynchronously. Extrapolation is linear in velocity and limited to 50 ms.
   * Returns null until the first frame consistent with the current body list has arrived.
   */
  sample(nowMs = performance.now()): Sample | null {
    const f = this.frame;
    if (!f || !this.structure || f.structureVersion !== this.structure.version || f.n !== this.bodies.length) return null;
    const n3 = f.n * 3;
    if (this.samplePos.length < n3) this.samplePos = new Float64Array(n3);
    let dt = 0;
    if (!f.paused && f.achievedRate !== 0) {
      const ageS = Math.min(Math.max(nowMs - (f.receivedAt ?? nowMs), 0), 50) / 1000;
      dt = f.achievedRate * ageS;
      // Never extrapolate across more than a fraction of a step: at high warp it would be meaningless.
      const lim = Math.abs(f.dt) > 0 ? Math.abs(f.dt) * 2 : Infinity;
      if (Math.abs(dt) > lim) dt = Math.sign(dt) * lim;
    }
    const p = this.samplePos;
    for (let k = 0; k < n3; k++) p[k] = f.pos[k] + f.vel[k] * dt;
    const out = this.sampleOut ?? (this.sampleOut = { n: 0, time: 0, pos: p, vel: f.vel, acc: f.acc, frame: f });
    out.n = f.n; out.time = f.time + dt; out.pos = p; out.vel = f.vel; out.acc = f.acc; out.frame = f;
    return out;
  }

  /* -------------------------------------- commands ---------------------------------------- */

  load(universe: UniverseState): void { this.frame = null; this.send({ type: 'load', universe }); }
  reset(): void { this.send({ type: 'reset' }); }
  /** Simulated seconds per real second; negative runs time backwards. */
  setRate(rate: number): void { this.send({ type: 'setRate', rate }); }
  setPaused(paused: boolean): void { this.send({ type: 'setPaused', paused }); }
  step(count = 1, dir: 1 | -1 = 1): void { this.send({ type: 'step', count, dir }); }
  setConfig(patch: Partial<PhysicsConfig>): void { this.send({ type: 'setConfig', patch }); }
  addBody(body: NewBody): Promise<number> { return this.request<number>((requestId) => ({ type: 'addBody', body, requestId })); }
  removeBody(id: number): void { this.send({ type: 'removeBody', id }); }
  updateBody(id: number, patch: Partial<BodyState>): void { this.send({ type: 'updateBody', id, patch }); }
  addParticles(pos: number[], vel: number[], tag = 0): void { this.send({ type: 'addParticles', pos, vel, tag }); }
  clearParticles(): void { this.send({ type: 'clearParticles' }); }
  /** Jump back to the stored keyframe at or before `time`. */
  restore(time: number): void { this.send({ type: 'restore', time }); }
  recenter(): void { this.send({ type: 'recenter' }); }
  getUniverse(): Promise<UniverseState> { return this.request<UniverseState>((requestId) => ({ type: 'getUniverse', requestId })); }
  /** N-body look-ahead for an existing body or a hypothetical one. */
  predict(opts: { bodyId?: number; candidate?: NewBody; duration: number; samples: number; relativeTo?: number }): Promise<Prediction> {
    return this.request<Prediction>((requestId) => ({ type: 'predict', requestId, ...opts }));
  }

  /** Current full state of one body (from the latest frame), or null. */
  bodyState(id: number): BodyState | null {
    const i = this.indexOf(id), f = this.frame;
    if (i < 0 || !f || i >= f.n) return null;
    const b = this.bodies[i], k = i * 3;
    return { ...b, pos: [f.pos[k], f.pos[k + 1], f.pos[k + 2]], vel: [f.vel[k], f.vel[k + 1], f.vel[k + 2]] };
  }
}
