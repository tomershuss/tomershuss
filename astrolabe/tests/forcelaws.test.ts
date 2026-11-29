/**
 * Alternative force laws and the gravitational constant: energy conservation with the matching
 * potential, apsidal motion predicted by Bertrand's theorem, and Kepler scaling with G.
 */
import { describe, expect, it } from 'vitest';
import { AU, G_SI, M_EARTH, M_SUN, TWO_PI } from '../src/physics/constants';
import { energyError, keplerPeriod, measurePeriod, relVec, twoBody } from './helpers';
import type { Simulation } from '../src/physics/simulation';

/** Angle swept between successive closest approaches (should be 2π for a closed orbit). */
function apsidalPeriodAngle(sim: Simulation, tMax: number, dt: number): number {
  const d0 = Math.hypot(...relVec(sim, 1, 0));
  let prev2 = d0, prev1 = d0, angPrev = 0, total = 0, last = -1, firstAngle = NaN;
  let a0 = Math.atan2(relVec(sim, 1, 0)[1], relVec(sim, 1, 0)[0]);
  while (sim.time < tMax) {
    sim.advance(dt, { exact: true });
    const r = relVec(sim, 1, 0);
    const d = Math.hypot(r[0], r[1], r[2]);
    const ang = Math.atan2(r[1], r[0]);
    let da = ang - a0; if (da > Math.PI) da -= TWO_PI; else if (da < -Math.PI) da += TWO_PI;
    total += da; a0 = ang;
    if (prev1 < prev2 && prev1 <= d) { // prev1 was a local minimum
      if (last >= 0) return angPrev - firstAngle;
      firstAngle = angPrev; last = 1;
    }
    prev2 = prev1; prev1 = d; angPrev = total;
  }
  return NaN;
}

describe('Alternative gravity', () => {
  it('power law r^-n conserves energy with its own potential (n = 1, 1.5, 2.5, 2.8)', () => {
    // (n = 3 and steeper have no stable orbits: any perturbation spirals in or out.)
    for (const n of [1, 1.5, 2.5, 2.8]) {
      const sim = twoBody({ e: 0.05, config: { forceLaw: 'power', exponent: n, refLength: AU } });
      const e0 = sim.diagnostics().energy;
      sim.advance(5 * keplerPeriod(AU, M_SUN), { exact: true });
      expect(Math.abs(energyError(sim, e0)), `n = ${n}`).toBeLessThan(1e-11);
    }
  });

  it('Yukawa gravity conserves energy with its own potential', () => {
    const sim = twoBody({ e: 0.2, config: { forceLaw: 'yukawa', yukawaLength: 3 * AU } });
    const e0 = sim.diagnostics().energy;
    sim.advance(5 * keplerPeriod(AU, M_SUN), { exact: true });
    expect(Math.abs(energyError(sim, e0))).toBeLessThan(1e-11);
  });

  it("Bertrand's theorem: for F ∝ r^-n a near-circular orbit's apsides advance by 2π/√(3−n) per radial period", () => {
    for (const n of [1.8, 2, 2.2, 2.5]) {
      const sim = twoBody({ e: 0.01, meanAnomaly: 2.0, config: { forceLaw: 'power', exponent: n, refLength: AU } });
      const P = keplerPeriod(AU, M_SUN);
      const angle = apsidalPeriodAngle(sim, 6 * P, P / 4000);
      const expected = TWO_PI / Math.sqrt(3 - n);
      expect(Math.abs(angle / expected - 1), `n = ${n}: ${angle} vs ${expected}`).toBeLessThan(2e-3);
    }
  });

  it('with n = 2 the power-law path reproduces Newton exactly', () => {
    const a = twoBody({ e: 0.3 });
    const b = twoBody({ e: 0.3, config: { forceLaw: 'power', exponent: 2 } });
    a.advance(3e7, { exact: true }); b.advance(3e7, { exact: true });
    expect(Math.abs(a.x[3] - b.x[3]) / AU).toBeLessThan(1e-12);
  });

  it('the orbital period scales as 1/√G', () => {
    const period = (G: number): number => {
      const sim = twoBody({ e: 0, config: { G } });
      // Keep the same initial state as for G_SI by rebuilding with the scaled G: the builder uses G
      // for the orbital speed, so the orbit stays circular.
      return measurePeriod(sim, () => relVec(sim, 1, 0), 1, keplerPeriod(AU, M_SUN + M_EARTH, G) / 2000, 3 * keplerPeriod(AU, M_SUN + M_EARTH, G));
    };
    const p1 = period(G_SI), p4 = period(4 * G_SI);
    expect(Math.abs(p1 / p4 - 2)).toBeLessThan(1e-6);
  });

  it('doubling G under an existing circular orbit makes it eccentric with a(1−e) … periapsis = a/3 … analytic: new a = r/(2 − 1/2)', () => {
    const sim = twoBody({ e: 0 });
    sim.setConfig({ G: 2 * G_SI });
    // v² = G0 M / r; with G doubled, vis-viva gives 1/a = 2/r − v²/(2 G0 M) = 2/r − 1/(2r) ⇒ a = 2r/3.
    let rmin = Infinity, rmax = 0;
    const P = keplerPeriod(2 * AU / 3, M_SUN + M_EARTH, 2 * G_SI);
    for (let k = 0; k < 2000; k++) { sim.advance(P / 1000, { exact: true }); const r = Math.hypot(...relVec(sim, 1, 0)); rmin = Math.min(rmin, r); rmax = Math.max(rmax, r); }
    expect(Math.abs(rmax / AU - 1)).toBeLessThan(1e-5);
    expect(Math.abs(rmin / AU - 1 / 3)).toBeLessThan(1e-4);
  });

  it('Plummer softening weakens the force as G m / (r² + ε²)^{3/2}', () => {
    const sim = twoBody({ e: 0, config: { softening: AU } });
    const a = sim.currentAccelerations();
    const expected = G_SI * M_SUN * AU / Math.pow(2 * AU * AU, 1.5);
    expect(Math.abs(Math.hypot(a[3], a[4], a[5]) / expected - 1)).toBeLessThan(1e-12);
  });
});
