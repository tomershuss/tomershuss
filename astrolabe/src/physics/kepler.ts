/**
 * Two-body (Kepler) mathematics: a universal-variable propagator used by the Wisdom–Holman
 * integrator, and conversions between orbital elements and state vectors.
 */
import type { Vec3 } from './types';
import { TWO_PI } from './constants';

/* ------------------------------------------------------------------------------------------ */
/* Universal-variable Kepler propagator                                                        */
/* ------------------------------------------------------------------------------------------ */

// Stumpff functions c0..c3 evaluated at z, written into module-level scratch (no allocation).
let _c0 = 1, _c1 = 1, _c2 = 0.5, _c3 = 1 / 6;

function stumpff(z: number): void {
  let n = 0;
  while (Math.abs(z) > 0.1) { z *= 0.25; n++; }
  let c3 = (1 - z / 20 * (1 - z / 42 * (1 - z / 72 * (1 - z / 110 * (1 - z / 156 * (1 - z / 210)))))) / 6;
  let c2 = (1 - z / 12 * (1 - z / 30 * (1 - z / 56 * (1 - z / 90 * (1 - z / 132 * (1 - z / 182)))))) / 2;
  let c1 = 1 - z * c3;
  let c0 = 1 - z * c2;
  while (n > 0) {
    c3 = (c2 + c0 * c3) * 0.25;
    c2 = c1 * c1 * 0.5;
    c1 = c0 * c1;
    c0 = 2 * c0 * c0 - 1;
    n--;
  }
  _c0 = c0; _c1 = c1; _c2 = c2; _c3 = c3;
}

/**
 * Advance a Kepler orbit by dt, in place. `x` and `v` are arrays holding the relative position and
 * velocity at offset `o`; `mu` is the gravitational parameter. Works for elliptic, parabolic and
 * hyperbolic motion and for negative dt. Returns false if the solver failed to converge (the state
 * is then left untouched).
 */
export function keplerStep(x: Float64Array, v: Float64Array, o: number, mu: number, dt: number): boolean {
  const x0 = x[o], y0 = x[o + 1], z0 = x[o + 2];
  const vx0 = v[o], vy0 = v[o + 1], vz0 = v[o + 2];
  const r0 = Math.sqrt(x0 * x0 + y0 * y0 + z0 * z0);
  if (!(r0 > 0) || dt === 0) return dt === 0;
  const v2 = vx0 * vx0 + vy0 * vy0 + vz0 * vz0;
  const eta = x0 * vx0 + y0 * vy0 + z0 * vz0;
  const beta = 2 * mu / r0 - v2;       // mu / a  (> 0 for bound orbits)
  const zeta = mu - beta * r0;

  // Bound orbits: remove whole periods to keep the universal anomaly small.
  let dtr = dt;
  if (beta > 0) {
    const period = TWO_PI * mu / (beta * Math.sqrt(beta));
    if (Math.abs(dt) > period) dtr = dt - Math.trunc(dt / period) * period;
  }

  // Initial guess (second-order series in dt), then Laguerre–Conway iterations. f(X) is monotonic
  // because f'(X) = r > 0, so a bracketed bisection fallback always succeeds.
  let X = dtr / r0;
  X = X * (1 - 0.5 * eta * X / r0);
  if (!Number.isFinite(X)) X = dtr / r0;

  let G1 = 0, G2 = 0, G3 = 0, r = r0;
  let converged = false;
  let lo = -Infinity, hi = Infinity;
  for (let it = 0; it < 40; it++) {
    const X2 = X * X;
    stumpff(beta * X2);
    G1 = X * _c1; G2 = X2 * _c2; G3 = X2 * X * _c3;
    const f = r0 * X + eta * G2 + zeta * G3 - dtr;
    r = r0 + eta * G1 + zeta * G2;              // f'
    const fpp = eta * _c0 + zeta * G1;          // f''
    if (f > 0) hi = Math.min(hi, X); else lo = Math.max(lo, X);
    const disc = Math.abs(16 * r * r - 20 * f * fpp);
    const denom = r + (r >= 0 ? 1 : -1) * Math.sqrt(disc);
    let dX = denom !== 0 ? -5 * f / denom : -f / r;
    let Xn = X + dX;
    if (!(Xn > lo && Xn < hi)) {
      // Step left the bracket: bisect (or expand if one side is still open).
      if (Number.isFinite(lo) && Number.isFinite(hi)) Xn = 0.5 * (lo + hi);
      else Xn = X - f / r;
      dX = Xn - X;
    }
    X = Xn;
    if (Math.abs(dX) <= 1e-15 * Math.abs(X) || dX === 0) { converged = true; break; }
  }
  if (!converged) {
    // Accept if the residual is at round-off level; otherwise report failure.
    const X2 = X * X;
    stumpff(beta * X2);
    G1 = X * _c1; G2 = X2 * _c2; G3 = X2 * X * _c3;
    const f = r0 * X + eta * G2 + zeta * G3 - dtr;
    if (!(Math.abs(f) <= 1e-12 * Math.abs(dtr))) return false;
  }
  // Final evaluation at the converged X.
  {
    const X2 = X * X;
    stumpff(beta * X2);
    G1 = X * _c1; G2 = X2 * _c2; G3 = X2 * X * _c3;
    r = r0 + eta * G1 + zeta * G2;
  }
  const f = 1 - mu * G2 / r0;
  const g = dtr - mu * G3;
  const fd = -mu * G1 / (r * r0);
  const gd = 1 - mu * G2 / r;
  x[o] = f * x0 + g * vx0; x[o + 1] = f * y0 + g * vy0; x[o + 2] = f * z0 + g * vz0;
  v[o] = fd * x0 + gd * vx0; v[o + 1] = fd * y0 + gd * vy0; v[o + 2] = fd * z0 + gd * vz0;
  return Number.isFinite(x[o]) && Number.isFinite(v[o]);
}

/* ------------------------------------------------------------------------------------------ */
/* Orbital elements                                                                            */
/* ------------------------------------------------------------------------------------------ */

export interface OrbitalElements {
  /** Semi-major axis (m). Negative for hyperbolic orbits. */
  a: number;
  /** Eccentricity. */
  e: number;
  /** Inclination to the reference (ecliptic) plane, rad. */
  i: number;
  /** Longitude of the ascending node, rad. */
  lonAscNode: number;
  /** Argument of periapsis, rad. */
  argPeri: number;
  /** Longitude of periapsis = node + argument, rad (0..2π). */
  lonPeri: number;
  /** True anomaly, rad. */
  trueAnomaly: number;
  /** Mean anomaly, rad (hyperbolic mean anomaly when e > 1). */
  meanAnomaly: number;
  /** Orbital period (s); Infinity when unbound. */
  period: number;
  periapsis: number;
  /** Apoapsis distance (m); Infinity when unbound. */
  apoapsis: number;
  /** Specific orbital energy (J/kg). */
  energy: number;
  /** Specific angular momentum vector (m²/s). */
  h: Vec3;
  /** Eccentricity (Laplace–Runge–Lenz) vector, dimensionless, pointing to periapsis. */
  eVec: Vec3;
  bound: boolean;
}

function wrap2pi(x: number): number {
  x %= TWO_PI;
  return x < 0 ? x + TWO_PI : x;
}

/** Osculating elements from a relative state vector. `mu` = G (m1 + m2). */
export function stateToElements(r: Vec3, v: Vec3, mu: number): OrbitalElements {
  const [x, y, z] = r, [vx, vy, vz] = v;
  const rm = Math.hypot(x, y, z);
  const v2 = vx * vx + vy * vy + vz * vz;
  const hx = y * vz - z * vy, hy = z * vx - x * vz, hz = x * vy - y * vx;
  const hm = Math.hypot(hx, hy, hz);
  const rv = x * vx + y * vy + z * vz;
  const energy = 0.5 * v2 - mu / rm;
  // e = ((v² − mu/r) r − (r·v) v) / mu
  const k = v2 - mu / rm;
  const ex = (k * x - rv * vx) / mu, ey = (k * y - rv * vy) / mu, ez = (k * z - rv * vz) / mu;
  const e = Math.hypot(ex, ey, ez);
  const a = -mu / (2 * energy);
  const i = hm > 0 ? Math.acos(Math.max(-1, Math.min(1, hz / hm))) : 0;
  // Node vector n = z × h = (−hy, hx, 0)
  const nx = -hy, ny = hx;
  const nm = Math.hypot(nx, ny);
  let lonAscNode = 0, argPeri = 0, trueAnomaly = 0;
  const eps = 1e-11;
  if (nm > eps * hm) {
    lonAscNode = wrap2pi(Math.atan2(ny, nx));
    if (e > eps) {
      // Angle from the node to periapsis, measured in the orbital plane.
      const cosw = (nx * ex + ny * ey) / (nm * e);
      argPeri = Math.acos(Math.max(-1, Math.min(1, cosw)));
      if (ez < 0) argPeri = TWO_PI - argPeri;
    }
  } else if (e > eps) {
    // Equatorial orbit: measure periapsis from the x axis (sign follows the orbit direction).
    argPeri = wrap2pi(Math.atan2(ey, ex) * (hz >= 0 ? 1 : -1));
  }
  if (e > eps) {
    const cosnu = (ex * x + ey * y + ez * z) / (e * rm);
    trueAnomaly = Math.acos(Math.max(-1, Math.min(1, cosnu)));
    if (rv < 0) trueAnomaly = TWO_PI - trueAnomaly;
  } else if (nm > eps * hm) {
    const cosu = (nx * x + ny * y) / (nm * rm);
    trueAnomaly = Math.acos(Math.max(-1, Math.min(1, cosu)));
    if (z < 0) trueAnomaly = TWO_PI - trueAnomaly;
  } else {
    trueAnomaly = wrap2pi(Math.atan2(y, x) * (hz >= 0 ? 1 : -1));
  }
  const bound = energy < 0 && e < 1;
  let meanAnomaly: number;
  if (bound) {
    const E = 2 * Math.atan2(Math.sqrt(1 - e) * Math.sin(trueAnomaly / 2), Math.sqrt(1 + e) * Math.cos(trueAnomaly / 2));
    meanAnomaly = wrap2pi(E - e * Math.sin(E));
  } else if (e > 1) {
    const nu = trueAnomaly > Math.PI ? trueAnomaly - TWO_PI : trueAnomaly;
    const Fh = 2 * Math.atanh(Math.sqrt((e - 1) / (e + 1)) * Math.tan(nu / 2));
    meanAnomaly = e * Math.sinh(Fh) - Fh;
  } else {
    meanAnomaly = 0;
  }
  const lonPeri = wrap2pi(i > Math.PI / 2 && nm <= eps * hm ? -argPeri : lonAscNode + argPeri);
  return {
    a, e, i, lonAscNode, argPeri, lonPeri, trueAnomaly, meanAnomaly,
    period: bound ? TWO_PI * Math.sqrt(a * a * a / mu) : Infinity,
    periapsis: e === 1 ? hm * hm / (2 * mu) : a * (1 - e),
    apoapsis: bound ? a * (1 + e) : Infinity,
    energy,
    h: [hx, hy, hz],
    eVec: [ex, ey, ez],
    bound,
  };
}

/** Solve Kepler's equation M = E − e sin E (elliptic). */
export function solveKepler(M: number, e: number): number {
  M = wrap2pi(M);
  let E = e < 0.8 ? M : Math.PI;
  for (let k = 0; k < 60; k++) {
    const f = E - e * Math.sin(E) - M;
    const fp = 1 - e * Math.cos(E);
    const dE = f / fp;
    E -= dE;
    if (Math.abs(dE) < 1e-15) break;
  }
  return E;
}

/** Solve the hyperbolic Kepler equation M = e sinh F − F. */
export function solveKeplerHyperbolic(M: number, e: number): number {
  let F = Math.asinh(M / e);
  for (let k = 0; k < 80; k++) {
    const f = e * Math.sinh(F) - F - M;
    const fp = e * Math.cosh(F) - 1;
    const dF = f / fp;
    F -= dF;
    if (Math.abs(dF) < 1e-15 * Math.max(1, Math.abs(F))) break;
  }
  return F;
}

export interface ElementInput {
  /** Semi-major axis (m); negative for hyperbolic. */
  a: number;
  e: number;
  /** rad */
  i?: number;
  lonAscNode?: number;
  argPeri?: number;
  /** Mean anomaly (rad). Ignored if `trueAnomaly` is given. */
  meanAnomaly?: number;
  trueAnomaly?: number;
}

/** State vector (relative to the primary) from Keplerian elements. `mu` = G (m1 + m2). */
export function elementsToState(el: ElementInput, mu: number): { pos: Vec3; vel: Vec3 } {
  const { a, e } = el;
  const inc = el.i ?? 0, O = el.lonAscNode ?? 0, w = el.argPeri ?? 0;
  let nu: number;
  if (el.trueAnomaly !== undefined) {
    nu = el.trueAnomaly;
  } else if (e < 1) {
    const E = solveKepler(el.meanAnomaly ?? 0, e);
    nu = 2 * Math.atan2(Math.sqrt(1 + e) * Math.sin(E / 2), Math.sqrt(1 - e) * Math.cos(E / 2));
  } else {
    const F = solveKeplerHyperbolic(el.meanAnomaly ?? 0, e);
    nu = 2 * Math.atan(Math.sqrt((e + 1) / (e - 1)) * Math.tanh(F / 2));
  }
  const p = a * (1 - e * e); // semi-latus rectum (positive for both ellipse and hyperbola)
  const r = p / (1 + e * Math.cos(nu));
  const cn = Math.cos(nu), sn = Math.sin(nu);
  const vf = Math.sqrt(mu / p);
  // Perifocal frame
  const xp = r * cn, yp = r * sn;
  const vxp = -vf * sn, vyp = vf * (e + cn);
  const cO = Math.cos(O), sO = Math.sin(O), cw = Math.cos(w), sw = Math.sin(w), ci = Math.cos(inc), si = Math.sin(inc);
  const r11 = cO * cw - sO * sw * ci, r12 = -cO * sw - sO * cw * ci;
  const r21 = sO * cw + cO * sw * ci, r22 = -sO * sw + cO * cw * ci;
  const r31 = sw * si, r32 = cw * si;
  return {
    pos: [r11 * xp + r12 * yp, r21 * xp + r22 * yp, r31 * xp + r32 * yp],
    vel: [r11 * vxp + r12 * vyp, r21 * vxp + r22 * vyp, r31 * vxp + r32 * vyp],
  };
}

/**
 * Sample points along an osculating conic (for drawing orbit lines). Returns positions relative to
 * the focus. Hyperbolic orbits are sampled between ±`maxNu` of periapsis.
 */
export function sampleOrbit(el: OrbitalElements, segments: number, out?: Float64Array): Float64Array {
  const pts = out && out.length >= (segments + 1) * 3 ? out : new Float64Array((segments + 1) * 3);
  const { e } = el;
  const hm = Math.hypot(el.h[0], el.h[1], el.h[2]);
  if (!(hm > 0) || !Number.isFinite(el.a)) return pts.fill(NaN);
  // Orthonormal basis: P toward periapsis, W along h, Q = W × P.
  let px: number, py: number, pz: number;
  const wx = el.h[0] / hm, wy = el.h[1] / hm, wz = el.h[2] / hm;
  if (e > 1e-9) { px = el.eVec[0] / e; py = el.eVec[1] / e; pz = el.eVec[2] / e; }
  else {
    // Circular: any direction in the plane.
    const ax = Math.abs(wx) < 0.9 ? 1 : 0, ay = ax ? 0 : 1;
    px = ay * wz; py = -ax * wz; pz = ax * wy - ay * wx;
    const pm = Math.hypot(px, py, pz); px /= pm; py /= pm; pz /= pm;
  }
  const qx = wy * pz - wz * py, qy = wz * px - wx * pz, qz = wx * py - wy * px;
  const p = el.a * (1 - e * e);
  let nu0 = -Math.PI, nu1 = Math.PI;
  if (e >= 1) {
    const lim = Math.acos(-1 / Math.max(e, 1.0000001)) * 0.985;
    nu0 = -lim; nu1 = lim;
  }
  for (let k = 0; k <= segments; k++) {
    let nu: number;
    if (e < 1) {
      // Uniform in eccentric anomaly gives a smooth curve even for high e.
      const E = -Math.PI + TWO_PI * k / segments;
      nu = 2 * Math.atan2(Math.sqrt(1 + e) * Math.sin(E / 2), Math.sqrt(1 - e) * Math.cos(E / 2));
    } else {
      nu = nu0 + (nu1 - nu0) * k / segments;
    }
    const r = p / (1 + e * Math.cos(nu));
    const c = r * Math.cos(nu), s = r * Math.sin(nu);
    pts[k * 3] = c * px + s * qx;
    pts[k * 3 + 1] = c * py + s * qy;
    pts[k * 3 + 2] = c * pz + s * qz;
  }
  return pts;
}
