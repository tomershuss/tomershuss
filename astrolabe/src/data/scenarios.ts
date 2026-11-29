/**
 * Scenario library. Each scenario builds a complete universe and carries the science notes shown
 * in the interface: what is being demonstrated, what to look for, and where the simulation's
 * model stops being trustworthy. Some scenarios also offer actions — one-click interventions such
 * as removing the Sun — that are applied to the running simulation.
 */
import type { BodyState, PhysicsConfig, UniverseState, Vec3 } from '../physics/types';
import { AU, DAY, DEG, G_SI, L_SUN, M_EARTH, M_JUPITER, M_MOON, M_SUN, R_EARTH, R_JUPITER, R_SUN, TWO_PI, YEAR } from '../physics/constants';
import { UniverseBuilder, rng, type BodyInit } from '../physics/builders';
import { blackbodyColor, colorToHex, effectiveTemperature, lagrangePoints, schwarzschildRadius, stellarLuminosity, stellarRadius } from '../physics/analysis';
import { Simulation } from '../physics/simulation';
import type { SimClient } from '../sim/SimClient';
import { buildSolarSystem, catalogBody } from './solarSystem';

export type ScenarioCategory = 'Solar system' | 'What if' | 'Orbital mechanics' | 'Stars and chaos' | 'Formation and collisions';

/** What a scenario action may use to change the running simulation. */
export interface ScenarioApi {
  client: SimClient;
  loadUniverse: (u: UniverseState) => void;
  setConfig: (patch: Partial<PhysicsConfig>) => void;
}

export interface ScenarioAction {
  id: string;
  label: string;
  /** One sentence shown as a tooltip or caption. */
  description: string;
  run: (api: ScenarioApi) => void;
}

export interface Scenario {
  id: string;
  title: string;
  category: ScenarioCategory;
  /** One line for the library card. */
  summary: string;
  /** Short paragraphs explaining the physics. */
  science: string[];
  /** Things to try or watch for. */
  watch: string[];
  /** Honest limits of the model for this experiment. */
  limitations: string[];
  /** Optional one-click interventions. */
  actions?: ScenarioAction[];
  build: () => UniverseState;
}

/* ------------------------------------------------------------------------------------------ */
/* Helpers                                                                                     */
/* ------------------------------------------------------------------------------------------ */

/** A main-sequence star from its mass, using the scaling relations in physics/analysis.ts. */
export function makeStar(name: string, massSolar: number, over: Partial<BodyInit> = {}): BodyInit {
  const mass = massSolar * M_SUN;
  const luminosity = over.luminosity ?? stellarLuminosity(mass);
  const radius = over.radius ?? stellarRadius(mass);
  const color = colorToHex(blackbodyColor(effectiveTemperature(luminosity, radius) || 3000));
  return {
    name, kind: 'star', mass, radius, luminosity, color,
    visual: { style: 'star', seed: Math.round(massSolar * 1000), rotationPeriod: 20 * DAY },
    ...over,
  };
}

export function makeBlackHole(name: string, massSolar: number, over: Partial<BodyInit> = {}): BodyInit {
  const mass = massSolar * M_SUN;
  return { name, kind: 'blackhole', mass, radius: schwarzschildRadius(G_SI, mass), color: '#b48cff', visual: { style: 'blackhole' }, ...over };
}

const LIMITS_COMMON = {
  pointMass: 'Bodies are point masses with a collision radius: no rotation, oblateness, internal structure or tidal heating.',
  gas: 'There is no gas, radiation pressure or stellar wind in the dynamics.',
};

function byName(api: ScenarioApi, name: string): BodyState | null {
  const info = api.client.byName(name);
  return info ? api.client.bodyState(info.id) : null;
}

/* ------------------------------------------------------------------------------------------ */
/* Builders used by more than one scenario                                                     */
/* ------------------------------------------------------------------------------------------ */

function innerSystem(): UniverseBuilder {
  return buildSolarSystem({ planets: ['Mercury', 'Venus', 'Earth', 'Mars'], moons: true, dwarfs: false, comets: false, belt: 0, trojans: 0 });
}

function sunEarthMoon(): UniverseBuilder {
  return buildSolarSystem({ planets: ['Earth'], moons: true, dwarfs: false, comets: false, belt: 0, trojans: 0 });
}

/** Two planets on a collision course in empty space, lit by a distant star. */
function collisionUniverse(kind: 'oblique' | 'headon' | 'theia'): UniverseState {
  const b = new UniverseBuilder();
  const earth = catalogBody('Earth');
  const vesc = Math.sqrt(2 * G_SI * M_EARTH / R_EARTH);
  let m2 = M_EARTH, r2 = R_EARTH, vinf = 0.75 * vesc, impact = 0.55, name2 = 'Tellus';
  let visual2 = { style: 'rocky', seed: 77, palette: ['#3a2b25', '#8a5a44', '#d9b08c'], atmosphere: { color: '#ffb48a', density: 0.4, height: 0.03 } } as BodyInit['visual'];
  if (kind === 'headon') { vinf = 2 * vesc; impact = 0.05; }
  if (kind === 'theia') {
    m2 = 0.11 * M_EARTH; r2 = 0.53 * R_EARTH; vinf = 0.35 * vesc; impact = 0.72; name2 = 'Theia';
    visual2 = { style: 'mars', seed: 12, atmosphere: { color: '#d9a27a', density: 0.2, height: 0.02 } };
  }
  const sep = 26 * R_EARTH;
  const bImp = impact * (R_EARTH + r2);
  const M = M_EARTH + m2;
  // Relative speed at separation `sep` for the chosen speed at infinity.
  const vrel = Math.sqrt(vinf * vinf + 2 * G_SI * M / sep);
  const f1 = m2 / M, f2 = M_EARTH / M;
  b.add({ ...earth, name: 'Gaia', pos: [-sep * f1, -bImp * f1, 0], vel: [vrel * f1, 0, 0], visual: { ...earth.visual!, pole: [0.3, 0.1, 0.95] } });
  b.add({ name: name2, kind: 'planet', mass: m2, radius: r2, color: '#e0946a', albedo: 0.25, pos: [sep * f2, bImp * f2, 0], vel: [-vrel * f2, 0, 0], visual: visual2 });
  // A distant sun for light only (1 AU away; its tide across the scene is negligible on these time scales).
  const sun = catalogBody('Sun');
  const vOrb = Math.sqrt(G_SI * M_SUN / AU);
  b.add({ ...sun, pos: [0.5 * AU, -0.82 * AU, 0.25 * AU], vel: [0, 0, 0] });
  // Give the pair the orbital velocity around that sun so the three-body setup is self-consistent.
  const dir: Vec3 = [0.82 / 0.9925, 0.5 / 0.9925, 0];
  for (const body of b.bodies.slice(0, 2)) { body.vel[0] += vOrb * dir[0] * 0.992; body.vel[1] += vOrb * dir[1] * 0.992; }
  const titles = { oblique: 'Two Earths collide', headon: 'Head-on at twice escape speed', theia: 'Giant impact: Theia meets Earth' };
  return b.build(titles[kind], { collisions: 'fragment', debrisParticles: 900, rocheFragments: 14 }, {
    scenarioId: 'planet-collision',
    view: { focus: 'Gaia', select: 'Gaia', distance: 5.2e8, elevation: 0.45, azimuth: -1.9, rate: 1500, scaleMode: 'true', trails: true, charts: ['energyparts', `distance:Gaia:${name2}`] },
  });
}

/** Sun + Mercury (optionally the other planets) with the 1PN correction. */
function mercuryUniverse(withPlanets: boolean, gr: boolean, cScale: number): UniverseState {
  const b = buildSolarSystem({
    planets: withPlanets ? ['Mercury', 'Venus', 'Earth', 'Mars', 'Jupiter', 'Saturn', 'Uranus', 'Neptune'] : ['Mercury'],
    moons: false, dwarfs: false, comets: false, belt: 0, trojans: 0,
  });
  return b.build(withPlanets ? 'Mercury with all the planets' : "Mercury's perihelion", { gr, cScale, integrator: 'ias15' }, {
    scenarioId: 'mercury-precession',
    view: { focus: 'Sun', select: 'Mercury', distance: 1.35 * AU, elevation: 1.2, azimuth: -1.57, rate: 2 * YEAR, scaleMode: 'enhanced', trails: true, charts: ['element:Mercury:lonPeri', 'energy'] },
  });
}

/** Sun, Earth, Jupiter, Saturn and a probe aimed for a gravity assist at Jupiter. */
function slingshotUniverse(): UniverseState {
  const v0 = 39_300; // heliocentric launch speed at 1 AU (m/s); Hohmann to Jupiter would need 38.6 km/s
  const base = (phaseJ: number): UniverseBuilder => {
    const b = new UniverseBuilder();
    const sun = b.add(catalogBody('Sun'));
    const earth = b.orbit(catalogBody('Earth'), sun, { a: AU, e: 0, meanAnomaly: 0 });
    b.orbit(catalogBody('Jupiter'), sun, { a: 5.2026 * AU, e: 0, meanAnomaly: phaseJ });
    b.orbit(catalogBody('Saturn'), sun, { a: 9.5549 * AU, e: 0, meanAnomaly: phaseJ + 0.5 });
    // The probe starts just outside Earth's sphere of influence, ahead of the planet.
    b.add({
      name: 'Probe', kind: 'spacecraft', mass: 720, radius: 4, color: '#9fe8ff', visual: { style: 'metal' },
      pos: [earth.pos[0] + 6e8, earth.pos[1] + 2.4e9, 0], vel: [0, v0, 0],
    });
    return b;
  };
  // Aim: scan Jupiter's starting phase and keep the pass that leaves the probe with the most
  // heliocentric energy without coming closer than 2.5 Jupiter radii. This is a small trajectory
  // optimisation done with the real integrator, so the stored flyby is not scripted.
  const tFly = 2.6 * YEAR;
  const score = (phase: number): { e: number; dmin: number } => {
    const sim = new Simulation(base(phase).build('aim', { integrator: 'ias15', roche: false, collisions: 'none' }));
    const ip = sim.indexOfName('Probe'), ij = sim.indexOfName('Jupiter'), is = sim.indexOfName('Sun');
    let dmin = Infinity;
    for (let k = 0; k < 400; k++) {
      sim.advance(tFly / 400, { exact: true });
      const d = Math.hypot(sim.x[ip * 3] - sim.x[ij * 3], sim.x[ip * 3 + 1] - sim.x[ij * 3 + 1], sim.x[ip * 3 + 2] - sim.x[ij * 3 + 2]);
      if (d < dmin) dmin = d;
    }
    // Fine pass near closest approach is not needed for ranking; use the coarse minimum.
    const rx = sim.x[ip * 3] - sim.x[is * 3], ry = sim.x[ip * 3 + 1] - sim.x[is * 3 + 1];
    const vx = sim.v[ip * 3] - sim.v[is * 3], vy = sim.v[ip * 3 + 1] - sim.v[is * 3 + 1];
    return { e: 0.5 * (vx * vx + vy * vy) - G_SI * M_SUN / Math.hypot(rx, ry), dmin };
  };
  // Where is the probe when it reaches Jupiter's orbit? Start from the two-body estimate.
  const a = 1 / (2 / AU - v0 * v0 / (G_SI * M_SUN));
  const e = 1 - AU / a;
  const rJ = 5.2026 * AU;
  const nu = Math.acos((a * (1 - e * e) / rJ - 1) / e);
  const E = 2 * Math.atan(Math.sqrt((1 - e) / (1 + e)) * Math.tan(nu / 2));
  const tArr = Math.sqrt(a * a * a / (G_SI * M_SUN)) * (E - e * Math.sin(E));
  const nJ = Math.sqrt(G_SI * M_SUN / (rJ * rJ * rJ));
  const centre = nu - nJ * tArr;
  let best = centre, bestE = -Infinity;
  let span = 0.06;
  for (let pass = 0; pass < 3; pass++) {
    const c0 = best;
    for (let k = -8; k <= 8; k++) {
      const ph = c0 + span * k / 8;
      const s = score(ph);
      if (s.dmin > 2.5 * R_JUPITER && s.e > bestE) { bestE = s.e; best = ph; }
    }
    span /= 6;
  }
  const b = base(best);
  b.toBarycentric();
  return b.build('Gravitational slingshot', { integrator: 'ias15' }, {
    scenarioId: 'slingshot',
    view: { focus: 'Sun', select: 'Probe', distance: 15 * AU, elevation: 1.15, azimuth: -1.57, rate: 30 * DAY, scaleMode: 'enhanced', trails: true, charts: ['speed:Probe', 'distance:Probe:Jupiter'] },
  });
}

/** Chenciner–Montgomery figure-eight choreography for three equal masses. */
function figureEightUniverse(perturb = 0): UniverseState {
  const L = AU, m = M_SUN;
  const vU = Math.sqrt(G_SI * m / L);
  const x1 = 0.97000436, y1 = -0.24308753, vx3 = -0.93240737, vy3 = -0.86473146;
  const b = new UniverseBuilder();
  const star = (name: string, color: string, seed: number): BodyInit => ({ ...makeStar(name, 1), color, visual: { style: 'star', seed } });
  b.add({ ...star('Alpha', '#ffd9a0', 1), pos: [x1 * L, y1 * L, 0], vel: [-vx3 / 2 * vU * (1 + perturb), -vy3 / 2 * vU, 0] });
  b.add({ ...star('Beta', '#a8c8ff', 2), pos: [-x1 * L, -y1 * L, 0], vel: [-vx3 / 2 * vU, -vy3 / 2 * vU, 0] });
  b.add({ ...star('Gamma', '#ffb0a0', 3), pos: [0, 0, 0], vel: [vx3 * vU, vy3 * vU, 0] });
  b.toBarycentric();
  return b.build(perturb ? 'Figure-eight, perturbed' : 'Three-body figure-eight', { integrator: 'ias15', roche: false }, {
    scenarioId: 'three-body',
    view: { focus: 'Gamma', distance: 4.2 * AU, elevation: 1.25, azimuth: -1.57, rate: 20 * DAY, scaleMode: 'enhanced', trails: true, charts: ['energy', 'distance:Alpha:Beta'] },
  });
}

/** Burrau's Pythagorean problem: masses 3, 4, 5 at rest on a 3-4-5 triangle. */
function pythagoreanUniverse(): UniverseState {
  const L = 5 * AU;
  const b = new UniverseBuilder();
  b.add({ ...makeStar('Three', 3), pos: [1 * L, 3 * L, 0], vel: [0, 0, 0] });
  b.add({ ...makeStar('Four', 4), pos: [-2 * L, -1 * L, 0], vel: [0, 0, 0] });
  b.add({ ...makeStar('Five', 5), pos: [1 * L, -1 * L, 0], vel: [0, 0, 0] });
  b.toBarycentric();
  return b.build('Pythagorean three-body problem', { integrator: 'ias15', collisions: 'none', roche: false }, {
    scenarioId: 'three-body-chaos',
    view: { focus: 'Five', distance: 34 * AU, elevation: 1.3, azimuth: -1.57, rate: 1.5 * YEAR, scaleMode: 'enhanced', trails: true, charts: ['energy', 'distance:Four:Five'] },
  });
}

/** Sun–Jupiter with probes at the five Lagrange points and Trojan clouds. */
function lagrangeUniverse(jupiterFactor = 1): UniverseState {
  const b = new UniverseBuilder();
  const sun = b.add(catalogBody('Sun'));
  const jup = b.orbit({ ...catalogBody('Jupiter'), mass: M_JUPITER * jupiterFactor }, sun, { a: 5.2026 * AU, e: 0, meanAnomaly: 0 });
  b.toBarycentric();
  const M = sun.mass + jup.mass;
  const d = Math.hypot(jup.pos[0] - sun.pos[0], jup.pos[1] - sun.pos[1]);
  const omega = Math.sqrt(G_SI * M / (d * d * d));
  const pts = lagrangePoints(sun.pos, sun.vel, sun.mass, jup.pos, jup.vel, jup.mass);
  // Co-rotating velocity about the barycentre (at the origin): v = omega ẑ × r.
  const corot = (p: Vec3): Vec3 => [-omega * p[1], omega * p[0], 0];
  const colors = ['#ff8f8f', '#ffb86b', '#ffe27a', '#8fe3a8', '#8fd0ff'];
  pts.forEach((p, k) => {
    b.add({ name: `L${k + 1} probe`, kind: 'spacecraft', mass: 500, radius: 3, color: colors[k], visual: { style: 'metal' }, pos: [p[0], p[1], p[2]], vel: corot(p) });
  });
  // Trojan clouds around L4 and L5 (tag 3) and markers scattered near L1–L3 (tag 1).
  const r = rng(2024);
  const g = () => (r() + r() + r() - 1.5) / 1.5;
  for (let k = 0; k < 500; k++) {
    const base = pts[k % 2 === 0 ? 3 : 4];
    const ang = Math.atan2(base[1], base[0]) + 0.16 * g();
    const rad = Math.hypot(base[0], base[1]) * (1 + 0.012 * g());
    const p: Vec3 = [rad * Math.cos(ang), rad * Math.sin(ang), 0.02 * AU * g()];
    const v = corot(p);
    // Keplerian speed for that radius keeps eccentricities small.
    const sp = Math.sqrt(G_SI * M / rad) / (omega * rad);
    b.particles.pos.push(...p); b.particles.vel.push(v[0] * sp, v[1] * sp, 0); b.particles.tag.push(3);
  }
  for (let k = 0; k < 240; k++) {
    const base = pts[k % 3];
    const p: Vec3 = [base[0] + 0.03 * AU * g(), base[1] + 0.03 * AU * g(), 0.004 * AU * g()];
    const v = corot(p);
    b.particles.pos.push(...p); b.particles.vel.push(...v); b.particles.tag.push(1);
  }
  return b.build('Lagrange points of Sun and Jupiter', { integrator: 'ias15' }, {
    scenarioId: 'lagrange',
    view: { focus: 'Sun', select: 'L4 probe', rotatingWith: 'Jupiter', distance: 17 * AU, elevation: 1.45, azimuth: -1.57, rate: 0.6 * YEAR, scaleMode: 'enhanced', trails: true, charts: ['distance:L1 probe:Jupiter', 'distance:L4 probe:Jupiter'] },
  });
}

/** A star with a disc of planetesimals that accrete into planets. */
export function diskUniverse(opts: { count?: number; giant?: boolean; seed?: number } = {}): UniverseState {
  const N = opts.count ?? 220;
  const r = rng(opts.seed ?? 7);
  const b = new UniverseBuilder();
  const star = b.add({ ...catalogBody('Sun'), name: 'Protostar' });
  const aMin = 0.5 * AU, aMax = 2.7 * AU;
  const inflate = 60; // collision radii are inflated to speed up accretion (see limitations)
  const palettes = [['#3b2f2a', '#7d5d49', '#c9a27f'], ['#2f3540', '#64748b', '#b9c4d2'], ['#40342a', '#8f6f4c', '#d8bd8f'], ['#33302e', '#6e6862', '#b3aba2']];
  for (let k = 0; k < N; k++) {
    // Surface density ∝ a^-1 ⇒ uniform in a.
    const a = aMin + (aMax - aMin) * r();
    const mass = M_EARTH * (0.03 + 0.09 * r() * r());
    const rho = 3000 + 1500 * r();
    const radius = Math.cbrt(3 * mass / (4 * Math.PI * rho)) * inflate;
    const e = 0.035 * Math.sqrt(-Math.log(1 - 0.95 * r()));
    const inc = 0.005 * Math.sqrt(-Math.log(1 - 0.95 * r()));
    b.orbit({
      name: `Planetesimal ${k + 1}`, kind: 'asteroid', mass, radius, color: ['#c9a27f', '#b9c4d2', '#d8bd8f', '#b3aba2'][k % 4],
      visual: { style: 'rocky', seed: k * 13 + 5, palette: palettes[k % 4] },
    }, star, { a, e, i: inc, lonAscNode: TWO_PI * r(), argPeri: TWO_PI * r(), meanAnomaly: TWO_PI * r() });
  }
  if (opts.giant) {
    b.orbit({ ...catalogBody('Jupiter'), name: 'Gas giant' }, star, { a: 5.2 * AU, e: 0.03, meanAnomaly: 1 });
  }
  // Massless dust for the look of a disc.
  b.belt(star, 2000, 0.45 * AU, 3.1 * AU, 0.05, 1.2 * DEG, 99, 0);
  b.toBarycentric();
  return b.build('Planet formation', { integrator: 'leapfrog', eta: 0.12, minStep: 131072, softening: 3e8, collisions: 'merge', roche: false, debrisParticles: 0 }, {
    scenarioId: 'protoplanetary-disk',
    view: { focus: 'Protostar', distance: 7.5 * AU, elevation: 0.85, azimuth: -1.2, rate: 8 * YEAR, scaleMode: 'enhanced', trails: false, charts: ['energy', 'angmom'] },
  });
}

/** Kepler-16: a planet orbiting two stars, with a disc of test particles that reveals the unstable zone. */
function circumbinaryUniverse(): UniverseState {
  const b = new UniverseBuilder();
  const A = b.add({ ...makeStar('Kepler-16 A', 0.6897, { radius: 0.6489 * R_SUN, luminosity: 0.148 * L_SUN }), color: '#ffc98a' });
  b.orbit({ ...makeStar('Kepler-16 B', 0.20255, { radius: 0.22623 * R_SUN, luminosity: 0.0057 * L_SUN }), color: '#ff9a6b' }, A, { a: 0.22431 * AU, e: 0.15944, argPeri: 263.464 * DEG, meanAnomaly: 2.0 });
  b.toBarycentric();
  // Planet and particles orbit the pair's barycentre (at the origin) with the total mass.
  const bary: BodyState = { id: 0, name: 'bary', kind: 'star', mass: A.mass + b.bodies[1].mass, radius: 1, pos: [0, 0, 0], vel: [0, 0, 0], color: '#fff' };
  b.orbit({
    name: 'Kepler-16 b', kind: 'planet', mass: 0.333 * M_JUPITER, radius: 0.7538 * R_JUPITER, color: '#e9d7a8', albedo: 0.3,
    visual: { style: 'saturn', seed: 3, atmosphere: { color: '#f0deb0', density: 0.3, height: 0.012 } },
  }, bary, { a: 0.7048 * AU, e: 0.0069, i: 0.3 * DEG, argPeri: 318 * DEG, meanAnomaly: 1.0 });
  const r = rng(5);
  for (let k = 0; k < 1600; k++) {
    const a = (0.3 + 0.95 * r()) * AU;
    b.particleOrbit(bary, { a, e: 0.01 * r(), i: 0.5 * DEG * r(), lonAscNode: TWO_PI * r(), argPeri: TWO_PI * r(), meanAnomaly: TWO_PI * r() }, 2);
  }
  return b.build('Kepler-16: a circumbinary planet', { integrator: 'ias15' }, {
    scenarioId: 'circumbinary',
    view: { focus: 'Kepler-16 A', select: 'Kepler-16 b', distance: 2.6 * AU, elevation: 1.0, azimuth: -1.3, rate: 8 * DAY, scaleMode: 'enhanced', trails: true, charts: ['element:Kepler-16 b:a', 'distance:Kepler-16 A:Kepler-16 B'] },
  });
}

function rogueStarUniverse(): UniverseState {
  const b = buildSolarSystem({ moons: false, dwarfs: false, comets: false, belt: 1800, trojans: 200, kuiper: 900 });
  const sun = b.get('Sun');
  const m = 0.4 * M_SUN;
  const mu = G_SI * (sun.mass + m);
  const vinf = 12_000, q = 7 * AU;
  const a = -mu / (vinf * vinf);
  const e = 1 - q / a;
  const r0 = 160 * AU;
  const nu = -Math.acos((a * (1 - e * e) / r0 - 1) / e);
  b.orbit({ ...makeStar('Rogue star', 0.4), color: '#ff9d6e' }, sun, { a, e, i: 28 * DEG, lonAscNode: 40 * DEG, argPeri: 200 * DEG, trueAnomaly: nu });
  return b.build('A rogue star passes through', { integrator: 'ias15' }, {
    scenarioId: 'rogue-star',
    view: { focus: 'Sun', select: 'Rogue star', distance: 120 * AU, elevation: 0.7, azimuth: -0.9, rate: 2.5 * YEAR, scaleMode: 'enhanced', trails: true, charts: ['distance:Rogue star:Sun', 'element:Neptune:e'] },
  });
}

/* ------------------------------------------------------------------------------------------ */
/* Library                                                                                     */
/* ------------------------------------------------------------------------------------------ */

export const SCENARIOS: Scenario[] = [
  {
    id: 'solar-system',
    title: 'The Solar System',
    category: 'Solar system',
    summary: 'Sun, eight planets, major moons, dwarf planets, three comets and the asteroid belt at J2000.',
    science: [
      'Every body here attracts every other body. Nothing follows a stored orbit: the ellipses you see are what Newtonian gravity produces from the positions and velocities on 1 January 2000.',
      'Initial conditions come from the JPL approximate planetary elements and published satellite mean elements, with masses taken from measured GM values.',
    ],
    watch: [
      'Speed up to a few months per second and watch the inner planets lap the outer ones.',
      'Select the Moon and add a distance chart: its distance from Earth oscillates because the Sun perturbs its orbit.',
      'Follow comet Encke through perihelion and watch its tail swing away from the Sun.',
      'Fly to Jupiter: Io, Europa and Ganymede keep their 4:2:1 orbital resonance.',
    ],
    limitations: [
      'Positions agree with the real sky to roughly arcminutes near the year 2000 and drift over centuries; this is not an ephemeris.',
      LIMITS_COMMON.pointMass,
      'The asteroid belt and Trojans are massless test particles: they feel gravity but exert none. Mars\'s tiny moons are omitted because their 8-hour orbits would force very short time steps.',
      'With every moon included the engine reaches roughly one simulated year per second; use the long-term scenario for millions of years.',
    ],
    build: () => buildSolarSystem().build('The Solar System', {}, {
      scenarioId: 'solar-system',
      view: { focus: 'Sun', distance: 7.5 * AU, elevation: 0.65, azimuth: -1.2, rate: 5 * DAY, scaleMode: 'enhanced', trails: true },
    }),
  },
  {
    id: 'solar-system-longterm',
    title: 'Long-term Solar System',
    category: 'Solar system',
    summary: 'Planets only, integrated with a Wisdom–Holman symplectic map: thousands of years per second.',
    science: [
      'Over long times what matters is not a small error per orbit but whether errors accumulate. A symplectic integrator conserves a slightly modified energy exactly, so its energy error oscillates instead of growing.',
      'The Wisdom–Holman map solves each planet\'s Kepler orbit around the Sun exactly and treats planet–planet attraction as a small correction. Each moon\'s mass is folded into its planet.',
      'Watch the eccentricities: Earth\'s wanders between about 0 and 0.06 over roughly 100,000 and 400,000 years as Jupiter and Venus tug on it. These are the orbital cycles implicated in the ice ages.',
    ],
    watch: [
      'Raise the speed to 5,000 years per second and follow the eccentricity charts for Earth and Mars.',
      'The energy chart should show a bounded wiggle near 10⁻⁹, with no trend.',
      'Drag a planet close to another: the engine detects the encounter and hands over to the adaptive IAS15 integrator until it ends.',
    ],
    limitations: [
      'No general relativity by default (switch it on in Physics settings), no Moon, no asteroids: after a few million years the real planets drift from this model\'s phases, although the statistical behaviour is right.',
      'The inner Solar System is chaotic with a Lyapunov time of about 5 million years. Beyond a few tens of millions of years any integration — including this one — is one possible history, not a prediction.',
      'The validation suite tests energy conservation over 1 million years for the outer planets and 100,000 years for all eight; longer runs are not automatically verified.',
    ],
    build: () => buildSolarSystem({ moons: false, dwarfs: false, comets: false, belt: 0, trojans: 0 }).build('Long-term Solar System', { integrator: 'wh' }, {
      scenarioId: 'solar-system-longterm',
      view: { focus: 'Sun', distance: 60 * AU, elevation: 0.9, azimuth: -1.2, rate: 500 * YEAR, scaleMode: 'enhanced', trails: false, charts: ['element:Earth:e', 'element:Mars:e', 'energy'] },
    }),
  },
  {
    id: 'jovian-system',
    title: 'Jupiter and the Laplace resonance',
    category: 'Solar system',
    summary: 'Io, Europa and Ganymede locked in a 4 : 2 : 1 dance.',
    science: [
      'For every orbit of Ganymede, Europa completes two and Io four. The three never line up on the same side of Jupiter: the combination λ_Io − 3 λ_Europa + 2 λ_Ganymede stays near 180°.',
      'The resonance is not imposed here. The moons start with their real mean longitudes, and their mutual gravity maintains the lock.',
    ],
    watch: [
      'Turn on trails and watch the repeating pattern of conjunctions.',
      'Change Europa\'s mass or nudge its velocity by a few percent and see whether the resonance survives.',
      'Chart Io\'s eccentricity: it is forced by the resonance, which is what powers Io\'s volcanoes in reality.',
    ],
    limitations: [
      'Jupiter is a point mass here. Its real oblateness (J2) makes the orbits precess several degrees per day, so apsidal lines drift differently from reality.',
      'Tidal heating and the slow tidal evolution of the orbits are not modelled.',
    ],
    build: () => buildSolarSystem({ planets: ['Jupiter'], dwarfs: false, comets: false, belt: 0, trojans: 0 }).build('Jupiter and its moons', {}, {
      scenarioId: 'jovian-system',
      view: { focus: 'Jupiter', distance: 5.5e9, elevation: 0.9, azimuth: -1.0, rate: 0.5 * DAY, scaleMode: 'true', trails: true, charts: ['element:Io:e', 'distance:Io:Europa'] },
    }),
  },
  {
    id: 'sun-vanishes',
    title: 'What if the Sun disappeared?',
    category: 'What if',
    summary: 'Remove the Sun and watch every planet leave along a straight line.',
    science: [
      'An orbit is a continuous fall around the Sun. Take the Sun away and nothing bends the path any more: each planet keeps the velocity it had at that instant and travels in a straight line, by Newton\'s first law.',
      'Moons stay with their planets, because the planet\'s own gravity is unaffected. Jupiter and Saturn, the heaviest bodies left, slowly deflect anything that passes near them.',
      'Earth would recede at about 30 km/s — 2.6 million km per day.',
    ],
    watch: [
      'Let the system run for a moment, then press "Remove the Sun".',
      'Select Earth and check the inspector: eccentricity relative to its new primary changes, and the Moon remains bound.',
      'Scrub the timeline back before the removal to undo it.',
    ],
    limitations: [
      'In reality the change in gravity would travel outward at the speed of light: Earth would keep orbiting for 8 minutes 20 seconds, Neptune for over 4 hours. Newtonian gravity here acts instantly.',
      'Mass cannot simply vanish; this is a thought experiment about what an orbit is.',
      'The planets go dark: only a faint fill light remains so you can still see them.',
    ],
    actions: [
      {
        id: 'remove-sun', label: 'Remove the Sun', description: 'Delete the Sun from the running simulation.',
        run: (api) => { const s = api.client.byName('Sun'); if (s) api.client.removeBody(s.id); },
      },
    ],
    build: () => buildSolarSystem({ belt: 1500, trojans: 150 }).build('The Sun disappears', {}, {
      scenarioId: 'sun-vanishes',
      view: { focus: 'Sun', distance: 9 * AU, elevation: 0.9, azimuth: -1.2, rate: 6 * DAY, scaleMode: 'enhanced', trails: true },
    }),
  },
  {
    id: 'jupiter-star',
    title: 'What if Jupiter became a star?',
    category: 'What if',
    summary: 'Give Jupiter 80 times its mass — the least needed to fuse hydrogen — and see what survives.',
    science: [
      'Jupiter cannot simply "ignite": a ball of hydrogen only fuses when it holds about 80 Jupiter masses (0.075 solar masses). Below that it is a planet or a brown dwarf.',
      'So the real question is what an extra red dwarf at 5.2 AU would do. Its gravity, not its light, is what matters: at 80 Jupiter masses the Sun and Jupiter become a binary, the Sun visibly orbits their common centre of mass, the asteroid belt is torn apart, and Mars is in serious trouble.',
      'As a light source it would be feeble: about one ten-thousandth of the Sun\'s output, which at Earth is far less than a thousandth of sunlight.',
    ],
    watch: [
      'Press "Ignite Jupiter" and follow the asteroid belt and Mars over the next centuries.',
      'Io now lies inside the heavier Jupiter\'s Roche limit and is pulled apart. That is a side effect of adding the mass instantly.',
      'Select Earth and chart its eccentricity: is the orbit still habitable?',
      'Try the gentler option: a brown dwarf of 13 Jupiter masses.',
    ],
    limitations: [
      'Mass is added instantaneously and from nowhere, so momentum bookkeeping jumps at that moment and the moons find themselves on orbits that are suddenly too slow.',
      'The new star\'s radius, luminosity and colour come from simple main-sequence scaling laws.',
      LIMITS_COMMON.gas,
    ],
    actions: [
      {
        id: 'ignite', label: 'Ignite Jupiter (80 M♃)', description: 'Turn Jupiter into a 0.076 solar-mass red dwarf.',
        run: (api) => {
          const j = api.client.byName('Jupiter'); if (!j) return;
          const star = makeStar('Jupiter', 80 * M_JUPITER / M_SUN);
          api.client.updateBody(j.id, { kind: 'star', mass: star.mass, radius: star.radius, luminosity: star.luminosity, color: star.color, visual: star.visual });
        },
      },
      {
        id: 'brown-dwarf', label: 'Brown dwarf (13 M♃)', description: 'Make Jupiter a deuterium-burning brown dwarf instead.',
        run: (api) => {
          const j = api.client.byName('Jupiter'); if (!j) return;
          api.client.updateBody(j.id, { mass: 13 * M_JUPITER, radius: 1.0 * R_JUPITER, color: '#c9765a', visual: { style: 'gas', seed: 9, palette: ['#2a1410', '#7a3524', '#d08a5c'], atmosphere: { color: '#d98a5c', density: 0.4, height: 0.012 } } });
        },
      },
    ],
    build: () => buildSolarSystem({ comets: false, belt: 2200, trojans: 250 }).build('Jupiter becomes a star', {}, {
      scenarioId: 'jupiter-star',
      view: { focus: 'Sun', distance: 14 * AU, elevation: 0.95, azimuth: -1.2, rate: 30 * DAY, scaleMode: 'enhanced', trails: true, charts: ['element:Earth:e', 'element:Mars:e'] },
    }),
  },
  {
    id: 'two-moons',
    title: 'What if Earth had two moons?',
    category: 'What if',
    summary: 'A second, smaller moon orbiting inside the first. Is it stable?',
    science: [
      'Two satellites can share a planet if their orbits are far enough apart, measured in units of their mutual Hill radius — the range within which their attraction for each other beats the planet\'s tide. Roughly 3.5 mutual Hill radii is the minimum for long-term stability.',
      'The second moon here, Selene, has a fifth of the Moon\'s mass and orbits at 150,000 km, about five mutual Hill radii inside the Moon. It circles Earth every 6.7 days.',
      'From Earth it would look about 1.5 times the Moon\'s width and raise tides comparable to the Moon\'s.',
    ],
    watch: [
      'Chart the distance between Moon and Selene: they exchange angular momentum at every conjunction.',
      'Use the editor to raise Selene\'s orbit to 230,000 km or to make it as heavy as the Moon. The system becomes chaotic and ends in a collision or an ejection.',
      'Try the Move tool to drop Selene on a retrograde orbit.',
    ],
    limitations: [
      'Real moons raise tides in the planet that slowly push their orbits outward; over millions of years that would bring the two together. Tidal evolution is not modelled.',
      'A collision between the moons is resolved with a simple scaling law (merge or fragment), not a hydrodynamic simulation.',
    ],
    build: () => {
      const b = sunEarthMoon();
      const earth = b.get('Earth');
      b.orbit({
        name: 'Selene', kind: 'moon', mass: 0.2 * M_MOON, radius: 1737.4e3 * Math.cbrt(0.2), color: '#d9c7a8', albedo: 0.14,
        visual: { style: 'rocky', seed: 31, palette: ['#4a4038', '#93806c', '#d6c4a8'], rotationPeriod: 6.66 * DAY },
      }, earth, { a: 1.5e8, e: 0.01, i: 3 * DEG, lonAscNode: 1.0, meanAnomaly: 2.4 });
      b.toBarycentric();
      return b.build('Earth with two moons', {}, {
        scenarioId: 'two-moons',
        view: { focus: 'Earth', select: 'Selene', distance: 1.25e9, elevation: 0.75, azimuth: -1.0, rate: 1 * DAY, scaleMode: 'true', trails: true, charts: ['distance:Moon:Selene', 'element:Selene:e'] },
      });
    },
  },
  {
    id: 'earth-stops',
    title: 'What if Earth stopped moving?',
    category: 'What if',
    summary: 'Cancel Earth\'s orbital velocity and it falls straight into the Sun in 64.6 days.',
    science: [
      'Earth is always falling toward the Sun; its sideways speed of 29.8 km/s is what makes it miss. Remove that speed and it falls along a straight line.',
      'A radial fall is the limit of an extremely thin ellipse with half the original semi-major axis, so by Kepler\'s third law the fall takes (1/2)^{3/2}/2 of a year: P / (4√2) = 64.57 days.',
      'Earth crosses Venus\'s orbit after about 41 days and Mercury\'s after about 57, reaching the Sun\'s surface at over 600 km/s.',
    ],
    watch: [
      'Press "Stop the Earth" and chart the Earth–Sun distance and Earth\'s speed.',
      'The Moon is stopped together with Earth and falls alongside it; near the Sun the solar tide pulls the pair apart. Earth crosses the Sun\'s Roche limit, 1.5 solar radii from the centre, only about ten minutes before impact — too little time for the tide to tear it apart — so it plunges in whole.',
      'Try "Stop only the Earth" instead: the Moon keeps its 30 km/s and is left behind in a solar orbit of its own.',
    ],
    limitations: [
      'The validation suite checks this fall time against the analytic value to within 0.1 %.',
      'No heating, vaporisation or solar atmosphere: in reality Earth would be destroyed thermally well before the tidal limit.',
      'The impact is a simple merger: the Sun gains Earth\'s mass and momentum.',
    ],
    actions: [
      {
        id: 'stop', label: 'Stop the Earth', description: 'Set the velocity of Earth and Moon relative to the Sun to zero (the Moon keeps orbiting Earth).',
        run: (api) => {
          const e = byName(api, 'Earth'), s = byName(api, 'Sun'), m = byName(api, 'Moon');
          if (!e || !s) return;
          const dv: Vec3 = [s.vel[0] - e.vel[0], s.vel[1] - e.vel[1], s.vel[2] - e.vel[2]];
          api.client.updateBody(e.id, { vel: [s.vel[0], s.vel[1], s.vel[2]] });
          if (m) api.client.updateBody(m.id, { vel: [m.vel[0] + dv[0], m.vel[1] + dv[1], m.vel[2] + dv[2]] });
        },
      },
      {
        id: 'stop-only', label: 'Stop only the Earth', description: 'Zero Earth\'s velocity but leave the Moon as it is.',
        run: (api) => {
          const e = byName(api, 'Earth'), s = byName(api, 'Sun');
          if (e && s) api.client.updateBody(e.id, { vel: [s.vel[0], s.vel[1], s.vel[2]] });
        },
      },
    ],
    build: () => innerSystem().build('Earth stops moving', {}, {
      scenarioId: 'earth-stops',
      view: { focus: 'Sun', select: 'Earth', distance: 2.9 * AU, elevation: 1.1, azimuth: -1.2, rate: 2 * DAY, scaleMode: 'enhanced', trails: true, charts: ['distance:Earth:Sun', 'speed:Earth'] },
    }),
  },
  {
    id: 'rogue-star',
    title: 'A rogue star passes through',
    category: 'What if',
    summary: 'A red dwarf of 0.4 solar masses cuts between Jupiter and Saturn at 12 km/s.',
    science: [
      'Stars in the Sun\'s neighbourhood pass within a few thousand AU every few hundred thousand years, stirring the Oort cloud. A pass through the planetary region is far rarer but dynamically spectacular.',
      'The intruder arrives on a hyperbolic orbit and is deflected by the Sun. How much it disturbs each planet depends on how the encounter time compares with the planet\'s orbital period: slow, close passes do the most damage.',
      'Outcomes are chaotic: planets can be flung onto eccentric orbits, ejected into interstellar space, or captured by the visitor and carried away.',
    ],
    watch: [
      'Watch the event log for bodies becoming unbound or changing allegiance.',
      'After the pass, turn on osculating orbits: which planets are still on near-circular paths?',
      'Edit the star\'s velocity or mass and rerun. A 10-solar-mass black hole makes a much bigger mess.',
    ],
    limitations: [
      'Moons are folded into their planets to keep the simulation fast.',
      'Belt and Kuiper-belt objects are massless tracers.',
      'The result of any one run is one sample from a chaotic system: tiny changes in the approach give different survivors.',
    ],
    build: rogueStarUniverse,
  },
  {
    id: 'sun-black-hole',
    title: 'What if the Sun were a black hole?',
    category: 'What if',
    summary: 'Same mass, three kilometres across. The orbits do not change at all.',
    science: [
      'Outside a spherical body, gravity depends only on its mass, not its size. A black hole with the Sun\'s mass pulls on Earth exactly as the Sun does, so every orbit continues unchanged.',
      'Black holes do not suck things in. What changes is the light: the planets go dark and cold. Earth\'s equilibrium temperature drops toward the 2.7 K of the cosmic background.',
      'The event horizon would be 2.95 km in radius. Only an object aimed within a few kilometres of it would be captured.',
    ],
    watch: [
      'Compare any planet\'s orbital elements with the standard Solar System scenario: they are identical.',
      'Select Earth and read the equilibrium temperature.',
      'Zoom all the way in to the black hole in true-scale mode to appreciate how small it is.',
    ],
    limitations: [
      'Newtonian gravity with an optional first-order relativistic correction; strong-field effects near the horizon (frame dragging, the innermost stable orbit, light bending) are not simulated.',
      'The glow drawn around the black hole is illustrative: with nothing to accrete, a real one would be invisible.',
    ],
    build: () => {
      const b = buildSolarSystem({ belt: 1500, trojans: 150 });
      const sun = b.get('Sun');
      Object.assign(sun, makeBlackHole('Sun (black hole)', sun.mass / M_SUN), { id: sun.id, pos: sun.pos, vel: sun.vel, mass: sun.mass, luminosity: 0, albedo: undefined });
      return b.build('The Sun as a black hole', {}, {
        scenarioId: 'sun-black-hole',
        view: { focus: 'Sun (black hole)', select: 'Earth', distance: 6 * AU, elevation: 0.7, azimuth: -1.2, rate: 5 * DAY, scaleMode: 'enhanced', trails: true },
      });
    },
  },
  {
    id: 'roche-moon',
    title: 'The Moon inside the Roche limit',
    category: 'Formation and collisions',
    summary: 'Lower the Moon until Earth\'s tide overcomes its gravity and pulls it into a ring.',
    science: [
      'Earth pulls harder on the near side of the Moon than on the far side. That difference — the tidal force — grows as the cube of the inverse distance.',
      'At the Roche limit the tide across the satellite equals its own surface gravity. For a body with no strength, d = 2.44 R_planet (ρ_planet / ρ_moon)^{1/3}, which for Earth and Moon is 18,400 km from Earth\'s centre: 2.9 Earth radii.',
      'Inside that distance a body held together only by gravity cannot survive. Its fragments spread along the orbit because the inner ones orbit faster — a ring forms from differential rotation alone.',
    ],
    watch: [
      'The Moon starts on a circular orbit at 30,000 km, safely outside the limit, looking enormous.',
      'Press "Brake the Moon": its closest approach drops inside the limit and it breaks up on the next pass. Watch the fragments shear into an arc.',
      'Fragments that climb back outside the limit can re-accrete into moonlets; those that stay inside cannot.',
      'Turn on the Hill/Roche spheres in View settings to see the limit drawn around Earth.',
    ],
    limitations: [
      'Disruption is modelled as an instantaneous replacement of the Moon by a fixed number of equal-density fragments plus massless debris once its centre crosses the fluid Roche limit. Real disruption is gradual and depends on spin and internal strength.',
      'The subsequent spreading is real N-body dynamics, but with tens of fragments rather than the trillions of particles in a real ring, and with no inelastic collisions between ring particles.',
      'Solid bodies smaller than about 200 km are held together by material strength and are exempt (which is why spacecraft and small moons survive inside the limit).',
    ],
    actions: [
      {
        id: 'brake', label: 'Brake the Moon by 15 %', description: 'Reduce the Moon\'s speed relative to Earth so its perigee drops to about 17,000 km.',
        run: (api) => {
          const m = byName(api, 'Moon'), e = byName(api, 'Earth');
          if (m && e) api.client.updateBody(m.id, { vel: [e.vel[0] + 0.85 * (m.vel[0] - e.vel[0]), e.vel[1] + 0.85 * (m.vel[1] - e.vel[1]), e.vel[2] + 0.85 * (m.vel[2] - e.vel[2])] });
        },
      },
      {
        id: 'brake-hard', label: 'Brake by 30 %', description: 'A deeper plunge: perigee near 9,700 km, just above Earth\'s surface.',
        run: (api) => {
          const m = byName(api, 'Moon'), e = byName(api, 'Earth');
          if (m && e) api.client.updateBody(m.id, { vel: [e.vel[0] + 0.7 * (m.vel[0] - e.vel[0]), e.vel[1] + 0.7 * (m.vel[1] - e.vel[1]), e.vel[2] + 0.7 * (m.vel[2] - e.vel[2])] });
        },
      },
    ],
    build: () => {
      const b = new UniverseBuilder();
      const sun = b.add(catalogBody('Sun'));
      const earth = b.orbit(catalogBody('Earth'), sun, { a: AU, e: 0.0167, meanAnomaly: 1.2 });
      b.orbit(catalogBody('Moon'), earth, { a: 3.0e7, e: 0, i: 6 * DEG, meanAnomaly: 0.4 });
      b.toBarycentric();
      return b.build('The Moon and the Roche limit', { rocheFragments: 22, debrisParticles: 1400 }, {
        scenarioId: 'roche-moon',
        view: { focus: 'Earth', select: 'Moon', distance: 1.5e8, elevation: 0.5, azimuth: 0.6, rate: 900, scaleMode: 'true', trails: true, charts: ['distance:Moon:Earth'] },
      });
    },
  },
  {
    id: 'planet-collision',
    title: 'Two Earth-sized planets collide',
    category: 'Formation and collisions',
    summary: 'An oblique impact at 1.25 times the mutual escape speed.',
    science: [
      'Two planets falling together from rest meet at their mutual escape speed — about 11 km/s for Earth-sized bodies — which is the minimum possible impact speed. Any extra approach speed adds to it.',
      'The outcome is governed by the impact energy per unit mass compared with the energy needed to disperse half the material. Near escape speed, planets mostly merge; at twice that speed and above they are largely disrupted.',
      'The kinetic energy of this impact is around 10³² joules, enough to melt both planets completely.',
    ],
    watch: [
      'The energy chart shows kinetic energy rising as the planets fall together and the event log reports how much mass was ejected.',
      'Fragments leaving slower than escape speed fall back and re-accrete over the following hours.',
      'Try the head-on variant at twice escape speed, and the Mars-sized "Theia" impact thought to have formed the Moon.',
    ],
    limitations: [
      'This is not a hydrodynamic simulation. The mass of the largest remnant follows the empirical scaling law of Leinhardt and Stewart (2012); the rest is ejected as about a dozen fragments with speeds near the escape speed, plus massless glowing debris.',
      'The impact angle affects real collisions strongly (grazing impacts can be hit-and-run); here it only biases the direction of the ejecta.',
      'There is no melting, vapour or disc physics, so a Moon forms only if fragments happen to re-accrete in orbit.',
    ],
    actions: [
      { id: 'oblique', label: 'Oblique, 1.25 v_esc', description: 'Restart with the default oblique impact.', run: (api) => api.loadUniverse(collisionUniverse('oblique')) },
      { id: 'headon', label: 'Head-on, 2.2 v_esc', description: 'A catastrophic head-on collision.', run: (api) => api.loadUniverse(collisionUniverse('headon')) },
      { id: 'theia', label: 'Theia giant impact', description: 'A Mars-sized body strikes Earth obliquely near escape speed.', run: (api) => api.loadUniverse(collisionUniverse('theia')) },
    ],
    build: () => collisionUniverse('oblique'),
  },
  {
    id: 'protoplanetary-disk',
    title: 'Planet formation from a disc',
    category: 'Formation and collisions',
    summary: 'Two hundred planetary embryos collide and merge until a few planets remain.',
    science: [
      'Planets grow by accretion. Embryos on neighbouring orbits perturb each other, their paths cross, and collisions merge them into fewer, larger bodies.',
      'A body\'s gravitational reach is its Hill radius. Growth continues until the survivors are separated by roughly ten mutual Hill radii, at which point their orbits no longer cross: the system has cleared itself into planets.',
      'Angular momentum is conserved throughout, which is why the survivors still orbit in the same direction and nearly the same plane as the original disc.',
    ],
    watch: [
      'Run at a few years per second. The body count in the status bar falls quickly at first, then slowly.',
      'The angular-momentum chart stays flat while the energy ledger steps down at each merger: orbital energy is being turned into heat.',
      'Press "Add a gas giant" to see how a Jupiter stirs the outer disc.',
      'Select a survivor at the end: its mass, eccentricity and spacing are emergent, not preset.',
    ],
    limitations: [
      'Collision radii are inflated 60-fold and gravity is softened at 300,000 km so that growth takes minutes of viewing instead of the tens of millions of years the real late stage requires. Absolute time scales are therefore not meaningful, and gravitational focusing is suppressed.',
      'Every collision is a perfect merger; real embryo collisions are often hit-and-run or erosive.',
      'There is no gas disc (no drag, migration or gas accretion), no pebbles, and the starting point is already a set of Moon-to-Mars-sized embryos.',
      'For this many bodies the engine uses a second-order leapfrog with a fixed 1.5-day step; close encounters between embryos are resolved coarsely, so the energy ledger is only good to about one part in 10⁴.',
    ],
    actions: [
      { id: 'restart', label: 'New random disc', description: 'Start again with a different random arrangement.', run: (api) => api.loadUniverse(diskUniverse({ seed: Math.floor(Math.random() * 1e6) })) },
      { id: 'giant', label: 'Add a gas giant', description: 'Restart with a Jupiter-mass planet at 5.2 AU.', run: (api) => api.loadUniverse(diskUniverse({ giant: true, seed: Math.floor(Math.random() * 1e6) })) },
    ],
    build: () => diskUniverse(),
  },
  {
    id: 'circumbinary',
    title: 'A planet with two suns',
    category: 'Stars and chaos',
    summary: 'Kepler-16: a Saturn-mass planet orbiting a pair of stars, and the unstable zone it must avoid.',
    science: [
      'Kepler-16 b was the first planet found to orbit two stars. The stars circle each other every 41 days; the planet circles both every 229 days.',
      'Close to a binary the changing pull of the two stars makes orbits unstable. For this pair the critical distance is about 0.65 AU; Kepler-16 b sits just outside it at 0.70 AU.',
      'The disc of massless particles makes the boundary visible: those inside the critical radius are thrown out within a few hundred days, leaving a cleared cavity around the stars.',
    ],
    watch: [
      'Watch the inner edge of the particle disc erode into a sharp cavity.',
      'The planet\'s osculating elements wobble on the 41-day binary period: they are measured about the pair\'s barycentre.',
      'Use the editor to move the planet to 0.5 AU and see how long it lasts.',
      'Focus on the planet and look back at the two suns.',
    ],
    limitations: [
      'Stellar masses, radii and orbital elements are the published values (Doyle et al. 2011); the orbital phases are arbitrary.',
      'The stars are point masses: no tides, spots or relativistic precession (enable relativity in Physics settings to add the last).',
      'Disc particles do not interact with each other or with the planet\'s orbit.',
    ],
    build: circumbinaryUniverse,
  },
  {
    id: 'three-body',
    title: 'The three-body problem: figure-eight',
    category: 'Stars and chaos',
    summary: 'Three equal stars chase each other around a single figure-eight curve.',
    science: [
      'Two bodies always move on conic sections. Add a third and no general formula exists: the motion must be computed step by step and is usually chaotic.',
      'A few special periodic solutions are known. This one, found numerically by Moore in 1993 and proved to exist by Chenciner and Montgomery in 2000, has three equal masses following the same figure-eight path, a third of a period apart.',
      'It is stable against small disturbances, which is unusual. With Sun-like stars 1 AU apart its period is 368 days.',
    ],
    watch: [
      'Turn on trails: all three stars trace the same curve.',
      'Press "Perturb by 1 %" and watch how long the pattern holds before it unravels into a binary and an escaper.',
      'The energy chart is the honest measure of numerical quality here: it should stay near 10⁻¹⁵.',
    ],
    limitations: [
      'The validation suite checks that the choreography repeats to one part in a million over ten periods.',
      'After a perturbation the long-term outcome is chaotic: rounding at the 16th digit eventually changes which star is ejected. The qualitative result — break-up — is robust; the details are not.',
      'Tidal disruption is switched off so close stellar passes do not shred the stars.',
    ],
    actions: [
      { id: 'exact', label: 'Exact figure-eight', description: 'Restart from the exact initial conditions.', run: (api) => api.loadUniverse(figureEightUniverse(0)) },
      { id: 'perturb', label: 'Perturb by 1 %', description: 'Restart with one star\'s speed changed by one percent.', run: (api) => api.loadUniverse(figureEightUniverse(0.01)) },
      { id: 'perturb-big', label: 'Perturb by 5 %', description: 'A larger kick: the choreography falls apart quickly.', run: (api) => api.loadUniverse(figureEightUniverse(0.05)) },
    ],
    build: () => figureEightUniverse(0),
  },
  {
    id: 'three-body-chaos',
    title: 'The three-body problem: chaos',
    category: 'Stars and chaos',
    summary: 'Burrau\'s Pythagorean problem: three stars released from rest end in an ejection.',
    science: [
      'Place masses of 3, 4 and 5 units at the corners of a 3-4-5 right triangle, each opposite the side of matching length, and let go. Burrau posed the problem in 1913; it was only solved numerically in 1967.',
      'The stars fall together, pass through a long series of close encounters, and finally the two heaviest form a tight binary that recoils one way while the lightest is ejected the other way. That ending — binary plus escaper — is the typical fate of triple systems.',
      'Momentum conservation makes the recoil visible: the centre of mass never moves.',
    ],
    watch: [
      'The step size in the status bar collapses during close passes and recovers afterwards: that is adaptive time-stepping at work.',
      'The event log reports when a star becomes unbound.',
      'Reset and change one mass by a tiny amount: the sequence of encounters changes completely.',
    ],
    limitations: [
      'The stars are treated as points that never collide (collisions and tidal disruption are off); with real stellar radii at this scale two of them would merge.',
      'The system is chaotic. This integration is accurate to round-off (see the energy chart), but round-off itself is amplified exponentially, so details after many encounters depend on the last digit.',
    ],
    build: pythagoreanUniverse,
  },
  {
    id: 'slingshot',
    title: 'Gravitational slingshot',
    category: 'Orbital mechanics',
    summary: 'A probe steals orbital energy from Jupiter and leaves the Solar System.',
    science: [
      'In Jupiter\'s frame a passing probe arrives and leaves at the same speed; only its direction changes. But Jupiter is moving at 13 km/s around the Sun, so in the Sun\'s frame turning the probe\'s velocity toward Jupiter\'s direction of travel adds speed.',
      'The probe gains energy and Jupiter loses exactly the same amount, slowing by an immeasurable 10⁻²⁴ of its speed. Passing behind the planet speeds the probe up; passing in front slows it down.',
      'The probe was launched at 39.3 km/s, too slow to escape the Sun. After the flyby it exceeds the local escape speed and is on a hyperbolic path out of the Solar System, as Voyager 1 and 2 were.',
    ],
    watch: [
      'The speed chart shows the probe slowing as it climbs away from the Sun, then jumping at the flyby.',
      'Select the probe before and after: its orbit about the Sun changes from bound (e < 1) to unbound (e > 1).',
      'Turn on the N-body prediction to see the planned path, then nudge the probe\'s velocity by a few metres per second early on and watch the flyby change.',
    ],
    limitations: [
      'Planets are on circular, coplanar orbits and the launch from Earth is represented only by an initial velocity outside Earth\'s sphere of influence.',
      'The encounter geometry was chosen by an automatic search with the same integrator when the scenario was built; nothing about the flyby itself is scripted.',
      'No thrust, no radiation pressure, no planetary atmosphere.',
    ],
    build: slingshotUniverse,
  },
  {
    id: 'lagrange',
    title: 'Stability of the Lagrange points',
    category: 'Orbital mechanics',
    summary: 'Five probes at the five equilibrium points of Sun and Jupiter, seen in the rotating frame.',
    science: [
      'In the frame that rotates with Jupiter there are five points where the pull of the Sun, the pull of Jupiter and the centrifugal force balance. A probe placed at one with the right velocity stays put, in principle.',
      'L1, L2 and L3 lie on the Sun–Jupiter line and are unstable. At L1 and L2 any small error grows by a factor of e every 0.06 orbits; L3 is fifty times gentler. L4 and L5, 60° ahead of and behind Jupiter, are stable provided the Sun is more than 24.96 times heavier than the planet. Objects near them librate along tadpole-shaped paths.',
      'Thousands of real asteroids, the Trojans, are trapped at Jupiter\'s L4 and L5.',
    ],
    watch: [
      'The view co-rotates with Jupiter, so Jupiter stays fixed. The L1 and L2 probes leave within a few orbits (one usually drops into a loose orbit around Jupiter, the other escapes outward); the L3 probe takes on the order of a hundred orbits before it wanders off along a horseshoe path; the L4 and L5 probes and the green Trojan clouds stay.',
      'Press "Jupiter × 50": the mass ratio drops below 24.96 and the Trojans are lost.',
      'Switch the reference frame to inertial in View settings to see the same motion as ordinary orbits.',
      'Turn on Lagrange point markers with a planet selected.',
    ],
    limitations: [
      'Jupiter is on an exactly circular orbit here; with the real eccentricity (0.048) and Saturn present the Trojan region is smaller but still stable.',
      'The probes start exactly at the equilibrium points computed for the circular restricted problem; their departure is seeded by round-off and the finite mass of Jupiter\'s orbit correction.',
      'Trojan-cloud particles are massless tracers.',
    ],
    actions: [
      { id: 'normal', label: 'Real Jupiter', description: 'Restart with Jupiter\'s true mass (mass ratio 1047).', run: (api) => api.loadUniverse(lagrangeUniverse(1)) },
      { id: 'heavy', label: 'Jupiter × 50', description: 'Restart with a 50-times heavier Jupiter (mass ratio 21, below the stability limit).', run: (api) => api.loadUniverse(lagrangeUniverse(50)) },
    ],
    build: () => lagrangeUniverse(1),
  },
  {
    id: 'mercury-precession',
    title: "Mercury's perihelion precession",
    category: 'Orbital mechanics',
    summary: 'With general relativity Mercury\'s ellipse turns by 43 arcseconds per century. Without it, not at all.',
    science: [
      'In Newtonian gravity a single planet around a star retraces the same ellipse forever. Mercury\'s ellipse is observed to rotate by 574 arcseconds per century; the pull of the other planets explains 531 of them.',
      'The missing 43″ was the first triumph of general relativity. To first order, relativity adds a small extra attraction that grows faster than 1/r² near the Sun, advancing the perihelion by 6πGM / (c² a (1 − e²)) per orbit: 0.1035″ per orbit, 42.98″ per century.',
      'This scenario starts with only the Sun and Mercury and relativity on. The chart tracks the longitude of perihelion; its slope is the precession rate.',
    ],
    watch: [
      'Run for a few centuries and compare the fitted slope with 42.98″ per century.',
      'Press "Relativity off": the slope drops to zero.',
      'Press "Exaggerate × 100,000" to make the rosette visible: the speed of light is reduced to 948 km/s so the same physics turns the orbit by about 3° every lap.',
      'Press "Add the planets" to recover the full 570-odd arcseconds per century.',
    ],
    limitations: [
      'Only the leading (first post-Newtonian) correction for the Sun\'s field is included, which is accurate to parts in 10⁸ for the real Solar System. It is not full general relativity.',
      'With the speed of light scaled down the expansion parameter v/c reaches 0.06, so the exaggerated orbit is illustrative rather than exact.',
      'The Sun\'s oblateness, which adds about 0.03″ per century, is not modelled.',
      'The validation suite checks the two-body rate against 42.98″ per century to within 1 %.',
    ],
    actions: [
      { id: 'gr-on', label: 'Relativity on', description: 'First-order general relativity with the real speed of light.', run: (api) => api.setConfig({ gr: true, cScale: 1 }) },
      { id: 'gr-off', label: 'Relativity off', description: 'Pure Newtonian gravity.', run: (api) => api.setConfig({ gr: false }) },
      { id: 'gr-x', label: 'Exaggerate × 100,000', description: 'Reduce the speed of light by √100,000 so the precession is visible.', run: (api) => api.setConfig({ gr: true, cScale: 1 / Math.sqrt(1e5) }) },
      { id: 'planets', label: 'Add the planets', description: 'Restart with all eight planets and relativity on.', run: (api) => api.loadUniverse(mercuryUniverse(true, true, 1)) },
    ],
    build: () => mercuryUniverse(false, true, 1),
  },
  {
    id: 'kepler-laws',
    title: "Kepler's laws and other gravities",
    category: 'Orbital mechanics',
    summary: 'Four planets with the same semi-major axis and very different shapes share one period.',
    science: [
      'Kepler\'s third law says the period depends only on the semi-major axis: T² = 4π² a³ / GM. The four planets here all have a = 1 AU and eccentricities 0, 0.3, 0.6 and 0.85. They return to their starting points together after exactly one year.',
      'The second law — equal areas in equal times — is why the eccentric ones race through perihelion and crawl through aphelion.',
      'Closed ellipses are special. Bertrand\'s theorem states that only two force laws give closed orbits for every starting condition: the inverse square and the linear spring. Change the exponent in Physics settings and the ellipses open into rosettes.',
    ],
    watch: [
      'Pause after exactly one year: all four planets are back where they began.',
      'In Physics settings switch the force law to "power law" and set the exponent to 2.1, then 1.9. Watch the perihelia rotate in opposite directions.',
      'Double the gravitational constant: every period shortens by √2.',
    ],
    limitations: [
      'The four bodies have the mass and size of Ceres so that they barely disturb each other; with real planetary masses on crossing orbits they would scatter.',
      'With a non-Newtonian force law the osculating elements shown in the inspector still assume an inverse-square orbit, so they oscillate. The Wisdom–Holman integrator is unavailable in that case.',
    ],
    build: () => {
      const b = new UniverseBuilder();
      const sun = b.add(catalogBody('Sun'));
      const specs: [string, number, string, number][] = [['Circular', 0, '#8fd0ff', 0], ['Mild', 0.3, '#8fe3a8', 0.9], ['Eccentric', 0.6, '#ffe27a', 2.2], ['Extreme', 0.85, '#ff9a8f', 3.7]];
      for (const [name, e, color, w] of specs) {
        b.orbit({ name, kind: 'planet', mass: 9.4e20, radius: 4.7e5, color, albedo: 0.3, visual: { style: 'rocky', seed: Math.round(e * 100) + 3, palette: ['#2b2b30', color, '#ffffff'] } }, sun, { a: AU, e, argPeri: w, meanAnomaly: 0 });
      }
      b.toBarycentric();
      return b.build("Kepler's laws", { integrator: 'ias15' }, {
        scenarioId: 'kepler-laws',
        view: { focus: 'Sun', select: 'Extreme', distance: 5.2 * AU, elevation: 1.35, azimuth: -1.57, rate: 20 * DAY, scaleMode: 'enhanced', trails: true, charts: ['element:Extreme:period', 'element:Extreme:lonPeri'] },
      });
    },
  },
];

export function scenarioById(id: string): Scenario | undefined { return SCENARIOS.find((s) => s.id === id); }
