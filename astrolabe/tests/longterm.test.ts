/**
 * P7 — long-term stability of the Wisdom–Holman integrator. These runs take a few minutes and are
 * excluded from `npm run test:fast`.
 *
 * What is and is not claimed: bounded energy error with no secular trend over the tested spans
 * (1 Myr outer planets, 100 kyr all eight planets). Nothing longer is verified automatically.
 */
import { describe, expect, it } from 'vitest';
import { Simulation } from '../src/physics/simulation';
import { buildSolarSystem } from '../src/data/solarSystem';
import { AU, G_SI, YEAR } from '../src/physics/constants';
import { orbitOf } from '../src/physics/analysis';

/*
 * The energy error of the mapping is bounded and scales as (planet/star mass ratio) × dt².
 * With the automatic step (1/25 of the shortest orbital period):
 *  - all eight planets: Mercury sets a 2.5-day step, Jupiter gets ~1700 steps per orbit → ~1e-8;
 *  - outer planets only: Jupiter itself sets a 160-day step (25 steps per orbit) → a few 1e-6.
 */
const TOL_P7_ALL_PLANETS = 1e-7;
const TOL_P7_OUTER_AUTO = 5e-6;
const TOL_P7_OUTER_FINE = 1e-7;      // with a 20-day step

function run(planets: string[], years: number, samples: number, whStep = 0) {
  const sim = new Simulation(buildSolarSystem({ planets, moons: false, dwarfs: false, comets: false, belt: 0, trojans: 0 }).build('lt', { integrator: 'wh', whStep }));
  const e0 = sim.diagnostics().energy;
  const errs: number[] = [];
  const ecc: Record<string, number[]> = {};
  for (let k = 0; k < samples; k++) {
    sim.advance(years * YEAR / samples);
    const d = sim.diagnostics();
    errs.push((d.energy - e0) / Math.abs(e0));
    for (const p of planets) (ecc[p] ??= []).push(orbitOf(sim, G_SI, sim.indexOfName(p))!.elements.e);
  }
  return { sim, errs, ecc };
}

/** Slope of a least-squares line through the samples, per sample index. */
function slope(y: number[]): number {
  const n = y.length, mx = (n - 1) / 2, my = y.reduce((p, c) => p + c, 0) / n;
  let sxy = 0, sxx = 0;
  for (let k = 0; k < n; k++) { sxy += (k - mx) * (y[k] - my); sxx += (k - mx) ** 2; }
  return sxy / sxx;
}

describe('P7 long-term integrations (Wisdom–Holman)', () => {
  it('outer solar system, 1 million years at the automatic step: |ΔE/E| < 5e-6 with no secular trend', () => {
    const { sim, errs, ecc } = run(['Jupiter', 'Saturn', 'Uranus', 'Neptune'], 1e6, 500);
    const max = Math.max(...errs.map(Math.abs));
    expect(sim.active).toBe('wh');
    expect(sim.whFallback).toBe(false);
    expect(max).toBeLessThan(TOL_P7_OUTER_AUTO);
    // Total drift implied by the fitted trend is smaller than the oscillation amplitude.
    expect(Math.abs(slope(errs)) * errs.length).toBeLessThan(max);
    // The planets are still there, on recognisable orbits; Jupiter's eccentricity cycles between ~0.025 and ~0.062.
    expect(sim.n).toBe(5);
    expect(Math.min(...ecc.Jupiter)).toBeGreaterThan(0.02);
    expect(Math.max(...ecc.Jupiter)).toBeLessThan(0.07);
    expect(Math.max(...ecc.Saturn)).toBeLessThan(0.1);
    const jup = orbitOf(sim, G_SI, sim.indexOfName('Jupiter'))!;
    expect(Math.abs(jup.elements.a / AU - 5.203)).toBeLessThan(0.01);
  }, 600_000);

  it('outer solar system, 1 million years with a 20-day step: |ΔE/E| < 1e-7 (error scales as dt²)', () => {
    const { sim, errs } = run(['Jupiter', 'Saturn', 'Uranus', 'Neptune'], 1e6, 500, 20 * 86400);
    const max = Math.max(...errs.map(Math.abs));
    expect(sim.whFallback).toBe(false);
    expect(max).toBeLessThan(TOL_P7_OUTER_FINE);
    expect(Math.abs(slope(errs)) * errs.length).toBeLessThan(max);
  }, 900_000);

  it('all eight planets, 100,000 years: |ΔE/E| < 1e-7, no secular trend, Earth\'s eccentricity stays below 0.07', () => {
    const { sim, errs, ecc } = run(['Mercury', 'Venus', 'Earth', 'Mars', 'Jupiter', 'Saturn', 'Uranus', 'Neptune'], 1e5, 400);
    const max = Math.max(...errs.map(Math.abs));
    expect(sim.whFallback).toBe(false);
    expect(max).toBeLessThan(TOL_P7_ALL_PLANETS);
    expect(Math.abs(slope(errs)) * errs.length).toBeLessThan(max);
    expect(sim.n).toBe(9);
    expect(Math.max(...ecc.Earth)).toBeLessThan(0.07);
    expect(Math.max(...ecc.Mercury)).toBeLessThan(0.3);
    expect(Math.min(...ecc.Mercury)).toBeGreaterThan(0.1);
    // Earth's eccentricity really does vary (secular Milankovitch-type cycle), it is not frozen.
    expect(Math.max(...ecc.Earth) - Math.min(...ecc.Earth)).toBeGreaterThan(0.01);
  }, 900_000);
});
