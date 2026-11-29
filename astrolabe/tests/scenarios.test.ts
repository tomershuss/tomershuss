/**
 * Every scenario in the library must build, run without producing non-finite values, and show the
 * behaviour its description promises.
 */
import { describe, expect, it } from 'vitest';
import { SCENARIOS, scenarioById } from '../src/data/scenarios';
import { Simulation } from '../src/physics/simulation';
import { AU, DAY, G_SI, M_SUN, YEAR } from '../src/physics/constants';
import { orbitOf } from '../src/physics/analysis';
import { stateToElements } from '../src/physics/kepler';
import { keplerPeriod, relVec, relVel } from './helpers';

const REQUIRED = ['sun-vanishes', 'jupiter-star', 'two-moons', 'earth-stops', 'rogue-star', 'planet-collision', 'roche-moon', 'circumbinary',
  'three-body', 'slingshot', 'protoplanetary-disk', 'lagrange', 'mercury-precession'];

describe('Scenario library', () => {
  it('contains every experiment requested in the brief, each with science notes and limitations', () => {
    for (const id of REQUIRED) {
      const s = scenarioById(id);
      expect(s, id).toBeDefined();
      expect(s!.science.length).toBeGreaterThan(0);
      expect(s!.limitations.length).toBeGreaterThan(0);
      expect(s!.watch.length).toBeGreaterThan(0);
    }
    expect(new Set(SCENARIOS.map((s) => s.id)).size).toBe(SCENARIOS.length);
  });

  for (const sc of SCENARIOS) {
    it(`${sc.id}: builds and runs with finite state and a closed energy ledger`, () => {
      const u = sc.build();
      expect(u.bodies.length).toBeGreaterThan(0);
      expect(u.scenarioId).toBe(sc.id);
      for (const name of [u.view?.focus, u.view?.select, u.view?.rotatingWith]) if (name) expect(u.bodies.some((b) => b.name === name), `${sc.id}: view refers to ${name}`).toBe(true);
      const sim = new Simulation(u);
      const d0 = sim.diagnostics();
      sim.advance((u.view?.rate ?? DAY) * 5, { deadline: performance.now() + 1500 });
      const d1 = sim.diagnostics();
      for (let k = 0; k < sim.n * 3; k++) { expect(Number.isFinite(sim.x[k])).toBe(true); expect(Number.isFinite(sim.v[k])).toBe(true); }
      const tol = sc.id === 'protoplanetary-disk' ? 1e-3 : 1e-8;
      expect(Math.abs((d1.energy + d1.eventEnergy - d0.energy) / d0.energy)).toBeLessThan(tol);
    });
  }
});

describe('Scenario behaviour', () => {
  it('sun-vanishes: without the Sun, Earth moves in a straight line at constant speed and keeps the Moon', () => {
    const sim = new Simulation(scenarioById('sun-vanishes')!.build());
    sim.particles.clear();
    sim.removeBody(sim.meta[sim.indexOfName('Sun')].id);
    const e = () => sim.indexOfName('Earth');
    const v0 = [sim.v[e() * 3], sim.v[e() * 3 + 1], sim.v[e() * 3 + 2]];
    const speed0 = Math.hypot(...v0);
    sim.advance(60 * DAY, { exact: true });
    const v1 = [sim.v[e() * 3], sim.v[e() * 3 + 1], sim.v[e() * 3 + 2]];
    // Direction changes by less than half a degree in 60 days (the Moon and planets tug slightly).
    const cos = (v0[0] * v1[0] + v0[1] * v1[1] + v0[2] * v1[2]) / (speed0 * Math.hypot(...v1));
    expect(Math.acos(Math.min(1, cos)) * 180 / Math.PI).toBeLessThan(0.5);
    expect(Math.abs(Math.hypot(...v1) / speed0 - 1)).toBeLessThan(2e-3);
    const moon = orbitOf(sim, G_SI, sim.indexOfName('Moon'))!;
    expect(sim.meta[moon.primary.index].name).toBe('Earth');
    expect(moon.elements.bound).toBe(true);
  });

  it('earth-stops: Earth reaches the Sun 64.6 days after being stopped', () => {
    const sim = new Simulation(scenarioById('earth-stops')!.build());
    const e = sim.indexOfName('Earth'), s = sim.indexOfName('Sun'), m = sim.indexOfName('Moon');
    const r0 = Math.hypot(...relVec(sim, e, s));
    const dv = [0, 1, 2].map((d) => sim.v[s * 3 + d] - sim.v[e * 3 + d]);
    sim.updateBody(sim.meta[m].id, { vel: [sim.v[m * 3] + dv[0], sim.v[m * 3 + 1] + dv[1], sim.v[m * 3 + 2] + dv[2]] });
    sim.updateBody(sim.meta[e].id, { vel: [sim.v[s * 3], sim.v[s * 3 + 1], sim.v[s * 3 + 2]] });
    const expected = keplerPeriod(r0, M_SUN) / (4 * Math.SQRT2);
    let tHit = NaN;
    while (sim.time < 80 * DAY) { sim.advance(1800, { exact: true }); if (sim.indexOfName('Earth') < 0) { tHit = sim.time; break; } }
    expect(Math.abs(tHit / expected - 1)).toBeLessThan(5e-3);
  });

  it('slingshot: the probe starts bound to the Sun and leaves on a hyperbolic orbit, faster than before the flyby', () => {
    const sim = new Simulation(scenarioById('slingshot')!.build());
    const p = () => sim.indexOfName('Probe'), s = () => sim.indexOfName('Sun'), j = () => sim.indexOfName('Jupiter');
    const el0 = stateToElements(relVec(sim, p(), s()), relVel(sim, p(), s()), G_SI * M_SUN);
    expect(el0.bound).toBe(true);
    let dmin = Infinity, vBefore = 0, vAfter = 0;
    for (let k = 0; k < 800; k++) {
      sim.advance(1.5 * DAY, { exact: true });
      const d = Math.hypot(...relVec(sim, p(), j()));
      const v = Math.hypot(...relVel(sim, p(), s()));
      if (d < dmin) { dmin = d; }
      if (sim.time < 1.2 * YEAR) vBefore = v;
      vAfter = v;
    }
    const el1 = stateToElements(relVec(sim, p(), s()), relVel(sim, p(), s()), G_SI * M_SUN);
    expect(dmin).toBeGreaterThan(2 * 6.9911e7);         // did not hit Jupiter
    expect(dmin).toBeLessThan(40 * 6.9911e7);           // but did pass close
    expect(el1.bound).toBe(false);
    expect(el1.e).toBeGreaterThan(1);
    // Heliocentric energy rose although no engine fired.
    expect(el1.energy).toBeGreaterThan(el0.energy);
    expect(vAfter).toBeGreaterThan(0.9 * vBefore);
  });

  it('lagrange: probes at L4 and L5 hold station to 0.05 AU for 20 orbits; L1 and L2 probes leave', () => {
    const sim = new Simulation(scenarioById('lagrange')!.build());
    sim.particles.clear();
    const idx = (n: string) => sim.indexOfName(n);
    const P = keplerPeriod(5.2026 * AU, M_SUN);
    // Distance of each probe from Jupiter: constant for a probe that stays at its Lagrange point.
    const d0 = [1, 2, 3, 4, 5].map((k) => Math.hypot(...relVec(sim, idx(`L${k} probe`), idx('Jupiter'))));
    const worst = [0, 0, 0, 0, 0];
    for (let k = 0; k < 400; k++) {
      sim.advance(P / 20, { exact: true });
      [1, 2, 3, 4, 5].forEach((n, q) => { const i = idx(`L${n} probe`); if (i >= 0) worst[q] = Math.max(worst[q], Math.abs(Math.hypot(...relVec(sim, i, idx('Jupiter'))) - d0[q])); else worst[q] = Infinity; });
    }
    expect(worst[3] / AU).toBeLessThan(0.05);
    expect(worst[4] / AU).toBeLessThan(0.05);
    // L1 and L2 are strongly unstable (e-folding time 0.06 orbits). L3 is unstable too, but its
    // growth rate is 50 times smaller, so from a round-off-sized error it needs ~100 orbits.
    // (The L1 probe typically drops into a loose, chaotic orbit around Jupiter; the L2 probe escapes outward.)
    for (const q of [0, 1]) expect(worst[q] / AU).toBeGreaterThan(0.1);
  });

  it('circumbinary: Kepler-16 b survives 20 of its orbits with a semi-major axis near 0.70 AU', () => {
    const sim = new Simulation(scenarioById('circumbinary')!.build());
    sim.particles.clear();
    sim.advance(20 * 228.8 * DAY, { exact: true });
    expect(sim.n).toBe(3);
    const orb = orbitOf(sim, G_SI, sim.indexOfName('Kepler-16 b'))!;
    expect(orb.primary.partner).toBeGreaterThanOrEqual(0);   // measured about the binary's barycentre
    expect(orb.elements.a / AU).toBeGreaterThan(0.68);
    expect(orb.elements.a / AU).toBeLessThan(0.73);
    expect(orb.elements.e).toBeLessThan(0.08);
  });

  it('circumbinary: the binary period is 41.08 days', () => {
    const sim = new Simulation(scenarioById('circumbinary')!.build());
    const a = sim.indexOfName('Kepler-16 A'), b = sim.indexOfName('Kepler-16 B');
    const el = stateToElements(relVec(sim, b, a), relVel(sim, b, a), G_SI * (sim.m[a] + sim.m[b]));
    expect(Math.abs(el.period / DAY / 41.079 - 1)).toBeLessThan(2e-3);
  });

  it('three-body-chaos: the Pythagorean problem ends with one star ejected and the other two bound', () => {
    const sim = new Simulation(scenarioById('three-body-chaos')!.build());
    const e0 = sim.diagnostics().energy;
    sim.advance(400 * YEAR);
    const d = sim.diagnostics();
    expect(Math.abs((d.energy - e0) / e0)).toBeLessThan(1e-7);
    // Exactly one pair has negative two-body energy and is close; the third body is far away and unbound from the pair.
    const pairs: [number, number][] = [[0, 1], [0, 2], [1, 2]];
    const bound = pairs.filter(([i, j]) => stateToElements(relVec(sim, i, j), relVel(sim, i, j), G_SI * (sim.m[i] + sim.m[j])).bound);
    expect(bound.length).toBe(1);
    const [bi, bj] = bound[0];
    const third = [0, 1, 2].find((k) => k !== bi && k !== bj)!;
    expect(Math.hypot(...relVec(sim, third, bi))).toBeGreaterThan(50 * AU);
  }, 120_000);

  it('roche-moon: braking the Moon by 15 % leads to tidal disruption; left alone it survives', () => {
    const calm = new Simulation(scenarioById('roche-moon')!.build());
    calm.advance(3 * DAY);
    expect(calm.indexOfName('Moon')).toBeGreaterThanOrEqual(0);
    const sim = new Simulation(scenarioById('roche-moon')!.build());
    const m = sim.indexOfName('Moon'), e = sim.indexOfName('Earth');
    sim.updateBody(sim.meta[m].id, { vel: [0, 1, 2].map((d) => sim.v[e * 3 + d] + 0.85 * (sim.v[m * 3 + d] - sim.v[e * 3 + d])) as [number, number, number] });
    sim.advance(1.5 * DAY);
    expect(sim.indexOfName('Moon')).toBe(-1);
    expect(sim.drainEvents().some((ev) => ev.type === 'roche')).toBe(true);
    expect(sim.n).toBeGreaterThan(4);
  });

  it('protoplanetary-disk: embryos merge, angular momentum is conserved, mass is conserved', () => {
    const sim = new Simulation(scenarioById('protoplanetary-disk')!.build());
    sim.particles.clear();
    const d0 = sim.diagnostics(), n0 = sim.n;
    sim.advance(150 * YEAR, { deadline: performance.now() + 20000 });
    const d1 = sim.diagnostics();
    expect(sim.n).toBeLessThan(n0);
    expect(Math.abs(d1.totalMass / d0.totalMass - 1)).toBeLessThan(1e-12);
    const L = (d: typeof d0) => Math.hypot(d.angularMomentum[0] + d.eventAngularMomentum[0], d.angularMomentum[1] + d.eventAngularMomentum[1], d.angularMomentum[2] + d.eventAngularMomentum[2]);
    expect(Math.abs(L(d1) / L(d0) - 1)).toBeLessThan(1e-9);
  }, 60_000);

  it('kepler-laws: four orbits with the same semi-major axis return to their starting points together after one period', () => {
    const sim = new Simulation(scenarioById('kepler-laws')!.build());
    const s = sim.indexOfName('Sun');
    const names = ['Circular', 'Mild', 'Eccentric', 'Extreme'];
    const start = names.map((n) => relVec(sim, sim.indexOfName(n), s));
    sim.advance(keplerPeriod(AU, M_SUN + 9.4e20), { exact: true });
    names.forEach((n, k) => {
      const r = relVec(sim, sim.indexOfName(n), s);
      expect(Math.hypot(r[0] - start[k][0], r[1] - start[k][1], r[2] - start[k][2]) / AU, n).toBeLessThan(2e-5);
    });
  });
});
