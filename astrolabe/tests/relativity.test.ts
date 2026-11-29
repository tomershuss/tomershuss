/**
 * P11 — Mercury's perihelion advance from the first post-Newtonian correction, compared with the
 * analytic rate 6 pi G M / (c² a (1 − e²)) per orbit = 42.98 arcsec per century.
 */
import { describe, expect, it } from 'vitest';
import { Simulation } from '../src/physics/simulation';
import { buildSolarSystem } from '../src/data/solarSystem';
import { ARCSEC, AU, C_LIGHT, G_SI, M_SUN, TWO_PI, YEAR } from '../src/physics/constants';
import { stateToElements } from '../src/physics/kepler';
import { energyError, relVec, relVel } from './helpers';

const TOL_P11_RATE = 0.01;             // 1 % of 42.98″/century
const TOL_NEWTON_ZERO = 0.02;          // arcsec per century with relativity off (two-body)

const CENTURY = 100 * YEAR;

function mercury(gr: boolean, integrator: 'ias15' | 'leapfrog' | 'yoshida4' | 'wh', cScale = 1, planets = ['Mercury']): Simulation {
  return new Simulation(buildSolarSystem({ planets, moons: false, dwarfs: false, comets: false, belt: 0, trojans: 0 }).build('m', { gr, cScale, integrator }));
}

/** Longitude of perihelion of Mercury about the Sun (rad). */
function lonPeri(sim: Simulation): number {
  const m = sim.indexOfName('Mercury'), s = sim.indexOfName('Sun');
  return stateToElements(relVec(sim, m, s), relVel(sim, m, s), G_SI * (sim.m[m] + sim.m[s])).lonPeri;
}

/** Mean rate of change of the perihelion longitude over `span`, by least squares on unwrapped samples. */
function precessionRate(sim: Simulation, span: number, samples: number): number {
  const ts: number[] = [], ys: number[] = [];
  let prev = lonPeri(sim), acc = 0;
  for (let k = 0; k <= samples; k++) {
    if (k > 0) sim.advance(span / samples, { exact: true });
    const w = lonPeri(sim);
    let d = w - prev; if (d > Math.PI) d -= TWO_PI; else if (d < -Math.PI) d += TWO_PI;
    acc += d; prev = w;
    ts.push(sim.time); ys.push(acc);
  }
  const n = ts.length, mt = ts.reduce((p, c) => p + c, 0) / n, my = ys.reduce((p, c) => p + c, 0) / n;
  let sxy = 0, sxx = 0;
  for (let k = 0; k < n; k++) { sxy += (ts[k] - mt) * (ys[k] - my); sxx += (ts[k] - mt) ** 2; }
  return sxy / sxx;
}

const analytic = (cScale = 1): number => {
  const a = 0.38709927 * AU, e = 0.20563593;
  const mu = G_SI * M_SUN;
  const perOrbit = 6 * Math.PI * mu / ((C_LIGHT * cScale) ** 2 * a * (1 - e * e));
  return perOrbit / (TWO_PI * Math.sqrt(a ** 3 / mu));
};

describe('P11 relativistic perihelion precession of Mercury', () => {
  it('the analytic value is 42.98 arcsec per century', () => {
    expect(Math.abs(analytic() * CENTURY / ARCSEC - 42.98)).toBeLessThan(0.02);
  });

  it('IAS15 with the 1PN term reproduces it within 1 %', () => {
    const sim = mercury(true, 'ias15');
    const e0 = sim.diagnostics().energy;
    const rate = precessionRate(sim, 2 * CENTURY, 400) * CENTURY / ARCSEC;
    expect(Math.abs(rate / 42.98 - 1)).toBeLessThan(TOL_P11_RATE);
    // The 1PN energy (including the relativistic correction terms) is conserved.
    expect(Math.abs(energyError(sim, e0))).toBeLessThan(1e-11);
  });

  it('without relativity the two-body perihelion does not move', () => {
    const sim = mercury(false, 'ias15');
    const rate = precessionRate(sim, 2 * CENTURY, 400) * CENTURY / ARCSEC;
    expect(Math.abs(rate)).toBeLessThan(TOL_NEWTON_ZERO);
  });

  for (const integrator of ['wh', 'yoshida4'] as const) {
    it(`the symplectic potential form (${integrator}) gives the same rate within 1 %`, () => {
      const on = mercury(true, integrator), off = mercury(false, integrator);
      const span = integrator === 'wh' ? 2 * CENTURY : CENTURY;
      // Subtract the Newtonian run so the integrator's own (tiny, spurious) apsidal drift cancels.
      const rate = (precessionRate(on, span, 200) - precessionRate(off, span, 200)) * CENTURY / ARCSEC;
      expect(Math.abs(rate / 42.98 - 1)).toBeLessThan(TOL_P11_RATE);
    });
  }

  it('scales as 1/c²: with c reduced tenfold the rate is 100 times larger', () => {
    const sim = mercury(true, 'ias15', 0.1);
    const rate = precessionRate(sim, 0.2 * CENTURY, 200) * CENTURY / ARCSEC;
    expect(Math.abs(rate / 4298 - 1)).toBeLessThan(0.02);
  });

  it('with all eight planets the total is about 575 arcsec per century, 43 of them relativistic', () => {
    const all = ['Mercury', 'Venus', 'Earth', 'Mars', 'Jupiter', 'Saturn', 'Uranus', 'Neptune'];
    const on = mercury(true, 'ias15', 1, all), off = mercury(false, 'ias15', 1, all);
    // Planetary perturbations make the osculating perihelion wobble, so average over 4 centuries.
    const rOn = precessionRate(on, 4 * CENTURY, 1600) * CENTURY / ARCSEC;
    const rOff = precessionRate(off, 4 * CENTURY, 1600) * CENTURY / ARCSEC;
    expect(rOff).toBeGreaterThan(520); expect(rOff).toBeLessThan(545);   // literature: 531.6 (Newtonian, all planets)
    expect(Math.abs((rOn - rOff) / 42.98 - 1)).toBeLessThan(0.03);
  }, 300_000);
});
