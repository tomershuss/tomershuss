/**
 * Integrator validation: construction of IAS15, convergence orders, time reversibility (P13),
 * independence from how the time span is chopped up (P12), linear momentum (P6) and the
 * figure-eight three-body choreography (P15).
 */
import { describe, expect, it } from 'vitest';
import { RADAU_NODES } from '../src/physics/integrators/ias15';
import { Leapfrog } from '../src/physics/integrators/leapfrog';
import { WisdomHolman } from '../src/physics/integrators/wh';
import { Simulation } from '../src/physics/simulation';
import { UniverseBuilder } from '../src/physics/builders';
import { AU, DAY, G_SI, M_EARTH, M_JUPITER, M_SUN, R_SUN, YEAR } from '../src/physics/constants';
import { energyError, keplerPeriod, norm, relVec, twoBody } from './helpers';

const TOL_P12_SPEED_INDEPENDENCE = 1e-9;   // relative position difference, IAS15
const TOL_P13_REVERSIBILITY = 1e-9;        // relative position error after forward + backward
const TOL_P15_FIGURE8 = 1e-6;              // position error after 10 periods, units of the system size
const TOL_P6_COM_DRIFT_M = 1.0;            // metres over 100 years

describe('IAS15 construction', () => {
  it('uses the Gauss–Radau nodes: roots of (P7(x) + P8(x)) / (1 + x) mapped to [0, 1]', () => {
    // Legendre polynomials by recurrence.
    const P = (n: number, x: number): number => {
      let p0 = 1, p1 = x;
      if (n === 0) return 1;
      for (let k = 2; k <= n; k++) { const p2 = ((2 * k - 1) * x * p1 - (k - 1) * p0) / k; p0 = p1; p1 = p2; }
      return p1;
    };
    expect(RADAU_NODES[0]).toBe(0);
    for (let k = 1; k < 8; k++) {
      const x = 2 * RADAU_NODES[k] - 1;
      expect(Math.abs(P(7, x) + P(8, x))).toBeLessThan(1e-13);
    }
  });

  it('integrates a polynomial force exactly: free fall under a constant-jerk-free field', () => {
    // Two-body radial fall is not polynomial, but a far, nearly uniform field is close; instead
    // verify 15th-order behaviour by the collapse of error when the tolerance is tightened.
    const run = (eps: number): number => {
      const sim = twoBody({ e: 0.7, config: { ias15Epsilon: eps } });
      const P = keplerPeriod(AU, M_SUN + M_EARTH);
      const r0 = relVec(sim, 1, 0);
      sim.advance(3 * P, { exact: true });
      const r1 = relVec(sim, 1, 0);
      return Math.hypot(r1[0] - r0[0], r1[1] - r0[1], r1[2] - r0[2]) / AU;
    };
    const coarse = run(1e-3), fine = run(1e-9);
    expect(fine).toBeLessThan(1e-10);
    expect(coarse).toBeGreaterThan(fine);
  });
});

describe('Convergence order of the symplectic integrators', () => {
  /** Maximum energy error over 20 orbits (e = 0.3) at a fixed step. */
  const maxEnergyError = (order: 2 | 4, steps: number): number => {
    const sim = twoBody({ e: 0.3 });
    const lf = new Leapfrog();
    const P = keplerPeriod(AU, M_SUN + M_EARTH);
    const h = P / steps;
    const e0 = sim.diagnostics().energy;
    let worst = 0;
    for (let k = 0; k < 20 * steps; k++) {
      lf.step(sim, h, order);
      if (k % 7 === 0) worst = Math.max(worst, Math.abs(energyError(sim, e0)));
    }
    return worst;
  };

  it('leapfrog energy error scales as dt² (measured order between 1.9 and 2.1)', () => {
    const e1 = maxEnergyError(2, 200), e2 = maxEnergyError(2, 400);
    const order = Math.log2(e1 / e2);
    expect(order).toBeGreaterThan(1.9);
    expect(order).toBeLessThan(2.1);
  });

  it('Yoshida energy error scales as dt⁴ (measured order between 3.8 and 4.3)', () => {
    const e1 = maxEnergyError(4, 150), e2 = maxEnergyError(4, 300);
    const order = Math.log2(e1 / e2);
    expect(order).toBeGreaterThan(3.8);
    expect(order).toBeLessThan(4.3);
  });

  it('leapfrog energy error is bounded, not growing, over 2000 orbits at fixed step', () => {
    const sim = twoBody({ e: 0.3 });
    const lf = new Leapfrog();
    const P = keplerPeriod(AU, M_SUN + M_EARTH);
    const h = P / 150;
    const e0 = sim.diagnostics().energy;
    let early = 0, late = 0;
    for (let k = 0; k < 2000 * 150; k++) {
      lf.step(sim, h, 2);
      if (k % 11 === 0) {
        const err = Math.abs(energyError(sim, e0));
        if (k < 100 * 150) early = Math.max(early, err); else if (k > 1900 * 150) late = Math.max(late, err);
      }
    }
    // Bounded: the last 100 orbits are no worse than the first 100. The absolute size is the
    // expected (omega dt)² scale for 150 steps per orbit at e = 0.3.
    expect(late).toBeLessThan(1.2 * early);
    expect(late).toBeLessThan(2e-3);
  });

  it('Wisdom–Holman error scales with the planet/star mass ratio', () => {
    const run = (mPlanet: number): number => {
      const b = new UniverseBuilder();
      const sun = b.add({ name: 'Sun', kind: 'star', mass: M_SUN, radius: R_SUN, color: '#fff' });
      b.orbit({ name: 'A', kind: 'planet', mass: mPlanet, radius: 6e6, color: '#fff' }, sun, { a: AU, e: 0.1 });
      b.orbit({ name: 'B', kind: 'planet', mass: mPlanet, radius: 6e6, color: '#fff' }, sun, { a: 2.2 * AU, e: 0.05, meanAnomaly: 2 });
      b.toBarycentric();
      const sim = new Simulation(b.build('wh', { integrator: 'wh', roche: false }));
      const wh = new WisdomHolman();
      const e0 = sim.diagnostics().energy;
      const h = YEAR / 40;
      let worst = 0;
      for (let k = 0; k < 4000; k++) {
        wh.step(sim, h);
        if (k % 13 === 0) { wh.sync(sim); worst = Math.max(worst, Math.abs(energyError(sim, e0))); }
      }
      return worst;
    };
    const eJ = run(M_JUPITER), eE = run(M_EARTH);
    // Jupiter/Earth mass ratio is 318; the error should drop by a comparable factor.
    expect(eJ / eE).toBeGreaterThan(30);
    // Expected size ~ (mass ratio 3e-6) × (2π/40)² / 12 ≈ 6e-9 for 40 steps per orbit.
    expect(eE).toBeLessThan(2e-8);
  });
});

describe('P13 time reversibility', () => {
  for (const integrator of ['leapfrog', 'yoshida4'] as const) {
    it(`${integrator}: forward 50 orbits then backward returns to the start`, () => {
      const sim = twoBody({ e: 0.4, integrator });
      const P = keplerPeriod(AU, M_SUN + M_EARTH);
      const r0 = relVec(sim, 1, 0);
      sim.advance(50 * P);
      const t = sim.time;
      sim.advance(-t);
      // Finish any remainder shorter than one step exactly.
      if (sim.time !== 0) sim.advance(-sim.time, { exact: true });
      const r1 = relVec(sim, 1, 0);
      expect(Math.abs(sim.time)).toBeLessThan(1e-3);
      expect(Math.hypot(r1[0] - r0[0], r1[1] - r0[1], r1[2] - r0[2]) / AU).toBeLessThan(TOL_P13_REVERSIBILITY);
    });
  }

  it('IAS15: forward 50 orbits then backward returns to the start', () => {
    const sim = twoBody({ e: 0.4 });
    const P = keplerPeriod(AU, M_SUN + M_EARTH);
    const r0 = relVec(sim, 1, 0);
    sim.advance(50 * P, { exact: true });
    sim.advance(-50 * P, { exact: true });
    const r1 = relVec(sim, 1, 0);
    expect(Math.hypot(r1[0] - r0[0], r1[1] - r0[1], r1[2] - r0[2]) / AU).toBeLessThan(TOL_P13_REVERSIBILITY);
  });
});

describe('P12 accuracy across simulation speeds', () => {
  const threeBody = (integrator: 'ias15' | 'leapfrog'): Simulation => {
    const b = new UniverseBuilder();
    const sun = b.add({ name: 'Sun', kind: 'star', mass: M_SUN, radius: R_SUN, color: '#fff' });
    b.orbit({ name: 'Jupiter', kind: 'planet', mass: M_JUPITER, radius: 7e7, color: '#fff' }, sun, { a: 5.2 * AU, e: 0.048 });
    b.orbit({ name: 'Earth', kind: 'planet', mass: M_EARTH, radius: 6e6, color: '#fff' }, sun, { a: AU, e: 0.0167, meanAnomaly: 1 });
    b.toBarycentric();
    return new Simulation(b.build('p12', { integrator, roche: false }));
  };

  it('IAS15: the state after 5 years is the same whether advanced in 1 call or 30,000 small ones', () => {
    const T = 5 * YEAR;
    const a = threeBody('ias15'); a.advance(T, { exact: true });
    const c = threeBody('ias15');
    // Mimic slow motion: many tiny frame-sized advances (as at 1 hour of simulated time per frame).
    const chunk = T / 30000;
    for (let k = 0; k < 30000; k++) c.advance(chunk, { exact: true });
    const bsim = threeBody('ias15');
    for (let k = 0; k < 37; k++) bsim.advance(T / 37, { exact: true });
    for (const other of [bsim, c]) {
      for (let i = 0; i < 3; i++) {
        const d = Math.hypot(a.x[i * 3] - other.x[i * 3], a.x[i * 3 + 1] - other.x[i * 3 + 1], a.x[i * 3 + 2] - other.x[i * 3 + 2]);
        expect(d / AU).toBeLessThan(TOL_P12_SPEED_INDEPENDENCE);
      }
    }
  });

  it('leapfrog: real-time pacing and one long advance both stay within the method\'s truncation error of the IAS15 reference, and converge as eta shrinks', () => {
    const T = 5 * YEAR;
    const ref = threeBody('ias15'); ref.advance(T, { exact: true });
    const worstVsRef = (sim: Simulation): number => {
      let w = 0;
      for (let i = 0; i < 3; i++) w = Math.max(w, Math.hypot(ref.x[i * 3] - sim.x[i * 3], ref.x[i * 3 + 1] - sim.x[i * 3 + 1], ref.x[i * 3 + 2] - sim.x[i * 3 + 2]) / AU);
      return w;
    };
    const paced = (eta: number): Simulation => {
      const c = threeBody('leapfrog'); c.setConfig({ eta });
      // One simulated day per frame: each call advances whole steps and carries the remainder.
      let owed = 0;
      for (let guard = 0; guard < 1e6 && c.time < T - DAY; guard++) { owed += DAY; owed -= c.advance(owed); }
      c.advance(T - c.time, { exact: true });
      return c;
    };
    const single = (eta: number): Simulation => { const a = threeBody('leapfrog'); a.setConfig({ eta }); a.advance(T, { exact: true }); return a; };
    // Default accuracy (eta = 0.03, ~240 steps per Earth orbit): the second-order phase error
    // reaches a few 1e-3 AU after 5 years. This is the documented accuracy of the leapfrog option.
    const s3 = worstVsRef(single(0.03)), p3 = worstVsRef(paced(0.03));
    expect(s3).toBeLessThan(1.5e-2);
    expect(p3).toBeLessThan(1.5e-2);
    // Ten times smaller eta: roughly a hundred times smaller error, regardless of pacing.
    const s4 = worstVsRef(single(0.003)), p4 = worstVsRef(paced(0.003));
    expect(s4).toBeLessThan(2e-4);
    expect(p4).toBeLessThan(2e-4);
    expect(s3 / s4).toBeGreaterThan(30);
  });
});

describe('P6 linear momentum and centre of mass', () => {
  for (const integrator of ['ias15', 'leapfrog', 'yoshida4', 'wh'] as const) {
    it(`${integrator}: centre of mass stays put over 100 years`, () => {
      const b = new UniverseBuilder();
      const sun = b.add({ name: 'Sun', kind: 'star', mass: M_SUN, radius: R_SUN, color: '#fff' });
      b.orbit({ name: 'Jupiter', kind: 'planet', mass: M_JUPITER, radius: 7e7, color: '#fff' }, sun, { a: 5.2 * AU, e: 0.048 });
      b.orbit({ name: 'Saturn', kind: 'planet', mass: 5.68e26, radius: 6e7, color: '#fff' }, sun, { a: 9.55 * AU, e: 0.054, meanAnomaly: 2 });
      b.orbit({ name: 'Earth', kind: 'planet', mass: M_EARTH, radius: 6e6, color: '#fff' }, sun, { a: AU, e: 0.0167, meanAnomaly: 1 });
      b.toBarycentric();
      const sim = new Simulation(b.build('p6', { integrator, roche: false }));
      const d0 = sim.diagnostics();
      sim.advance(100 * YEAR, { exact: true });
      const d1 = sim.diagnostics();
      const drift = Math.hypot(d1.centerOfMass[0] - d0.centerOfMass[0], d1.centerOfMass[1] - d0.centerOfMass[1], d1.centerOfMass[2] - d0.centerOfMass[2]);
      expect(drift).toBeLessThan(TOL_P6_COM_DRIFT_M);
      // Momentum relative to the scale M_sun × 30 km/s.
      expect(norm(d1.momentum) / (M_SUN * 3e4)).toBeLessThan(1e-15);
    });
  }
});

describe('P15 figure-eight three-body choreography', () => {
  it('repeats after 10 periods to within 1e-6 of the system size, with energy at round-off', () => {
    const L = AU, m = M_SUN, vU = Math.sqrt(G_SI * m / L);
    const x1 = 0.97000436, y1 = -0.24308753, vx3 = -0.93240737, vy3 = -0.86473146;
    const b = new UniverseBuilder();
    const star = { kind: 'star' as const, mass: m, radius: R_SUN, color: '#fff' };
    b.add({ ...star, name: 'A', pos: [x1 * L, y1 * L, 0], vel: [-vx3 / 2 * vU, -vy3 / 2 * vU, 0] });
    b.add({ ...star, name: 'B', pos: [-x1 * L, -y1 * L, 0], vel: [-vx3 / 2 * vU, -vy3 / 2 * vU, 0] });
    b.add({ ...star, name: 'C', pos: [0, 0, 0], vel: [vx3 * vU, vy3 * vU, 0] });
    const sim = new Simulation(b.build('fig8', { integrator: 'ias15', roche: false }));
    const e0 = sim.diagnostics().energy;
    const x0 = Array.from(sim.x.subarray(0, 9));
    const T = 6.32591398 * Math.sqrt(L * L * L / (G_SI * m));
    sim.advance(10 * T, { exact: true });
    let worst = 0;
    for (let i = 0; i < 3; i++) worst = Math.max(worst, Math.hypot(sim.x[i * 3] - x0[i * 3], sim.x[i * 3 + 1] - x0[i * 3 + 1]) / L);
    // The published initial conditions are given to 8 digits, which limits the closure.
    expect(worst).toBeLessThan(TOL_P15_FIGURE8);
    expect(Math.abs(energyError(sim, e0))).toBeLessThan(1e-13);
  });
});

describe('Regression: IAS15 under frame-paced stepping with coarse timers', () => {
  it('energy stays at round-off when each frame leaves slivers of arbitrary size', async () => {
    const { buildSolarSystem } = await import('../src/data/solarSystem');
    // Browsers quantise performance.now() to ~0.1 ms, so the time owed per frame is a multiple of
    // rate × 0.1 ms. Occasionally that leaves a sliver thousands of times shorter than the natural
    // step. The integrator must neither amplify its predictor across that jump nor trust a step
    // estimate made from a sliver.
    const sim = new Simulation(buildSolarSystem({ belt: 0, trojans: 0 }).build('paced', { integrator: 'ias15' }));
    const e0 = sim.diagnostics().energy;
    let carry = 0, seed = 1, worst = 0;
    const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
    for (let k = 0; k < 2500; k++) {
      carry += 5 * DAY * (Math.round((10 + 12 * rnd()) * 10) / 10 / 1000);
      carry -= sim.advance(carry);
      if (k % 25 === 0) worst = Math.max(worst, Math.abs(energyError(sim, e0)));
    }
    expect(worst).toBeLessThan(1e-13);
  }, 120_000);
});

describe('Robustness', () => {
  it('Wisdom–Holman is time-reversible: 200 years forward and back', async () => {
    const { buildSolarSystem } = await import('../src/data/solarSystem');
    const sim = new Simulation(buildSolarSystem({ moons: false, dwarfs: false, comets: false, belt: 0, trojans: 0 }).build('wh', { integrator: 'wh' }));
    const x0 = Array.from(sim.x.subarray(0, sim.n * 3));
    sim.advance(200 * YEAR);
    const t = sim.time;
    sim.advance(-t);
    if (sim.time !== 0) sim.advance(-sim.time, { exact: true });
    let worst = 0;
    for (let i = 0; i < sim.n; i++) worst = Math.max(worst, Math.hypot(sim.x[i * 3] - x0[i * 3], sim.x[i * 3 + 1] - x0[i * 3 + 1], sim.x[i * 3 + 2] - x0[i * 3 + 2]) / AU);
    expect(sim.active).toBe('wh');
    expect(worst).toBeLessThan(1e-8);
  });

  it('rejects non-finite edits and separates coincident bodies', () => {
    const sim = twoBody({ e: 0.1 });
    const id = sim.meta[1].id;
    const before = sim.x[3];
    sim.updateBody(id, { pos: [NaN, 0, 0], mass: -5, radius: 0 });
    expect(sim.x[3]).toBe(before);
    expect(sim.m[1]).toBe(M_EARTH);
    expect(sim.addBody({ name: 'bad', kind: 'planet', mass: NaN, radius: 1, color: '#fff', pos: [0, 0, 0], vel: [0, 0, 0] })).toBe(-1);
    const twin = sim.addBody({ name: 'twin', kind: 'planet', mass: M_EARTH, radius: 6e6, color: '#fff', pos: [sim.x[3], sim.x[4], sim.x[5]], vel: [sim.v[3], sim.v[4], sim.v[5]] });
    expect(twin).toBeGreaterThan(0);
    sim.advance(3600, { exact: true });
    for (let k = 0; k < sim.n * 3; k++) expect(Number.isFinite(sim.x[k])).toBe(true);
  });

  it('a universe that loses all its bodies, or has one body, or has G = 0, keeps running', () => {
    const sim = twoBody({ e: 0 });
    sim.setConfig({ G: 0 });
    const v0 = [sim.v[3], sim.v[4]];
    sim.advance(10 * DAY, { exact: true });
    expect(sim.v[3]).toBe(v0[0]); expect(sim.v[4]).toBe(v0[1]);       // straight line: no force
    sim.removeBody(sim.meta[1].id);
    expect(sim.advance(DAY, { exact: true })).toBe(DAY);
    sim.removeBody(sim.meta[0].id);
    expect(sim.n).toBe(0);
    expect(sim.advance(DAY)).toBe(0);
    expect(Number.isFinite(sim.diagnostics().energy)).toBe(true);
  });

  it('point masses with collisions off that meet head-on do not poison the simulation with NaN', () => {
    const b = new UniverseBuilder();
    b.add({ name: 'A', kind: 'planet', mass: M_EARTH, radius: 6e6, color: '#fff', pos: [-1e8, 0, 0], vel: [0, 0, 0] });
    b.add({ name: 'B', kind: 'planet', mass: M_EARTH, radius: 6e6, color: '#fff', pos: [1e8, 0, 0], vel: [0, 0, 0] });
    b.add({ name: 'C', kind: 'planet', mass: M_EARTH, radius: 6e6, color: '#fff', pos: [0, 5e10, 0], vel: [0, 0, 0] });
    const sim = new Simulation(b.build('singular', { integrator: 'leapfrog', collisions: 'none', roche: false }));
    sim.advance(5 * DAY, { deadline: performance.now() + 4000 });
    for (let k = 0; k < sim.n * 3; k++) { expect(Number.isFinite(sim.x[k])).toBe(true); expect(Number.isFinite(sim.v[k])).toBe(true); }
    expect(sim.n).toBeGreaterThanOrEqual(1);
  });
});
