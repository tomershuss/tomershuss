/**
 * Orbital trails: the path each body has actually followed.
 *
 * A trail is stored in float64 as offsets from a reference body — the body's primary for
 * satellites (so the Moon's trail is its orbit around Earth and travels with Earth), or the view
 * frame's origin for everything else. Every frame the offsets are re-based onto the reference's
 * current position and the floating origin.
 */
import type { Layer, RenderContext } from '../context';
import type { Frame } from '../../sim/protocol';
import { LineBatch, linearColor } from './util';

interface Trail {
  id: number;
  cap: number;
  buf: Float64Array;
  head: number;
  count: number;
  /** Body id of the reference, −1 for the frame origin. */
  refId: number;
  /** Last recorded and last seen offsets. */
  lx: number; ly: number; lz: number;
  px: number; py: number; pz: number;
  hasPrev: boolean;
  /** Frames left during which the trail is hidden because motion per frame is too coarse. */
  suspended: number;
  /** Angle moved per physics frame when sampling is coarse (rad); 0 when the trail is finely sampled. */
  stepAng: number;
  seen: number;
}

/** Fraction of the distance to the reference a body must move before a point is recorded (~2°). */
const STEP = 0.035;
/** Motion per frame, as a fraction of the distance to the reference, beyond which a trail aliases. */
const ALIAS = 0.6;
const MAX_TOTAL_POINTS = 42000;

export class TrailsLayer implements Layer {
  name = 'trails';
  private batch: LineBatch;
  private trails = new Map<number, Trail>();
  private lastTime = NaN;
  private lastWall = performance.now();
  private frame = 0;
  private mat = new Float64Array(9);
  private off: () => void;

  constructor(private ctx: RenderContext) {
    this.batch = new LineBatch(ctx.scene, { depthTest: true, renderOrder: 6 });
    this.off = ctx.client.onFrame.on((f) => this.ingest(f));
  }

  onReset(): void { this.trails.clear(); this.lastTime = NaN; }

  private capFor(ctx: RenderContext, i: number): number {
    const want = Math.max(8, Math.round(ctx.app.view.trailLength));
    const budget = Math.max(24, Math.floor(MAX_TOTAL_POINTS / Math.max(1, ctx.n)));
    let cap = Math.min(want, budget);
    if (ctx.bodies[i].gen > 0) cap = Math.min(cap, 48);
    return cap;
  }

  /** Reference body for i: its primary when i is clearly a satellite of it, else −1. */
  private refIndex(ctx: RenderContext, i: number): number {
    const p = ctx.primaryOf[i];
    if (p < 0 || p >= ctx.n || p === i) return -1;
    const mi = ctx.bodies[i].mass, mp = ctx.bodies[p].mass;
    if (!(mp >= 5 * mi)) return -1; // comparable masses: both orbit the barycentre
    // Circumbinary: the primary has a substantial companion closer to it than we are.
    const q = ctx.primaryOf[p];
    if (q >= 0 && q < ctx.n && q !== i && ctx.bodies[q].mass >= 0.05 * mp) {
      const P = ctx.pos, i3 = i * 3, p3 = p * 3, q3 = q * 3;
      const dip = (P[i3] - P[p3]) ** 2 + (P[i3 + 1] - P[p3 + 1]) ** 2 + (P[i3 + 2] - P[p3 + 2]) ** 2;
      const dqp = (P[q3] - P[p3]) ** 2 + (P[q3 + 1] - P[p3 + 1]) ** 2 + (P[q3 + 2] - P[p3 + 2]) ** 2;
      if (dqp < dip) return -1;
    }
    return p;
  }

  /**
   * Record trail points from a physics frame. Sampling here rather than once per rendered frame
   * keeps trails smooth when rendering is slower than the physics stream.
   */
  private ingest(f: Frame): void {
    const ctx = this.ctx;
    const view = ctx.store.getState().view;
    if (!view.trails) { if (this.trails.size) this.trails.clear(); this.lastTime = NaN; return; }
    // Per-body arrays in ctx describe the structure as of the last rendered frame.
    if (ctx.client.structure?.version !== f.structureVersion || f.n !== ctx.n || ctx.bodies !== ctx.client.bodies || f.n === 0) return;
    const nowMs = performance.now();
    const wall = Math.min(Math.max((nowMs - this.lastWall) / 1000, 0.004), 0.25);
    this.lastWall = nowMs;
    // A jump in time (timeline scrub, reset) invalidates every trail.
    if (Number.isFinite(this.lastTime)) {
      const dt = f.time - this.lastTime;
      const expected = Math.abs(f.rate) * wall;
      if (Math.abs(dt) > 12 * expected + Math.abs(f.dt) * 4 && dt !== 0) this.trails.clear();
    }
    // While paused, time only changes through single steps; any other motion is an edit or a drag.
    const frozen = f.paused && f.time === this.lastTime;
    this.lastTime = f.time;
    this.frame++;

    // Co-rotating frame: same construction as the renderer core, evaluated for this frame.
    const m = this.mat;
    let rot = false, ox = 0, oy = 0, oz = 0;
    const rv = view.rotating;
    if (rv) {
      const ia = ctx.indexOf(rv.a), ib = ctx.indexOf(rv.b);
      if (ia >= 0 && ib >= 0 && ia !== ib) {
        const a3 = ia * 3, b3 = ib * 3, P = f.pos, V = f.vel;
        let ux = P[b3] - P[a3], uy = P[b3 + 1] - P[a3 + 1], uz = P[b3 + 2] - P[a3 + 2];
        const wx = V[b3] - V[a3], wy = V[b3 + 1] - V[a3 + 1], wz = V[b3 + 2] - V[a3 + 2];
        const ul = Math.hypot(ux, uy, uz) || 1; ux /= ul; uy /= ul; uz /= ul;
        let nx = uy * wz - uz * wy, ny = uz * wx - ux * wz, nz = ux * wy - uy * wx;
        const nl = Math.hypot(nx, ny, nz);
        if (nl > 0) { nx /= nl; ny /= nl; nz /= nl; } else { nx = 0; ny = 0; nz = 1; }
        m[0] = ux; m[1] = uy; m[2] = uz; m[3] = ny * uz - nz * uy; m[4] = nz * ux - nx * uz; m[5] = nx * uy - ny * ux; m[6] = nx; m[7] = ny; m[8] = nz;
        ox = P[a3]; oy = P[a3 + 1]; oz = P[a3 + 2];
        rot = true;
      }
    }
    if (rot !== ctx.rotating) return; // the renderer has not caught up with a frame change yet

    const P = f.pos;
    for (let i = 0; i < f.n; i++) {
      const body = ctx.bodies[i];
      const cap = this.capFor(ctx, i);
      let t = this.trails.get(body.id);
      if (!t || t.cap !== cap) {
        const nt: Trail = { id: body.id, cap, buf: new Float64Array(cap * 3), head: 0, count: 0, refId: -2, lx: 0, ly: 0, lz: 0, px: 0, py: 0, pz: 0, hasPrev: false, suspended: 0, stepAng: 0, seen: 0 };
        if (t) {
          // Keep the most recent points when the length setting changes.
          const keep = Math.min(t.count, cap);
          for (let k = 0; k < keep; k++) {
            const src = ((t.head - keep + k) % t.cap + t.cap) % t.cap;
            nt.buf[k * 3] = t.buf[src * 3]; nt.buf[k * 3 + 1] = t.buf[src * 3 + 1]; nt.buf[k * 3 + 2] = t.buf[src * 3 + 2];
          }
          nt.count = keep; nt.head = keep % cap; nt.refId = t.refId;
          nt.lx = t.lx; nt.ly = t.ly; nt.lz = t.lz; nt.px = t.px; nt.py = t.py; nt.pz = t.pz; nt.hasPrev = t.hasPrev;
        }
        t = nt;
        this.trails.set(body.id, t);
      }
      t.seen = this.frame;
      const ri = this.refIndex(ctx, i);
      const refId = ri >= 0 ? ctx.bodies[ri].id : -1;
      if (refId !== t.refId) { t.refId = refId; t.count = 0; t.head = 0; t.hasPrev = false; t.suspended = 0; }
      const i3 = i * 3;
      // Offset from the reference (or from the frame origin), in view-frame axes.
      let dx: number, dy: number, dz: number;
      if (ri >= 0) { dx = P[i3] - P[ri * 3]; dy = P[i3 + 1] - P[ri * 3 + 1]; dz = P[i3 + 2] - P[ri * 3 + 2]; }
      else { dx = P[i3] - ox; dy = P[i3 + 1] - oy; dz = P[i3 + 2] - oz; }
      let ex = dx, ey = dy, ez = dz;
      if (rot) { ex = m[0] * dx + m[1] * dy + m[2] * dz; ey = m[3] * dx + m[4] * dy + m[5] * dz; ez = m[6] * dx + m[7] * dy + m[8] * dz; }
      const r = Math.hypot(ex, ey, ez);

      if (t.hasPrev) {
        const moved = Math.hypot(ex - t.px, ey - t.py, ez - t.pz);
        if (frozen) {
          // Time stands still: the only way a body moves is by being edited or dragged. Start afresh.
          if (moved > 1e-6 * (r + 1)) { t.count = 0; t.head = 0; }
        } else if (ri >= 0 && moved > ALIAS * r) {
          t.suspended = 24; t.count = 0; t.head = 0;
        }
        // Coarse sampling (several degrees of orbit per physics frame): successive laps would be
        // drawn as different polygons and pile up into a thick band. Remember the angular step so
        // the trail can be limited to a single lap while that lasts.
        if (!frozen && ri >= 0 && r > 0) t.stepAng = moved > 1.5 * STEP * r ? moved / r : 0;
        if (frozen || (ri >= 0 && moved > ALIAS * r)) {
          // handled above
        } else if (t.suspended > 0) {
          if (ri < 0 || moved < 0.4 * r) t.suspended--;
        }
      }
      t.px = ex; t.py = ey; t.pz = ez; t.hasPrev = true;

      if (!frozen && t.suspended === 0) {
        let need: number;
        if (ri >= 0) need = STEP * r;
        else {
          const px = ctx.pixelAngle * (ctx.camDist[i] || ctx.cameraDistance);
          need = Math.max(px, Math.min(STEP * r, 5 * px));
        }
        if (t.count === 0 || Math.hypot(ex - t.lx, ey - t.ly, ez - t.lz) >= need) {
          const h = t.head * 3;
          t.buf[h] = ex; t.buf[h + 1] = ey; t.buf[h + 2] = ez;
          t.head = (t.head + 1) % t.cap;
          if (t.count < t.cap) t.count++;
          t.lx = ex; t.ly = ey; t.lz = ez;
        }
      }
    }
    // Forget bodies that no longer exist.
    if (this.trails.size > f.n) for (const [id, t] of this.trails) if (t.seen !== this.frame) this.trails.delete(id);
  }

  update(ctx: RenderContext): void {
    const batch = this.batch;
    batch.begin(ctx);
    if (!ctx.app.view.trails || !ctx.sample) { batch.end(); return; }
    const P = ctx.pos;
    const hi = ctx.dpr > 1 ? 1.25 : 1;
    for (let i = 0; i < ctx.n; i++) {
      const body = ctx.bodies[i];
      const t = this.trails.get(body.id);
      const fade = ctx.fade[i];
      if (!t || t.count < 1 || t.suspended > 0 || fade < 0.03) continue;
      const ri = ctx.indexOf(t.refId);
      if (t.refId >= 0 && ri < 0) continue;
      let rx = 0, ry = 0, rz = 0;
      if (ri >= 0) { rx = P[ri * 3]; ry = P[ri * 3 + 1]; rz = P[ri * 3 + 2]; }
      const i3 = i * 3;
      let [cr, cg, cb] = linearColor(body.color);
      // Keep trails below the bloom threshold: a bundle of near-white trails (icy moons) would
      // otherwise glow into thick bars when it passes close to the camera.
      const peak = Math.max(cr, cg, cb);
      if (peak > 0.62) { const f = 0.62 / peak; cr *= f; cg *= f; cb *= f; }
      let n = t.count;
      if (t.stepAng > 0) n = Math.max(2, Math.min(n, Math.floor(0.9 * 2 * Math.PI / t.stepAng)));
      const base = batch.alloc(n + 1);
      const amp = (body.gen > 0 ? 0.45 : 0.85) * fade * hi;
      const start = (t.head - n + t.cap) % t.cap;
      for (let k = 0; k < n; k++) {
        const s = ((start + k) % t.cap) * 3;
        const u = (k + 1) / (n + 1);
        batch.set(base + k, rx + t.buf[s], ry + t.buf[s + 1], rz + t.buf[s + 2], cr, cg, cb, Math.min(1, amp * (0.06 + 0.94 * u * Math.sqrt(Math.sqrt(u)))));
      }
      batch.set(base + n, P[i3], P[i3 + 1], P[i3 + 2], cr, cg, cb, Math.min(1, amp));
      batch.strip(base, n + 1);
    }
    batch.end();
  }

  dispose(): void { this.off(); this.batch.dispose(); this.trails.clear(); }
}
