/**
 * Force evaluation: pairwise gravity under the selected force law, optional post-Newtonian
 * corrections, potential energy, and the pairwise dynamical-time estimate used for step control.
 *
 * All functions operate on flat Float64Arrays (x0,y0,z0,x1,...) and allocate nothing.
 */
import type { PhysicsConfig } from './types';
import { C_LIGHT } from './constants';

export const LAW_NEWTON = 0;
export const LAW_POWER = 1;
export const LAW_YUKAWA = 2;

/** Bodies at least this massive act as sources of the 1PN (Schwarzschild) correction. */
export const GR_SOURCE_MASS = 1e28;

export const GR_OFF = 0;
/** Velocity-dependent 1PN two-body term (harmonic gauge). Used by IAS15. */
export const GR_1PN = 1;
/** Position-only potential −3(GM)²/(c² r²) with the same perihelion advance. Used by symplectic schemes. */
export const GR_POTENTIAL = 2;

export interface ForceModel {
  G: number;
  law: number;
  /** Power-law exponent n. */
  n: number;
  /** G * r0^(n-2) */
  Gk: number;
  r0: number;
  lambda: number;
  eps2: number;
  gr: number;
  c2: number;
  /**
   * Contact softening: per-body radii, non-zero only for bodies that are allowed to overlap one
   * another (tidal and collisional fragments, which cannot re-accrete inside a Roche zone). A pair
   * in which both radii are non-zero attracts with a Plummer-softened force, epsilon = half the sum
   * of the radii; every other pair keeps the exact point-mass force.
   */
  contactRadii: Float64Array | null;
}

export function makeForceModel(cfg: PhysicsConfig, grMode: number, contactRadii: Float64Array | null = null): ForceModel {
  const law = cfg.forceLaw === 'power' && cfg.exponent !== 2 ? LAW_POWER : cfg.forceLaw === 'yukawa' ? LAW_YUKAWA : LAW_NEWTON;
  const c = C_LIGHT * (cfg.cScale > 0 ? cfg.cScale : 1);
  return {
    G: cfg.G,
    law,
    n: cfg.exponent,
    Gk: cfg.G * Math.pow(cfg.refLength, cfg.exponent - 2),
    r0: cfg.refLength,
    lambda: cfg.yukawaLength,
    eps2: cfg.softening * cfg.softening,
    gr: cfg.gr ? grMode : GR_OFF,
    c2: c * c,
    contactRadii,
  };
}

/** Result slot for `accelerations` when a step estimate is requested. */
export const stepInfo = { tau2: Infinity };

/**
 * Compute accelerations of `n` bodies. If `wantTau` is set, also records in `stepInfo.tau2` the
 * square of the shortest pairwise dynamical time:
 *   tau_pair = min( sqrt(r / a_rel), max(r / v_rel, 0.03 sqrt(r / a_rel)) )
 * The first term is the free-fall/orbital time of the pair; the second resolves fast fly-bys
 * without letting gravitationally irrelevant pairs collapse the step.
 */
export function accelerations(
  n: number, m: Float64Array, x: Float64Array, v: Float64Array, a: Float64Array,
  fm: ForceModel, wantTau: boolean,
): void {
  const n3 = n * 3;
  for (let k = 0; k < n3; k++) a[k] = 0;
  const { G, law, eps2 } = fm;
  let tau2 = Infinity;

  const cr = fm.contactRadii;
  if (cr && law === LAW_NEWTON) {
    // Newtonian forces with contact softening (and the step estimate).
    for (let i = 0, i3 = 0; i < n; i++, i3 += 3) {
      const xi = x[i3], yi = x[i3 + 1], zi = x[i3 + 2], mi = m[i], Ri = cr[i];
      for (let j = i + 1, j3 = i3 + 3; j < n; j++, j3 += 3) {
        const dx = x[j3] - xi, dy = x[j3 + 1] - yi, dz = x[j3 + 2] - zi;
        const r2 = dx * dx + dy * dy + dz * dz + eps2;
        // Fragment pairs are Plummer-softened at half the sum of their radii. Unlike a force that
        // switches form at the touching distance, this is smooth everywhere, so the high-order
        // integrator keeps its accuracy while fragments slide through one another.
        const Rj = cr[j];
        const rs = Ri > 0 && Rj > 0 ? Ri + Rj : 0;
        const q2 = r2 + 0.25 * rs * rs;
        const s = G / (q2 * Math.sqrt(q2));
        const mj = m[j];
        const sj = s * mj, si = s * mi;
        a[i3] += sj * dx; a[i3 + 1] += sj * dy; a[i3 + 2] += sj * dz;
        a[j3] -= si * dx; a[j3 + 1] -= si * dy; a[j3 + 2] -= si * dz;
        if (wantTau) {
          const srel = s * (mi + mj);
          if (srel * tau2 > 9e-4) {
            const tff2 = 1 / srel;
            let t2 = tff2;
            const dvx = v[j3] - v[i3], dvy = v[j3 + 1] - v[i3 + 1], dvz = v[j3 + 2] - v[i3 + 2];
            const w2 = dvx * dvx + dvy * dvy + dvz * dvz;
            // Inside contact the pair is not a two-body orbit: only the free-fall time matters.
            if (r2 >= rs * rs && w2 * tff2 > r2) { const tv2 = r2 / w2; t2 = tv2 > 9e-4 * tff2 ? tv2 : 9e-4 * tff2; }
            if (t2 < tau2) tau2 = t2;
          }
        }
      }
    }
  } else if (law === LAW_NEWTON && !wantTau) {
    // Hot path.
    for (let i = 0, i3 = 0; i < n; i++, i3 += 3) {
      const xi = x[i3], yi = x[i3 + 1], zi = x[i3 + 2], mi = m[i];
      let ax = 0, ay = 0, az = 0;
      for (let j = i + 1, j3 = i3 + 3; j < n; j++, j3 += 3) {
        const dx = x[j3] - xi, dy = x[j3 + 1] - yi, dz = x[j3 + 2] - zi;
        const r2 = dx * dx + dy * dy + dz * dz + eps2;
        const s = G / (r2 * Math.sqrt(r2));
        const mj = m[j];
        const sj = s * mj, si = s * mi;
        ax += sj * dx; ay += sj * dy; az += sj * dz;
        a[j3] -= si * dx; a[j3 + 1] -= si * dy; a[j3 + 2] -= si * dz;
      }
      a[i3] += ax; a[i3 + 1] += ay; a[i3 + 2] += az;
    }
  } else if (law === LAW_NEWTON) {
    // Newtonian forces plus the step estimate (leapfrog path).
    for (let i = 0, i3 = 0; i < n; i++, i3 += 3) {
      const xi = x[i3], yi = x[i3 + 1], zi = x[i3 + 2], mi = m[i];
      const vxi = v[i3], vyi = v[i3 + 1], vzi = v[i3 + 2];
      let ax = 0, ay = 0, az = 0;
      for (let j = i + 1, j3 = i3 + 3; j < n; j++, j3 += 3) {
        const dx = x[j3] - xi, dy = x[j3 + 1] - yi, dz = x[j3 + 2] - zi;
        const r2 = dx * dx + dy * dy + dz * dz + eps2;
        const s = G / (r2 * Math.sqrt(r2));
        const mj = m[j];
        const sj = s * mj, si = s * mi;
        ax += sj * dx; ay += sj * dy; az += sj * dz;
        a[j3] -= si * dx; a[j3 + 1] -= si * dy; a[j3 + 2] -= si * dz;
        const srel = s * (mi + mj);
        // Only pairs that could lower the current minimum need the velocity test.
        if (srel * tau2 > 9e-4) {
          const tff2 = 1 / srel;
          let t2 = tff2;
          const dvx = v[j3] - vxi, dvy = v[j3 + 1] - vyi, dvz = v[j3 + 2] - vzi;
          const w2 = dvx * dvx + dvy * dvy + dvz * dvz;
          if (w2 * tff2 > r2) { const tv2 = r2 / w2; t2 = tv2 > 9e-4 * tff2 ? tv2 : 9e-4 * tff2; }
          if (t2 < tau2) tau2 = t2;
        }
      }
      a[i3] += ax; a[i3 + 1] += ay; a[i3 + 2] += az;
    }
  } else {
    const expo = -(fm.n + 1) / 2, Gk = fm.Gk, lambda = fm.lambda;
    for (let i = 0, i3 = 0; i < n; i++, i3 += 3) {
      const xi = x[i3], yi = x[i3 + 1], zi = x[i3 + 2], mi = m[i];
      for (let j = i + 1, j3 = i3 + 3; j < n; j++, j3 += 3) {
        const mj = m[j];
        if (mi === 0 && mj === 0) continue;
        const dx = x[j3] - xi, dy = x[j3 + 1] - yi, dz = x[j3 + 2] - zi;
        const r2 = dx * dx + dy * dy + dz * dz + eps2;
        let s: number;
        if (law === LAW_NEWTON) s = G / (r2 * Math.sqrt(r2));
        else if (law === LAW_POWER) s = Gk * Math.pow(r2, expo);
        else { const r = Math.sqrt(r2); s = G * Math.exp(-r / lambda) * (1 / r2 + 1 / (lambda * r)) / r; }
        const sj = s * mj, si = s * mi;
        a[i3] += sj * dx; a[i3 + 1] += sj * dy; a[i3 + 2] += sj * dz;
        a[j3] -= si * dx; a[j3 + 1] -= si * dy; a[j3 + 2] -= si * dz;
        if (wantTau) {
          const srel = Math.abs(s) * (mi + mj);
          if (srel > 0) {
            const tff2 = 1 / srel;                       // r / a_rel
            const dvx = v[j3] - v[i3], dvy = v[j3 + 1] - v[i3 + 1], dvz = v[j3 + 2] - v[i3 + 2];
            const w2 = dvx * dvx + dvy * dvy + dvz * dvz;
            let t2 = tff2;
            if (w2 > 0) {
              const tv2 = r2 / w2;
              if (tv2 < tff2) t2 = Math.max(tv2, 9e-4 * tff2);
            }
            if (t2 < tau2) tau2 = t2;
          }
        }
      }
    }
  }
  if (fm.gr !== GR_OFF) addGR(n, m, x, v, a, fm);
  if (wantTau) stepInfo.tau2 = tau2;
}

/**
 * First-order post-Newtonian correction between each heavy source (>= GR_SOURCE_MASS) and every
 * lighter body, applied to the relative motion and split between the pair so that momentum is
 * conserved. With mu = G (m_i + m_j), r = x_i − x_j, v = v_i − v_j:
 *   1PN:        a_rel = mu / (c² r³) [ (4 mu / r − v²) r + 4 (r·v) v ]
 *   potential:  a_rel = −6 mu² r / (c² r⁴)
 * Both give the perihelion advance 6 pi mu / (c² a (1 − e²)) per orbit.
 */
function addGR(n: number, m: Float64Array, x: Float64Array, v: Float64Array, a: Float64Array, fm: ForceModel): void {
  const { G, c2, gr } = fm;
  for (let j = 0, j3 = 0; j < n; j++, j3 += 3) {
    const mj = m[j];
    if (mj < GR_SOURCE_MASS) continue;
    for (let i = 0, i3 = 0; i < n; i++, i3 += 3) {
      if (i === j) continue;
      const mi = m[i];
      // Each pair once: the heavier body is the source; ties broken by index.
      if (mi > mj || (mi === mj && i < j)) continue;
      const rx = x[i3] - x[j3], ry = x[i3 + 1] - x[j3 + 1], rz = x[i3 + 2] - x[j3 + 2];
      const r2 = rx * rx + ry * ry + rz * rz;
      const r = Math.sqrt(r2);
      const mt = mi + mj;
      const mu = G * mt;
      let ax: number, ay: number, az: number;
      if (gr === GR_1PN) {
        const vx = v[i3] - v[j3], vy = v[i3 + 1] - v[j3 + 1], vz = v[i3 + 2] - v[j3 + 2];
        const v2 = vx * vx + vy * vy + vz * vz;
        const rv = rx * vx + ry * vy + rz * vz;
        const k = mu / (c2 * r2 * r);
        const A = 4 * mu / r - v2, B = 4 * rv;
        ax = k * (A * rx + B * vx); ay = k * (A * ry + B * vy); az = k * (A * rz + B * vz);
      } else {
        const k = -6 * mu * mu / (c2 * r2 * r2);
        ax = k * rx; ay = k * ry; az = k * rz;
      }
      const fi = mj / mt, fj = mi / mt;
      a[i3] += fi * ax; a[i3 + 1] += fi * ay; a[i3 + 2] += fi * az;
      a[j3] -= fj * ax; a[j3 + 1] -= fj * ay; a[j3 + 2] -= fj * az;
    }
  }
}

/** Pair potential energy per unit (m_i m_j) at softened separation r. */
export function pairPotential(fm: ForceModel, r2raw: number): number {
  const r2 = r2raw + fm.eps2;
  const r = Math.sqrt(r2);
  if (fm.law === LAW_NEWTON) return -fm.G / r;
  if (fm.law === LAW_POWER) {
    const n = fm.n;
    if (Math.abs(n - 1) < 1e-12) return (fm.G / fm.r0) * Math.log(r / fm.r0);
    return -fm.Gk / ((n - 1) * Math.pow(r, n - 1));
  }
  return -fm.G * Math.exp(-r / fm.lambda) / r;
}

/** Scalar s such that the acceleration of i due to j is s * m_j * (x_j − x_i). */
export function pairForceScalar(fm: ForceModel, r2raw: number): number {
  const r2 = r2raw + fm.eps2;
  if (fm.law === LAW_NEWTON) return fm.G / (r2 * Math.sqrt(r2));
  if (fm.law === LAW_POWER) return fm.Gk * Math.pow(r2, -(fm.n + 1) / 2);
  const r = Math.sqrt(r2);
  return fm.G * Math.exp(-r / fm.lambda) * (1 / r2 + 1 / (fm.lambda * r)) / r;
}

/** Total potential energy, including the GR pair term that matches the active GR form. */
export function potentialEnergy(n: number, m: Float64Array, x: Float64Array, v: Float64Array, fm: ForceModel): number {
  let sum = 0, comp = 0;
  for (let i = 0, i3 = 0; i < n; i++, i3 += 3) {
    const mi = m[i];
    for (let j = i + 1, j3 = i3 + 3; j < n; j++, j3 += 3) {
      const mj = m[j];
      if (mi === 0 || mj === 0) continue;
      const dx = x[j3] - x[i3], dy = x[j3 + 1] - x[i3 + 1], dz = x[j3 + 2] - x[i3 + 2];
      const r2 = dx * dx + dy * dy + dz * dz;
      let u: number;
      if (fm.contactRadii && fm.law === LAW_NEWTON) {
        const ci = fm.contactRadii[i], cj = fm.contactRadii[j];
        const rs = ci > 0 && cj > 0 ? ci + cj : 0;
        // Plummer potential matching the softened fragment–fragment force.
        u = -mi * mj * fm.G / Math.sqrt(r2 + fm.eps2 + 0.25 * rs * rs);
      } else {
        u = mi * mj * pairPotential(fm, r2);
      }
      if (fm.gr !== GR_OFF && (mi >= GR_SOURCE_MASS || mj >= GR_SOURCE_MASS)) {
        const mt = mi + mj, mu = fm.G * mt, red = mi * mj / mt, r = Math.sqrt(r2);
        if (fm.gr === GR_POTENTIAL) {
          u += -3 * mu * mu * red / (fm.c2 * r2);
        } else {
          // Conserved 1PN energy of the relative motion (test-particle form scaled by reduced mass).
          const vx = v[j3] - v[i3], vy = v[j3 + 1] - v[i3 + 1], vz = v[j3 + 2] - v[i3 + 2];
          const v2 = vx * vx + vy * vy + vz * vz;
          u += red * (0.375 * v2 * v2 + 1.5 * mu * v2 / r + 0.5 * mu * mu / r2) / fm.c2;
        }
      }
      // Neumaier summation
      const t = sum + u;
      comp += Math.abs(sum) >= Math.abs(u) ? (sum - t) + u : (u - t) + sum;
      sum = t;
    }
  }
  return sum + comp;
}
