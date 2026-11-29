/**
 * Two-body validation against the analytic Kepler solution.
 * Covers acceptance criteria P1 (orbital stability), P3 (third law), P4 (second law), P8 (escape
 * velocity), and the Kepler propagator / element conversions used throughout the engine.
 */
import { describe, expect, it } from 'vitest';
import { elementsToState, keplerStep, stateToElements } from '../src/physics/kepler';
import { AU, DAY, DEG, G_SI, M_EARTH, M_SUN, R_EARTH, TWO_PI, YEAR } from '../src/physics/constants';
import { Simulation } from '../src/physics/simulation';
import { UniverseBuilder } from '../src/physics/builders';
import { energyError, keplerPeriod, norm, relVec, relVel, twoBody } from './helpers';

/* Tolerances (relative unless stated). */
const TOL_ELEMENT_ROUNDTRIP = 1e-12;
const TOL_PROPAGATOR = 1e-11;          // universal-variable Kepler solver vs closed-form anomaly
const TOL_P1_ENERGY = 1e-12;           // IAS15, 1000 circular orbits
const TOL_P1_RADIUS = 1e-10;           // orbit radius stays constant
const TOL_P1_PHASE = 1e-8;             // position after 1000 orbits, in units of the orbit radius
const TOL_P3_THIRD_LAW = 1e-6;         // T² / a³ constant across orbits
const TOL_P4_AREAL = 1e-9;             // areal velocity constant along an e = 0.6 orbit
const TOL_P8_VINF = 1e-6;              // hyperbolic excess speed vs vis-viva

describe('Kepler mathematics', () => {
  it('elements → state → elements round-trips for elliptic and hyperbolic orbits', () => {
    const mu = G_SI * M_SUN;
    const cases = [
      { a: AU, e: 0.0167, i: 0.3, lonAscNode: 1.1, argPeri: 2.2, meanAnomaly: 0.7 },
      { a: 17.8 * AU, e: 0.967, i: 162 * DEG, lonAscNode: 58 * DEG, argPeri: 111 * DEG, meanAnomaly: 1.2 },
      { a: 0.39 * AU, e: 0.2056, i: 7 * DEG, lonAscNode: 48 * DEG, argPeri: 29 * DEG, meanAnomaly: 3.0 },
      { a: -2 * AU, e: 2.5, i: 0.5, lonAscNode: 0.4, argPeri: 1.0, meanAnomaly: 0.9 },
    ];
    for (const c of cases) {
      const s = elementsToState(c, mu);
      const el = stateToElements(s.pos, s.vel, mu);
      expect(Math.abs(el.a - c.a) / Math.abs(c.a)).toBeLessThan(TOL_ELEMENT_ROUNDTRIP);
      expect(Math.abs(el.e - c.e)).toBeLessThan(TOL_ELEMENT_ROUNDTRIP * 10);
      expect(Math.abs(el.i - c.i)).toBeLessThan(1e-11);
      expect(Math.abs(el.lonAscNode - c.lonAscNode)).toBeLessThan(1e-10);
      expect(Math.abs(el.argPeri - c.argPeri)).toBeLessThan(1e-9);
      expect(Math.abs(el.meanAnomaly - c.meanAnomaly)).toBeLessThan(1e-9);
    }
  });

  it('universal-variable propagator matches the closed-form solution (elliptic, hyperbolic, backwards)', () => {
    const mu = G_SI * M_SUN;
    for (const base of [{ a: AU, e: 0.5 }, { a: 5 * AU, e: 0.95 }, { a: AU, e: 0 }, { a: -3 * AU, e: 1.8 }]) {
      const el0 = { ...base, i: 0.4, lonAscNode: 0.3, argPeri: 1.3, meanAnomaly: 0.2 };
      const n = Math.sqrt(mu / Math.abs(base.a) ** 3);
      for (const dt of [3 * DAY, 0.37 * YEAR, 2.9 * YEAR, -0.8 * YEAR]) {
        const s = elementsToState(el0, mu);
        const x = new Float64Array(s.pos), v = new Float64Array(s.vel);
        expect(keplerStep(x, v, 0, mu, dt)).toBe(true);
        const ref = elementsToState({ ...el0, meanAnomaly: el0.meanAnomaly + n * dt }, mu);
        const err = Math.hypot(x[0] - ref.pos[0], x[1] - ref.pos[1], x[2] - ref.pos[2]) / norm(ref.pos);
        expect(err).toBeLessThan(TOL_PROPAGATOR);
      }
    }
  });
});

describe('P1 two-body orbital stability (IAS15)', () => {
  it('circular orbit: energy, radius and phase after 1000 orbits', () => {
    const sim = twoBody({ e: 0 });
    const e0 = sim.diagnostics().energy;
    const P = keplerPeriod(AU, M_SUN + M_EARTH);
    const r0 = relVec(sim, 1, 0);
    let rmin = Infinity, rmax = 0;
    for (let k = 0; k < 200; k++) {
      sim.advance(5 * P, { exact: true });
      const r = norm(relVec(sim, 1, 0));
      rmin = Math.min(rmin, r); rmax = Math.max(rmax, r);
    }
    const r1 = relVec(sim, 1, 0);
    expect(Math.abs(energyError(sim, e0))).toBeLessThan(TOL_P1_ENERGY);
    expect((rmax - rmin) / AU).toBeLessThan(TOL_P1_RADIUS);
    expect(Math.hypot(r1[0] - r0[0], r1[1] - r0[1], r1[2] - r0[2]) / AU).toBeLessThan(TOL_P1_PHASE);
  });

  it('eccentric orbit (e = 0.9) returns to its starting point after 100 orbits', () => {
    const sim = twoBody({ e: 0.9 });
    const e0 = sim.diagnostics().energy;
    const P = keplerPeriod(AU, M_SUN + M_EARTH);
    const r0 = relVec(sim, 1, 0);
    sim.advance(100 * P, { exact: true });
    const r1 = relVec(sim, 1, 0);
    expect(Math.abs(energyError(sim, e0))).toBeLessThan(1e-12);
    expect(Math.hypot(r1[0] - r0[0], r1[1] - r0[1], r1[2] - r0[2]) / AU).toBeLessThan(1e-7);
  });
});

describe("P3 Kepler's third law", () => {
  it('T² / a³ is the same for five orbits with e from 0 to 0.9 and a from 0.4 to 30 AU', () => {
    const cases: [number, number][] = [[0.4, 0.2], [1, 0], [1.5, 0.5], [5.2, 0.05], [30, 0.9]];
    const ratios: number[] = [];
    for (const [aAU, e] of cases) {
      const sim = twoBody({ a: aAU * AU, e, mPlanet: 1e20, meanAnomaly: 1.0 });
      const x0 = relVec(sim, 1, 0), v0 = relVel(sim, 1, 0);
      // Measured period: time until the planet next passes its starting point (same side, same direction).
      const guess = keplerPeriod(aAU * AU, M_SUN + 1e20);
      sim.advance(guess * 0.999, { exact: true });
      // Refine: step until the projection on the initial velocity direction changes sign.
      const s = () => { const r = relVec(sim, 1, 0); return (r[0] - x0[0]) * v0[0] + (r[1] - x0[1]) * v0[1] + (r[2] - x0[2]) * v0[2]; };
      let sPrev = s(), tPrev = sim.time, T = NaN;
      for (let k = 0; k < 4000; k++) {
        sim.advance(guess * 1e-6, { exact: true });
        const sNow = s();
        if (sPrev < 0 && sNow >= 0) { T = tPrev + (sim.time - tPrev) * (-sPrev) / (sNow - sPrev); break; }
        sPrev = sNow; tPrev = sim.time;
      }
      expect(Number.isFinite(T)).toBe(true);
      ratios.push(T * T / (aAU * AU) ** 3);
      // Absolute check against 4π² / GM.
      expect(Math.abs(T / guess - 1)).toBeLessThan(TOL_P3_THIRD_LAW);
    }
    const mean = ratios.reduce((p, c) => p + c, 0) / ratios.length;
    for (const r of ratios) expect(Math.abs(r / mean - 1)).toBeLessThan(2 * TOL_P3_THIRD_LAW);
  });
});

describe("P4 Kepler's second law", () => {
  it('areal velocity |r × v| / 2 is constant along an e = 0.6 orbit', () => {
    const sim = twoBody({ e: 0.6 });
    const P = keplerPeriod(AU, M_SUN + M_EARTH);
    const areal = () => { const r = relVec(sim, 1, 0), v = relVel(sim, 1, 0); return 0.5 * Math.hypot(r[1] * v[2] - r[2] * v[1], r[2] * v[0] - r[0] * v[2], r[0] * v[1] - r[1] * v[0]); };
    const a0 = areal();
    let worst = 0;
    for (let k = 0; k < 400; k++) { sim.advance(P / 97, { exact: true }); worst = Math.max(worst, Math.abs(areal() / a0 - 1)); }
    expect(worst).toBeLessThan(TOL_P4_AREAL);
    // And the swept area per unit time equals pi a b / P.
    const b = AU * Math.sqrt(1 - 0.36);
    expect(Math.abs(a0 / (Math.PI * AU * b / P) - 1)).toBeLessThan(1e-9);
  });
});

describe('P8 escape velocity', () => {
  const launch = (factor: number): Simulation => {
    const b = new UniverseBuilder();
    b.add({ name: 'Earth', kind: 'planet', mass: M_EARTH, radius: R_EARTH, color: '#39f' });
    const r0 = 2 * R_EARTH;
    const vesc = Math.sqrt(2 * G_SI * (M_EARTH + 1000) / r0);
    b.add({ name: 'Probe', kind: 'spacecraft', mass: 1000, radius: 2, color: '#fff', pos: [r0, 0, 0], vel: [0, factor * vesc, 0] });
    return new Simulation(b.build('escape', { integrator: 'ias15', roche: false }));
  };

  it('a body launched at 0.999 v_esc comes back', () => {
    const sim = launch(0.999);
    const el = stateToElements(relVec(sim, 1, 0), relVel(sim, 1, 0), G_SI * (M_EARTH + 1000));
    expect(el.bound).toBe(true);
    // Integrate one full (very long) orbit and confirm it returns to its launch distance.
    sim.advance(el.period, { exact: true });
    expect(Math.abs(norm(relVec(sim, 1, 0)) / (2 * R_EARTH) - 1)).toBeLessThan(1e-6);
  });

  it('at 1.001 v_esc it never returns, and its speed far away matches vis-viva', () => {
    const sim = launch(1.001);
    const mu = G_SI * (M_EARTH + 1000);
    const r0 = 2 * R_EARTH;
    const v0 = 1.001 * Math.sqrt(2 * mu / r0);
    const vinf = Math.sqrt(v0 * v0 - 2 * mu / r0);
    let rPrev = r0;
    for (let k = 0; k < 60; k++) {
      sim.advance(20 * DAY, { exact: true });
      const r = norm(relVec(sim, 1, 0));
      expect(r).toBeGreaterThan(rPrev);
      rPrev = r;
    }
    const r = norm(relVec(sim, 1, 0)), v = norm(relVel(sim, 1, 0));
    // Exact check at the current distance, and the asymptote.
    expect(Math.abs(v / Math.sqrt(vinf * vinf + 2 * mu / r) - 1)).toBeLessThan(TOL_P8_VINF);
    expect(v).toBeGreaterThan(vinf);
    expect(v / vinf - 1).toBeLessThan(0.1);
  });

  it('exactly at v_esc the specific orbital energy is zero', () => {
    const sim = launch(1);
    const el = stateToElements(relVec(sim, 1, 0), relVel(sim, 1, 0), G_SI * (M_EARTH + 1000));
    expect(Math.abs(el.energy) / (G_SI * M_EARTH / (2 * R_EARTH))).toBeLessThan(1e-12);
  });
});

void TWO_PI;
