/**
 * Derived quantities for instrumentation: which body an object orbits, osculating elements,
 * Hill and Roche radii, tidal acceleration, equilibrium temperature, stellar scaling relations.
 *
 * Everything here is computed FROM the simulated state. Functions that rely on a model beyond
 * Newtonian point masses (temperature, stellar relations, Roche limit) are marked "model".
 */
import type { BodyKind, Vec3 } from './types';
import { stateToElements, type OrbitalElements } from './kepler';
import { C_LIGHT, L_SUN, M_SUN, R_SUN, STEFAN_BOLTZMANN } from './constants';

export interface StateView {
  n: number;
  m: ArrayLike<number>;
  R: ArrayLike<number>;
  x: ArrayLike<number>;
  v: ArrayLike<number>;
}

export interface Primary {
  /** Index of the dominant body, or −1 if none. */
  index: number;
  /** Second member when the primary is a close binary treated as one mass at its barycentre. */
  partner: number;
  mass: number;
  pos: Vec3;
  vel: Vec3;
  /** True if the two-body energy relative to the primary is negative. */
  bound: boolean;
}

const NONE: Primary = { index: -1, partner: -1, mass: 0, pos: [0, 0, 0], vel: [0, 0, 0], bound: false };

function pairEnergy(s: StateView, G: number, i: number, j: number): number {
  const i3 = i * 3, j3 = j * 3;
  const dx = s.x[i3] - s.x[j3], dy = s.x[i3 + 1] - s.x[j3 + 1], dz = s.x[i3 + 2] - s.x[j3 + 2];
  const wx = s.v[i3] - s.v[j3], wy = s.v[i3 + 1] - s.v[j3 + 1], wz = s.v[i3 + 2] - s.v[j3 + 2];
  return 0.5 * (wx * wx + wy * wy + wz * wz) - G * (s.m[i] + s.m[j]) / Math.sqrt(dx * dx + dy * dy + dz * dz);
}

/**
 * The body that dominates the motion of body i: among heavier bodies, the one with the largest
 * tidal influence m/r³, preferring those to which i is gravitationally bound. The heaviest body in
 * the system is assigned its most influential companion if that companion carries at least 1 % of
 * its mass (binary stars), otherwise it has no primary.
 */
export function findPrimaryIndex(s: StateView, G: number, i: number): { index: number; bound: boolean } {
  const i3 = i * 3, mi = s.m[i];
  let best = -1, bestScore = 0, bestBound = -1, bestBoundScore = 0;
  let heavierExists = false;
  for (let j = 0, j3 = 0; j < s.n; j++, j3 += 3) {
    if (j === i) continue;
    const mj = s.m[j];
    if (!(mj > 0)) continue;
    const heavier = mj > mi || (mj === mi && j < i);
    if (!heavier) continue;
    heavierExists = true;
    const dx = s.x[j3] - s.x[i3], dy = s.x[j3 + 1] - s.x[i3 + 1], dz = s.x[j3 + 2] - s.x[i3 + 2];
    const r2 = dx * dx + dy * dy + dz * dz;
    const score = mj / (r2 * Math.sqrt(r2));
    if (score > bestScore) { bestScore = score; best = j; }
    if (score > bestBoundScore && pairEnergy(s, G, i, j) < 0) { bestBoundScore = score; bestBound = j; }
  }
  if (!heavierExists) {
    // Heaviest body: look for a substantial bound companion.
    for (let j = 0, j3 = 0; j < s.n; j++, j3 += 3) {
      if (j === i || !(s.m[j] >= 0.01 * mi)) continue;
      const dx = s.x[j3] - s.x[i3], dy = s.x[j3 + 1] - s.x[i3 + 1], dz = s.x[j3 + 2] - s.x[i3 + 2];
      const r2 = dx * dx + dy * dy + dz * dz;
      const score = s.m[j] / (r2 * Math.sqrt(r2));
      if (score > bestBoundScore && pairEnergy(s, G, i, j) < 0) { bestBoundScore = score; bestBound = j; }
    }
    return { index: bestBound, bound: bestBound >= 0 };
  }
  if (bestBound >= 0) return { index: bestBound, bound: true };
  return { index: best, bound: false };
}

/**
 * Primary with binary handling: if the chosen primary is itself in a tight, comparable-mass
 * binary that the body orbits from outside, the pair's barycentre is used.
 */
export function findPrimary(s: StateView, G: number, i: number): Primary {
  const p = findPrimaryIndex(s, G, i);
  if (p.index < 0) return NONE;
  const j = p.index, j3 = j * 3, i3 = i * 3;
  let partner = -1;
  // Look for a companion k of j with comparable mass (>= 5 %) that is much closer to j than i is.
  const dij = Math.hypot(s.x[i3] - s.x[j3], s.x[i3 + 1] - s.x[j3 + 1], s.x[i3 + 2] - s.x[j3 + 2]);
  let bestD = Infinity;
  for (let k = 0, k3 = 0; k < s.n; k++, k3 += 3) {
    if (k === i || k === j) continue;
    if (!(s.m[k] >= 0.05 * s.m[j]) || s.m[k] <= s.m[i]) continue;
    const d = Math.hypot(s.x[k3] - s.x[j3], s.x[k3 + 1] - s.x[j3 + 1], s.x[k3 + 2] - s.x[j3 + 2]);
    if (d < 0.5 * dij && d < bestD && pairEnergy(s, G, j, k) < 0) { bestD = d; partner = k; }
  }
  if (partner < 0) {
    return {
      index: j, partner: -1, mass: s.m[j], bound: p.bound,
      pos: [s.x[j3], s.x[j3 + 1], s.x[j3 + 2]], vel: [s.v[j3], s.v[j3 + 1], s.v[j3 + 2]],
    };
  }
  const k3 = partner * 3, mj = s.m[j], mk = s.m[partner], M = mj + mk;
  const pos: Vec3 = [(mj * s.x[j3] + mk * s.x[k3]) / M, (mj * s.x[j3 + 1] + mk * s.x[k3 + 1]) / M, (mj * s.x[j3 + 2] + mk * s.x[k3 + 2]) / M];
  const vel: Vec3 = [(mj * s.v[j3] + mk * s.v[k3]) / M, (mj * s.v[j3 + 1] + mk * s.v[k3 + 1]) / M, (mj * s.v[j3 + 2] + mk * s.v[k3 + 2]) / M];
  const dx = s.x[i3] - pos[0], dy = s.x[i3 + 1] - pos[1], dz = s.x[i3 + 2] - pos[2];
  const wx = s.v[i3] - vel[0], wy = s.v[i3 + 1] - vel[1], wz = s.v[i3 + 2] - vel[2];
  const en = 0.5 * (wx * wx + wy * wy + wz * wz) - G * (M + s.m[i]) / Math.hypot(dx, dy, dz);
  return { index: j, partner, mass: M, pos, vel, bound: en < 0 };
}

/** Osculating orbital elements of body i about its primary (or null if it has none). */
export function orbitOf(s: StateView, G: number, i: number, primary?: Primary): { elements: OrbitalElements; primary: Primary } | null {
  const p = primary ?? findPrimary(s, G, i);
  if (p.index < 0) return null;
  const i3 = i * 3;
  const r: Vec3 = [s.x[i3] - p.pos[0], s.x[i3 + 1] - p.pos[1], s.x[i3 + 2] - p.pos[2]];
  const v: Vec3 = [s.v[i3] - p.vel[0], s.v[i3 + 1] - p.vel[1], s.v[i3 + 2] - p.vel[2]];
  const mu = G * (p.mass + s.m[i]);
  if (!(mu > 0)) return null;
  return { elements: stateToElements(r, v, mu), primary: p };
}

/** Hill radius of a body of mass m orbiting mass M with semi-major axis a and eccentricity e. */
export function hillRadius(a: number, e: number, m: number, M: number): number {
  return a * (1 - Math.min(e, 0.99)) * Math.cbrt(m / (3 * M));
}

/** Model: Roche limit distance from a primary of mass M for a satellite of mass m and radius r. */
export function rocheLimit(coefficient: number, M: number, m: number, r: number): number {
  return m > 0 ? coefficient * r * Math.cbrt(M / m) : 0;
}

/** Tidal (differential) acceleration across a body of radius r at distance d from mass M: 2 G M r / d³. */
export function tidalAcceleration(G: number, M: number, r: number, d: number): number {
  return 2 * G * M * r / (d * d * d);
}

export function surfaceGravity(G: number, m: number, r: number): number { return G * m / (r * r); }
export function escapeVelocity(G: number, m: number, r: number): number { return Math.sqrt(2 * G * m / r); }
export function density(m: number, r: number): number { return m / ((4 / 3) * Math.PI * r * r * r); }
export function schwarzschildRadius(G: number, m: number, cScale = 1): number { const c = C_LIGHT * cScale; return 2 * G * m / (c * c); }

/**
 * Model: radiative equilibrium temperature of a fast-rotating body with Bond albedo A, heated by
 * every luminous body:  T = [ (1 − A) Σ L_k / (16 π σ d_k²) ]^(1/4).
 * Ignores greenhouse warming, internal heat and eclipses.
 */
export function equilibriumTemperature(s: StateView, lum: ArrayLike<number | undefined>, i: number, albedo: number): number {
  const i3 = i * 3;
  let flux = 0;
  for (let k = 0, k3 = 0; k < s.n; k++, k3 += 3) {
    const L = lum[k];
    if (k === i || !L) continue;
    const dx = s.x[k3] - s.x[i3], dy = s.x[k3 + 1] - s.x[i3 + 1], dz = s.x[k3 + 2] - s.x[i3 + 2];
    const d2 = dx * dx + dy * dy + dz * dz;
    if (d2 > 0) flux += L / (4 * Math.PI * d2);
  }
  if (!(flux > 0)) return 2.725; // cosmic microwave background floor
  return Math.max(2.725, Math.pow((1 - albedo) * flux / (4 * STEFAN_BOLTZMANN), 0.25));
}

/** Total stellar flux (W/m²) arriving at body i. */
export function irradiance(s: StateView, lum: ArrayLike<number | undefined>, i: number): number {
  const i3 = i * 3;
  let flux = 0;
  for (let k = 0, k3 = 0; k < s.n; k++, k3 += 3) {
    const L = lum[k];
    if (k === i || !L) continue;
    const dx = s.x[k3] - s.x[i3], dy = s.x[k3 + 1] - s.x[i3 + 1], dz = s.x[k3 + 2] - s.x[i3 + 2];
    const d2 = dx * dx + dy * dy + dz * dz;
    if (d2 > 0) flux += L / (4 * Math.PI * d2);
  }
  return flux;
}

/* ------------------------------------------------------------------------------------------ */
/* Model: main-sequence scaling relations for user-created stars                               */
/* ------------------------------------------------------------------------------------------ */

/** Approximate main-sequence luminosity (W) for a star of mass m (kg). Piecewise power law. */
export function stellarLuminosity(m: number): number {
  const x = m / M_SUN;
  if (x < 0.075) return 0;                       // below the hydrogen-burning limit
  let l: number;
  if (x < 0.43) l = 0.23 * Math.pow(x, 2.3);
  else if (x < 2) l = Math.pow(x, 4);
  else if (x < 55) l = 1.4 * Math.pow(x, 3.5);
  else l = 32000 * x;
  return l * L_SUN;
}

/** Approximate main-sequence radius (m). */
export function stellarRadius(m: number): number {
  const x = m / M_SUN;
  if (x < 0.075) return 7.0e7;                   // brown dwarfs are all roughly Jupiter-sized
  return R_SUN * (x < 1 ? Math.pow(x, 0.8) : Math.pow(x, 0.57));
}

/** Effective temperature (K) from luminosity and radius. */
export function effectiveTemperature(L: number, R: number): number {
  if (!(L > 0) || !(R > 0)) return 0;
  return Math.pow(L / (4 * Math.PI * R * R * STEFAN_BOLTZMANN), 0.25);
}

/** Approximate sRGB colour of a black body at temperature T (K), as [r, g, b] in 0..1. */
export function blackbodyColor(T: number): Vec3 {
  // Tanner Helland's fit to the CIE data, valid 1000–40000 K.
  const t = Math.max(1000, Math.min(40000, T)) / 100;
  let r: number, g: number, b: number;
  if (t <= 66) { r = 255; g = 99.4708025861 * Math.log(t) - 161.1195681661; }
  else { r = 329.698727446 * Math.pow(t - 60, -0.1332047592); g = 288.1221695283 * Math.pow(t - 60, -0.0755148492); }
  if (t >= 66) b = 255; else if (t <= 19) b = 0; else b = 138.5177312231 * Math.log(t - 10) - 305.0447927307;
  const c = (v: number) => Math.max(0, Math.min(255, v)) / 255;
  return [c(r), c(g), c(b)];
}

export function colorToHex(c: Vec3): string {
  const h = (v: number) => Math.round(Math.max(0, Math.min(1, v)) * 255).toString(16).padStart(2, '0');
  return `#${h(c[0])}${h(c[1])}${h(c[2])}`;
}

/** Collinear Lagrange point distances from the secondary (L1, L2) and from the primary (L3), plus L4/L5. */
export function lagrangePoints(p1: Vec3, v1: Vec3, m1: number, p2: Vec3, v2: Vec3, m2: number): Vec3[] {
  const dx = p2[0] - p1[0], dy = p2[1] - p1[1], dz = p2[2] - p1[2];
  const d = Math.hypot(dx, dy, dz);
  const ux = dx / d, uy = dy / d, uz = dz / d;
  // Orbit normal from relative angular momentum; in-plane perpendicular q = n × u.
  const wx = v2[0] - v1[0], wy = v2[1] - v1[1], wz = v2[2] - v1[2];
  let nx = dy * wz - dz * wy, ny = dz * wx - dx * wz, nz = dx * wy - dy * wx;
  const nm = Math.hypot(nx, ny, nz) || 1; nx /= nm; ny /= nm; nz /= nm;
  const qx = ny * uz - nz * uy, qy = nz * ux - nx * uz, qz = nx * uy - ny * ux;
  const mu = m2 / (m1 + m2);
  // Barycentric rotating frame with unit separation: primary at −mu, secondary at 1 − mu.
  const f = (xx: number) => {
    const r1 = xx + mu, r2 = xx - 1 + mu;
    return xx - (1 - mu) * r1 / Math.abs(r1) ** 3 - mu * r2 / Math.abs(r2) ** 3;
  };
  const solve = (lo: number, hi: number) => {
    let flo = f(lo);
    for (let k = 0; k < 200; k++) {
      const mid = 0.5 * (lo + hi), fm = f(mid);
      if ((fm > 0) === (flo > 0)) { lo = mid; flo = fm; } else hi = mid;
    }
    return 0.5 * (lo + hi);
  };
  const rh = Math.cbrt(mu / 3);
  const eps = 1e-9;
  const x1 = solve(1 - mu - Math.min(0.9, 2.5 * rh + 0.2) , 1 - mu - eps);
  const x2 = solve(1 - mu + eps, 1 - mu + Math.min(1.5, 2.5 * rh + 0.5));
  const x3 = solve(-2, -mu - eps);
  const bary: Vec3 = [p1[0] + mu * dx, p1[1] + mu * dy, p1[2] + mu * dz];
  const at = (xx: number, yy: number): Vec3 => [bary[0] + d * (xx * ux + yy * qx), bary[1] + d * (xx * uy + yy * qy), bary[2] + d * (xx * uz + yy * qz)];
  const s3 = Math.sqrt(3) / 2;
  return [at(x1, 0), at(x2, 0), at(x3, 0), at(0.5 - mu, s3), at(0.5 - mu, -s3)];
}

export function kindLabel(kind: BodyKind): string {
  switch (kind) {
    case 'star': return 'Star';
    case 'planet': return 'Planet';
    case 'dwarf': return 'Dwarf planet';
    case 'moon': return 'Moon';
    case 'asteroid': return 'Asteroid';
    case 'comet': return 'Comet';
    case 'blackhole': return 'Black hole';
    case 'spacecraft': return 'Spacecraft';
    case 'fragment': return 'Fragment';
  }
}
