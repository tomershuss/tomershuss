/**
 * Orbit lines.
 *
 *  - Osculating orbits (solid, body colour): the Keplerian conic each body would follow about its
 *    primary if nothing else existed. A two-body approximation computed from the current state.
 *  - Predicted trajectory (dashed, pale gold) for the selected body: an N-body look-ahead from the
 *    physics worker. Dashes mark equal time intervals, so they stretch where the body moves fast.
 *
 * Both are drawn relative to the primary's current position.
 */
import type { Layer, RenderContext } from '../context';
import type { Prediction } from '../../sim/protocol';
import { findPrimary, type Primary } from '../../physics/analysis';
import { stateToElements } from '../../physics/kepler';
import { LineBatch, TagPool, linearColor, overlayRoot, project, fmtLen } from './util';

const SEGS = 200;
const MAX_ORBITS = 160;
const tmp2 = [0, 0];

interface PrimRef { index: number; partner: number; mass: number }

export class OrbitsLayer implements Layer {
  name = 'orbits';
  private batch: LineBatch;
  private predBatch: LineBatch;
  private tags: TagPool;
  private mass = new Float64Array(0);
  private rad = new Float64Array(0);
  private prim: PrimRef[] = [];
  private primAt = 0;
  private structureKey = -1;

  // Prediction state
  private pred: Prediction | null = null;
  private predBody = -1;
  private predPending = false;
  private predAt = 0;
  private predKey = '';

  constructor(private ctx: RenderContext) {
    this.batch = new LineBatch(ctx.scene, { depthTest: true, renderOrder: 5 });
    this.predBatch = new LineBatch(ctx.scene, { depthTest: true, renderOrder: 7 });
    this.tags = new TagPool(overlayRoot(ctx));
  }

  onStructure(ctx: RenderContext): void {
    if (this.mass.length < ctx.n) { this.mass = new Float64Array(ctx.n * 2); this.rad = new Float64Array(ctx.n * 2); }
    for (let i = 0; i < ctx.n; i++) { this.mass[i] = ctx.bodies[i].mass; this.rad[i] = ctx.bodies[i].radius; }
    this.primAt = 0;
    this.structureKey = ctx.client.structure?.version ?? -1;
  }

  onReset(): void { this.pred = null; this.predKey = ''; this.primAt = 0; }

  private refreshPrimaries(ctx: RenderContext): void {
    const view = { n: ctx.n, m: this.mass, R: this.rad, x: ctx.pos, v: ctx.vel };
    const G = ctx.app.config.G;
    this.prim.length = ctx.n;
    for (let i = 0; i < ctx.n; i++) {
      const p: Primary = ctx.n <= 400 ? findPrimary(view, G, i) : { index: -1, partner: -1, mass: 0, pos: [0, 0, 0], vel: [0, 0, 0], bound: false };
      this.prim[i] = { index: p.index, partner: p.partner, mass: p.mass };
    }
  }

  /** Position and velocity of body i's primary (barycentre for a binary primary). Returns false if none. */
  private primaryState(ctx: RenderContext, i: number, out: Float64Array): boolean {
    const p = this.prim[i];
    if (!p || p.index < 0 || p.index >= ctx.n) return false;
    const P = ctx.pos, V = ctx.vel, j = p.index * 3;
    if (p.partner >= 0 && p.partner < ctx.n) {
      const k = p.partner * 3, mj = this.mass[p.index], mk = this.mass[p.partner], M = mj + mk;
      for (let d = 0; d < 3; d++) { out[d] = (mj * P[j + d] + mk * P[k + d]) / M; out[3 + d] = (mj * V[j + d] + mk * V[k + d]) / M; }
    } else {
      for (let d = 0; d < 3; d++) { out[d] = P[j + d]; out[3 + d] = V[j + d]; }
    }
    return true;
  }

  private ps = new Float64Array(6);

  /** Draw the osculating conic of body i. Returns the period (s) or NaN when unbound/undefined. */
  private drawOrbit(ctx: RenderContext, i: number, alpha: number, annotate: boolean): number {
    const ps = this.ps;
    if (!this.primaryState(ctx, i, ps)) return NaN;
    const P = ctx.pos, V = ctx.vel, i3 = i * 3;
    const rx = P[i3] - ps[0], ry = P[i3 + 1] - ps[1], rz = P[i3 + 2] - ps[2];
    const mu = ctx.app.config.G * (this.prim[i].mass + this.mass[i]);
    if (!(mu > 0)) return NaN;
    const el = stateToElements([rx, ry, rz], [V[i3] - ps[3], V[i3 + 1] - ps[4], V[i3 + 2] - ps[5]], mu);
    const hm = Math.hypot(el.h[0], el.h[1], el.h[2]);
    const r = Math.hypot(rx, ry, rz);
    if (!(hm > 0) || !Number.isFinite(el.a) || !Number.isFinite(el.e)) return NaN;
    const e = el.e;
    // Nearly radial plunges have no drawable conic.
    if (Math.abs(1 - e) < 1e-6 || el.periapsis < 1e-9 * r) return NaN;
    const wx = el.h[0] / hm, wy = el.h[1] / hm, wz = el.h[2] / hm;
    let px: number, py: number, pz: number;
    if (e > 1e-8) { px = el.eVec[0] / e; py = el.eVec[1] / e; pz = el.eVec[2] / e; } else { px = rx / r; py = ry / r; pz = rz / r; }
    const qx = wy * pz - wz * py, qy = wz * px - wx * pz, qz = wx * py - wy * px;
    const [cr, cg, cb] = linearColor(ctx.bodies[i].color);
    const batch = this.batch;
    const base = batch.alloc(SEGS + 1);
    const half = SEGS / 2;
    const xr = rx * px + ry * py + rz * pz, yr = rx * qx + ry * qy + rz * qz; // current position in the perifocal frame
    const zoom = Math.max(0, Math.min(1, ctx.cameraDistance / (0.12 * Math.abs(el.a))));
    if (e < 1) {
      const a = el.a, b = a * Math.sqrt(1 - e * e);
      // Eccentric anomaly now; sample densely near the body so the curve passes through it even
      // when the camera is a few planetary radii away, and coarsely on the far side.
      const E0 = Math.atan2(yr / b, xr / a + e);
      for (let k = 0; k <= SEGS; k++) {
        const u = (k - half) / half;
        const E = E0 + Math.PI * Math.sign(u) * Math.pow(Math.abs(u), 2.4);
        const x = a * (Math.cos(E) - e), y = b * Math.sin(E);
        // Deep zooms would expose the coarse far-side chords of large orbits: fade them out there.
        const near = 1 - Math.abs(u);
        const fadeFar = zoom * (0.55 + 0.45 * near) + (1 - zoom) * near * near * near;
        batch.set(base + k, ps[0] + x * px + y * qx, ps[1] + x * py + y * qy, ps[2] + x * pz + y * qz, cr, cg, cb, alpha * fadeFar);
      }
      batch.strip(base, SEGS + 1);
    } else {
      const a = -el.a, b = a * Math.sqrt(e * e - 1); // a > 0 here
      const F0 = Math.asinh(yr / b);
      const rMax = Math.max(60 * el.periapsis, 6 * r);
      const Fmax = Math.acosh(Math.max(1.0001, (1 + rMax / a) / e));
      for (let k = 0; k <= SEGS; k++) {
        const u = (k - half) / half;
        const span = u < 0 ? F0 + Fmax : Fmax - F0;
        const F = F0 + Math.sign(u) * Math.pow(Math.abs(u), 2.4) * Math.max(span, 0);
        const x = a * (e - Math.cosh(F)), y = b * Math.sinh(F);
        batch.set(base + k, ps[0] + x * px + y * qx, ps[1] + x * py + y * qy, ps[2] + x * pz + y * qz, cr, cg, cb, alpha * (1 - 0.85 * Math.abs(u)));
      }
      batch.strip(base, SEGS + 1);
    }
    if (annotate) {
      // Apsides of the selected body's osculating orbit.
      const q = el.periapsis;
      if (project(ctx, ps[0] + q * px, ps[1] + q * py, ps[2] + q * pz, tmp2)) this.tags.place('pe', `Pe ${fmtLen(q)}`, tmp2[0] + 6, tmp2[1] - 6, 'apsis');
      if (e < 1 && e > 1e-4) {
        const Q = el.apoapsis;
        if (project(ctx, ps[0] - Q * px, ps[1] - Q * py, ps[2] - Q * pz, tmp2)) this.tags.place('ap', `Ap ${fmtLen(Q)}`, tmp2[0] + 6, tmp2[1] - 6, 'apsis');
      }
    }
    return el.bound ? el.period : NaN;
  }

  update(ctx: RenderContext): void {
    const batch = this.batch, pb = this.predBatch;
    batch.begin(ctx); pb.begin(ctx); this.tags.begin();
    const cfg = ctx.app.config;
    const newtonian = cfg.forceLaw === 'newton' || (cfg.forceLaw === 'power' && cfg.exponent === 2);
    const view = ctx.app.view;
    const sel = ctx.indexOf(ctx.app.selectedId);
    if (ctx.rotating || !ctx.sample || this.mass.length < ctx.n) { batch.end(); pb.end(); this.tags.end(); this.pred = null; return; }

    const nowMs = performance.now();
    if (nowMs - this.primAt > 350 || this.prim.length !== ctx.n) { this.primAt = nowMs; this.refreshPrimaries(ctx); }

    const hi = ctx.dpr > 1 ? 1.3 : 1;
    let selPeriod = NaN;
    if (newtonian) {
      if (view.orbits) {
        let drawn = 0;
        for (let i = 0; i < ctx.n && drawn < MAX_ORBITS; i++) {
          if (i === sel) continue;
          const b = ctx.bodies[i];
          if (b.gen > 0 || ctx.fade[i] < 0.05) continue;
          const dim = b.kind === 'moon' || b.kind === 'asteroid' || b.kind === 'comet' || b.kind === 'spacecraft' || b.kind === 'dwarf' ? 0.22 : 0.42;
          this.drawOrbit(ctx, i, dim * ctx.fade[i] * hi, false);
          drawn++;
        }
      }
      // The selected body's orbit is always shown, brighter.
      if (sel >= 0) selPeriod = this.drawOrbit(ctx, sel, Math.min(1, (view.orbits ? 0.75 : 0.5) * hi), true);
    }
    batch.end();

    this.updatePrediction(ctx, sel, selPeriod, nowMs);
    pb.end();
    this.tags.end();
  }

  private updatePrediction(ctx: RenderContext, sel: number, period: number, nowMs: number): void {
    if (!ctx.app.view.prediction || sel < 0) { this.pred = null; this.predKey = ''; return; }
    const p = this.prim[sel];
    if (!p || p.index < 0 || p.index >= ctx.n) { this.pred = null; return; }
    const selId = ctx.bodies[sel].id, primId = ctx.bodies[p.index].id;
    const key = `${selId}:${primId}:${ctx.client.structure?.version}`;
    if (key !== this.predKey) { this.pred = null; this.predKey = key; this.predAt = 0; }

    // Look-ahead span: one osculating period, or a few crossing times for unbound motion.
    const P = ctx.pos, V = ctx.vel, s3 = sel * 3, p3 = p.index * 3;
    const dx = P[s3] - P[p3], dy = P[s3 + 1] - P[p3 + 1], dz = P[s3 + 2] - P[p3 + 2];
    const dist = Math.hypot(dx, dy, dz);
    let duration = period;
    if (!Number.isFinite(duration) || !(duration > 0)) {
      const w = Math.hypot(V[s3] - V[p3], V[s3 + 1] - V[p3 + 1], V[s3 + 2] - V[p3 + 2]);
      duration = w > 0 ? 6 * dist / w : 0;
    }
    const frame = ctx.sample!.frame;
    const stale = this.pred ? Math.abs(ctx.time - this.pred.startTime) / Math.max(this.pred.step * Math.max(this.pred.count - 1, 1), 1e-9) : 1;
    const interval = frame.paused ? 600 : 280;
    if (!this.predPending && duration > 0 && (nowMs - this.predAt > interval || (stale > 0.25 && nowMs - this.predAt > 90))) {
      this.predPending = true;
      this.predAt = nowMs;
      const reqKey = key;
      ctx.client.predict({ bodyId: selId, duration, samples: 241, relativeTo: primId }).then((pr) => {
        this.predPending = false;
        if (reqKey === this.predKey && pr.count >= 2) { this.pred = pr; this.predBody = selId; }
      }, () => { this.predPending = false; });
    }

    const pr = this.pred;
    if (!pr || this.predBody !== selId || pr.count < 2) return;
    const span = pr.step * (pr.count - 1);
    const elapsed = ctx.time - pr.startTime;
    // Too old to be meaningful (very high time warp): hide until the next result arrives.
    if (!(elapsed >= -pr.step) || elapsed > 0.6 * span) return;
    const f = Math.max(0, elapsed / pr.step);
    const first = Math.min(pr.count - 1, Math.floor(f) + 1);
    const n = pr.count - first;
    const pb = this.predBatch;
    const base = pb.alloc(n + 1);
    const cr = 1.0, cg = 0.82, cb = 0.45;
    const ox = P[p3], oy = P[p3 + 1], oz = P[p3 + 2];
    const hi = ctx.dpr > 1 ? 1.25 : 1;
    pb.set(base, P[s3], P[s3 + 1], P[s3 + 2], cr, cg, cb, 0.95 * hi);
    for (let k = 0; k < n; k++) {
      const q = (first + k) * 3;
      const u = (k + 1) / (n + 1);
      pb.set(base + 1 + k, ox + pr.points[q], oy + pr.points[q + 1], oz + pr.points[q + 2], cr, cg, cb, Math.min(1, (0.95 - 0.6 * u) * hi));
    }
    // Dashes are anchored to absolute time so they stay put along the path between refreshes.
    const phase = Math.round(pr.startTime / pr.step);
    for (let k = 0; k < n; k++) if (((phase + first + k) & 1) === 0) pb.seg(base + k, base + k + 1);
    if (pr.collided) {
      const q = (pr.count - 1) * 3;
      if (project(ctx, ox + pr.points[q], oy + pr.points[q + 1], oz + pr.points[q + 2], tmp2)) this.tags.place('impact', '✕ impact predicted', tmp2[0] - 4, tmp2[1] - 7, 'impact');
    }
  }

  dispose(): void { this.batch.dispose(); this.predBatch.dispose(); this.tags.dispose(); void this.ctx; void this.structureKey; }
}
