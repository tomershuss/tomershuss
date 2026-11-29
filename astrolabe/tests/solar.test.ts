/**
 * Solar-system validation against astronomical reference values (P2, P5) and conservation in the
 * full model with moons, dwarf planets and comets.
 */
import { describe, expect, it } from 'vitest';
import { Simulation } from '../src/physics/simulation';
import { buildSolarSystem } from '../src/data/solarSystem';
import { AU, DAY, G_SI, M_SUN, YEAR } from '../src/physics/constants';
import { orbitOf } from '../src/physics/analysis';
import { energyError, measurePeriod, norm } from './helpers';

/* Reference values (NASA fact sheets / IAU). */
const SIDEREAL_YEAR_D = 365.25636;
const SIDEREAL_MONTH_D = 27.321661;
const PERIODS_D: Record<string, number> = { Mercury: 87.9691, Venus: 224.701, Mars: 686.980, Jupiter: 4332.589 };

/* Tolerances. */
const TOL_P2_EARTH_PERIOD = 1e-4;      // 0.01 % = 53 minutes
const TOL_PLANET_PERIOD = 5e-4;        // other planets, single-orbit measurement
const TOL_MONTH = 5e-4;                // 0.05 %: the Moon's initial semi-major axis is calibrated to this
const TOL_P5_ENERGY_IAS15 = 1e-10;
const TOL_P5_ENERGY_LEAPFROG = 1e-6;
const TOL_P5_ANGMOM = 1e-11;

const full = (integrator: 'ias15' | 'leapfrog' | 'yoshida4') =>
  new Simulation(buildSolarSystem({ belt: 0, trojans: 0 }).build('solar', { integrator }));

/** Position of the Earth–Moon barycentre relative to the Sun. */
function emb(sim: Simulation): [number, number, number] {
  const e = sim.indexOfName('Earth'), m = sim.indexOfName('Moon'), s = sim.indexOfName('Sun');
  const me = sim.m[e], mm = sim.m[m], M = me + mm;
  return [0, 1, 2].map((d) => (me * sim.x[e * 3 + d] + mm * sim.x[m * 3 + d]) / M - sim.x[s * 3 + d]) as [number, number, number];
}

describe('P2 Earth\'s orbital period', () => {
  it('the Earth–Moon barycentre completes 5 revolutions in 5 sidereal years (±0.01 %)', () => {
    const sim = full('ias15');
    const T = measurePeriod(sim, () => emb(sim), 5, 0.5 * DAY, 6 * YEAR) / DAY;
    expect(Math.abs(T / SIDEREAL_YEAR_D - 1)).toBeLessThan(TOL_P2_EARTH_PERIOD);
  });

  it('Earth\'s distance from the Sun stays between 0.983 and 1.017 AU', () => {
    const sim = full('ias15');
    const e = sim.indexOfName('Earth'), s = sim.indexOfName('Sun');
    let rmin = Infinity, rmax = 0;
    for (let k = 0; k < 730; k++) {
      sim.advance(DAY, { exact: true });
      const r = Math.hypot(sim.x[e * 3] - sim.x[s * 3], sim.x[e * 3 + 1] - sim.x[s * 3 + 1], sim.x[e * 3 + 2] - sim.x[s * 3 + 2]) / AU;
      rmin = Math.min(rmin, r); rmax = Math.max(rmax, r);
    }
    expect(rmin).toBeGreaterThan(0.9830); expect(rmin).toBeLessThan(0.9837);
    expect(rmax).toBeGreaterThan(1.0163); expect(rmax).toBeLessThan(1.0170);
  });
});

describe('Other periods against reference values', () => {
  it('Mercury, Venus, Mars and Jupiter', () => {
    const sim = new Simulation(buildSolarSystem({ belt: 0, trojans: 0, moons: false, dwarfs: false, comets: false }).build('planets', { integrator: 'ias15' }));
    const s = sim.indexOfName('Sun');
    const measured: Record<string, number> = {};
    // One simulation, unwinding all four longitudes together.
    const names = Object.keys(PERIODS_D);
    const idx = names.map((n) => sim.indexOfName(n));
    const prev = idx.map((i) => Math.atan2(sim.x[i * 3 + 1] - sim.x[s * 3 + 1], sim.x[i * 3] - sim.x[s * 3]));
    const total = idx.map(() => 0);
    const tPrev = idx.map(() => 0);
    while (sim.time < 12.2 * YEAR && Object.keys(measured).length < names.length) {
      sim.advance(0.25 * DAY, { exact: true });
      idx.forEach((i, k) => {
        if (measured[names[k]] !== undefined) return;
        const ang = Math.atan2(sim.x[i * 3 + 1] - sim.x[s * 3 + 1], sim.x[i * 3] - sim.x[s * 3]);
        let d = ang - prev[k]; if (d > Math.PI) d -= 2 * Math.PI; else if (d < -Math.PI) d += 2 * Math.PI;
        const before = total[k]; total[k] += d;
        if (total[k] >= 2 * Math.PI) measured[names[k]] = (tPrev[k] + (2 * Math.PI - before) / (total[k] - before) * (sim.time - tPrev[k])) / DAY;
        prev[k] = ang; tPrev[k] = sim.time;
      });
    }
    // Jupiter's individual revolutions differ from the long-term mean by a few days because of
    // Saturn (the 'great inequality'), so it gets a looser bound.
    for (const n of names) expect(Math.abs(measured[n] / PERIODS_D[n] - 1), `${n}: ${measured[n]} d`).toBeLessThan(n === 'Jupiter' ? 1.5e-3 : TOL_PLANET_PERIOD);
  });

  it('the Moon\'s sidereal month (mean of 24 revolutions)', () => {
    const sim = full('ias15');
    const e = sim.indexOfName('Earth'), m = sim.indexOfName('Moon');
    const T = measurePeriod(sim, () => [sim.x[m * 3] - sim.x[e * 3], sim.x[m * 3 + 1] - sim.x[e * 3 + 1], sim.x[m * 3 + 2] - sim.x[e * 3 + 2]], 24, 0.05 * DAY, 2 * YEAR) / DAY;
    expect(Math.abs(T / SIDEREAL_MONTH_D - 1), `month = ${T} d`).toBeLessThan(TOL_MONTH);
  });

  it('the Moon\'s distance ranges between about 356,000 and 407,000 km with a mean near 385,000 km', () => {
    const sim = full('ias15');
    const e = sim.indexOfName('Earth'), m = sim.indexOfName('Moon');
    let sum = 0, cnt = 0, dmin = Infinity, dmax = 0;
    for (let k = 0; k < 4000; k++) {
      sim.advance(0.25 * DAY, { exact: true });
      const d = Math.hypot(sim.x[m * 3] - sim.x[e * 3], sim.x[m * 3 + 1] - sim.x[e * 3 + 1], sim.x[m * 3 + 2] - sim.x[e * 3 + 2]) / 1e3;
      sum += d; cnt++; dmin = Math.min(dmin, d); dmax = Math.max(dmax, d);
    }
    expect(Math.abs(sum / cnt - 385000)).toBeLessThan(1500);
    expect(dmin).toBeGreaterThan(355000); expect(dmin).toBeLessThan(363000);
    expect(dmax).toBeGreaterThan(403000); expect(dmax).toBeLessThan(408000);
  });

  it('the Galilean moons keep the Laplace relation: n_Io − 3 n_Europa + 2 n_Ganymede ≈ 0', () => {
    const sim = new Simulation(buildSolarSystem({ planets: ['Jupiter'], dwarfs: false, comets: false, belt: 0, trojans: 0 }).build('jup', { integrator: 'ias15' }));
    const j = sim.indexOfName('Jupiter');
    const lon = (name: string) => { const i = sim.indexOfName(name); return Math.atan2(sim.x[i * 3 + 1] - sim.x[j * 3 + 1], sim.x[i * 3] - sim.x[j * 3]); };
    const names = ['Io', 'Europa', 'Ganymede'];
    const prev = names.map(lon), tot = [0, 0, 0];
    const span = 200 * DAY;
    while (sim.time < span) {
      sim.advance(0.05 * DAY, { exact: true });
      names.forEach((nm, k) => { const a = lon(nm); let d = a - prev[k]; if (d > Math.PI) d -= 2 * Math.PI; else if (d < -Math.PI) d += 2 * Math.PI; tot[k] += d; prev[k] = a; });
    }
    const n = tot.map((t) => t / span);
    // Mean motions in the ratio 4 : 2 : 1 to about 1 %, and the resonant combination much smaller.
    expect(Math.abs(n[0] / n[1] - 2)).toBeLessThan(0.02);
    expect(Math.abs(n[1] / n[2] - 2)).toBeLessThan(0.02);
    expect(Math.abs(n[0] - 3 * n[1] + 2 * n[2]) / n[2]).toBeLessThan(3e-3);
  });
});

describe('P5 conservation in the full solar system over 100 years', () => {
  it('IAS15: energy to 1e-10, angular momentum to 1e-11', () => {
    const sim = full('ias15');
    const d0 = sim.diagnostics();
    sim.advance(100 * YEAR);
    const d1 = sim.diagnostics();
    expect(Math.abs(energyError(sim, d0.energy))).toBeLessThan(TOL_P5_ENERGY_IAS15);
    const dL = norm([0, 1, 2].map((k) => d1.angularMomentum[k] - d0.angularMomentum[k])) / norm(d0.angularMomentum);
    expect(dL).toBeLessThan(TOL_P5_ANGMOM);
    expect(sim.n).toBe(33); // nothing collided, nothing was disrupted
  }, 300_000);

  it('leapfrog: energy to 1e-6 with no secular growth', () => {
    const sim = full('leapfrog');
    const e0 = sim.diagnostics().energy;
    let first = 0, last = 0;
    for (let k = 0; k < 100; k++) {
      sim.advance(YEAR);
      const err = Math.abs(energyError(sim, e0));
      if (k < 20) first = Math.max(first, err); else if (k >= 80) last = Math.max(last, err);
      expect(err).toBeLessThan(TOL_P5_ENERGY_LEAPFROG);
    }
    expect(last).toBeLessThan(3 * first + 1e-9);
  }, 300_000);

  it('Earth\'s osculating elements stay near their J2000 values', () => {
    const sim = full('ias15');
    sim.advance(10 * YEAR, { exact: true });
    // Elements of the Earth–Moon barycentre about the Sun.
    const p = emb(sim);
    const e = sim.indexOfName('Earth'), m = sim.indexOfName('Moon'), s = sim.indexOfName('Sun');
    const me = sim.m[e], mm = sim.m[m], M = me + mm;
    const v = [0, 1, 2].map((d) => (me * sim.v[e * 3 + d] + mm * sim.v[m * 3 + d]) / M - sim.v[s * 3 + d]);
    const mu = G_SI * (M_SUN + M);
    const en = 0.5 * (v[0] ** 2 + v[1] ** 2 + v[2] ** 2) - mu / norm(p);
    const a = -mu / (2 * en) / AU;
    expect(Math.abs(a - 1.0)).toBeLessThan(2e-4);
    const orb = orbitOf(sim, G_SI, sim.indexOfName('Jupiter'))!;
    expect(Math.abs(orb.elements.a / AU - 5.2029)).toBeLessThan(0.01);
    expect(Math.abs(orb.elements.e - 0.0484)).toBeLessThan(0.002);
  });
});
