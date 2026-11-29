/**
 * Solar-system data and builder.
 *
 * Sources (all values typed in from published tables, no ephemeris files):
 *  - Planet orbits: JPL "Approximate Positions of the Planets", Keplerian elements at J2000 (Standish),
 *    valid 1800–2050 to within arcminutes. These are heliocentric elements of each planet system's
 *    barycentre; the Earth–Moon entry is the Earth–Moon barycentre.
 *  - GM values: JPL DE440 / satellite ephemerides (km³/s²).
 *  - Radii, rotation, albedos: NASA Planetary Fact Sheets.
 *  - Spin axes: IAU WGCCRE 2015 right ascension / declination of the north pole at J2000.
 *  - Moons: mean orbital elements about the planet, referred to the planet's equator (the Moon:
 *    ecliptic). Galilean moons use Lieske's mean longitudes so the Laplace resonance has the right
 *    phase; phases of other moons, dwarf planets and comets are approximate.
 */
import type { AtmosphereSpec, BodyKind, RingSpec, Vec3, VisualSpec } from '../physics/types';
import { AU, DAY, DEG, G_SI, L_SUN, OBLIQUITY_J2000, R_SUN, TWO_PI } from '../physics/constants';
import { UniverseBuilder, type BodyInit } from '../physics/builders';
import type { ElementInput } from '../physics/kepler';
import type { BodyState } from '../physics/types';

const KM = 1000;
const HOUR = 3600;

/** Convert an IAU pole (RA, Dec in degrees, equatorial J2000) to a unit vector in the ecliptic frame. */
export function poleFromRaDec(raDeg: number, decDeg: number): Vec3 {
  const ra = raDeg * DEG, dec = decDeg * DEG;
  const x = Math.cos(dec) * Math.cos(ra), y = Math.cos(dec) * Math.sin(ra), z = Math.sin(dec);
  const ce = Math.cos(OBLIQUITY_J2000), se = Math.sin(OBLIQUITY_J2000);
  return [x, y * ce + z * se, -y * se + z * ce];
}

/** Orthonormal basis whose z axis is `pole`; x is the ascending node of that equator on the ecliptic. */
export function equatorBasis(pole: Vec3): [Vec3, Vec3, Vec3] {
  const [px, py, pz] = pole;
  let ex: Vec3 = [-py, px, 0]; // ecliptic-z × pole
  let n = Math.hypot(ex[0], ex[1], ex[2]);
  if (n < 1e-9) { ex = [1, 0, 0]; n = 1; }
  ex = [ex[0] / n, ex[1] / n, ex[2] / n];
  const ey: Vec3 = [py * ex[2] - pz * ex[1], pz * ex[0] - px * ex[2], px * ex[1] - py * ex[0]];
  return [ex, ey, [px, py, pz]];
}

export interface CatalogEntry {
  name: string;
  kind: BodyKind;
  /** GM in km³/s². */
  gm: number;
  /** Mean radius in km. */
  radius: number;
  color: string;
  albedo?: number;
  luminosity?: number;
  /** Rotation period in hours (negative = retrograde). */
  rotation?: number;
  pole?: Vec3;
  style: string;
  atmosphere?: AtmosphereSpec;
  clouds?: number;
  rings?: RingSpec;
  palette?: string[];
}

const C = (e: CatalogEntry): CatalogEntry => e;

export const CATALOG = {
  Sun: C({ name: 'Sun', kind: 'star', gm: 132712440041.94, radius: 695700, color: '#ffd27a', luminosity: L_SUN, rotation: 609.12, pole: poleFromRaDec(286.13, 63.87), style: 'sun' }),
  Mercury: C({ name: 'Mercury', kind: 'planet', gm: 22031.86855, radius: 2439.7, color: '#b9aa9a', albedo: 0.068, rotation: 1407.6, pole: poleFromRaDec(281.01, 61.41), style: 'mercury' }),
  Venus: C({ name: 'Venus', kind: 'planet', gm: 324858.592, radius: 6051.8, color: '#ecd49c', albedo: 0.77, rotation: -5832.5, pole: poleFromRaDec(272.76, 67.16), style: 'venus', atmosphere: { color: '#f3dfae', density: 1.0, height: 0.03, sunset: '#ffb463' } }),
  Earth: C({ name: 'Earth', kind: 'planet', gm: 398600.435436, radius: 6371.0, color: '#6ea8ff', albedo: 0.306, rotation: 23.9344696, pole: poleFromRaDec(0, 90), style: 'earth', clouds: 0.55, atmosphere: { color: '#5d9bff', density: 0.9, height: 0.025, sunset: '#ff8a4a' } }),
  Moon: C({ name: 'Moon', kind: 'moon', gm: 4902.800066, radius: 1737.4, color: '#cfcfcf', albedo: 0.11, rotation: 655.72, pole: [0, 0, 1], style: 'moon' }),
  Mars: C({ name: 'Mars', kind: 'planet', gm: 42828.375214, radius: 3389.5, color: '#e0714f', albedo: 0.25, rotation: 24.6229, pole: poleFromRaDec(317.681, 52.887), style: 'mars', atmosphere: { color: '#d9a27a', density: 0.25, height: 0.02, sunset: '#6fa3d8' } }),
  Jupiter: C({ name: 'Jupiter', kind: 'planet', gm: 126686531.9, radius: 69911, color: '#d9b38c', albedo: 0.343, rotation: 9.925, pole: poleFromRaDec(268.057, 64.495), style: 'jupiter', atmosphere: { color: '#e6c9a3', density: 0.35, height: 0.012 } }),
  Saturn: C({ name: 'Saturn', kind: 'planet', gm: 37931206.2, radius: 58232, color: '#e8d5a3', albedo: 0.342, rotation: 10.656, pole: poleFromRaDec(40.589, 83.537), style: 'saturn', atmosphere: { color: '#f0deb0', density: 0.3, height: 0.012 }, rings: { inner: 1.15, outer: 2.35, style: 'saturn', opacity: 1 } }),
  Uranus: C({ name: 'Uranus', kind: 'planet', gm: 5793951.3, radius: 25362, color: '#9fe3e6', albedo: 0.3, rotation: -17.24, pole: poleFromRaDec(257.311, -15.175), style: 'uranus', atmosphere: { color: '#b5f1f2', density: 0.4, height: 0.015 }, rings: { inner: 1.64, outer: 2.02, style: 'faint', opacity: 0.35 } }),
  Neptune: C({ name: 'Neptune', kind: 'planet', gm: 6835100, radius: 24622, color: '#5b7fff', albedo: 0.29, rotation: 16.11, pole: poleFromRaDec(299.36, 43.46), style: 'neptune', atmosphere: { color: '#7d9dff', density: 0.45, height: 0.015 } }),
  Pluto: C({ name: 'Pluto', kind: 'dwarf', gm: 869.6, radius: 1188.3, color: '#cdb59c', albedo: 0.72, rotation: -153.2935, pole: poleFromRaDec(132.993, -6.163), style: 'pluto', atmosphere: { color: '#9cc0e6', density: 0.12, height: 0.03 } }),
  Charon: C({ name: 'Charon', kind: 'moon', gm: 105.88, radius: 606, color: '#a39a92', albedo: 0.25, rotation: -153.2935, style: 'rocky', palette: ['#4b4743', '#8d857d', '#b8b0a6'] }),
  Ceres: C({ name: 'Ceres', kind: 'dwarf', gm: 62.6284, radius: 469.7, color: '#a9a39a', albedo: 0.034, rotation: 9.074, style: 'rocky', palette: ['#3d3b38', '#6f6b65', '#a19b92'] }),
  Eris: C({ name: 'Eris', kind: 'dwarf', gm: 1108, radius: 1163, color: '#e8e6e0', albedo: 0.96, rotation: 378.9, style: 'ice', palette: ['#a9a8a4', '#dcdad4', '#f7f6f2'] }),
  Haumea: C({ name: 'Haumea', kind: 'dwarf', gm: 267.4, radius: 780, color: '#dcdcdc', albedo: 0.51, rotation: 3.9155, style: 'ice', palette: ['#8f8f93', '#cfcfd3', '#f1f1f4'] }),
  Makemake: C({ name: 'Makemake', kind: 'dwarf', gm: 207, radius: 715, color: '#d9b79f', albedo: 0.74, rotation: 22.83, style: 'ice', palette: ['#8a6a58', '#c79f86', '#ead2c0'] }),
  Io: C({ name: 'Io', kind: 'moon', gm: 5959.9155, radius: 1821.6, color: '#e9d36a', albedo: 0.63, rotation: 42.459, style: 'io' }),
  Europa: C({ name: 'Europa', kind: 'moon', gm: 3202.7121, radius: 1560.8, color: '#d9cdb5', albedo: 0.67, rotation: 85.228, style: 'europa' }),
  Ganymede: C({ name: 'Ganymede', kind: 'moon', gm: 9887.8328, radius: 2631.2, color: '#a89c8c', albedo: 0.43, rotation: 171.709, style: 'ganymede' }),
  Callisto: C({ name: 'Callisto', kind: 'moon', gm: 7179.2834, radius: 2410.3, color: '#7d7468', albedo: 0.17, rotation: 400.536, style: 'callisto' }),
  Titan: C({ name: 'Titan', kind: 'moon', gm: 8978.14, radius: 2574.7, color: '#e3a857', albedo: 0.22, rotation: 382.69, style: 'titan', atmosphere: { color: '#e8a54d', density: 0.9, height: 0.08, sunset: '#b9722a' } }),
  Rhea: C({ name: 'Rhea', kind: 'moon', gm: 153.94, radius: 763.8, color: '#cfcac4', albedo: 0.7, rotation: 108.42, style: 'ice', palette: ['#8b8782', '#c4c0ba', '#eeebe6'] }),
  Dione: C({ name: 'Dione', kind: 'moon', gm: 73.116, radius: 561.4, color: '#d5d2cc', albedo: 0.7, rotation: 65.69, style: 'ice', palette: ['#8f8c88', '#c9c6c1', '#f1efeb'] }),
  Tethys: C({ name: 'Tethys', kind: 'moon', gm: 41.21, radius: 531.1, color: '#e2e0dc', albedo: 0.8, rotation: 45.31, style: 'ice', palette: ['#9a9895', '#d6d4d0', '#f6f5f2'] }),
  Iapetus: C({ name: 'Iapetus', kind: 'moon', gm: 120.5, radius: 734.5, color: '#9c8f7c', albedo: 0.3, rotation: 1903.9, style: 'rocky', palette: ['#2d2620', '#8a7b68', '#e6e0d6'] }),
  Titania: C({ name: 'Titania', kind: 'moon', gm: 228.2, radius: 788.4, color: '#b8b0a6', albedo: 0.17, rotation: 208.94, style: 'ice', palette: ['#6a645d', '#a69e94', '#d6d0c7'] }),
  Oberon: C({ name: 'Oberon', kind: 'moon', gm: 192.4, radius: 761.4, color: '#a89c92', albedo: 0.14, rotation: 323.12, style: 'ice', palette: ['#5a524b', '#978b80', '#c9beb3'] }),
  Ariel: C({ name: 'Ariel', kind: 'moon', gm: 86.4, radius: 578.9, color: '#c9c5bf', albedo: 0.23, rotation: 60.49, style: 'ice', palette: ['#77736e', '#b7b3ad', '#e5e2dd'] }),
  Umbriel: C({ name: 'Umbriel', kind: 'moon', gm: 81.5, radius: 584.7, color: '#8c8883', albedo: 0.1, rotation: 99.46, style: 'ice', palette: ['#45423f', '#7c7873', '#a9a5a0'] }),
  Triton: C({ name: 'Triton', kind: 'moon', gm: 1427.6, radius: 1353.4, color: '#d9c7c2', albedo: 0.76, rotation: -141.04, style: 'ice', palette: ['#927f7a', '#cdb9b4', '#f1e4e0'] }),
  Halley: C({ name: 'Halley', kind: 'comet', gm: 1.47e-5, radius: 5.5, color: '#9fe8ff', albedo: 0.04, style: 'comet' }),
  HaleBopp: C({ name: 'Hale–Bopp', kind: 'comet', gm: 8.7e-4, radius: 30, color: '#b9f0ff', albedo: 0.04, style: 'comet' }),
  Encke: C({ name: 'Encke', kind: 'comet', gm: 4.7e-6, radius: 2.4, color: '#a8f5e0', albedo: 0.05, style: 'comet' }),
} as const;

export type CatalogName = keyof typeof CATALOG;

/** Turn a catalogue entry into a body description (without a state vector). */
export function catalogBody(key: CatalogName, _G = G_SI, overrides: Partial<BodyInit> = {}): BodyInit {
  const e: CatalogEntry = CATALOG[key];
  const visual: VisualSpec = {
    style: e.style, atmosphere: e.atmosphere, clouds: e.clouds, rings: e.rings, pole: e.pole, palette: e.palette,
    rotationPeriod: e.rotation !== undefined ? e.rotation * HOUR : undefined,
  };
  return {
    name: e.name, kind: e.kind, mass: e.gm * 1e9 / G_SI, radius: e.radius * KM, color: e.color,
    albedo: e.albedo, luminosity: e.luminosity, visual, ...overrides,
  };
}

/** Heliocentric elements at J2000: a (AU), e, I (deg), L (deg), long. of perihelion (deg), long. of node (deg). */
export const PLANET_ELEMENTS: Record<string, [number, number, number, number, number, number]> = {
  Mercury: [0.38709927, 0.20563593, 7.00497902, 252.2503235, 77.45779628, 48.33076593],
  Venus: [0.72333566, 0.00677672, 3.39467605, 181.9790995, 131.60246718, 76.67984255],
  Earth: [1.00000261, 0.01671123, -0.00001531, 100.46457166, 102.93768193, 0.0],
  Mars: [1.52371034, 0.0933941, 1.84969142, -4.55343205, -23.94362959, 49.55953891],
  Jupiter: [5.202887, 0.04838624, 1.30439695, 34.39644051, 14.72847983, 100.47390909],
  Saturn: [9.53667594, 0.05386179, 2.48599187, 49.95424423, 92.59887831, 113.66242448],
  Uranus: [19.18916464, 0.04725744, 0.77263783, 313.23810451, 170.9542763, 74.01692503],
  Neptune: [30.06992276, 0.00859048, 1.77004347, -55.12002969, 44.96476227, 131.78422574],
  Pluto: [39.48211675, 0.2488273, 17.14001206, 238.92903833, 224.06891629, 110.30393684],
};

/** [a (AU), e, i, node, arg. periapsis, mean anomaly at J2000] in degrees (heliocentric, ecliptic). */
const SMALL_BODY_ELEMENTS: Record<string, [number, number, number, number, number, number]> = {
  Ceres: [2.7663, 0.0784, 10.583, 80.494, 73.9, 6.1],
  Eris: [67.86, 0.4407, 44.04, 35.95, 151.64, 192.8],
  Haumea: [43.18, 0.195, 28.21, 122.1, 239.0, 192.0],
  Makemake: [45.43, 0.161, 28.98, 79.6, 294.8, 141.5],
  Halley: [17.834, 0.96714, 162.26, 58.42, 111.33, 66.4],
  HaleBopp: [186.0, 0.9951, 89.4, 282.47, 130.59, 0.3907],
  Encke: [2.215, 0.848, 11.78, 334.57, 186.54, -75.3],
};

/**
 * Osculating semi-major axis of the Moon at J2000 (km). The familiar 384,400 km is a long-term
 * mean; the instantaneous two-body value swings by about ±1 % under the Sun's pull. This value is
 * calibrated so that the simulated sidereal month averages 27.3217 days (see tests/solar.test.ts).
 */
export let MOON_A_KM = 381831;
/** Calibration hook used by the tuning script. */
export function setMoonA(km: number): void { MOON_A_KM = km; MOONS.Earth[0].a = km; }

interface MoonSpec { key: CatalogName; a: number; e: number; i: number; node?: number; argPeri?: number; M: number; ecliptic?: boolean }

/** Days from the epoch of Lieske's Galilean theory (JD 2443000.5) to J2000. */
const LIESKE_DT = 2451545.0 - 2443000.5;
const galL = (l0: number, rate: number) => (l0 + rate * LIESKE_DT) % 360;

/** Moon orbits: a in km, angles in degrees. Referred to the planet's equator unless `ecliptic`. */
const MOONS: Record<string, MoonSpec[]> = {
  Earth: [{ key: 'Moon', a: MOON_A_KM, e: 0.0549, i: 5.145, node: 125.08, argPeri: 318.15, M: 135.27, ecliptic: true }],
  Jupiter: [
    { key: 'Io', a: 421800, e: 0.0041, i: 0.036, M: galL(106.07719, 203.48895579) },
    { key: 'Europa', a: 671100, e: 0.0094, i: 0.466, M: galL(175.73161, 101.374724735) },
    { key: 'Ganymede', a: 1070400, e: 0.0013, i: 0.177, M: galL(120.55883, 50.317609207) },
    { key: 'Callisto', a: 1882700, e: 0.0074, i: 0.192, M: galL(84.44459, 21.571071177) },
  ],
  Saturn: [
    { key: 'Tethys', a: 294619, e: 0.0001, i: 1.12, M: 190 },
    { key: 'Dione', a: 377396, e: 0.0022, i: 0.019, M: 320 },
    { key: 'Rhea', a: 527108, e: 0.0013, i: 0.345, M: 75 },
    { key: 'Titan', a: 1221870, e: 0.0288, i: 0.348, argPeri: 180, M: 163 },
    { key: 'Iapetus', a: 3560820, e: 0.0286, i: 15.47, node: 75, argPeri: 275, M: 200 },
  ],
  Uranus: [
    { key: 'Ariel', a: 191020, e: 0.0012, i: 0.26, M: 40 },
    { key: 'Umbriel', a: 266000, e: 0.0039, i: 0.205, M: 150 },
    { key: 'Titania', a: 435910, e: 0.0011, i: 0.34, M: 260 },
    { key: 'Oberon', a: 583520, e: 0.0014, i: 0.058, M: 100 },
  ],
  Neptune: [{ key: 'Triton', a: 354759, e: 0.000016, i: 156.865, M: 60 }],
  Pluto: [{ key: 'Charon', a: 19591, e: 0.0002, i: 0.08, M: 30 }],
};

export interface SolarSystemOptions {
  moons?: boolean;
  dwarfs?: boolean;
  comets?: boolean;
  /** Number of main-belt test particles. */
  belt?: number;
  /** Number of Jupiter Trojan test particles. */
  trojans?: number;
  /** Number of Kuiper-belt test particles. */
  kuiper?: number;
  /** Limit to these planets (default: all eight). */
  planets?: string[];
  G?: number;
}

const ALL_PLANETS = ['Mercury', 'Venus', 'Earth', 'Mars', 'Jupiter', 'Saturn', 'Uranus', 'Neptune'];

function helioElements(name: string): ElementInput {
  const [a, e, I, L, lp, node] = PLANET_ELEMENTS[name];
  return { a: a * AU, e, i: I * DEG, lonAscNode: node * DEG, argPeri: (lp - node) * DEG, meanAnomaly: (L - lp) * DEG };
}

/**
 * Place a planet and its moons so that their common barycentre sits on the planet's heliocentric
 * orbit (which is what the JPL elements describe).
 */
function addSystem(b: UniverseBuilder, sun: BodyState, planetKey: CatalogName, el: ElementInput, withMoons: boolean): BodyState {
  const specs = withMoons ? MOONS[planetKey] ?? [] : [];
  const planetInit = catalogBody(planetKey, b.G);
  // Without explicit moons, lump their mass into the planet so the system's GM is still right.
  if (!withMoons) {
    for (const mspec of MOONS[planetKey] ?? []) planetInit.mass += catalogBody(mspec.key, b.G).mass;
  }
  const sysMass = planetInit.mass + specs.reduce((s, m) => s + catalogBody(m.key, b.G).mass, 0);
  // Barycentre on the heliocentric orbit.
  const bary = b.orbit({ ...planetInit, mass: sysMass }, sun, el);
  b.bodies.pop();
  const planet = b.add({ ...planetInit, pos: [...bary.pos] as Vec3, vel: [...bary.vel] as Vec3 });
  if (!specs.length) return planet;
  const basis = equatorBasis(planetInit.visual?.pole ?? [0, 0, 1]);
  const made: BodyState[] = [];
  for (const ms of specs) {
    const moonInit = catalogBody(ms.key, b.G);
    if (ms.key !== 'Moon' && moonInit.visual) moonInit.visual.pole = planetInit.visual?.pole; // tidally locked, aligned spin
    made.push(b.orbit(moonInit, planet, {
      a: ms.a * KM, e: ms.e, i: ms.i * DEG, lonAscNode: (ms.node ?? 0) * DEG, argPeri: (ms.argPeri ?? 0) * DEG, meanAnomaly: ms.M * DEG,
    }, ms.ecliptic ? undefined : basis));
  }
  // Shift the whole system so its barycentre (not the planet) is on the heliocentric orbit.
  const off = [0, 0, 0], voff = [0, 0, 0];
  for (const mb of made) for (let d = 0; d < 3; d++) { off[d] += mb.mass * (mb.pos[d] - planet.pos[d]); voff[d] += mb.mass * (mb.vel[d] - planet.vel[d]); }
  for (const body of [planet, ...made]) for (let d = 0; d < 3; d++) { body.pos[d] -= off[d] / sysMass; body.vel[d] -= voff[d] / sysMass; }
  return planet;
}

/** Kirkwood gaps (AU): mean-motion resonances with Jupiter that are depleted in the real belt. */
const KIRKWOOD = [2.065, 2.502, 2.825, 2.958, 3.279];

export function buildSolarSystem(opts: SolarSystemOptions = {}): UniverseBuilder {
  const o = { moons: true, dwarfs: true, comets: true, belt: 2500, trojans: 300, kuiper: 0, planets: ALL_PLANETS, ...opts };
  const b = new UniverseBuilder(o.G ?? G_SI);
  const sun = b.add(catalogBody('Sun', b.G));
  for (const name of o.planets) addSystem(b, sun, name as CatalogName, helioElements(name), o.moons);
  if (o.dwarfs) {
    addSystem(b, sun, 'Pluto', helioElements('Pluto'), o.moons);
    for (const key of ['Ceres', 'Eris', 'Haumea', 'Makemake'] as CatalogName[]) {
      const [a, e, i, node, w, M] = SMALL_BODY_ELEMENTS[key];
      b.orbit(catalogBody(key, b.G), sun, { a: a * AU, e, i: i * DEG, lonAscNode: node * DEG, argPeri: w * DEG, meanAnomaly: M * DEG });
    }
  }
  if (o.comets) {
    for (const key of ['Halley', 'HaleBopp', 'Encke'] as CatalogName[]) {
      const [a, e, i, node, w, M] = SMALL_BODY_ELEMENTS[key];
      b.orbit(catalogBody(key, b.G), sun, { a: a * AU, e, i: i * DEG, lonAscNode: node * DEG, argPeri: w * DEG, meanAnomaly: M * DEG });
    }
  }
  if (o.belt > 0) {
    b.belt(sun, o.belt, 2.1 * AU, 3.35 * AU, 0.16, 10 * DEG, 1234, 0, (a) => KIRKWOOD.some((g) => Math.abs(a / AU - g) < 0.022));
  }
  if (o.trojans > 0 && o.planets.includes('Jupiter')) {
    const jup = helioElements('Jupiter');
    const lonJ = (jup.lonAscNode ?? 0) + (jup.argPeri ?? 0) + (jup.meanAnomaly ?? 0);
    let s = 987654321;
    const r = () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; };
    const g = () => (r() + r() + r() - 1.5) / 1.5; // roughly normal in [-1, 1]
    for (let k = 0; k < o.trojans; k++) {
      const side = k % 5 < 3 ? 1 : -1; // the leading (L4) cloud is more populous
      const lon = lonJ + side * (60 + 14 * g()) * DEG;
      const node = TWO_PI * r();
      const e = 0.02 + 0.1 * r();
      const w = TWO_PI * r();
      b.particleOrbit(sun, { a: jup.a * (1 + 0.012 * g()), e, i: Math.abs(12 * g()) * DEG, lonAscNode: node, argPeri: w, meanAnomaly: lon - node - w }, 3);
    }
  }
  if (o.kuiper > 0) b.belt(sun, o.kuiper, 39 * AU, 48 * AU, 0.1, 8 * DEG, 4321, 2);
  b.toBarycentric();
  return b;
}

export const SOLAR_RADIUS = R_SUN;
export const DAY_SECONDS = DAY;
