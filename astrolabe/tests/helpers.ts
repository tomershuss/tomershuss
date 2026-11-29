/** Shared helpers for the validation suite. */
import { Simulation } from '../src/physics/simulation';
import { UniverseBuilder } from '../src/physics/builders';
import type { IntegratorKind, PhysicsConfig } from '../src/physics/types';
import { AU, G_SI, M_EARTH, M_SUN, R_EARTH, R_SUN, TWO_PI } from '../src/physics/constants';

/** A star and one planet on a Kepler orbit (barycentric frame). Roche disruption is off unless requested. */
export function twoBody(opts: { a?: number; e?: number; i?: number; mStar?: number; mPlanet?: number; integrator?: IntegratorKind; config?: Partial<PhysicsConfig>; meanAnomaly?: number } = {}): Simulation {
  const b = new UniverseBuilder(opts.config?.G ?? G_SI);
  const star = b.add({ name: 'Star', kind: 'star', mass: opts.mStar ?? M_SUN, radius: R_SUN, color: '#fff' });
  b.orbit({ name: 'Planet', kind: 'planet', mass: opts.mPlanet ?? M_EARTH, radius: R_EARTH, color: '#39f' }, star, { a: opts.a ?? AU, e: opts.e ?? 0, i: opts.i ?? 0, meanAnomaly: opts.meanAnomaly ?? 0 });
  b.toBarycentric();
  return new Simulation(b.build('two-body', { integrator: opts.integrator ?? 'ias15', roche: false, ...opts.config }));
}

/** Keplerian period for semi-major axis a around total mass M. */
export function keplerPeriod(a: number, M: number, G = G_SI): number { return TWO_PI * Math.sqrt(a * a * a / (G * M)); }

/** Relative energy change, including energy booked to collisions and disruptions. */
export function energyError(sim: Simulation, e0: number): number {
  const d = sim.diagnostics();
  return (d.energy + d.eventEnergy - e0) / Math.abs(e0);
}

export function relVec(sim: Simulation, i: number, j: number): [number, number, number] {
  return [sim.x[i * 3] - sim.x[j * 3], sim.x[i * 3 + 1] - sim.x[j * 3 + 1], sim.x[i * 3 + 2] - sim.x[j * 3 + 2]];
}
export function relVel(sim: Simulation, i: number, j: number): [number, number, number] {
  return [sim.v[i * 3] - sim.v[j * 3], sim.v[i * 3 + 1] - sim.v[j * 3 + 1], sim.v[i * 3 + 2] - sim.v[j * 3 + 2]];
}
export const norm = (v: number[]): number => Math.hypot(v[0], v[1], v[2]);

/**
 * Measure the time a body takes to complete `revolutions` turns about a reference point, by
 * unwinding its longitude in the x–y plane and interpolating the crossing. `pos` returns the
 * relative position at the current simulation time.
 */
export function measurePeriod(sim: Simulation, pos: () => [number, number, number], revolutions: number, sampleDt: number, maxTime: number): number {
  const p0 = pos();
  let prev = Math.atan2(p0[1], p0[0]);
  let total = 0, tPrev = sim.time;
  const target = TWO_PI * revolutions;
  const t0 = sim.time;
  while (sim.time - t0 < maxTime) {
    sim.advance(sampleDt, { exact: true });
    const p = pos();
    const ang = Math.atan2(p[1], p[0]);
    let d = ang - prev;
    if (d > Math.PI) d -= TWO_PI; else if (d < -Math.PI) d += TWO_PI;
    const before = total;
    total += d;
    if (Math.abs(total) >= target) {
      const frac = (target - Math.abs(before)) / (Math.abs(total) - Math.abs(before));
      return (tPrev + frac * (sim.time - tPrev) - t0) / revolutions;
    }
    prev = ang; tPrev = sim.time;
  }
  return NaN;
}
