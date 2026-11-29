/**
 * Simulation: owns the state of every body, chooses and drives the integrator, resolves
 * collisions and tidal disruptions, advances test particles and keeps the energy ledger.
 *
 * No DOM or rendering dependencies: this class runs unchanged in Node (validation tests) and in
 * the browser's physics worker.
 */
import type {
  BodyKind, BodyState, Diagnostics, PhysicsConfig, SimEvent, UniverseState, Vec3, VisualSpec, ViewHints,
} from './types';
import { DEFAULT_CONFIG } from './types';
import { AU, C_LIGHT, J2000_JD } from './constants';
import { GR_1PN, GR_POTENTIAL, makeForceModel, type ForceModel, accelerations } from './forces';
import { Leapfrog } from './integrators/leapfrog';
import { IAS15 } from './integrators/ias15';
import { WisdomHolman } from './integrators/wh';
import type { Core } from './integrators/core';
import { Particles } from './particles';
import { resolveEncounters } from './collisions';
import { angularMomentum, centerOfMass, momentum, totalEnergy } from './diagnostics';

export interface BodyMeta {
  id: number;
  name: string;
  kind: BodyKind;
  color: string;
  luminosity?: number;
  albedo?: number;
  visual?: VisualSpec;
  gen: number;
  /** Seconds spent continuously inside a heavier body's Roche zone. */
  rocheT?: number;
  /**
   * For tidal debris: the mass of one cohesive piece (kg). A re-accreted clump of several pieces
   * can be pulled apart again; a single piece cannot.
   */
  unit?: number;
}

export type NewBody = Omit<BodyState, 'id'> & { id?: number; unit?: number };

export interface AdvanceOptions {
  /** Wall-clock deadline (performance.now() value). The call returns after the step that crosses it. */
  deadline?: number;
  /** Finish exactly at the requested time (the final step is shortened). Used by tests and predictions. */
  exact?: boolean;
  /** Stop after this many steps. */
  maxSteps?: number;
}

export type ActiveIntegrator = 'ias15' | 'leapfrog' | 'yoshida4' | 'wh';

const now = (): number => (typeof performance !== 'undefined' ? performance.now() : Date.now());

export class Simulation implements Core {
  cfg: PhysicsConfig;
  fm: ForceModel;
  name = 'Untitled';
  scenarioId?: string;
  view?: ViewHints;
  epochJD = J2000_JD;
  /** Simulation time in seconds since the epoch. */
  time = 0;

  n = 0;
  private cap = 0;
  m = new Float64Array(0);
  R = new Float64Array(0);
  x = new Float64Array(0);
  v = new Float64Array(0);
  a = new Float64Array(0);
  meta: BodyMeta[] = [];
  particles = new Particles();

  events: SimEvent[] = [];
  /** Orbital energy removed by discontinuous events (mergers, disruptions): E + eventEnergy is continuous. */
  eventEnergy = 0;
  /** Kinetic energy converted to heat in collisions. */
  dissipated = 0;
  /** Orbital angular momentum turned into (untracked) spin by mergers and disruptions. */
  eventL: Vec3 = [0, 0, 0];
  /** Incremented whenever the list of bodies or their static properties change. */
  structureVersion = 0;
  /** Incremented whenever conserved quantities are expected to jump (edits, config changes). */
  ledgerEpoch = 0;
  stepCount = 0;
  /** Signed length of the last step taken (s). */
  lastDt = 0;
  /** Integrator used for the last step. */
  active: ActiveIntegrator = 'ias15';
  /** True while Wisdom–Holman is temporarily replaced by IAS15 (close encounter). */
  whFallback = false;

  private lf = new Leapfrog();
  private ias = new IAS15();
  private wh = new WisdomHolman();
  private lfStep = 0;
  private lfGrow = 0;
  private nextId = 1;
  private rng = 0x9e3779b9;
  private whNote = '';
  private accFresh = false;
  private lowEvents = 0;
  private srcScratch = new Int32Array(0);
  private contactR = new Float64Array(0);

  constructor(u?: UniverseState) {
    this.cfg = { ...DEFAULT_CONFIG };
    this.fm = makeForceModel(this.cfg, GR_1PN);
    if (u) this.load(u);
  }

  /* ---------------------------------------------------------------------------------------- */
  /* State management                                                                          */
  /* ---------------------------------------------------------------------------------------- */

  reserve(cap: number): void {
    if (cap <= this.cap) return;
    const ncap = Math.max(cap, 32);
    const g1 = (a: Float64Array) => { const b = new Float64Array(ncap); b.set(a.subarray(0, this.n)); return b; };
    const g3 = (a: Float64Array) => { const b = new Float64Array(ncap * 3); b.set(a.subarray(0, this.n * 3)); return b; };
    this.m = g1(this.m); this.R = g1(this.R);
    this.x = g3(this.x); this.v = g3(this.v); this.a = g3(this.a);
    this.cap = ncap;
    if (this.fm?.contactRadii) this.refreshForceModel();
  }

  load(u: UniverseState): void {
    this.cfg = { ...DEFAULT_CONFIG, ...u.config };
    this.name = u.name;
    this.scenarioId = u.scenarioId;
    this.view = u.view;
    this.epochJD = u.epochJD ?? J2000_JD;
    this.time = u.time ?? 0;
    this.n = 0;
    this.meta = [];
    this.nextId = 1;
    this.events = [];
    this.eventEnergy = 0;
    this.dissipated = 0;
    this.eventL = [0, 0, 0];
    this.stepCount = 0;
    this.lastDt = 0;
    this.whFallback = false;
    this.whNote = '';
    this.rng = 0x9e3779b9;
    this.reserve(Math.max(u.bodies.length, this.cfg.maxBodies) + 64);
    for (const b of u.bodies) this.appendBody(b);
    this.particles.load(u.particles);
    this.refreshForceModel();
    this.invalidate();
    this.structureVersion++;
    this.ledgerEpoch++;
  }

  toUniverse(): UniverseState {
    return {
      format: 'astrolabe-universe',
      version: 1,
      name: this.name,
      time: this.time,
      epochJD: this.epochJD,
      bodies: this.bodies(),
      particles: this.particles.count ? this.particles.serialize() : undefined,
      config: { ...this.cfg },
      view: this.view,
      scenarioId: this.scenarioId,
    };
  }

  bodies(): BodyState[] {
    const out: BodyState[] = [];
    for (let i = 0; i < this.n; i++) out.push(this.bodyAt(i));
    return out;
  }

  bodyAt(i: number): BodyState {
    const k = i * 3, mt = this.meta[i];
    return {
      id: mt.id, name: mt.name, kind: mt.kind, mass: this.m[i], radius: this.R[i],
      pos: [this.x[k], this.x[k + 1], this.x[k + 2]], vel: [this.v[k], this.v[k + 1], this.v[k + 2]],
      color: mt.color, luminosity: mt.luminosity, albedo: mt.albedo, visual: mt.visual, gen: mt.gen || undefined,
    };
  }

  indexOf(id: number): number {
    for (let i = 0; i < this.n; i++) if (this.meta[i].id === id) return i;
    return -1;
  }

  indexOfName(name: string): number {
    for (let i = 0; i < this.n; i++) if (this.meta[i].name === name) return i;
    return -1;
  }

  /** Low-level append without invalidating integrators (used during encounter resolution). */
  appendBody(b: NewBody): number {
    if (this.n >= this.cap) this.reserve(Math.ceil(this.cap * 1.5) + 8);
    const i = this.n++, k = i * 3;
    let id = b.id ?? 0;
    if (!id || this.meta.some((mm, q) => q < i && mm.id === id)) id = this.nextId;
    this.nextId = Math.max(this.nextId, id + 1);
    this.m[i] = b.mass; this.R[i] = b.radius;
    this.x[k] = b.pos[0]; this.x[k + 1] = b.pos[1]; this.x[k + 2] = b.pos[2];
    this.v[k] = b.vel[0]; this.v[k + 1] = b.vel[1]; this.v[k + 2] = b.vel[2];
    this.a[k] = 0; this.a[k + 1] = 0; this.a[k + 2] = 0;
    this.meta[i] = { id, name: b.name, kind: b.kind, color: b.color, luminosity: b.luminosity, albedo: b.albedo, visual: b.visual, gen: b.gen ?? 0, unit: b.unit };
    return id;
  }

  /** Remove bodies flagged in `dead` (length >= n), preserving order. */
  compact(dead: Uint8Array): void {
    let w = 0;
    for (let i = 0; i < this.n; i++) {
      if (dead[i]) continue;
      if (w !== i) {
        this.m[w] = this.m[i]; this.R[w] = this.R[i];
        for (let d = 0; d < 3; d++) { this.x[w * 3 + d] = this.x[i * 3 + d]; this.v[w * 3 + d] = this.v[i * 3 + d]; this.a[w * 3 + d] = this.a[i * 3 + d]; }
        this.meta[w] = this.meta[i];
      }
      w++;
    }
    this.n = w;
    this.meta.length = w;
  }

  addBody(b: NewBody): number {
    this.syncIntegrators();
    const ok = [b.mass, b.radius, ...b.pos, ...b.vel].every((q) => Number.isFinite(q)) && b.mass >= 0 && b.radius > 0;
    if (!ok) return -1;
    // Two point masses at exactly the same place have an undefined mutual force: nudge the new one.
    let pos = b.pos;
    for (let i = 0, k = 0; i < this.n; i++, k += 3) {
      if (this.x[k] === pos[0] && this.x[k + 1] === pos[1] && this.x[k + 2] === pos[2]) {
        pos = [pos[0] + (this.R[i] + b.radius) * 1.05, pos[1], pos[2]];
      }
    }
    if (pos !== b.pos) b = { ...b, pos };
    const id = this.appendBody(b);
    this.afterEdit();
    return id;
  }

  removeBody(id: number): boolean {
    const i = this.indexOf(id);
    if (i < 0) return false;
    this.syncIntegrators();
    const dead = new Uint8Array(this.n);
    dead[i] = 1;
    this.compact(dead);
    this.afterEdit();
    return true;
  }

  updateBody(id: number, patch: Partial<BodyState>): boolean {
    const i = this.indexOf(id);
    if (i < 0) return false;
    this.syncIntegrators();
    const k = i * 3, mt = this.meta[i];
    if (patch.kind !== undefined) mt.kind = patch.kind;
    if (patch.mass !== undefined && Number.isFinite(patch.mass) && patch.mass >= 0) {
      this.m[i] = patch.mass;
      if (mt.kind === 'blackhole' && patch.radius === undefined) {
        const c = C_LIGHT * (this.cfg.cScale > 0 ? this.cfg.cScale : 1);
        this.R[i] = 2 * this.cfg.G * patch.mass / (c * c);
      }
    }
    if (patch.radius !== undefined && Number.isFinite(patch.radius) && patch.radius > 0) this.R[i] = patch.radius;
    const finite3 = (p: ArrayLike<number>) => Number.isFinite(p[0]) && Number.isFinite(p[1]) && Number.isFinite(p[2]);
    if (patch.pos && finite3(patch.pos)) { this.x[k] = patch.pos[0]; this.x[k + 1] = patch.pos[1]; this.x[k + 2] = patch.pos[2]; }
    if (patch.vel && finite3(patch.vel)) { this.v[k] = patch.vel[0]; this.v[k + 1] = patch.vel[1]; this.v[k + 2] = patch.vel[2]; }
    if (patch.name !== undefined) mt.name = patch.name;
    if (patch.color !== undefined) mt.color = patch.color;
    if (patch.luminosity !== undefined) mt.luminosity = patch.luminosity;
    if (patch.albedo !== undefined) mt.albedo = patch.albedo;
    if (patch.visual !== undefined) mt.visual = patch.visual;
    // Moving a body (drag tool, velocity edits) changes the dynamics but not the list of bodies:
    // only bump the structure version when something static changed.
    const staticChange = patch.kind !== undefined || patch.mass !== undefined || patch.radius !== undefined || patch.name !== undefined
      || patch.color !== undefined || patch.luminosity !== undefined || patch.albedo !== undefined || patch.visual !== undefined;
    this.invalidate();
    if (staticChange) this.structureVersion++;
    this.ledgerEpoch++;
    return true;
  }

  setConfig(patch: Partial<PhysicsConfig>): void {
    this.syncIntegrators();
    const before = this.cfg;
    this.cfg = { ...this.cfg, ...patch };
    this.refreshForceModel();
    this.invalidate();
    if (this.cfg.maxBodies + 64 > this.cap) this.reserve(this.cfg.maxBodies + 64);
    const dyn: (keyof PhysicsConfig)[] = ['G', 'forceLaw', 'exponent', 'refLength', 'yukawaLength', 'softening', 'gr', 'cScale', 'integrator'];
    if (dyn.some((k) => before[k] !== this.cfg[k])) this.ledgerEpoch++;
  }

  private afterEdit(): void {
    this.invalidate();
    this.structureVersion++;
    this.ledgerEpoch++;
  }

  /** Make sure x and v reflect the integrator's internal state (Wisdom–Holman keeps its own coordinates). */
  private syncIntegrators(): void { /* x and v are synchronised after every step */ }

  private invalidate(): void {
    this.refreshForceModel();
    this.lf.invalidate();
    this.ias.reset();
    this.wh.invalidate();
    this.lfStep = 0;
    this.lfGrow = 0;
    this.accFresh = false;
    this.particles.invalidate();
  }

  /** The integrator family selected by the configuration (before any temporary fallback). */
  baseIntegrator(): ActiveIntegrator {
    const sel = this.cfg.integrator;
    if (sel === 'auto') return this.n <= 96 ? 'ias15' : 'leapfrog';
    if (sel === 'wh') return WisdomHolman.applicable(this) === null ? 'wh' : 'ias15';
    return sel;
  }

  refreshForceModel(): void {
    const base = this.baseIntegrator();
    // Contact softening applies only between bodies that are allowed to overlap: tidal and
    // collisional fragments, which may not re-accrete inside a Roche zone. Every other body keeps a
    // contact radius of zero, so its attraction stays an exact point-mass force right up to the
    // moment a collision is resolved (a kink in the force there would spoil the integrator's
    // accuracy in exactly the step where the impact energy is measured).
    let overlap = false;
    if (this.contactR.length < this.cap) this.contactR = new Float64Array(this.cap);
    for (let i = 0; i < this.n; i++) {
      const frag = this.meta[i].gen > 0;
      this.contactR[i] = frag ? this.R[i] : 0;
      if (frag) overlap = true;
    }
    this.fm = makeForceModel(this.cfg, base === 'ias15' ? GR_1PN : GR_POTENTIAL, overlap ? this.contactR : null);
  }

  /** Deterministic pseudo-random numbers in [0, 1) (mulberry32) for debris generation. */
  random(): number {
    let t = (this.rng += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  pushEvent(e: SimEvent, low = false): void {
    // Low-priority events (fragment re-accretion, bounces) are rate-limited so they cannot flood the log.
    if (low) { if (this.lowEvents > 40) return; this.lowEvents++; }
    this.events.push(e);
    if (this.events.length > 400) this.events.splice(0, this.events.length - 400);
  }

  drainEvents(): SimEvent[] {
    const e = this.events;
    this.events = [];
    this.lowEvents = 0;
    return e;
  }

  /* ---------------------------------------------------------------------------------------- */
  /* Time stepping                                                                             */
  /* ---------------------------------------------------------------------------------------- */

  /**
   * Advance the simulation by `dt` seconds (negative runs time backwards). Returns the time actually
   * advanced, which is smaller than requested when the deadline expires or — for fixed-step
   * symplectic integrators — when the remainder is shorter than one step (the caller carries it over).
   */
  advance(dt: number, opts: AdvanceOptions = {}): number {
    if (dt === 0 || this.n === 0 || !Number.isFinite(dt)) return 0;
    const dir: 1 | -1 = dt > 0 ? 1 : -1;
    const want = Math.abs(dt);
    let remaining = want;
    let first = true;
    let steps = 0;
    const exact = !!opts.exact;
    const tiny = want * 1e-12;
    while (remaining > tiny) {
      // A remainder that is negligible next to the step size is carried over to the next call
      // rather than integrated as a degenerate micro-step.
      if (!exact && !first && remaining < 1e-6 * Math.abs(this.lastDt)) break;
      const h = this.stepOnce(dir, remaining, first || exact, exact);
      if (!(h > 0)) break;
      this.time += dir * h;
      this.lastDt = dir * h;
      remaining -= h;
      first = false;
      steps++;
      this.stepCount++;
      this.postStep(dir * h);
      if (this.n === 0) break;
      if (opts.maxSteps && steps >= opts.maxSteps) break;
      if (opts.deadline !== undefined && now() > opts.deadline) break;
    }
    this.flushParticles();
    return dir * (want - remaining);
  }

  /** Take exactly one step of the active integrator, no longer than `limit`. */
  singleStep(dir: 1 | -1 = 1, limit = Infinity): number {
    const h = this.stepOnce(dir, limit, true, false);
    if (h > 0) { this.time += dir * h; this.lastDt = dir * h; this.stepCount++; this.postStep(dir * h); this.flushParticles(); }
    return dir * h;
  }

  private stepOnce(dir: 1 | -1, limit: number, allowPartial: boolean, exact: boolean): number {
    const kind = this.baseIntegrator();
    const maxStep = this.cfg.maxStep > 0 ? this.cfg.maxStep : Infinity;
    this.accFresh = false;

    if (kind === 'wh') {
      if (!this.wh.valid) {
        this.wh.encounterFactor = this.whFallback ? 4 : 3;
        this.wh.init(this);
      }
      if (!this.wh.needFallback) {
        if (this.whFallback) {
          this.whFallback = false;
          this.pushEvent({ type: 'integrator', time: this.time, message: 'Encounter over: Wisdom–Holman mapping resumed' });
        }
        let h = this.wh.dt;
        if (h > limit) {
          if (!allowPartial) return 0;
          h = limit;
        }
        if (this.wh.step(this, dir * h)) {
          this.wh.sync(this);
          this.active = 'wh';
          return h;
        }
      }
      if (!this.whFallback) {
        this.whFallback = true;
        this.ias.reset();
        this.pushEvent({ type: 'integrator', time: this.time, message: `Wisdom–Holman paused (${this.wh.fallbackReason}); IAS15 takes over until the encounter ends` });
      }
      const h = Math.abs(this.ias.step(this, dir, Math.min(limit, maxStep)));
      this.wh.invalidate();
      this.active = 'ias15';
      return h;
    }

    if (kind === 'ias15') {
      if (this.cfg.integrator === 'wh') {
        const why = WisdomHolman.applicable(this);
        if (why && why !== this.whNote) {
          this.whNote = why;
          this.pushEvent({ type: 'integrator', time: this.time, message: `Wisdom–Holman is not applicable (${why}); using IAS15` });
        }
      }
      this.active = 'ias15';
      return Math.abs(this.ias.step(this, dir, Math.min(limit, maxStep)));
    }

    // Symplectic leapfrog family with a power-of-two shared step.
    const order = kind === 'yoshida4' ? 4 : 2;
    this.lf.prepare(this);
    const tau = Math.sqrt(this.lf.tau2);
    const eta = this.cfg.eta * (order === 4 ? 2.5 : 1);
    let dtAcc = Math.min(eta * tau, maxStep);
    if (!Number.isFinite(dtAcc) || !(dtAcc > 0)) dtAcc = Math.min(limit, 86400);
    if (this.cfg.minStep > 0 && dtAcc < this.cfg.minStep) dtAcc = Math.min(this.cfg.minStep, maxStep);
    let q = Math.pow(2, Math.floor(Math.log2(dtAcc)));
    if (this.lfStep > 0 && q > this.lfStep) {
      // Growing the step is deliberately sluggish: a larger step must have been acceptable for
      // 200/eta consecutive steps, which is one full orbit of the tightest pair for eccentricities
      // up to 0.9. A periodic system therefore settles on one constant step (set by its closest
      // approach) and the scheme stays symplectic; the step only breathes for one-off encounters.
      if (++this.lfGrow > 200 / eta) { q = this.lfStep * 2; this.lfGrow = 0; } else q = this.lfStep;
    } else {
      this.lfGrow = 0;
    }
    this.lfStep = q;
    let h = q;
    if (h > limit) {
      if (!allowPartial) return 0;
      h = exact ? limit : Math.pow(2, Math.floor(Math.log2(limit)));
      if (!(h > 0)) return 0;
    }
    this.lf.step(this, dir * h, order);
    this.accFresh = true;
    this.active = kind;
    return h;
  }

  private postStep(h: number): void {
    if (this.particles.count > 0) {
      this.particles.debt += h;
      if (Math.abs(this.particles.debt) >= this.particles.flushInterval(this.cfg.particleEta)) this.flushParticles();
    }
    if (resolveEncounters(this, h)) {
      this.invalidate();
    }
    this.guardFinite();
  }

  /**
   * A singular encounter between point masses (possible when collisions are switched off) can
   * produce non-finite numbers, which would then spread to every body through the force sum.
   * Remove the affected bodies and say so, rather than letting the whole universe turn into NaN.
   */
  private guardFinite(): void {
    const n3 = this.n * 3, x = this.x, v = this.v;
    let bad = false;
    for (let k = 0; k < n3; k++) if (!Number.isFinite(x[k]) || !Number.isFinite(v[k])) { bad = true; break; }
    if (!bad) return;
    const dead = new Uint8Array(this.n);
    const names: string[] = [];
    for (let i = 0, k = 0; i < this.n; i++, k += 3) {
      if (!Number.isFinite(x[k] + x[k + 1] + x[k + 2] + v[k] + v[k + 1] + v[k + 2])) { dead[i] = 1; names.push(this.meta[i].name); }
    }
    this.compact(dead);
    this.invalidate();
    this.structureVersion++;
    this.ledgerEpoch++;
    this.pushEvent({ type: 'warning', time: this.time, message: `Removed ${names.slice(0, 4).join(', ')}${names.length > 4 ? ` and ${names.length - 4} more` : ''}: the state became non-finite in a singular encounter. Enable collisions or softening to avoid this.` });
  }

  private flushParticles(): void {
    const p = this.particles;
    if (p.count === 0 || p.debt === 0) { if (p.count === 0) p.debt = 0; return; }
    // Escape radius: 2000 AU from the most massive body.
    let big = 0;
    for (let i = 1; i < this.n; i++) if (this.m[i] > this.m[big]) big = i;
    const k = big * 3;
    const esc = 2000 * AU;
    // In crowded systems particles feel only the bodies that matter (at least 1e-6 of the heaviest
    // mass); with few bodies they feel all of them.
    let src: Int32Array | null = null;
    if (this.n > 48) {
      if (this.srcScratch.length < this.n) this.srcScratch = new Int32Array(this.cap);
      const thr = 1e-6 * this.m[big];
      let c = 0;
      for (let i = 0; i < this.n; i++) if (this.m[i] >= thr) this.srcScratch[c++] = i;
      src = this.srcScratch.subarray(0, c);
    }
    p.flush(this.n, this.m, this.x, this.v, this.R, this.fm, this.cfg.particleEta, esc * esc, this.x[k] ?? 0, this.x[k + 1] ?? 0, this.x[k + 2] ?? 0, src);
  }

  /* ---------------------------------------------------------------------------------------- */
  /* Diagnostics                                                                               */
  /* ---------------------------------------------------------------------------------------- */

  /** Total orbital angular momentum of the massive bodies. */
  orbitalAngularMomentum(): Vec3 { return angularMomentum(this.n, this.m, this.x, this.v); }

  /** Kinetic + potential energy of the massive bodies. */
  orbitalEnergy(): number {
    const e = totalEnergy(this.n, this.m, this.x, this.v, this.fm);
    return e.kinetic + e.potential;
  }

  diagnostics(): Diagnostics {
    const e = totalEnergy(this.n, this.m, this.x, this.v, this.fm);
    const { com, mass } = centerOfMass(this.n, this.m, this.x);
    return {
      kinetic: e.kinetic,
      potential: e.potential,
      energy: e.kinetic + e.potential,
      eventEnergy: this.eventEnergy,
      dissipated: this.dissipated,
      eventAngularMomentum: [this.eventL[0], this.eventL[1], this.eventL[2]],
      momentum: momentum(this.n, this.m, this.v),
      angularMomentum: angularMomentum(this.n, this.m, this.x, this.v),
      centerOfMass: com,
      totalMass: mass,
    };
  }

  /** Accelerations for the current state (m/s²), evaluated on demand for display. */
  currentAccelerations(out?: Float64Array): Float64Array {
    const a = out && out.length >= this.n * 3 ? out : new Float64Array(this.n * 3);
    accelerations(this.n, this.m, this.x, this.v, a, this.fm, false);
    return a;
  }

  /** Shift positions and velocities so the centre of mass is at rest at the origin. */
  recenter(): void {
    const { com, mass } = centerOfMass(this.n, this.m, this.x);
    if (!(mass > 0)) return;
    const p = momentum(this.n, this.m, this.v);
    for (let i = 0, k = 0; i < this.n; i++, k += 3) {
      for (let d = 0; d < 3; d++) { this.x[k + d] -= com[d]; this.v[k + d] -= p[d] / mass; }
    }
    this.invalidate();
  }

  get position(): (i: number) => Vec3 {
    return (i) => [this.x[i * 3], this.x[i * 3 + 1], this.x[i * 3 + 2]];
  }
}
