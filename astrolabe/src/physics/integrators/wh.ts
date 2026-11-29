/**
 * Wisdom–Holman symplectic mapping in democratic-heliocentric coordinates
 * (Wisdom & Holman 1991; Duncan, Levison & Lee 1998).
 *
 * Coordinates: Q_i = x_i − x_central (heliocentric positions) and U_i = v_i − V_cm (barycentric
 * velocities). The Hamiltonian splits into three exactly solvable parts:
 *   H_Kepler = sum_i ( m_i U_i²/2 − G m_c m_i / |Q_i| )      → independent Kepler orbits, mu = G m_c
 *   H_Sun    = | sum_i m_i U_i |² / (2 m_c)                  → uniform shift of every Q_i
 *   H_Int    = − sum_{i<j} G m_i m_j / |Q_i − Q_j|           → velocity kick
 * One step is  Kick(dt/2) Sun(dt/2) Kepler(dt) Sun(dt/2) Kick(dt/2).
 * The error Hamiltonian is O(eps · dt²) with eps the planet/star mass ratio, so for planetary
 * systems the scheme is ~1000× more accurate than leapfrog at the same step. It is only valid while
 * the central body dominates: the caller must switch to another integrator when `needFallback` is
 * raised (planet–planet encounter inside `encounterFactor` mutual Hill radii, or a periapsis passage
 * the step cannot resolve).
 */
import { GR_OFF, GR_SOURCE_MASS } from '../forces';
import { keplerStep } from '../kepler';
import { TWO_PI } from '../constants';
import type { Core } from './core';

export class WisdomHolman {
  valid = false;
  needFallback = false;
  /** Human-readable reason for the last fallback request. */
  fallbackReason = '';
  /** Index of the central body. */
  central = -1;
  /** Step chosen at initialisation (s). */
  dt = 0;
  /** Encounter threshold in mutual Hill radii. */
  encounterFactor = 3;
  evals = 0;

  private cap = 0;
  private Q = new Float64Array(0);
  private U = new Float64Array(0);
  private A = new Float64Array(0);
  private Qs = new Float64Array(0);
  private Us = new Float64Array(0);
  private rad = new Float64Array(0);
  private hill = new Float64Array(0); // n×n table of cbrt((mi+mj)/(3 mc))
  private xcm = [0, 0, 0];
  private vcm = [0, 0, 0];
  private mtot = 0;
  private n = 0;

  invalidate(): void { this.valid = false; }

  /** Can this system be integrated with the mapping at all? */
  static applicable(c: Core): string | null {
    if (c.cfg.forceLaw !== 'newton' && !(c.cfg.forceLaw === 'power' && c.cfg.exponent === 2)) return 'requires the Newtonian force law';
    if (c.cfg.softening > 0) return 'requires zero softening';
    if (c.fm.contactRadii) return 'cannot handle overlapping fragments';
    if (c.n < 2) return 'needs at least two bodies';
    let mmax = 0, m2 = 0;
    for (let i = 0; i < c.n; i++) {
      const mi = c.m[i];
      if (mi > mmax) { m2 = mmax; mmax = mi; } else if (mi > m2) m2 = mi;
    }
    if (m2 > 0.1 * mmax) return 'needs one dominant central body';
    return null;
  }

  init(c: Core): void {
    const n = c.n, n3 = n * 3;
    if (this.cap !== n3) {
      this.cap = n3;
      this.Q = new Float64Array(n3); this.U = new Float64Array(n3); this.A = new Float64Array(n3);
      this.Qs = new Float64Array(n3); this.Us = new Float64Array(n3);
      this.rad = new Float64Array(n); this.hill = new Float64Array(n * n);
    }
    this.n = n;
    const { m, x, v } = c;
    let ci = 0;
    for (let i = 1; i < n; i++) if (m[i] > m[ci]) ci = i;
    this.central = ci;
    let M = 0, cx = 0, cy = 0, cz = 0, px = 0, py = 0, pz = 0;
    for (let i = 0, k = 0; i < n; i++, k += 3) {
      M += m[i];
      cx += m[i] * x[k]; cy += m[i] * x[k + 1]; cz += m[i] * x[k + 2];
      px += m[i] * v[k]; py += m[i] * v[k + 1]; pz += m[i] * v[k + 2];
    }
    this.mtot = M;
    this.xcm = [cx / M, cy / M, cz / M];
    this.vcm = [px / M, py / M, pz / M];
    const c3 = ci * 3;
    const { Q, U } = this;
    for (let i = 0, k = 0; i < n; i++, k += 3) {
      Q[k] = x[k] - x[c3]; Q[k + 1] = x[k + 1] - x[c3 + 1]; Q[k + 2] = x[k + 2] - x[c3 + 2];
      U[k] = v[k] - this.vcm[0]; U[k + 1] = v[k + 1] - this.vcm[1]; U[k + 2] = v[k + 2] - this.vcm[2];
    }
    const mc = m[ci];
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) this.hill[i * n + j] = Math.cbrt((m[i] + m[j]) / (3 * mc));

    // Automatic step: 1/25 of the shortest "periapsis period" 2 pi sqrt(q³/mu).
    const mu = c.fm.G * mc;
    let tmin = Infinity;
    for (let i = 0, k = 0; i < n; i++, k += 3) {
      if (i === ci) continue;
      const rx = Q[k], ry = Q[k + 1], rz = Q[k + 2];
      const vx = v[k] - v[c3], vy = v[k + 1] - v[c3 + 1], vz = v[k + 2] - v[c3 + 2];
      const r = Math.hypot(rx, ry, rz);
      const hx = ry * vz - rz * vy, hy = rz * vx - rx * vz, hz = rx * vy - ry * vx;
      const h2 = hx * hx + hy * hy + hz * hz;
      const en = 0.5 * (vx * vx + vy * vy + vz * vz) - mu / r;
      const ecc = Math.sqrt(Math.max(0, 1 + 2 * en * h2 / (mu * mu)));
      const q = Math.min(r, h2 / (mu * (1 + ecc)));
      const t = TWO_PI * Math.sqrt(q * q * q / mu);
      if (t < tmin) tmin = t;
    }
    this.dt = c.cfg.whStep > 0 ? c.cfg.whStep : (Number.isFinite(tmin) ? tmin / 25 : 86400);
    if (c.cfg.maxStep > 0) this.dt = Math.min(this.dt, c.cfg.maxStep);
    this.valid = true;
    this.interaction(c, this.dt);
  }

  /** Interaction accelerations at the current Q, and the fallback checks for a step of size dt. */
  private interaction(c: Core, dt: number): void {
    const n = this.n, ci = this.central, { m, fm } = c;
    const { Q, A, rad, hill } = this;
    const G = fm.G, mc = m[ci];
    this.evals++;
    let fallback = false;
    let reason = '';
    const ef2 = this.encounterFactor * this.encounterFactor;
    // dt must resolve the local orbital time: at least 12 steps per 2 pi sqrt(r³/mu).
    const peri = dt * dt * G * mc * (12 / TWO_PI) * (12 / TWO_PI);
    for (let i = 0, k = 0; i < n; i++, k += 3) {
      A[k] = 0; A[k + 1] = 0; A[k + 2] = 0;
      if (i === ci) { rad[i] = 0; continue; }
      const r = Math.sqrt(Q[k] * Q[k] + Q[k + 1] * Q[k + 1] + Q[k + 2] * Q[k + 2]);
      rad[i] = r;
      if (peri > r * r * r) { fallback = true; reason = 'a periapsis passage needs a shorter step'; }
    }
    for (let i = 0, i3 = 0; i < n; i++, i3 += 3) {
      if (i === ci) continue;
      const mi = m[i];
      for (let j = i + 1, j3 = i3 + 3; j < n; j++, j3 += 3) {
        if (j === ci) continue;
        const mj = m[j];
        if (mi === 0 && mj === 0) continue;
        const dx = Q[j3] - Q[i3], dy = Q[j3 + 1] - Q[i3 + 1], dz = Q[j3 + 2] - Q[i3 + 2];
        const r2 = dx * dx + dy * dy + dz * dz;
        const s = G / (r2 * Math.sqrt(r2));
        A[i3] += s * mj * dx; A[i3 + 1] += s * mj * dy; A[i3 + 2] += s * mj * dz;
        A[j3] -= s * mi * dx; A[j3 + 1] -= s * mi * dy; A[j3 + 2] -= s * mi * dz;
        const rh = hill[i * n + j] * 0.5 * (rad[i] + rad[j]);
        if (r2 < ef2 * rh * rh) { fallback = true; reason = 'two bodies are within a few Hill radii'; }
      }
    }
    if (fm.gr !== GR_OFF && mc >= GR_SOURCE_MASS) {
      // Potential-form 1PN correction from the central body.
      for (let i = 0, k = 0; i < n; i++, k += 3) {
        if (i === ci) continue;
        const r = rad[i], mt = mc + m[i], mu = G * mt;
        const kk = -6 * mu * mu / (fm.c2 * r * r * r * r) * (mc / mt);
        A[k] += kk * Q[k]; A[k + 1] += kk * Q[k + 1]; A[k + 2] += kk * Q[k + 2];
      }
    }
    this.needFallback = fallback;
    this.fallbackReason = reason;
  }

  private kick(h: number): void {
    const n3 = this.n * 3, { U, A } = this;
    for (let k = 0; k < n3; k++) U[k] += A[k] * h;
  }

  private sunDrift(c: Core, h: number): void {
    const n = this.n, ci = this.central, { m } = c, { Q, U } = this;
    let px = 0, py = 0, pz = 0;
    for (let i = 0, k = 0; i < n; i++, k += 3) {
      if (i === ci) continue;
      px += m[i] * U[k]; py += m[i] * U[k + 1]; pz += m[i] * U[k + 2];
    }
    const f = h / m[ci];
    px *= f; py *= f; pz *= f;
    for (let i = 0, k = 0; i < n; i++, k += 3) {
      if (i === ci) continue;
      Q[k] += px; Q[k + 1] += py; Q[k + 2] += pz;
    }
  }

  /**
   * One mapping step of size dt (may be negative). Returns false if a Kepler solve failed, in which
   * case the state is restored and `needFallback` is set.
   */
  step(c: Core, dt: number): boolean {
    if (!this.valid) this.init(c);
    const n = this.n, n3 = n * 3, ci = this.central;
    const { Q, U, Qs, Us } = this;
    Qs.set(Q); Us.set(U);
    const mu = c.fm.G * c.m[ci];
    this.kick(dt / 2);
    this.sunDrift(c, dt / 2);
    let ok = true;
    for (let i = 0, k = 0; i < n; i++, k += 3) {
      if (i === ci) continue;
      if (!keplerStep(Q, U, k, mu, dt)) { ok = false; break; }
    }
    if (!ok) {
      Q.set(Qs); U.set(Us);
      this.needFallback = true;
      this.fallbackReason = 'the Kepler solver did not converge';
      return false;
    }
    this.sunDrift(c, dt / 2);
    this.interaction(c, Math.abs(dt));
    this.kick(dt / 2);
    for (let d = 0; d < 3; d++) this.xcm[d] += this.vcm[d] * dt;
    void n3;
    return true;
  }

  /** Write inertial positions and velocities back to the core arrays. */
  sync(c: Core): void {
    if (!this.valid) return;
    const n = this.n, ci = this.central, { m, x, v } = c, { Q, U } = this;
    let sx = 0, sy = 0, sz = 0, px = 0, py = 0, pz = 0;
    for (let i = 0, k = 0; i < n; i++, k += 3) {
      if (i === ci) continue;
      sx += m[i] * Q[k]; sy += m[i] * Q[k + 1]; sz += m[i] * Q[k + 2];
      px += m[i] * U[k]; py += m[i] * U[k + 1]; pz += m[i] * U[k + 2];
    }
    const c3 = ci * 3, M = this.mtot, mc = m[ci];
    const cx = this.xcm[0] - sx / M, cy = this.xcm[1] - sy / M, cz = this.xcm[2] - sz / M;
    x[c3] = cx; x[c3 + 1] = cy; x[c3 + 2] = cz;
    v[c3] = this.vcm[0] - px / mc; v[c3 + 1] = this.vcm[1] - py / mc; v[c3 + 2] = this.vcm[2] - pz / mc;
    for (let i = 0, k = 0; i < n; i++, k += 3) {
      if (i === ci) continue;
      x[k] = cx + Q[k]; x[k + 1] = cy + Q[k + 1]; x[k + 2] = cz + Q[k + 2];
      v[k] = U[k] + this.vcm[0]; v[k + 1] = U[k + 1] + this.vcm[1]; v[k + 2] = U[k + 2] + this.vcm[2];
    }
  }
}
