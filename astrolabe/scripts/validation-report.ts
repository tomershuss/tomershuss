/**
 * Prints the headline measured values quoted in docs/VALIDATION.md.
 *   npx tsx scripts/validation-report.ts
 */
import { Simulation } from '../src/physics/simulation';
import { buildSolarSystem } from '../src/data/solarSystem';
import { UniverseBuilder } from '../src/physics/builders';
import { ARCSEC, AU, DAY, G_SI, M_EARTH, M_SUN, R_EARTH, R_SUN, TWO_PI, YEAR } from '../src/physics/constants';
import { stateToElements } from '../src/physics/kepler';
import { energyError, keplerPeriod, measurePeriod, norm, relVec, relVel, twoBody } from '../tests/helpers';

const row = (name: string, measured: string, reference: string, note = '') => console.log(`| ${name} | ${measured} | ${reference} | ${note} |`);
console.log('| Quantity | Measured | Reference | Note |\n|---|---|---|---|');

{ // Two-body
  const sim = twoBody({ e: 0 }); const e0 = sim.diagnostics().energy;
  const P = keplerPeriod(AU, M_SUN + M_EARTH); const r0 = relVec(sim, 1, 0);
  sim.advance(1000 * P, { exact: true }); const r1 = relVec(sim, 1, 0);
  row('Two-body, 1000 orbits (IAS15): energy error', Math.abs(energyError(sim, e0)).toExponential(1), '0', 'relative');
  row('Two-body, 1000 orbits (IAS15): position error', (Math.hypot(r1[0] - r0[0], r1[1] - r0[1]) / AU).toExponential(1) + ' AU', '0', '');
}
{ // Solar system
  const full = () => new Simulation(buildSolarSystem({ belt: 0, trojans: 0 }).build('s', { integrator: 'ias15' }));
  const sim = full();
  const e = sim.indexOfName('Earth'), m = sim.indexOfName('Moon'), s = sim.indexOfName('Sun');
  const emb = (): [number, number, number] => { const me = sim.m[e], mm = sim.m[m], M = me + mm; return [0, 1, 2].map((d) => (me * sim.x[e * 3 + d] + mm * sim.x[m * 3 + d]) / M - sim.x[s * 3 + d]) as [number, number, number]; };
  const T = measurePeriod(sim, emb, 5, 0.5 * DAY, 6 * YEAR) / DAY;
  row("Earth's sidereal year (mean of 5)", T.toFixed(4) + ' d', '365.2564 d', `${((T / 365.25636 - 1) * 100).toFixed(4)} %`);
  const sim2 = full();
  const e2 = sim2.indexOfName('Earth'), m2 = sim2.indexOfName('Moon');
  const Tm = measurePeriod(sim2, () => relVec(sim2, m2, e2), 24, 0.05 * DAY, 2 * YEAR) / DAY;
  row('Sidereal month (mean of 24)', Tm.toFixed(4) + ' d', '27.3217 d', `${((Tm / 27.321661 - 1) * 100).toFixed(3)} %`);
  const sim3 = full(); const d0 = sim3.diagnostics();
  const t0 = performance.now(); sim3.advance(100 * YEAR); const wall = (performance.now() - t0) / 1000;
  const d1 = sim3.diagnostics();
  row('Solar system (33 bodies), 100 yr, IAS15: energy error', Math.abs((d1.energy - d0.energy) / d0.energy).toExponential(1), '0', `${(100 / wall).toFixed(2)} simulated yr per second in Node`);
  row('Same run: angular momentum error', (norm([0, 1, 2].map((k) => d1.angularMomentum[k] - d0.angularMomentum[k])) / norm(d0.angularMomentum)).toExponential(1), '0', '');
  row('Same run: centre-of-mass drift', norm([0, 1, 2].map((k) => d1.centerOfMass[k] - d0.centerOfMass[k])).toExponential(1) + ' m', '0', '');
  for (const integ of ['leapfrog', 'yoshida4'] as const) {
    const s4 = new Simulation(buildSolarSystem({ belt: 0, trojans: 0 }).build('s', { integrator: integ })); const e0 = s4.diagnostics().energy; let w = 0;
    const tt = performance.now();
    for (let k = 0; k < 20; k++) { s4.advance(YEAR); w = Math.max(w, Math.abs(energyError(s4, e0))); }
    row(`Solar system, 20 yr, ${integ}: max energy error`, w.toExponential(1), '0', `${(20 / ((performance.now() - tt) / 1000)).toFixed(2)} yr/s`);
  }
}
{ // WH
  const sim = new Simulation(buildSolarSystem({ moons: false, dwarfs: false, comets: false, belt: 0, trojans: 0 }).build('lt', { integrator: 'wh' }));
  const e0 = sim.diagnostics().energy; let w = 0; const t0 = performance.now();
  for (let k = 0; k < 50; k++) { sim.advance(200 * YEAR); w = Math.max(w, Math.abs(energyError(sim, e0))); }
  row('Eight planets, 10,000 yr, Wisdom–Holman: max energy error', w.toExponential(1), '0', `${(10000 / ((performance.now() - t0) / 1000)).toFixed(0)} yr/s in Node`);
}
{ // GR
  const lon = (sim: Simulation) => { const mI = sim.indexOfName('Mercury'), sI = sim.indexOfName('Sun'); return stateToElements(relVec(sim, mI, sI), relVel(sim, mI, sI), G_SI * (sim.m[mI] + sim.m[sI])).lonPeri; };
  const rate = (gr: boolean) => {
    const sim = new Simulation(buildSolarSystem({ planets: ['Mercury'], moons: false, dwarfs: false, comets: false, belt: 0, trojans: 0 }).build('m', { gr, integrator: 'ias15' }));
    const ts: number[] = [], ys: number[] = []; let prev = lon(sim), acc = 0;
    for (let k = 0; k <= 400; k++) { if (k) sim.advance(200 * YEAR / 400, { exact: true }); const w = lon(sim); let d = w - prev; if (d > Math.PI) d -= TWO_PI; else if (d < -Math.PI) d += TWO_PI; acc += d; prev = w; ts.push(sim.time); ys.push(acc); }
    const n = ts.length, mt = ts.reduce((p, c) => p + c, 0) / n, my = ys.reduce((p, c) => p + c, 0) / n; let sxy = 0, sxx = 0;
    for (let k = 0; k < n; k++) { sxy += (ts[k] - mt) * (ys[k] - my); sxx += (ts[k] - mt) ** 2; }
    return sxy / sxx * 100 * YEAR / ARCSEC;
  };
  row("Mercury's perihelion advance, 1PN on", rate(true).toFixed(3) + '″/century', '42.98″/century', 'two-body, 200 yr fit');
  row("Mercury's perihelion advance, Newtonian", rate(false).toExponential(1) + '″/century', '0', 'two-body');
}
{ // Free fall
  const b = new UniverseBuilder();
  b.add({ name: 'Sun', kind: 'star', mass: M_SUN, radius: R_SUN, color: '#fff' });
  b.add({ name: 'Earth', kind: 'planet', mass: M_EARTH, radius: R_EARTH, color: '#fff', pos: [AU, 0, 0], vel: [0, 0, 0] });
  const sim = new Simulation(b.build('fall', { integrator: 'ias15', roche: false }));
  let tHit = NaN; while (sim.time < 70 * DAY) { sim.advance(60, { exact: true }); if (sim.n === 1) { tHit = sim.time; break; } }
  const x = (R_SUN + R_EARTH) / AU;
  const tC = Math.sqrt(AU ** 3 / (2 * G_SI * (M_SUN + M_EARTH))) * (Math.acos(Math.sqrt(x)) + Math.sqrt(x * (1 - x)));
  row('Free fall from 1 AU to the solar surface', (tHit / DAY).toFixed(4) + ' d', (tC / DAY).toFixed(4) + ' d', 'analytic; to the centre: 64.57 d');
}
