/**
 * Live read-outs for the inspector: everything shown about one body, computed from the latest
 * physics frame. Pure functions of (frame, body list, configuration) — no React here.
 */
import { client } from '../../app/runtime';
import { useStore } from '../../app/store';
import {
  density, effectiveTemperature, equilibriumTemperature, escapeVelocity, findPrimary, hillRadius, irradiance, rocheLimit,
  schwarzschildRadius, surfaceGravity, tidalAcceleration, type Primary, type StateView,
} from '../../physics/analysis';
import { GR_OFF, makeForceModel, pairForceScalar, pairPotential, type ForceModel } from '../../physics/forces';
import { stateToElements, type OrbitalElements } from '../../physics/kepler';
import type { BodyKind, PhysicsConfig, Vec3 } from '../../physics/types';
import type { BodyInfo, Frame } from '../../sim/protocol';

export interface Live {
  frame: Frame;
  view: StateView;
  bodies: BodyInfo[];
  lum: (number | undefined)[];
  config: PhysicsConfig;
  fm: ForceModel;
}

let cacheVersion = -1;
let cacheM = new Float64Array(0);
let cacheR = new Float64Array(0);
let cacheLum: (number | undefined)[] = [];
let fmCfg: PhysicsConfig | null = null;
let fmCache: ForceModel | null = null;

/** Latest consistent frame + body list, or null while a structure change is in flight. */
export function getLive(): Live | null {
  const f = client.frame, st = client.structure;
  if (!f || !st || f.structureVersion !== st.version || f.n !== client.bodies.length) return null;
  const bodies = client.bodies;
  if (cacheVersion !== st.version || cacheM.length < bodies.length) {
    cacheVersion = st.version;
    if (cacheM.length < bodies.length) { cacheM = new Float64Array(bodies.length * 2 + 8); cacheR = new Float64Array(bodies.length * 2 + 8); }
    cacheLum = [];
    for (let i = 0; i < bodies.length; i++) { cacheM[i] = bodies[i].mass; cacheR[i] = bodies[i].radius; cacheLum[i] = bodies[i].luminosity; }
  }
  const config = useStore.getState().config;
  if (fmCfg !== config || !fmCache) { fmCfg = config; fmCache = makeForceModel(config, GR_OFF); }
  return { frame: f, view: { n: f.n, m: cacheM, R: cacheR, x: f.pos, v: f.vel }, bodies, lum: cacheLum, config, fm: fmCache };
}

export function defaultAlbedo(kind: BodyKind): number {
  switch (kind) {
    case 'comet': return 0.04;
    case 'asteroid': case 'fragment': return 0.1;
    case 'moon': return 0.12;
    case 'star': case 'blackhole': return 0;
    default: return 0.3;
  }
}

export interface Pull { id: number; name: string; accel: number; share: number }

export interface BodyReport {
  index: number;
  info: BodyInfo;
  time: number;
  pos: Vec3; vel: Vec3; acc: Vec3;
  speed: number; accMag: number; force: number;
  density: number; gravity: number; vesc: number;
  teff: number | null;
  rs: number | null;
  albedo: number; teq: number; irradiance: number;
  primary: (Primary & { name: string; id: number; partnerName: string | null }) | null;
  /** State relative to the primary. */
  rel: { pos: Vec3; vel: Vec3; dist: number; speed: number } | null;
  el: OrbitalElements | null;
  mu: number;
  hill: number | null;
  roche: number | null;
  tidal: number | null;
  vcirc: number | null; vescLocal: number | null; vinf: number | null;
  pulls: Pull[];
  /** Kinetic energy in the barycentric frame, pair potential energy with every other body, and their sum. */
  ke: number; pe: number;
  /** Two-body orbital energy about the primary (reduced mass × specific energy). */
  eorb: number | null;
  /** Velocity of the centre of mass of the whole system. */
  vcm: Vec3;
}

export function bodyReport(id: number, live: Live | null = getLive()): BodyReport | null {
  if (!live) return null;
  const i = client.indexOf(id);
  if (i < 0 || i >= live.frame.n) return null;
  const { frame: f, view, bodies, config, fm } = live;
  const info = bodies[i];
  const k = i * 3;
  const pos: Vec3 = [f.pos[k], f.pos[k + 1], f.pos[k + 2]];
  const vel: Vec3 = [f.vel[k], f.vel[k + 1], f.vel[k + 2]];
  const acc: Vec3 = [f.acc[k] ?? 0, f.acc[k + 1] ?? 0, f.acc[k + 2] ?? 0];
  const G = config.G;
  const m = info.mass, R = info.radius;

  // Centre-of-mass velocity, pulls and potential energy in one pass.
  let M = 0, px = 0, py = 0, pz = 0, pe = 0, asum = 0;
  const pulls: Pull[] = [];
  for (let j = 0, j3 = 0; j < f.n; j++, j3 += 3) {
    const mj = bodies[j].mass;
    M += mj; px += mj * f.vel[j3]; py += mj * f.vel[j3 + 1]; pz += mj * f.vel[j3 + 2];
    if (j === i || !(mj > 0)) continue;
    const dx = f.pos[j3] - pos[0], dy = f.pos[j3 + 1] - pos[1], dz = f.pos[j3 + 2] - pos[2];
    const r2 = dx * dx + dy * dy + dz * dz;
    if (!(r2 > 0)) continue;
    const a = Math.abs(pairForceScalar(fm, r2)) * mj * Math.sqrt(r2);
    asum += a;
    pe += m * mj * pairPotential(fm, r2);
    if (pulls.length < 3 || a > pulls[pulls.length - 1].accel) {
      pulls.push({ id: bodies[j].id, name: bodies[j].name, accel: a, share: 0 });
      pulls.sort((p, q) => q.accel - p.accel);
      if (pulls.length > 3) pulls.length = 3;
    }
  }
  for (const p of pulls) p.share = asum > 0 ? p.accel / asum : 0;
  const vcm: Vec3 = M > 0 ? [px / M, py / M, pz / M] : [0, 0, 0];
  const ke = 0.5 * m * ((vel[0] - vcm[0]) ** 2 + (vel[1] - vcm[1]) ** 2 + (vel[2] - vcm[2]) ** 2);

  const p = findPrimary(view, G, i);
  let primary: BodyReport['primary'] = null;
  let rel: BodyReport['rel'] = null;
  let el: OrbitalElements | null = null;
  let mu = 0, hill: number | null = null, roche: number | null = null, tidal: number | null = null;
  let vcirc: number | null = null, vescLocal: number | null = null, vinf: number | null = null, eorb: number | null = null;
  if (p.index >= 0 && p.index < f.n) {
    primary = { ...p, name: bodies[p.index].name, id: bodies[p.index].id, partnerName: p.partner >= 0 ? bodies[p.partner].name : null };
    const rp: Vec3 = [pos[0] - p.pos[0], pos[1] - p.pos[1], pos[2] - p.pos[2]];
    const rv: Vec3 = [vel[0] - p.vel[0], vel[1] - p.vel[1], vel[2] - p.vel[2]];
    const dist = Math.hypot(rp[0], rp[1], rp[2]);
    rel = { pos: rp, vel: rv, dist, speed: Math.hypot(rv[0], rv[1], rv[2]) };
    mu = G * (p.mass + m);
    if (mu > 0 && dist > 0) {
      el = stateToElements(rp, rv, mu);
      vcirc = Math.sqrt(mu / dist);
      vescLocal = Math.sqrt(2 * mu / dist);
      vinf = el.energy > 0 ? Math.sqrt(2 * el.energy) : null;
      eorb = (p.mass + m > 0 ? (p.mass * m) / (p.mass + m) : 0) * el.energy;
      if (el.bound && m > 0) hill = hillRadius(el.a, el.e, m, p.mass);
      if (m > 0 && m < p.mass) roche = rocheLimit(config.rocheCoefficient, p.mass, m, R);
      tidal = tidalAcceleration(G, p.mass, R, dist);
    }
  }
  const albedo = info.albedo ?? defaultAlbedo(info.kind);
  return {
    index: i, info, time: f.time, pos, vel, acc,
    speed: Math.hypot(vel[0], vel[1], vel[2]),
    accMag: Math.hypot(acc[0], acc[1], acc[2]),
    force: m * Math.hypot(acc[0], acc[1], acc[2]),
    density: density(m, R), gravity: surfaceGravity(G, m, R), vesc: escapeVelocity(G, m, R),
    teff: info.luminosity ? effectiveTemperature(info.luminosity, R) : null,
    rs: info.kind === 'blackhole' || info.kind === 'star' ? schwarzschildRadius(G, m, config.cScale > 0 ? config.cScale : 1) : null,
    albedo, teq: equilibriumTemperature(view, live.lum, i, albedo), irradiance: irradiance(view, live.lum, i),
    primary, rel, el, mu, hill, roche, tidal, vcirc, vescLocal, vinf, pulls, ke, pe, eorb, vcm,
  };
}
