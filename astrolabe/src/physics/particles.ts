/**
 * Massless test particles (asteroid belts, debris, Trojans). They feel every massive body but
 * exert no force. Integrated with kick–drift–kick; each particle sub-steps according to its own
 * local dynamical time while the massive bodies are moved linearly across the interval.
 *
 * This is an approximation by construction (documented in the UI): particles do not perturb the
 * massive bodies, and close encounters are resolved with at most `MAX_SUB` sub-steps.
 */
import type { ForceModel } from './forces';
import { pairForceScalar, LAW_NEWTON } from './forces';
import type { ParticleState } from './types';

const MAX_SUB = 48;

export class Particles {
  count = 0;
  pos = new Float64Array(0);
  vel = new Float64Array(0);
  acc = new Float64Array(0);
  tag = new Uint8Array(0);
  /** Local angular frequency squared (max over bodies of G m / r³), from the last force pass. */
  private w2 = new Float64Array(0);
  private accValid = false;
  /** Particles absorbed by bodies since the counter was last read. */
  absorbed = 0;
  /** Simulated time not yet applied to the particles. */
  debt = 0;
  /** Optional subset of body indices that act on particles (null = all). */
  private src: Int32Array | null = null;
  /** RMS angular frequency of the population (rad/s). */
  wRms = 0;
  version = 0;

  private ensure(cap: number): void {
    if (this.pos.length >= cap * 3) return;
    const ncap = Math.max(cap, Math.ceil(this.pos.length / 3 * 1.5), 64);
    const grow = (a: Float64Array) => { const b = new Float64Array(ncap * 3); b.set(a.subarray(0, this.count * 3)); return b; };
    this.pos = grow(this.pos); this.vel = grow(this.vel); this.acc = grow(this.acc);
    const t = new Uint8Array(ncap); t.set(this.tag.subarray(0, this.count)); this.tag = t;
    const w = new Float64Array(ncap); w.set(this.w2.subarray(0, this.count)); this.w2 = w;
  }

  clear(): void { this.count = 0; this.accValid = false; this.debt = 0; this.version++; }

  load(s?: ParticleState): void {
    this.clear();
    if (!s || !s.count) return;
    this.ensure(s.count);
    this.count = s.count;
    for (let k = 0; k < s.count * 3; k++) { this.pos[k] = s.pos[k]; this.vel[k] = s.vel[k]; }
    for (let k = 0; k < s.count; k++) this.tag[k] = s.tag[k] ?? 0;
  }

  serialize(): ParticleState {
    return {
      count: this.count,
      pos: Array.from(this.pos.subarray(0, this.count * 3)),
      vel: Array.from(this.vel.subarray(0, this.count * 3)),
      tag: Array.from(this.tag.subarray(0, this.count)),
    };
  }

  add(px: number, py: number, pz: number, vx: number, vy: number, vz: number, tag = 0): void {
    this.ensure(this.count + 1);
    const k = this.count * 3;
    this.pos[k] = px; this.pos[k + 1] = py; this.pos[k + 2] = pz;
    this.vel[k] = vx; this.vel[k + 1] = vy; this.vel[k + 2] = vz;
    this.acc[k] = 0; this.acc[k + 1] = 0; this.acc[k + 2] = 0;
    this.tag[this.count] = tag;
    this.count++;
    this.accValid = false;
    this.version++;
  }

  private remove(i: number): void {
    const last = this.count - 1;
    if (i !== last) {
      for (let d = 0; d < 3; d++) {
        this.pos[i * 3 + d] = this.pos[last * 3 + d];
        this.vel[i * 3 + d] = this.vel[last * 3 + d];
        this.acc[i * 3 + d] = this.acc[last * 3 + d];
      }
      this.tag[i] = this.tag[last];
      this.w2[i] = this.w2[last];
    }
    this.count--;
    this.version++;
  }

  invalidate(): void { this.accValid = false; }

  /** Acceleration of particle p at its current position, with bodies shifted back by `back` seconds. */
  private accelOne(p: number, n: number, m: Float64Array, x: Float64Array, v: Float64Array, R: Float64Array, fm: ForceModel, back: number): number {
    const k = p * 3;
    const px = this.pos[k], py = this.pos[k + 1], pz = this.pos[k + 2];
    let ax = 0, ay = 0, az = 0, w2 = 0, hit = -1;
    const newton = fm.law === LAW_NEWTON, G = fm.G, eps2 = fm.eps2;
    const src = this.src, count = src ? src.length : n;
    for (let q = 0; q < count; q++) {
      const j = src ? src[q] : q, j3 = j * 3;
      const mj = m[j];
      if (mj === 0) continue;
      const dx = x[j3] - v[j3] * back - px, dy = x[j3 + 1] - v[j3 + 1] * back - py, dz = x[j3 + 2] - v[j3 + 2] * back - pz;
      const r2 = dx * dx + dy * dy + dz * dz;
      if (r2 < R[j] * R[j]) hit = j;
      const s = (newton ? G / ((r2 + eps2) * Math.sqrt(r2 + eps2)) : pairForceScalar(fm, r2)) * mj;
      ax += s * dx; ay += s * dy; az += s * dz;
      const sa = Math.abs(s);
      if (sa > w2) w2 = sa;
    }
    this.acc[k] = ax; this.acc[k + 1] = ay; this.acc[k + 2] = az;
    this.w2[p] = w2;
    return hit;
  }

  private refreshAcc(n: number, m: Float64Array, x: Float64Array, v: Float64Array, R: Float64Array, fm: ForceModel): void {
    let sum = 0;
    for (let p = 0; p < this.count; p++) { this.accelOne(p, n, m, x, v, R, fm, 0); sum += this.w2[p]; }
    this.wRms = this.count ? Math.sqrt(sum / this.count) : 0;
    this.accValid = true;
  }

  /** Largest interval that should be allowed to accumulate before `flush` is called. */
  flushInterval(eta: number): number {
    return this.wRms > 0 ? eta / this.wRms : Infinity;
  }

  /**
   * Advance all particles by the accumulated `debt` (signed). Body arrays hold the state at the
   * END of the interval.
   */
  flush(n: number, m: Float64Array, x: Float64Array, v: Float64Array, R: Float64Array, fm: ForceModel, eta: number, escapeRadius2: number, cx: number, cy: number, cz: number, src: Int32Array | null = null): void {
    this.src = src;
    const h = this.debt;
    this.debt = 0;
    if (this.count === 0) return;
    if (!this.accValid) {
      // Accelerations refer to the start of the interval: shift bodies back by h.
      let sum = 0;
      for (let p = 0; p < this.count; p++) { this.accelOne(p, n, m, x, v, R, fm, h); sum += this.w2[p]; }
      this.wRms = Math.sqrt(sum / this.count);
      this.accValid = true;
    }
    if (h === 0) return;
    const ah = Math.abs(h);
    const { pos, vel, acc } = this;
    let sum = 0;
    for (let p = this.count - 1; p >= 0; p--) {
      const k = p * 3;
      let nsub = Math.ceil(ah * Math.sqrt(this.w2[p]) / eta);
      if (!(nsub >= 1)) nsub = 1; else if (nsub > MAX_SUB) nsub = MAX_SUB;
      const hs = h / nsub, hh = 0.5 * hs;
      let hit = -1;
      for (let s = 1; s <= nsub; s++) {
        vel[k] += acc[k] * hh; vel[k + 1] += acc[k + 1] * hh; vel[k + 2] += acc[k + 2] * hh;
        pos[k] += vel[k] * hs; pos[k + 1] += vel[k + 1] * hs; pos[k + 2] += vel[k + 2] * hs;
        hit = this.accelOne(p, n, m, x, v, R, fm, h - s * hs);
        vel[k] += acc[k] * hh; vel[k + 1] += acc[k + 1] * hh; vel[k + 2] += acc[k + 2] * hh;
        if (hit >= 0) break;
      }
      const dx = pos[k] - cx, dy = pos[k + 1] - cy, dz = pos[k + 2] - cz;
      if (hit >= 0) { this.absorbed++; this.remove(p); continue; }
      if (dx * dx + dy * dy + dz * dz > escapeRadius2 || !Number.isFinite(dx)) { this.remove(p); continue; }
      sum += this.w2[p];
    }
    this.wRms = this.count ? Math.sqrt(sum / this.count) : 0;
  }
}
