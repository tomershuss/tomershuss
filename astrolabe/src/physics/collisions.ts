/**
 * Collision detection and outcomes, and tidal (Roche) disruption.
 *
 * Detection: sphere overlap at the end of each step, plus a swept test that finds the closest
 * approach of each pair during the step assuming straight relative motion (catches fast, small
 * bodies that would otherwise tunnel through a target between steps).
 *
 * Outcomes (PhysicsConfig.collisions):
 *   merge     perfectly inelastic: one body with the combined mass, momentum and volume.
 *   fragment  simplified Leinhardt & Stewart (2012) scaling: the largest remnant keeps
 *             M_lr = M_tot (1 − Q_R / 2 Q*_RD); the rest is ejected as fragments.
 *   bounce    hard-sphere impulse with a coefficient of restitution.
 *
 * Tidal disruption: a self-gravitating body closer to a heavier body than
 *   d_Roche = C · R_body · (M_primary / m_body)^(1/3)     (C = 2.44 for a fluid body)
 * is replaced by fragments that share its mass, momentum and volume. Their subsequent spreading
 * into an arc or ring is produced by the N-body tidal field, not scripted.
 */
import type { Simulation } from './simulation';
import { C_LIGHT } from './constants';
import { pairPotential } from './forces';
import type { BodyKind } from './types';

function schwarzschildRadius(sim: Simulation, mass: number): number {
  const c = C_LIGHT * (sim.cfg.cScale > 0 ? sim.cfg.cScale : 1);
  return 2 * sim.cfg.G * mass / (c * c);
}

const scratch = { inRoche: new Int32Array(0), q: new Float64Array(0), cb: new Float64Array(0), dead: new Uint8Array(0) };

/** Detect and resolve contacts and tidal disruptions after a step of signed length h. Returns true if the set of bodies changed. */
export function resolveEncounters(sim: Simulation, h: number): boolean {
  const n = sim.n;
  const cfg = sim.cfg;
  const mode = cfg.collisions;
  if (n < 2 || (mode === 'none' && !cfg.roche)) return false;
  // Reserve room up front so arrays are never reallocated while references are held below.
  sim.reserve(Math.max(cfg.maxBodies, n) + 64);
  const { m, R, x, v } = sim;
  if (scratch.inRoche.length < n) {
    scratch.inRoche = new Int32Array(n * 2); scratch.q = new Float64Array(n * 2); scratch.cb = new Float64Array(n * 2);
  }
  const { inRoche, q, cb } = scratch;
  const roche = cfg.roche;
  if (roche) {
    for (let i = 0; i < n; i++) { inRoche[i] = -1; cb[i] = Math.cbrt(m[i]); q[i] = cb[i] > 0 ? R[i] / cb[i] : 0; }
  }
  const C = cfg.rocheCoefficient;
  let contacts: number[] | null = null;
  let disrupt: number[] | null = null;
  const tLo = Math.min(-h, 0), tHi = Math.max(-h, 0);

  for (let i = 0, i3 = 0; i < n; i++, i3 += 3) {
    const xi = x[i3], yi = x[i3 + 1], zi = x[i3 + 2], Ri = R[i];
    for (let j = i + 1, j3 = i3 + 3; j < n; j++, j3 += 3) {
      const dx = x[j3] - xi, dy = x[j3 + 1] - yi, dz = x[j3 + 2] - zi;
      const r2 = dx * dx + dy * dy + dz * dz;
      const sumR = Ri + R[j];
      let hit = r2 < sumR * sumR;
      if (!hit && h !== 0) {
        const wx = v[j3] - v[i3], wy = v[j3 + 1] - v[i3 + 1], wz = v[j3 + 2] - v[i3 + 2];
        const w2 = wx * wx + wy * wy + wz * wz;
        if (w2 > 0) {
          const dw = dx * wx + dy * wy + dz * wz;
          const ts = -dw / w2;
          if (ts > tLo && ts < tHi && r2 - dw * dw / w2 < sumR * sumR) hit = true;
        }
      }
      if (hit && mode !== 'none') (contacts ??= []).push(i, j);
      if (roche) {
        const big = m[i] >= m[j] ? i : j, small = big === i ? j : i;
        if (m[small] > 0 && m[small] < 0.5 * m[big]) {
          const dR = C * q[small] * cb[big];
          if (r2 < dR * dR) {
            inRoche[small] = big;
            if (!hit && rocheEligible(sim, small)) (disrupt ??= []).push(small, big);
          }
        }
      }
    }
  }
  if (!contacts && !disrupt) return false;

  if (scratch.dead.length < cfg.maxBodies + n + 64) scratch.dead = new Uint8Array(cfg.maxBodies + n + 64);
  const dead = scratch.dead;
  dead.fill(0);
  const eBefore = sim.orbitalEnergy();
  let changed = false;

  if (contacts) {
    for (let k = 0; k < contacts.length; k += 2) {
      const i = contacts[k], j = contacts[k + 1];
      if (dead[i] || dead[j]) continue;
      // Fragments inside the same Roche zone cannot re-accrete: tides exceed their mutual gravity.
      if (roche && sim.meta[i].gen > 0 && sim.meta[j].gen > 0 && inRoche[i] >= 0 && inRoche[i] === inRoche[j]) continue;
      if (mode === 'bounce') { bounce(sim, i, j); continue; }
      if (mode === 'fragment' && fragmentCollision(sim, i, j, dead)) { changed = true; continue; }
      merge(sim, i, j, dead);
      changed = true;
    }
  }
  if (disrupt) {
    for (let k = 0; k < disrupt.length; k += 2) {
      const s = disrupt[k], big = disrupt[k + 1];
      if (dead[s] || dead[big]) continue;
      if (tidalDisrupt(sim, s, big, dead)) changed = true;
    }
  }
  if (changed) {
    sim.compact(dead);
    const eAfter = sim.orbitalEnergy();
    sim.eventEnergy += eBefore - eAfter;
    sim.structureVersion++;
  } else if (mode === 'bounce' && contacts) {
    // Inelastic bounces change the orbital energy without changing the body list.
    const eAfter = sim.orbitalEnergy();
    sim.eventEnergy += eBefore - eAfter;
    return true; // velocities changed: integrators must refresh
  }
  return changed;
}

function rocheEligible(sim: Simulation, i: number): boolean {
  const meta = sim.meta[i];
  if (meta.gen > 0) return false;
  if (meta.kind === 'blackhole' || meta.kind === 'spacecraft') return false;
  if (sim.R[i] < sim.cfg.rocheMinRadius) return false;
  if (sim.n + sim.cfg.rocheFragments > sim.cfg.maxBodies) return false;
  return true;
}

function relSpeed2(sim: Simulation, i: number, j: number): number {
  const v = sim.v, i3 = i * 3, j3 = j * 3;
  const wx = v[j3] - v[i3], wy = v[j3 + 1] - v[i3 + 1], wz = v[j3 + 2] - v[i3 + 2];
  return wx * wx + wy * wy + wz * wz;
}

/** Perfectly inelastic merger. The heavier body survives (a black hole always survives). */
function merge(sim: Simulation, i: number, j: number, dead: Uint8Array, quiet = false): number {
  const { m, R, x, v, meta } = sim;
  let s = m[i] >= m[j] ? i : j;
  if (meta[i].kind === 'blackhole' && meta[j].kind !== 'blackhole') s = i;
  else if (meta[j].kind === 'blackhole' && meta[i].kind !== 'blackhole') s = j;
  const o = s === i ? j : i;
  const ms = m[s], mo = m[o], M = ms + mo;
  const s3 = s * 3, o3 = o * 3;
  const w2 = relSpeed2(sim, i, j);
  const mu = M > 0 ? ms * mo / M : 0;
  const heat = 0.5 * mu * w2;
  if (M > 0) {
    for (let d = 0; d < 3; d++) {
      x[s3 + d] = (ms * x[s3 + d] + mo * x[o3 + d]) / M;
      v[s3 + d] = (ms * v[s3 + d] + mo * v[o3 + d]) / M;
    }
  }
  m[s] = M;
  R[s] = meta[s].kind === 'blackhole' ? Math.max(schwarzschildRadius(sim, M), R[s]) : Math.cbrt(R[s] ** 3 + R[o] ** 3);
  if (meta[s].kind === 'star' && meta[o].kind === 'star') meta[s].luminosity = (meta[s].luminosity ?? 0) + (meta[o].luminosity ?? 0);
  dead[o] = 1;
  sim.dissipated += heat;
  if (!quiet) {
    const both = meta[s].gen > 0 && meta[o].gen > 0;
    sim.pushEvent({
      type: 'merge', time: sim.time,
      message: both ? `Fragments re-accreted into ${meta[s].name}` : `${meta[o].name} collided with ${meta[s].name} and merged`,
      bodyIds: [meta[s].id, meta[o].id], pos: [x[s3], x[s3 + 1], x[s3 + 2]], energy: heat,
    }, both);
  }
  return s;
}

/**
 * Fragmenting collision. Returns false if the impact is gentle enough to be a simple merger
 * (the caller then merges).
 */
function fragmentCollision(sim: Simulation, i: number, j: number, dead: Uint8Array): boolean {
  const { m, R, x, v, meta, cfg } = sim;
  if (meta[i].kind === 'blackhole' || meta[j].kind === 'blackhole') return false;
  const mi = m[i], mj = m[j], M = mi + mj;
  if (!(M > 0) || mi === 0 || mj === 0) return false;
  const mu = mi * mj / M;
  const w2 = relSpeed2(sim, i, j);
  const QR = 0.5 * mu * w2 / M;                       // specific impact energy (J/kg)
  // Catastrophic disruption threshold for a self-gravitating body (L&S 2012, eq. 28 with c* = 1.9),
  // evaluated at the combined mass with density 1000 kg/m³, and corrected for the mass ratio.
  const RC1 = Math.cbrt(3 * M / (4 * Math.PI * 1000));
  const gamma = Math.min(mi, mj) / Math.max(mi, mj);
  const muBar = 0.36;
  const massRatioCorr = Math.pow((gamma + 1) ** 2 / (4 * gamma), 2 / (3 * muBar) - 1);
  const Qstar = 1.9 * 0.8 * Math.PI * 1000 * cfg.G * RC1 * RC1 * massRatioCorr;
  const ratio = QR / Qstar;
  let fLr = ratio < 1.8 ? 1 - 0.5 * ratio : 0.1 * Math.pow(ratio / 1.8, -1.5);
  if (fLr > 0.96) return false;                       // gentle: plain merger
  fLr = Math.max(fLr, 0.02);
  const room = cfg.maxBodies - sim.n;
  if (room < 2) return false;
  const debrisMass = M * (1 - fLr);
  let nF = Math.max(3, Math.min(14, Math.round(4 + 12 * (1 - fLr))));
  nF = Math.min(nF, room);
  if (nF < 2) return false;

  const heatBefore = sim.dissipated;
  const s = merge(sim, i, j, dead, true);
  const s3 = s * 3;
  const o = s === i ? j : i;
  const rho = M / ((4 / 3) * Math.PI * R[s] ** 3);
  const impactKE = 0.5 * mu * w2;
  // Remnant
  const Mlr = M * fLr;
  m[s] = Mlr;
  R[s] = Math.cbrt(3 * Mlr / (4 * Math.PI * rho));
  const vesc = Math.sqrt(2 * cfg.G * M / R[s]);
  // Impact axis (for a mildly anisotropic spray).
  const o3 = o * 3;
  let ax = x[o3] - x[s3], ay = x[o3 + 1] - x[s3 + 1], az = x[o3 + 2] - x[s3 + 2];
  const an = Math.hypot(ax, ay, az) || 1; ax /= an; ay /= an; az /= an;

  // Fragment masses: a declining sequence, normalised to the debris mass.
  const weights: number[] = [];
  let wsum = 0;
  for (let k = 0; k < nF; k++) { const w = Math.pow(k + 1, -0.8) * (0.7 + 0.6 * sim.random()); weights.push(w); wsum += w; }
  const us: number[] = [];
  let ke = 0, px = 0, py = 0, pz = 0, cxs = 0, cys = 0, czs = 0;
  const fr: { mass: number; rad: number; dir: number[]; dist: number; speed: number }[] = [];
  for (let k = 0; k < nF; k++) {
    const mf = debrisMass * weights[k] / wsum;
    const rf = Math.cbrt(3 * mf / (4 * Math.PI * rho));
    // Random direction, biased away from the impact axis (ejecta leave in a broad disc).
    let dxr = 0, dyr = 0, dzr = 0, dn = 0;
    do {
      dxr = sim.random() * 2 - 1; dyr = sim.random() * 2 - 1; dzr = sim.random() * 2 - 1;
      dn = dxr * dxr + dyr * dyr + dzr * dzr;
    } while (dn > 1 || dn < 1e-4);
    const along = dxr * ax + dyr * ay + dzr * az;
    dxr -= 0.6 * along * ax; dyr -= 0.6 * along * ay; dzr -= 0.6 * along * az;
    dn = Math.hypot(dxr, dyr, dzr); dxr /= dn; dyr /= dn; dzr /= dn;
    const dist = (R[s] + rf) * (1.6 + 1.6 * sim.random());
    const speed = vesc * (0.75 + 0.7 * sim.random());
    fr.push({ mass: mf, rad: rf, dir: [dxr, dyr, dzr], dist, speed });
    ke += 0.5 * mf * speed * speed;
    us.push(speed);
  }
  // Ejecta cannot carry more kinetic energy than a share of what the impact delivered.
  const keCap = 0.6 * impactKE;
  const scale = ke > keCap ? Math.sqrt(keCap / ke) : 1;
  const base = [x[s3], x[s3 + 1], x[s3 + 2]];
  const vb = [v[s3], v[s3 + 1], v[s3 + 2]];
  let keOut = 0;
  for (let k = 0; k < nF; k++) {
    const f = fr[k];
    const sp = f.speed * scale;
    const fp: [number, number, number] = [base[0] + f.dir[0] * f.dist, base[1] + f.dir[1] * f.dist, base[2] + f.dir[2] * f.dist];
    const fv: [number, number, number] = [vb[0] + f.dir[0] * sp, vb[1] + f.dir[1] * sp, vb[2] + f.dir[2] * sp];
    px += f.mass * f.dir[0] * sp; py += f.mass * f.dir[1] * sp; pz += f.mass * f.dir[2] * sp;
    cxs += f.mass * f.dir[0] * f.dist; cys += f.mass * f.dir[1] * f.dist; czs += f.mass * f.dir[2] * f.dist;
    keOut += 0.5 * f.mass * sp * sp;
    sim.appendBody({
      name: `${meta[s].name} fragment ${k + 1}`, kind: 'fragment' as BodyKind, mass: f.mass, radius: f.rad,
      pos: fp, vel: fv, color: '#ff9a5c', gen: Math.max(meta[s].gen, meta[o].gen) + 1,
      visual: { style: 'lava', seed: Math.floor(sim.random() * 1e6) },
    });
  }
  // Recoil of the remnant keeps total momentum and the centre of mass exactly where they were.
  v[s3] -= px / Mlr; v[s3 + 1] -= py / Mlr; v[s3 + 2] -= pz / Mlr;
  x[s3] -= cxs / Mlr; x[s3 + 1] -= cys / Mlr; x[s3 + 2] -= czs / Mlr;
  keOut += 0.5 * (px * px + py * py + pz * pz) / Mlr;
  sim.dissipated = heatBefore + Math.max(0, impactKE - keOut);
  // Massless glowing debris for the visual plume.
  const nD = Math.min(cfg.debrisParticles, 2000);
  for (let k = 0; k < nD; k++) {
    let dxr = 0, dyr = 0, dzr = 0, dn = 0;
    do {
      dxr = sim.random() * 2 - 1; dyr = sim.random() * 2 - 1; dzr = sim.random() * 2 - 1;
      dn = dxr * dxr + dyr * dyr + dzr * dzr;
    } while (dn > 1 || dn < 1e-4);
    dn = Math.sqrt(dn); dxr /= dn; dyr /= dn; dzr /= dn;
    const dist = R[s] * (1.05 + 1.5 * sim.random());
    const sp = vesc * scale * (0.5 + 0.9 * sim.random());
    sim.particles.add(base[0] + dxr * dist, base[1] + dyr * dist, base[2] + dzr * dist, vb[0] + dxr * sp, vb[1] + dyr * sp, vb[2] + dzr * sp, 1);
  }
  sim.pushEvent({
    type: 'fragment', time: sim.time,
    message: `${meta[o].name} hit ${meta[s].name} at ${(Math.sqrt(w2) / 1000).toFixed(1)} km/s: ${(100 * (1 - fLr)).toFixed(0)}% of the mass was ejected as ${nF} fragments`,
    bodyIds: [meta[s].id, meta[o].id], pos: [base[0], base[1], base[2]], energy: impactKE,
  });
  return true;
}

/** Hard-sphere bounce with restitution. */
function bounce(sim: Simulation, i: number, j: number): void {
  const { m, R, x, v, cfg } = sim;
  const i3 = i * 3, j3 = j * 3;
  let nx = x[j3] - x[i3], ny = x[j3 + 1] - x[i3 + 1], nz = x[j3 + 2] - x[i3 + 2];
  const d = Math.hypot(nx, ny, nz);
  if (!(d > 0)) return;
  nx /= d; ny /= d; nz /= d;
  const wn = (v[j3] - v[i3]) * nx + (v[j3 + 1] - v[i3 + 1]) * ny + (v[j3 + 2] - v[i3 + 2]) * nz;
  const mi = m[i], mj = m[j], M = mi + mj;
  if (!(M > 0)) return;
  if (wn < 0) {
    const e = Math.max(0, Math.min(1, cfg.restitution));
    const jimp = -(1 + e) * wn * (mi * mj / M);
    const fi = mi > 0 ? jimp / mi : 0, fj = mj > 0 ? jimp / mj : 0;
    v[i3] -= fi * nx; v[i3 + 1] -= fi * ny; v[i3 + 2] -= fi * nz;
    v[j3] += fj * nx; v[j3 + 1] += fj * ny; v[j3 + 2] += fj * nz;
    const heat = 0.5 * (mi * mj / M) * wn * wn * (1 - e * e);
    sim.dissipated += heat;
    sim.pushEvent({ type: 'bounce', time: sim.time, message: `${sim.meta[i].name} and ${sim.meta[j].name} bounced`, bodyIds: [sim.meta[i].id, sim.meta[j].id], pos: [x[i3], x[i3 + 1], x[i3 + 2]], energy: heat }, true);
  }
  // Remove any overlap so the pair does not stick.
  const overlap = R[i] + R[j] - d;
  if (overlap > 0) {
    const fi = mj / M, fj = mi / M;
    x[i3] -= nx * overlap * fi; x[i3 + 1] -= ny * overlap * fi; x[i3 + 2] -= nz * overlap * fi;
    x[j3] += nx * overlap * fj; x[j3 + 1] += ny * overlap * fj; x[j3 + 2] += nz * overlap * fj;
  }
}

/** Replace body s by fragments because it is inside the Roche limit of `big`. */
function tidalDisrupt(sim: Simulation, s: number, big: number, dead: Uint8Array): boolean {
  const { m, R, x, v, meta, cfg } = sim;
  const nF = Math.min(cfg.rocheFragments, cfg.maxBodies - sim.n);
  if (nF < 2) return false;
  const s3 = s * 3;
  const ms = m[s], Rs = R[s];
  const base = [x[s3], x[s3 + 1], x[s3 + 2]], vb: [number, number, number] = [v[s3], v[s3 + 1], v[s3 + 2]];
  const weights: number[] = []; let wsum = 0;
  for (let k = 0; k < nF; k++) { const w = 0.5 + sim.random(); weights.push(w); wsum += w; }
  const pts: number[][] = [];
  let cx = 0, cy = 0, cz = 0;
  for (let k = 0; k < nF; k++) {
    let px = 0, py = 0, pz = 0, d2 = 0;
    do { px = sim.random() * 2 - 1; py = sim.random() * 2 - 1; pz = sim.random() * 2 - 1; d2 = px * px + py * py + pz * pz; } while (d2 > 1);
    const mf = ms * weights[k] / wsum;
    pts.push([px * Rs * 0.85, py * Rs * 0.85, pz * Rs * 0.85, mf]);
    cx += mf * px * Rs * 0.85; cy += mf * py * Rs * 0.85; cz += mf * pz * Rs * 0.85;
  }
  cx /= ms; cy /= ms; cz /= ms;
  const name = meta[s].name, color = meta[s].color, gen = meta[s].gen + 1;
  const b3 = big * 3;
  const dist = Math.hypot(x[b3] - base[0], x[b3 + 1] - base[1], x[b3 + 2] - base[2]);
  // Self-binding energy released from the ledger's point of view (uniform sphere).
  const binding = 0.6 * cfg.G * ms * ms / Rs;
  dead[s] = 1;
  for (let k = 0; k < nF; k++) {
    const p = pts[k];
    sim.appendBody({
      name: `${name} fragment ${k + 1}`, kind: 'fragment', mass: p[3], radius: Rs * Math.cbrt(p[3] / ms),
      pos: [base[0] + p[0] - cx, base[1] + p[1] - cy, base[2] + p[2] - cz], vel: [vb[0], vb[1], vb[2]],
      color, gen, visual: { style: 'rocky', seed: Math.floor(sim.random() * 1e6), palette: meta[s].visual?.palette },
    });
  }
  const nD = Math.min(cfg.debrisParticles, 4000);
  for (let k = 0; k < nD; k++) {
    let px = 0, py = 0, pz = 0, d2 = 0;
    do { px = sim.random() * 2 - 1; py = sim.random() * 2 - 1; pz = sim.random() * 2 - 1; d2 = px * px + py * py + pz * pz; } while (d2 > 1);
    sim.particles.add(base[0] + px * Rs, base[1] + py * Rs, base[2] + pz * Rs, vb[0], vb[1], vb[2], 0);
  }
  sim.pushEvent({
    type: 'roche', time: sim.time,
    message: `${name} crossed the Roche limit of ${meta[big].name} at ${(dist / 1000).toFixed(0)} km and was torn into ${nF} fragments`,
    bodyIds: [meta[s].id, meta[big].id], pos: [base[0], base[1], base[2]], energy: binding,
  });
  void pairPotential;
  return true;
}
