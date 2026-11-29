/** Helpers for constructing universes: orbits around a primary, belts, and state arithmetic. */
import type { BodyState, ParticleState, PhysicsConfig, UniverseState, Vec3 } from './types';
import { DEFAULT_CONFIG } from './types';
import { elementsToState, type ElementInput } from './kepler';
import { G_SI, J2000_JD, TWO_PI } from './constants';

export type BodyInit = Omit<BodyState, 'id' | 'pos' | 'vel'> & { pos?: Vec3; vel?: Vec3 };

/** Small seeded PRNG (mulberry32) so scenarios are reproducible. */
export function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    let t = (s += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export class UniverseBuilder {
  bodies: BodyState[] = [];
  particles: { pos: number[]; vel: number[]; tag: number[] } = { pos: [], vel: [], tag: [] };
  private nextId = 1;
  G: number;

  constructor(G = G_SI) { this.G = G; }

  /** Add a body with an explicit state vector. */
  add(b: BodyInit): BodyState {
    const body: BodyState = { ...b, id: this.nextId++, pos: b.pos ?? [0, 0, 0], vel: b.vel ?? [0, 0, 0] };
    this.bodies.push(body);
    return body;
  }

  get(name: string): BodyState {
    const b = this.bodies.find((q) => q.name === name);
    if (!b) throw new Error(`No body named ${name}`);
    return b;
  }

  /**
   * Add a body on a Keplerian orbit around `primary` (two-body elements, mu = G (M + m)).
   * `basis` optionally gives the reference plane as three orthonormal vectors (x, y, z=pole);
   * the default is the ecliptic frame.
   */
  orbit(b: BodyInit, primary: BodyState, el: ElementInput, basis?: [Vec3, Vec3, Vec3]): BodyState {
    const mu = this.G * (primary.mass + b.mass);
    const s = elementsToState(el, mu);
    let p = s.pos, v = s.vel;
    if (basis) {
      const [ex, ey, ez] = basis;
      p = [ex[0] * p[0] + ey[0] * p[1] + ez[0] * p[2], ex[1] * p[0] + ey[1] * p[1] + ez[1] * p[2], ex[2] * p[0] + ey[2] * p[1] + ez[2] * p[2]];
      v = [ex[0] * v[0] + ey[0] * v[1] + ez[0] * v[2], ex[1] * v[0] + ey[1] * v[1] + ez[1] * v[2], ex[2] * v[0] + ey[2] * v[1] + ez[2] * v[2]];
    }
    return this.add({
      ...b,
      pos: [primary.pos[0] + p[0], primary.pos[1] + p[1], primary.pos[2] + p[2]],
      vel: [primary.vel[0] + v[0], primary.vel[1] + v[1], primary.vel[2] + v[2]],
    });
  }

  /** Add a massless test particle on a Keplerian orbit around `primary`. */
  particleOrbit(primary: BodyState, el: ElementInput, tag = 0, basis?: [Vec3, Vec3, Vec3]): void {
    const s = elementsToState(el, this.G * primary.mass);
    let p = s.pos, v = s.vel;
    if (basis) {
      const [ex, ey, ez] = basis;
      p = [ex[0] * p[0] + ey[0] * p[1] + ez[0] * p[2], ex[1] * p[0] + ey[1] * p[1] + ez[1] * p[2], ex[2] * p[0] + ey[2] * p[1] + ez[2] * p[2]];
      v = [ex[0] * v[0] + ey[0] * v[1] + ez[0] * v[2], ex[1] * v[0] + ey[1] * v[1] + ez[1] * v[2], ex[2] * v[0] + ey[2] * v[1] + ez[2] * v[2]];
    }
    this.particles.pos.push(primary.pos[0] + p[0], primary.pos[1] + p[1], primary.pos[2] + p[2]);
    this.particles.vel.push(primary.vel[0] + v[0], primary.vel[1] + v[1], primary.vel[2] + v[2]);
    this.particles.tag.push(tag);
  }

  /** A belt of test particles with semi-major axes in [aMin, aMax] and small random e, i. */
  belt(primary: BodyState, count: number, aMin: number, aMax: number, eMax: number, iMax: number, seed: number, tag = 0, avoid?: (a: number) => boolean): void {
    const r = rng(seed);
    let made = 0, guard = 0;
    while (made < count && guard++ < count * 50) {
      const a = aMin + (aMax - aMin) * r();
      if (avoid && avoid(a)) continue;
      // Rayleigh-like distributions for e and i.
      const e = Math.min(0.6, eMax * Math.sqrt(-Math.log(1 - 0.98 * r())) * 0.6);
      const inc = iMax * Math.sqrt(-Math.log(1 - 0.98 * r())) * 0.6;
      this.particleOrbit(primary, { a, e, i: inc, lonAscNode: TWO_PI * r(), argPeri: TWO_PI * r(), meanAnomaly: TWO_PI * r() }, tag);
      made++;
    }
  }

  /** Move to the centre-of-mass frame (zero total momentum, barycentre at the origin). */
  toBarycentric(): this {
    let M = 0; const c = [0, 0, 0], p = [0, 0, 0];
    for (const b of this.bodies) { M += b.mass; for (let d = 0; d < 3; d++) { c[d] += b.mass * b.pos[d]; p[d] += b.mass * b.vel[d]; } }
    if (!(M > 0)) return this;
    for (const b of this.bodies) for (let d = 0; d < 3; d++) { b.pos[d] -= c[d] / M; b.vel[d] -= p[d] / M; }
    for (let k = 0; k < this.particles.pos.length; k += 3) for (let d = 0; d < 3; d++) { this.particles.pos[k + d] -= c[d] / M; this.particles.vel[k + d] -= p[d] / M; }
    return this;
  }

  build(name: string, config: Partial<PhysicsConfig> = {}, extra: Partial<UniverseState> = {}): UniverseState {
    const particles: ParticleState | undefined = this.particles.tag.length
      ? { count: this.particles.tag.length, pos: this.particles.pos, vel: this.particles.vel, tag: this.particles.tag }
      : undefined;
    return {
      format: 'astrolabe-universe', version: 1, name, time: 0, epochJD: J2000_JD,
      bodies: this.bodies, particles, config: { ...DEFAULT_CONFIG, G: this.G, ...config }, ...extra,
    };
  }
}

/** Circular orbital speed at distance r from mass M. */
export function circularSpeed(G: number, M: number, r: number): number { return Math.sqrt(G * M / r); }
/** Escape speed at distance r from mass M. */
export function escapeSpeed(G: number, M: number, r: number): number { return Math.sqrt(2 * G * M / r); }
