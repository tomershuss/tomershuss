/**
 * SimHost: runs the Simulation and answers protocol messages. It normally lives in a Web Worker
 * (sim.worker.ts) but has no worker-specific code, so it can also run on the main thread as a
 * fallback where workers are unavailable.
 */
import { Simulation } from '../physics/simulation';
import type { BodyMeta } from '../physics/simulation';
import type { ParticleState, UniverseState } from '../physics/types';
import { findPrimaryIndex } from '../physics/analysis';
import type { BodyInfo, Frame, FromHost, PredictRequest, ToHost } from './protocol';

interface Keyframe {
  time: number;
  n: number;
  m: Float64Array; R: Float64Array; x: Float64Array; v: Float64Array;
  meta: BodyMeta[];
  particles?: ParticleState;
  eventEnergy: number; dissipated: number; eventL: [number, number, number];
  wall: number;
}

const MAX_KEYFRAMES = 360;
const now = (): number => performance.now();

export class SimHost {
  sim = new Simulation();
  private initial: UniverseState | null = null;
  private rate = 86400;
  private paused = true;
  private carry = 0;
  private lastTick = now();
  private seq = 0;
  private keyframes: Keyframe[] = [];
  private lastKeyWall = 0;
  private lastFrameWall = 0;
  private lastDiagWall = 0;
  private lastClassWall = 0;
  private lastStructure = -1;
  private fresh = true;
  private dirty = true;
  private achieved = 0;
  private rateWindow: { t: number; sim: number; steps: number }[] = [];
  private stepsPerSecond = 0;
  private limited = false;
  private particleVersionSent = -1;
  private accScratch = new Float64Array(0);
  private accAge = 0;
  private boundTo = new Map<number, { primary: number; name: string | null; pending: number; count: number }>();
  /** Milliseconds of physics per tick. */
  budget = 10;

  constructor(private post: (msg: FromHost, transfer?: Transferable[]) => void) {}

  handle(msg: ToHost): void {
    const sim = this.sim;
    switch (msg.type) {
      case 'load':
        this.initial = msg.universe;
        this.loadUniverse(msg.universe);
        break;
      case 'reset':
        if (this.initial) this.loadUniverse(this.initial);
        break;
      case 'setRate':
        this.rate = msg.rate; this.carry = 0; this.rateWindow = [];
        break;
      case 'setPaused':
        this.paused = msg.paused; this.carry = 0; this.lastTick = now(); this.rateWindow = [];
        if (msg.paused) this.captureKeyframe(true);
        break;
      case 'step': {
        this.captureKeyframe(false);
        for (let k = 0; k < msg.count; k++) sim.singleStep(msg.dir);
        break;
      }
      case 'setConfig':
        sim.setConfig(msg.patch);
        this.lastStructure = -1;
        break;
      case 'addBody': {
        this.captureKeyframe(true);
        const id = sim.addBody(msg.body);
        this.post({ type: 'bodyAdded', requestId: msg.requestId, id });
        break;
      }
      case 'removeBody':
        this.captureKeyframe(true);
        sim.removeBody(msg.id);
        break;
      case 'updateBody':
        sim.updateBody(msg.id, msg.patch);
        break;
      case 'addParticles':
        for (let k = 0; k + 2 < msg.pos.length; k += 3) sim.particles.add(msg.pos[k], msg.pos[k + 1], msg.pos[k + 2], msg.vel[k], msg.vel[k + 1], msg.vel[k + 2], msg.tag);
        break;
      case 'clearParticles':
        sim.particles.clear();
        break;
      case 'predict':
        this.predict(msg);
        return;
      case 'restore':
        this.restore(msg.time);
        break;
      case 'getUniverse':
        this.post({ type: 'universe', requestId: msg.requestId, universe: sim.toUniverse() });
        return;
      case 'recenter':
        sim.recenter();
        break;
    }
    this.dirty = true;
  }

  private loadUniverse(u: UniverseState): void {
    this.sim.load(u);
    this.keyframes = [];
    this.carry = 0;
    this.fresh = true;
    this.lastStructure = -1;
    this.boundTo.clear();
    this.rateWindow = [];
    this.achieved = 0;
    if (u.view?.rate !== undefined) this.rate = u.view.rate;
    this.paused = u.view?.paused ?? false;
    this.lastTick = now();
    this.captureKeyframe(true);
  }

  /** Called repeatedly by the host loop. Returns a suggested delay (ms) before the next tick. */
  tick(): number {
    const sim = this.sim;
    const t = now();
    const dtReal = Math.min(t - this.lastTick, 100) / 1000;
    this.lastTick = t;
    const running = !this.paused && this.rate !== 0 && sim.n > 0;
    let caughtUp = true;
    if (running) {
      this.carry += this.rate * dtReal;
      const steps0 = sim.stepCount;
      const adv = sim.advance(this.carry, { deadline: t + this.budget });
      this.carry -= adv;
      // If the physics cannot keep up, drop the backlog rather than letting it grow without bound.
      const maxCarry = Math.abs(this.rate) * 0.1;
      const behind = Math.abs(this.carry) > maxCarry && Math.abs(this.carry) > Math.abs(sim.lastDt) * 2;
      if (behind) this.carry = Math.sign(this.carry) * maxCarry;
      const t2 = now();
      // Still owing more than a step after using the whole budget: keep computing without a pause.
      caughtUp = t2 - t < this.budget * 0.8;
      this.rateWindow.push({ t: t2, sim: adv, steps: sim.stepCount - steps0 });
      while (this.rateWindow.length > 2 && t2 - this.rateWindow[0].t > 600) this.rateWindow.shift();
      if (this.rateWindow.length > 1) {
        const span = (t2 - this.rateWindow[0].t) / 1000;
        let s = 0, st = 0;
        for (let k = 1; k < this.rateWindow.length; k++) { s += this.rateWindow[k].sim; st += this.rateWindow[k].steps; }
        if (span > 0) { this.achieved = s / span; this.stepsPerSecond = st / span; }
      }
      this.limited = Math.abs(this.achieved) < 0.85 * Math.abs(this.rate) && this.rateWindow.length > 5 && behind;
      this.dirty = true;
      if (t2 - this.lastKeyWall > 700) this.captureKeyframe(false);
      if (t2 - this.lastClassWall > 500) { this.lastClassWall = t2; this.classify(); }
    } else {
      this.achieved = 0; this.stepsPerSecond = 0; this.limited = false;
    }
    const t3 = now();
    if (this.dirty ? t3 - this.lastFrameWall >= 14 : t3 - this.lastFrameWall >= 250) this.sendFrame(t3);
    // When the physics keeps up, one slice per display frame is enough (the renderer extrapolates
    // between frames); sleeping the rest avoids chopping the motion into needlessly small steps.
    if (!running) return 30;
    return caughtUp ? Math.max(1, 14 - (now() - t)) : 0;
  }

  private sendStructure(): void {
    const sim = this.sim;
    const bodies: BodyInfo[] = [];
    for (let i = 0; i < sim.n; i++) {
      const mt = sim.meta[i];
      bodies.push({ id: mt.id, name: mt.name, kind: mt.kind, mass: sim.m[i], radius: sim.R[i], color: mt.color, luminosity: mt.luminosity, albedo: mt.albedo, visual: mt.visual, gen: mt.gen });
    }
    this.post({ type: 'structure', structure: { version: sim.structureVersion, bodies, name: sim.name, scenarioId: sim.scenarioId, config: { ...sim.cfg }, epochJD: sim.epochJD, view: sim.view, fresh: this.fresh } });
    this.fresh = false;
    this.lastStructure = sim.structureVersion;
  }

  private sendFrame(t: number): void {
    const sim = this.sim;
    if (sim.structureVersion !== this.lastStructure) this.sendStructure();
    const n = sim.n, n3 = n * 3;
    const pos = sim.x.slice(0, n3), vel = sim.v.slice(0, n3);
    // Accelerations for display: every frame for small systems, every few frames for large ones.
    if (this.accScratch.length < n3) this.accScratch = new Float64Array(Math.max(n3, 96));
    if (n <= 160 || this.accAge++ >= 6 || this.dirty) { sim.currentAccelerations(this.accScratch); this.accAge = 0; }
    const acc = this.accScratch.slice(0, n3);
    const frame: Frame = {
      seq: this.seq++, structureVersion: sim.structureVersion, ledgerEpoch: sim.ledgerEpoch, time: sim.time, n, pos, vel, acc,
      particleCount: sim.particles.count,
      paused: this.paused, rate: this.rate, achievedRate: this.achieved, limited: this.limited,
      integrator: sim.active + (sim.whFallback ? ' (encounter)' : ''), dt: sim.lastDt, stepsPerSecond: this.stepsPerSecond, stepCount: sim.stepCount,
    };
    const transfer: Transferable[] = [pos.buffer, vel.buffer, acc.buffer];
    if (sim.particles.count > 0) {
      frame.particles = sim.particles.pos.slice(0, sim.particles.count * 3);
      transfer.push(frame.particles.buffer);
    }
    if (sim.particles.version !== this.particleVersionSent) {
      frame.particleTags = sim.particles.tag.slice(0, sim.particles.count);
      transfer.push(frame.particleTags.buffer);
      this.particleVersionSent = sim.particles.version;
    }
    if (t - this.lastDiagWall > 100 || this.dirty && this.paused) { frame.diag = sim.diagnostics(); this.lastDiagWall = t; }
    const ev = sim.drainEvents();
    if (ev.length) frame.events = ev;
    if (this.keyframes.length) frame.history = { start: this.keyframes[0].time, end: this.keyframes[this.keyframes.length - 1].time, count: this.keyframes.length };
    this.post({ type: 'frame', frame }, transfer);
    this.lastFrameWall = t;
    this.dirty = false;
  }

  /* ----------------------------------- keyframes / rewind ---------------------------------- */

  private captureKeyframe(force: boolean): void {
    const sim = this.sim;
    if (sim.n === 0) return;
    const last = this.keyframes[this.keyframes.length - 1];
    if (last && last.time === sim.time && !force) return;
    if (last && last.time === sim.time && force) this.keyframes.pop();
    // Keyframes must be ordered in simulation time: when running backwards, drop the future.
    while (this.keyframes.length && this.keyframes[this.keyframes.length - 1].time > sim.time) this.keyframes.pop();
    const n = sim.n;
    this.keyframes.push({
      time: sim.time, n, m: sim.m.slice(0, n), R: sim.R.slice(0, n), x: sim.x.slice(0, n * 3), v: sim.v.slice(0, n * 3),
      meta: sim.meta.map((mm) => ({ ...mm })),
      particles: sim.particles.count && sim.particles.count <= 6000 ? sim.particles.serialize() : undefined,
      eventEnergy: sim.eventEnergy, dissipated: sim.dissipated, eventL: [sim.eventL[0], sim.eventL[1], sim.eventL[2]], wall: now(),
    });
    this.lastKeyWall = now();
    if (this.keyframes.length > MAX_KEYFRAMES) {
      // Thin the older half: keep every second keyframe there.
      const half = Math.floor(this.keyframes.length / 2);
      const kept: Keyframe[] = [];
      for (let k = 0; k < half; k++) if (k % 2 === 0) kept.push(this.keyframes[k]);
      this.keyframes = kept.concat(this.keyframes.slice(half));
    }
  }

  private restore(time: number): void {
    if (!this.keyframes.length) return;
    let best = 0;
    for (let k = 0; k < this.keyframes.length; k++) if (this.keyframes[k].time <= time) best = k;
    const kf = this.keyframes[best];
    const sim = this.sim;
    const bodies = [];
    for (let i = 0; i < kf.n; i++) {
      const mt = kf.meta[i];
      bodies.push({ id: mt.id, name: mt.name, kind: mt.kind, mass: kf.m[i], radius: kf.R[i], pos: [kf.x[i * 3], kf.x[i * 3 + 1], kf.x[i * 3 + 2]] as [number, number, number], vel: [kf.v[i * 3], kf.v[i * 3 + 1], kf.v[i * 3 + 2]] as [number, number, number], color: mt.color, luminosity: mt.luminosity, albedo: mt.albedo, visual: mt.visual, gen: mt.gen });
    }
    const u = sim.toUniverse();
    const hadParticles = !!u.particles;
    sim.load({ ...u, time: kf.time, bodies, particles: kf.particles ?? (hadParticles ? u.particles : undefined) });
    sim.eventEnergy = kf.eventEnergy; sim.dissipated = kf.dissipated; sim.eventL = [kf.eventL[0], kf.eventL[1], kf.eventL[2]];
    this.keyframes.length = best + 1;
    this.carry = 0;
    this.boundTo.clear();
  }

  /* ------------------------------ ejection / capture detection ----------------------------- */

  private classify(): void {
    const sim = this.sim;
    if (sim.n > 200 || sim.n < 2) return;
    const G = sim.cfg.G;
    const seen = new Set<number>();
    for (let i = 0; i < sim.n; i++) {
      const mt = sim.meta[i];
      if (mt.gen > 0) continue;
      seen.add(mt.id);
      const p = findPrimaryIndex(sim, G, i);
      const cur = p.bound && p.index >= 0 ? sim.meta[p.index].id : -1;
      const rec = this.boundTo.get(mt.id);
      const curName = cur >= 0 ? sim.meta[p.index].name : null;
      if (!rec) { this.boundTo.set(mt.id, { primary: cur, name: curName, pending: cur, count: 0 }); continue; }
      if (cur === rec.primary) { rec.pending = cur; rec.count = 0; continue; }
      if (cur !== rec.pending) { rec.pending = cur; rec.count = 1; continue; }
      if (++rec.count < 3) continue;
      // The previous primary may no longer exist (removed or merged); its name was remembered.
      const prevName = rec.primary >= 0 ? rec.name : null;
      // Swapping allegiance between the members of a bound pair of comparable mass (a planet around
      // a binary star, stars in a triple) is bookkeeping, not an event worth announcing.
      if (cur >= 0 && rec.primary >= 0) {
        const a = sim.indexOf(rec.primary), b = p.index;
        if (a >= 0 && b >= 0 && a !== b) {
          const ratio = Math.min(sim.m[a], sim.m[b]) / Math.max(sim.m[a], sim.m[b]);
          const a3 = a * 3, b3 = b * 3;
          const dx = sim.x[a3] - sim.x[b3], dy = sim.x[a3 + 1] - sim.x[b3 + 1], dz = sim.x[a3 + 2] - sim.x[b3 + 2];
          const wx = sim.v[a3] - sim.v[b3], wy = sim.v[a3 + 1] - sim.v[b3 + 1], wz = sim.v[a3 + 2] - sim.v[b3 + 2];
          const en = 0.5 * (wx * wx + wy * wy + wz * wz) - G * (sim.m[a] + sim.m[b]) / Math.hypot(dx, dy, dz);
          if (ratio > 0.05 && en < 0) { rec.primary = cur; rec.name = curName; rec.count = 0; continue; }
        }
      }
      const k = i * 3;
      const pos: [number, number, number] = [sim.x[k], sim.x[k + 1], sim.x[k + 2]];
      if (cur < 0) {
        if (prevName) sim.pushEvent({ type: 'unbound', time: sim.time, message: `${mt.name} is no longer bound to ${prevName}: it is on an escape trajectory`, bodyIds: [mt.id], pos });
      } else {
        // The heaviest body cannot be "captured" by a lighter one: the two have become a binary.
        let heaviest = true;
        for (let q = 0; q < sim.n; q++) if (sim.m[q] > sim.m[i]) { heaviest = false; break; }
        const message = heaviest ? `${mt.name} and ${curName} now form a bound pair`
          : prevName ? `${mt.name} left ${prevName} and is now bound to ${curName}` : `${mt.name} was captured by ${curName}`;
        sim.pushEvent({ type: 'capture', time: sim.time, message, bodyIds: [mt.id, cur], pos });
      }
      rec.primary = cur; rec.name = curName; rec.count = 0;
    }
    for (const id of this.boundTo.keys()) if (!seen.has(id)) this.boundTo.delete(id);
  }

  /* -------------------------------------- prediction --------------------------------------- */

  private predict(req: PredictRequest): void {
    const sim = this.sim;
    const startTime = sim.time;
    const empty = () => this.post({ type: 'prediction', prediction: { requestId: req.requestId, points: new Float64Array(0), count: 0, step: 0, relativeTo: req.relativeTo, collided: false, startTime } });
    const all = sim.bodies();
    let target = req.bodyId !== undefined ? all.find((b) => b.id === req.bodyId) : undefined;
    if (req.candidate) { target = { ...req.candidate, id: -7 }; all.push(target); }
    if (!target || req.samples < 2 || !(req.duration > 0)) return empty();
    // Keep only bodies that matter for the target: those providing at least 1e-5 of the strongest
    // pull on it, the reference body, and anything at least as massive as 1e-3 of the heaviest.
    const G = sim.cfg.G;
    let amax = 0, mmax = 0;
    const pulls = all.map((b) => {
      mmax = Math.max(mmax, b.mass);
      if (b === target) return Infinity;
      const d2 = (b.pos[0] - target!.pos[0]) ** 2 + (b.pos[1] - target!.pos[1]) ** 2 + (b.pos[2] - target!.pos[2]) ** 2;
      const a = d2 > 0 ? G * b.mass / d2 : 0;
      if (a > amax) amax = a;
      return a;
    });
    const subset = all.filter((b, k) => b === target || b.id === req.relativeTo || pulls[k] >= 1e-5 * amax || b.mass >= 1e-3 * mmax);
    const ps = new Simulation({
      format: 'astrolabe-universe', version: 1, name: 'prediction', time: 0, epochJD: sim.epochJD, bodies: subset,
      config: { ...sim.cfg, roche: false, debrisParticles: 0, collisions: sim.cfg.collisions === 'none' ? 'none' : 'merge', integrator: subset.length > 80 ? 'leapfrog' : 'ias15' },
    });
    const tid = target.id === -7 ? ps.meta[ps.n - 1].id : target.id;
    const points = new Float64Array(req.samples * 3);
    const step = req.duration / (req.samples - 1);
    const deadline = now() + 30;
    let count = 0, collided = false, collidedWith: string | undefined;
    for (let s = 0; s < req.samples; s++) {
      if (s > 0) ps.advance(step, { exact: true, deadline: deadline + 5 });
      const ti = ps.indexOf(tid);
      if (ti < 0) {
        collided = true;
        const ev = ps.drainEvents().find((e) => e.type === 'merge');
        collidedWith = ev?.message;
        break;
      }
      const ri = req.relativeTo !== undefined ? ps.indexOf(req.relativeTo) : -1;
      for (let d = 0; d < 3; d++) points[s * 3 + d] = ps.x[ti * 3 + d] - (ri >= 0 ? ps.x[ri * 3 + d] : 0);
      count++;
      if (now() > deadline) break;
    }
    this.post({ type: 'prediction', prediction: { requestId: req.requestId, points, count, step, relativeTo: req.relativeTo, collided, collidedWith, startTime } }, [points.buffer]);
  }
}
