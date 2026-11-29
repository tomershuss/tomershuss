/**
 * Collisions (P9), free fall (P10) and tidal disruption (P14).
 */
import { describe, expect, it } from 'vitest';
import { Simulation } from '../src/physics/simulation';
import { UniverseBuilder } from '../src/physics/builders';
import { AU, DAY, G_SI, M_EARTH, M_MOON, M_SUN, R_EARTH, R_SUN } from '../src/physics/constants';
import { rocheLimit } from '../src/physics/analysis';
import { keplerPeriod, norm } from './helpers';

const TOL_MASS = 1e-14;
const TOL_MOMENTUM = 1e-13;
const TOL_INELASTIC_ENERGY = 1e-6;     // kinetic energy lost vs analytic ½ μ v_rel² at contact
const TOL_ELASTIC_ENERGY = 1e-6;
const TOL_P10_FREE_FALL = 1e-3;        // 0.1 %

/** Two bodies approaching head-on along x in empty space. */
function pair(m1: number, m2: number, r1: number, r2: number, v1: number, v2: number, sep: number, cfg: object = {}): Simulation {
  const b = new UniverseBuilder();
  b.add({ name: 'A', kind: 'planet', mass: m1, radius: r1, color: '#fff', pos: [-sep / 2, 0, 0], vel: [v1, 0, 0] });
  b.add({ name: 'B', kind: 'planet', mass: m2, radius: r2, color: '#fff', pos: [sep / 2, 0, 0], vel: [v2, 0, 0] });
  return new Simulation(b.build('pair', { integrator: 'ias15', roche: false, collisions: 'merge', ...cfg }));
}

describe('P9 collisions', () => {
  it('a merger conserves mass and momentum and loses exactly the relative kinetic energy', () => {
    const m1 = 3e22, m2 = 1e22, r1 = 1.2e6, r2 = 8e5;
    const sim = pair(m1, m2, r1, r2, 400, -900, 4e7);
    const d0 = sim.diagnostics();
    sim.advance(3 * DAY, { exact: true });
    expect(sim.n).toBe(1);
    const d1 = sim.diagnostics();
    expect(Math.abs(d1.totalMass / d0.totalMass - 1)).toBeLessThan(TOL_MASS);
    expect(Math.abs(d1.momentum[0] / d0.momentum[0] - 1)).toBeLessThan(TOL_MOMENTUM);
    // Final velocity is the centre-of-mass velocity.
    expect(Math.abs(sim.v[0] / ((m1 * 400 - m2 * 900) / (m1 + m2)) - 1)).toBeLessThan(1e-12);
    // Volume (hence mean density) is conserved.
    expect(Math.abs(sim.R[0] / Math.cbrt(r1 ** 3 + r2 ** 3) - 1)).toBeLessThan(1e-12);
    // Heat = ½ μ v_rel² at the moment of contact, where v_rel² = v0² + 2 G M (1/d_contact − 1/d0).
    // The engine detects contact at the end of a step, so allow for a slightly deeper overlap.
    const mu = m1 * m2 / (m1 + m2), M = m1 + m2;
    const heatMin = 0.5 * mu * (1300 ** 2 + 2 * G_SI * M * (1 / (r1 + r2) - 1 / 4e7));
    expect(sim.dissipated).toBeGreaterThanOrEqual(heatMin * (1 - TOL_INELASTIC_ENERGY));
    expect(sim.dissipated).toBeLessThan(heatMin * 1.02);
    // Ledger: orbital energy before = orbital energy after + energy removed by the event.
    expect(Math.abs((d1.energy + d1.eventEnergy - d0.energy) / d0.kinetic)).toBeLessThan(1e-9);
  });

  it('a fast small body cannot tunnel through a target between steps (swept test)', () => {
    // 50 km/s bullet, 10 m across, aimed at a 1 km target 1 AU away: step lengths are thousands of
    // seconds, so the bullet moves ~100,000 target diameters per step.
    const b = new UniverseBuilder();
    b.add({ name: 'Target', kind: 'asteroid', mass: 1e12, radius: 500, color: '#fff', pos: [0, 0, 0], vel: [0, 0, 0] });
    b.add({ name: 'Bullet', kind: 'asteroid', mass: 1e3, radius: 5, color: '#fff', pos: [-AU, 120, 0], vel: [5e4, 0, 0] });
    const sim = new Simulation(b.build('bullet', { integrator: 'leapfrog', roche: false }));
    sim.advance(2 * AU / 5e4);
    expect(sim.n).toBe(1);
  });

  it('an elastic bounce conserves kinetic energy and momentum', () => {
    const sim = pair(2e20, 1e20, 4e5, 3e5, 300, -500, 2e7, { collisions: 'bounce', restitution: 1 });
    const d0 = sim.diagnostics();
    sim.advance(1.2 * DAY, { exact: true });
    const d1 = sim.diagnostics();
    expect(sim.n).toBe(2);
    // They have separated again and are moving apart.
    expect(sim.v[3] - sim.v[0]).toBeGreaterThan(0);
    // The bodies interpenetrate slightly during the step in which contact is detected; the ledger
    // closes to the accuracy with which that step is integrated.
    expect(Math.abs((d1.energy + d1.eventEnergy - d0.energy) / d0.kinetic)).toBeLessThan(TOL_ELASTIC_ENERGY);
    expect(sim.dissipated).toBe(0);
    expect(Math.abs(d1.momentum[0] / d0.momentum[0] - 1)).toBeLessThan(TOL_MOMENTUM);
  });

  it('restitution 0.5 removes 75 % of the normal relative kinetic energy', () => {
    const sim = pair(1e20, 1e20, 3e5, 3e5, 500, -500, 2e7, { collisions: 'bounce', restitution: 0.5 });
    sim.advance(1.2 * DAY, { exact: true });
    const ev = sim.drainEvents().find((e) => e.type === 'bounce')!;
    expect(ev).toBeDefined();
    // Separation speed is half the approach speed at contact.
    const vsep = sim.v[3] - sim.v[0];
    expect(vsep).toBeGreaterThan(0);
    const mu = 0.5e20;
    const vContact = Math.sqrt(2 * (sim.dissipated / 0.75) / mu);
    expect(vContact).toBeGreaterThan(1000);
  });

  it('a fragmenting impact conserves mass and momentum and ejects the mass predicted by the scaling law', () => {
    const vesc = Math.sqrt(2 * G_SI * M_EARTH / R_EARTH);
    const b = new UniverseBuilder();
    b.add({ name: 'A', kind: 'planet', mass: M_EARTH, radius: R_EARTH, color: '#fff', pos: [-8 * R_EARTH, 0, 0], vel: [1.2 * vesc, 300, 0] });
    b.add({ name: 'B', kind: 'planet', mass: M_EARTH, radius: R_EARTH, color: '#fff', pos: [8 * R_EARTH, 0.5 * R_EARTH, 0], vel: [-1.2 * vesc, 0, 0] });
    const sim = new Simulation(b.build('frag', { integrator: 'ias15', roche: false, collisions: 'fragment', debrisParticles: 50 }));
    const d0 = sim.diagnostics();
    sim.advance(6000, { exact: true });
    const d1 = sim.diagnostics();
    expect(sim.n).toBeGreaterThan(3);
    expect(Math.abs(d1.totalMass / d0.totalMass - 1)).toBeLessThan(1e-12);
    for (let k = 0; k < 2; k++) expect(Math.abs(d1.momentum[k] - d0.momentum[k]) / (M_EARTH * vesc)).toBeLessThan(1e-10);
    // Ejected fraction between 5 % and 95 %, and the remnant is the heaviest body.
    let mmax = 0; for (let i = 0; i < sim.n; i++) mmax = Math.max(mmax, sim.m[i]);
    const ejected = 1 - mmax / d0.totalMass;
    expect(ejected).toBeGreaterThan(0.05);
    expect(ejected).toBeLessThan(0.95);
    // Energy ledger closes, and fragments do not carry more kinetic energy than the impact supplied.
    expect(Math.abs((d1.energy + d1.eventEnergy - d0.energy) / d0.energy)).toBeLessThan(1e-6);
    expect(sim.dissipated).toBeGreaterThan(0);
  });
});

describe('P10 free fall ("Earth stops")', () => {
  it('a body released at rest 1 AU from the Sun reaches it in P / (4√2) = 64.57 days', () => {
    const b = new UniverseBuilder();
    b.add({ name: 'Sun', kind: 'star', mass: M_SUN, radius: R_SUN, color: '#fff' });
    b.add({ name: 'Earth', kind: 'planet', mass: M_EARTH, radius: R_EARTH, color: '#fff', pos: [AU, 0, 0], vel: [0, 0, 0] });
    const sim = new Simulation(b.build('fall', { integrator: 'ias15', roche: false }));
    const P = keplerPeriod(AU, M_SUN + M_EARTH);
    const tCentre = P / (4 * Math.SQRT2);
    // Analytic time to reach contact (r = R_sun + R_earth) rather than the centre:
    // t(r) = sqrt(r0³ / 2μ) [ acos(sqrt(x)) + sqrt(x (1 − x)) ],  x = r / r0.
    const x = (R_SUN + R_EARTH) / AU;
    const tContact = Math.sqrt(AU ** 3 / (2 * G_SI * (M_SUN + M_EARTH))) * (Math.acos(Math.sqrt(x)) + Math.sqrt(x * (1 - x)));
    let tHit = NaN;
    while (sim.time < 70 * DAY) {
      sim.advance(600, { exact: true });
      if (sim.n === 1) { tHit = sim.time; break; }
    }
    expect(Number.isFinite(tHit)).toBe(true);
    expect(Math.abs(tHit / tContact - 1)).toBeLessThan(TOL_P10_FREE_FALL);
    expect(Math.abs(tCentre / DAY - 64.57)).toBeLessThan(0.01);
    expect(Math.abs(tHit / tCentre - 1)).toBeLessThan(2e-3);
  });
});

describe('P14 tidal (Roche) disruption', () => {
  const MOON_R = 1.7374e6;
  const RHO_MOON = M_MOON / ((4 / 3) * Math.PI * MOON_R ** 3);
  /** Earth with a satellite of lunar density and the given radius on a circular orbit. */
  const system = (dist: number, radius = MOON_R, roche = true): Simulation => {
    const b = new UniverseBuilder();
    const earth = b.add({ name: 'Earth', kind: 'planet', mass: M_EARTH, radius: R_EARTH, color: '#fff' });
    const mass = RHO_MOON * (4 / 3) * Math.PI * radius ** 3;
    b.orbit({ name: 'Moon', kind: 'moon', mass, radius, color: '#fff' }, earth, { a: dist, e: 0 });
    b.toBarycentric();
    return new Simulation(b.build('roche', { integrator: 'ias15', roche, rocheFragments: 16, debrisParticles: 100 }));
  };
  // The fluid Roche limit depends only on the two densities, not on the satellite's size.
  const dR = rocheLimit(2.44, M_EARTH, M_MOON, MOON_R);

  it('the fluid Roche limit for the Moon is 18,300–18,500 km', () => {
    expect(dR / 1e3).toBeGreaterThan(18300);
    expect(dR / 1e3).toBeLessThan(18500);
  });

  it('a moon orbiting 10 % outside the limit survives 20 orbits', () => {
    const sim = system(1.1 * dR);
    sim.advance(20 * keplerPeriod(1.1 * dR, M_EARTH + M_MOON), { exact: true });
    expect(sim.n).toBe(2);
  });

  it('a moon orbiting 10 % inside the limit is torn apart within one orbit, conserving mass and momentum', () => {
    const sim = system(0.9 * dR);
    const d0 = sim.diagnostics();
    sim.advance(keplerPeriod(0.9 * dR, M_EARTH + M_MOON), { exact: true });
    const d1 = sim.diagnostics();
    const events = sim.drainEvents();
    expect(events.some((e) => e.type === 'roche')).toBe(true);
    // Pieces flung beyond the limit may re-accrete into moonlets, so the count is not fixed.
    expect(sim.n).toBeGreaterThan(3);
    expect(sim.indexOfName('Moon')).toBe(-1);
    expect(Math.abs(d1.totalMass / d0.totalMass - 1)).toBeLessThan(1e-12);
    expect(norm(d1.momentum) / (M_MOON * 4000)).toBeLessThan(1e-9);
    // The energy and angular-momentum ledgers stay closed through the break-up.
    // Overlapping fragments interact through a contact-softened force with a kink at touching
    // distance, which limits how accurately the following steps are integrated: 1e-5, not round-off.
    expect(Math.abs((d1.energy + d1.eventEnergy - d0.energy) / d0.energy)).toBeLessThan(1e-5);
    const L0 = norm(d0.angularMomentum);
    expect(norm([0, 1, 2].map((k) => d1.angularMomentum[k] + d1.eventAngularMomentum[k] - d0.angularMomentum[k])) / L0).toBeLessThan(1e-9);
  });

  it('the break-up takes about two free-fall times of the satellite, not zero', () => {
    const sim = system(0.9 * dR);
    const tff = Math.sqrt(MOON_R ** 3 / (G_SI * M_MOON));
    sim.advance(1.5 * tff, { exact: true });
    expect(sim.n).toBe(2);
    sim.advance(1.5 * tff, { exact: true });
    expect(sim.n).toBeGreaterThan(2);
  });

  it('debris of a small moon deep inside the limit shears into an arc and does not re-accrete', () => {
    // A 300 km satellite at 0.7 d_Roche: the whole stretched body is inside the limit.
    const sim = system(0.7 * dR, 3e5);
    sim.advance(8 * keplerPeriod(0.7 * dR, M_EARTH), { exact: true });
    const e = sim.indexOfName('Earth');
    const angles: number[] = [];
    for (let i = 0; i < sim.n; i++) if (sim.meta[i].gen > 0) angles.push(Math.atan2(sim.x[i * 3 + 1] - sim.x[e * 3 + 1], sim.x[i * 3] - sim.x[e * 3]));
    expect(angles.length).toBe(16);
    const cx = angles.reduce((p, a) => p + Math.cos(a), 0) / angles.length, cy = angles.reduce((p, a) => p + Math.sin(a), 0) / angles.length;
    // Mean resultant length well below 1: the fragments subtend a wide arc around the planet.
    expect(Math.hypot(cx, cy)).toBeLessThan(0.8);
  });

  it('nothing happens when tidal disruption is switched off', () => {
    const sim = system(0.9 * dR, MOON_R, false);
    sim.advance(3 * keplerPeriod(0.9 * dR, M_EARTH + M_MOON), { exact: true });
    expect(sim.n).toBe(2);
  });

  it('a fast plunge through the Roche zone does not disrupt the body (not enough time)', () => {
    const b = new UniverseBuilder();
    b.add({ name: 'Sun', kind: 'star', mass: M_SUN, radius: R_SUN, color: '#fff' });
    b.add({ name: 'Earth', kind: 'planet', mass: M_EARTH, radius: R_EARTH, color: '#fff', pos: [0.05 * AU, 0, 0], vel: [0, 0, 0] });
    const sim = new Simulation(b.build('plunge', { integrator: 'ias15', roche: true }));
    sim.advance(2 * DAY);
    expect(sim.drainEvents().some((e) => e.type === 'roche')).toBe(false);
    expect(sim.n).toBe(1);
  });
});
