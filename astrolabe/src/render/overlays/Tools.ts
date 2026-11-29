/**
 * Interactive tools.
 *
 *  move    Drag a body to a new position. The simulation is paused for the duration of the drag.
 *          Hold Shift to also cancel the body's velocity relative to its primary.
 *  launch  Press, drag and release to add a body with a chosen velocity. A live N-body preview of
 *          its trajectory is requested from the physics worker while aiming.
 *
 * Both work in the plane through the start point parallel to the reference plane (the ecliptic,
 * or the orbital plane in a co-rotating frame), or in the screen plane when the camera is within
 * about 15° of edge-on.
 */
import type { Layer, PointerInfo, RenderContext } from '../context';
import type { Prediction } from '../../sim/protocol';
import type { NewBody } from '../../physics/simulation';
import { LineBatch, fmtSpd, overlayRoot } from './util';

const EDGE_ON = Math.sin(15 * Math.PI / 180);

interface MoveState {
  id: number;
  plane: number[]; normal: number[]; grab: number[];
  wasPaused: boolean;
  target: number[] | null;
  shift: boolean;
  primaryId: number;
  moved: boolean;
}

interface AimState {
  /** Dominant body at the launch point (−1 if the universe is empty). */
  domId: number;
  /** Body the launch starts from, or −1. */
  onId: number;
  /** Start point as an offset from the dominant body (view frame), so it travels with it. */
  rel: number[];
  normal: number[];
  sx: number; sy: number;
  x: number; y: number;
  /** Latest valid pointer position on the plane, as an offset from the dominant body. */
  q: number[];
  pred: Prediction | null;
  pending: boolean;
  lastReq: number;
  dirty: boolean;
}

export class ToolsLayer implements Layer {
  name = 'tools';
  private lines: LineBatch;
  private readout: HTMLDivElement;
  private hint: HTMLDivElement;
  private move: MoveState | null = null;
  private aim: AimState | null = null;
  private o = [0, 0, 0];
  private d = [0, 0, 0];
  private hit = [0, 0, 0];
  private v3 = [0, 0, 0];
  private hintTool = '';
  private onKey: (e: KeyboardEvent) => void;
  private seq = 0;

  constructor(private ctx: RenderContext) {
    this.lines = new LineBatch(ctx.scene, { depthTest: false, renderOrder: 18 });
    const root = overlayRoot(ctx);
    this.readout = document.createElement('div');
    this.readout.className = 'ov-readout';
    this.readout.style.display = 'none';
    this.hint = document.createElement('div');
    this.hint.className = 'ov-hint';
    this.hint.style.display = 'none';
    root.append(this.readout, this.hint);
    this.onKey = (e) => {
      if (e.key !== 'Escape') return;
      if (this.aim) { this.cancelAim(); e.stopPropagation(); }
      else if (this.move) { this.endMove(true); e.stopPropagation(); }
    };
    window.addEventListener('keydown', this.onKey, true);
  }

  /* ---------------------------------------- geometry -------------------------------------- */

  private planeNormal(ctx: RenderContext): number[] {
    const e = ctx.camera.matrixWorld.elements;
    const fx = -e[8], fy = -e[9], fz = -e[10];
    return Math.abs(fz) < EDGE_ON ? [-fx, -fy, -fz] : [0, 0, 1];
  }

  /** Intersect the pointer ray with the plane through `p` with normal `n`. */
  private rayPlane(ctx: RenderContext, x: number, y: number, p: ArrayLike<number>, n: number[], out: number[]): boolean {
    const o = this.o, d = this.d;
    ctx.screenRay(x, y, o, d);
    const den = d[0] * n[0] + d[1] * n[1] + d[2] * n[2];
    if (Math.abs(den) < 1e-5) return false;
    const t = ((p[0] - o[0]) * n[0] + (p[1] - o[1]) * n[1] + (p[2] - o[2]) * n[2]) / den;
    if (!(t > 0)) return false;
    out[0] = o[0] + d[0] * t; out[1] = o[1] + d[1] * t; out[2] = o[2] + d[2] * t;
    return true;
  }

  /** Body with the strongest tidal influence (m / r³) at a view-frame point. */
  private dominantAt(ctx: RenderContext, x: number, y: number, z: number): number {
    let best = -1, score = 0;
    for (let i = 0; i < ctx.n; i++) {
      const m = ctx.bodies[i].mass;
      if (!(m > 0)) continue;
      const dx = ctx.pos[i * 3] - x, dy = ctx.pos[i * 3 + 1] - y, dz = ctx.pos[i * 3 + 2] - z;
      const r2 = dx * dx + dy * dy + dz * dz;
      const s = m / (r2 * Math.sqrt(r2) + 1e-30);
      if (s > score) { score = s; best = i; }
    }
    return best;
  }

  /* ----------------------------------------- events --------------------------------------- */

  onPointer(ctx: RenderContext, p: PointerInfo): boolean {
    const tool = ctx.app.tool;
    if (tool === 'move') return this.pointerMove(ctx, p);
    if (tool === 'launch') return this.pointerLaunch(ctx, p);
    return false;
  }

  private pointerMove(ctx: RenderContext, p: PointerInfo): boolean {
    if (p.type === 'down') {
      if (p.button !== 0) return false;
      let i = ctx.pick(p.x, p.y, 12);
      if (i < 0) i = ctx.indexOf(ctx.app.selectedId);
      if (i < 0) return false;
      const pos = [ctx.pos[i * 3], ctx.pos[i * 3 + 1], ctx.pos[i * 3 + 2]];
      const normal = this.planeNormal(ctx);
      const grab = [0, 0, 0];
      if (this.rayPlane(ctx, p.x, p.y, pos, normal, this.hit)) { grab[0] = pos[0] - this.hit[0]; grab[1] = pos[1] - this.hit[1]; grab[2] = pos[2] - this.hit[2]; }
      const st = ctx.store.getState();
      const wasPaused = st.paused;
      if (!wasPaused) { ctx.client.setPaused(true); st.set({ paused: true }); }
      const pi = ctx.primaryOf[i];
      this.move = { id: ctx.bodies[i].id, plane: pos, normal, grab, wasPaused, target: null, shift: p.shift, primaryId: pi >= 0 && pi < ctx.n ? ctx.bodies[pi].id : -1, moved: false };
      if (st.selectedId !== ctx.bodies[i].id) st.set({ selectedId: ctx.bodies[i].id });
      ctx.canvas.style.cursor = 'grabbing';
      return true;
    }
    const mv = this.move;
    if (!mv) return false;
    if (p.type === 'move') {
      mv.shift = p.shift;
      if (p.dragged && this.rayPlane(ctx, p.x, p.y, mv.plane, mv.normal, this.hit)) {
        mv.target = [this.hit[0] + mv.grab[0], this.hit[1] + mv.grab[1], this.hit[2] + mv.grab[2]];
      }
      return true;
    }
    if (p.type === 'up' || p.type === 'cancel') { mv.shift = p.shift; this.endMove(false); return true; }
    return true;
  }

  private flushMove(ctx: RenderContext): void {
    const mv = this.move;
    if (!mv || !mv.target) return;
    const out = this.v3;
    ctx.toInertial(mv.target[0], mv.target[1], mv.target[2], out);
    ctx.client.updateBody(mv.id, { pos: [out[0], out[1], out[2]] });
    mv.target = null;
    mv.moved = true;
  }

  private endMove(cancel: boolean): void {
    const mv = this.move, ctx = this.ctx;
    if (!mv) return;
    if (!cancel) {
      this.flushMove(ctx);
      if (mv.shift && mv.moved) {
        // Come to rest relative to the primary (inertial velocity = the primary's velocity).
        const pi = ctx.indexOf(mv.primaryId), f = ctx.sample?.frame;
        const vel: [number, number, number] = pi >= 0 && f ? [f.vel[pi * 3], f.vel[pi * 3 + 1], f.vel[pi * 3 + 2]] : [0, 0, 0];
        ctx.client.updateBody(mv.id, { vel });
      }
    }
    if (!mv.wasPaused) { ctx.client.setPaused(false); ctx.store.getState().set({ paused: false }); }
    this.move = null;
    ctx.canvas.style.cursor = '';
  }

  private pointerLaunch(ctx: RenderContext, p: PointerInfo): boolean {
    if (p.type === 'down') {
      if (p.button !== 0) { if (this.aim) { this.cancelAim(); return true; } return false; }
      if (!ctx.sample) return false;
      const hitBody = ctx.pick(p.x, p.y, 8);
      const normal = this.planeNormal(ctx);
      let start: number[];
      if (hitBody >= 0) start = [ctx.pos[hitBody * 3], ctx.pos[hitBody * 3 + 1], ctx.pos[hitBody * 3 + 2]];
      else {
        if (!this.rayPlane(ctx, p.x, p.y, ctx.origin, normal, this.hit)) return false;
        start = [this.hit[0], this.hit[1], this.hit[2]];
      }
      const dom = hitBody >= 0 ? hitBody : this.dominantAt(ctx, start[0], start[1], start[2]);
      const dp = dom >= 0 ? [ctx.pos[dom * 3], ctx.pos[dom * 3 + 1], ctx.pos[dom * 3 + 2]] : [0, 0, 0];
      const rel = [start[0] - dp[0], start[1] - dp[1], start[2] - dp[2]];
      this.aim = {
        domId: dom >= 0 ? ctx.bodies[dom].id : -1, onId: hitBody >= 0 ? ctx.bodies[hitBody].id : -1, rel, normal,
        sx: p.x, sy: p.y, x: p.x, y: p.y, q: [rel[0], rel[1], rel[2]], pred: null, pending: false, lastReq: 0, dirty: true,
      };
      return true;
    }
    const aim = this.aim;
    if (p.type === 'move') {
      if (!aim) {
        // Hovering: keep the crosshair and the hover highlight.
        ctx.canvas.style.cursor = 'crosshair';
        const h = ctx.pick(p.x, p.y);
        const id = h >= 0 ? ctx.bodies[h].id : null;
        const st = ctx.store.getState();
        if (st.hoverId !== id) st.set({ hoverId: id });
        return true;
      }
      if (p.buttons & 2) { this.cancelAim(); return true; }
      aim.x = p.x; aim.y = p.y; aim.dirty = true;
      return true;
    }
    if (!aim) return false;
    if (p.type === 'cancel') { this.cancelAim(); return true; }
    if (p.type === 'up') {
      aim.x = p.x; aim.y = p.y;
      const drag = Math.hypot(aim.x - aim.sx, aim.y - aim.sy);
      if (drag < 5) {
        // A plain click selects whatever is under the pointer.
        const h = ctx.pick(p.x, p.y);
        ctx.store.getState().set({ selectedId: h >= 0 ? ctx.bodies[h].id : null });
        this.cancelAim();
        return true;
      }
      const body = this.candidate(ctx, aim);
      this.cancelAim();
      if (body) {
        const store = ctx.store;
        ctx.client.addBody(body.body).then((id) => { store.getState().set({ selectedId: id }); });
      }
      return true;
    }
    return true;
  }

  private cancelAim(): void {
    this.aim = null;
    this.readout.style.display = 'none';
  }

  /* ------------------------------------------ launch -------------------------------------- */

  private uniqueName(ctx: RenderContext, base: string): string {
    const names = new Set(ctx.bodies.map((b) => b.name));
    if (!names.has(base)) return base;
    for (let k = 2; k < 10000; k++) if (!names.has(`${base} ${k}`)) return `${base} ${k}`;
    return `${base} ${Date.now()}`;
  }

  /**
   * The body the current aim would create (inertial state), plus reference quantities for the
   * read-out. Returns null if the geometry is degenerate.
   */
  private candidate(ctx: RenderContext, aim: AimState): { body: NewBody; speed: number; start: number[]; dir: number[]; dom: number; dist: number; relSpeed: number } | null {
    const dom = ctx.indexOf(aim.domId);
    const tpl = ctx.app.launch.template;
    const dp = dom >= 0 ? [ctx.pos[dom * 3], ctx.pos[dom * 3 + 1], ctx.pos[dom * 3 + 2]] : [0, 0, 0];
    const anchor = [dp[0] + aim.rel[0], dp[1] + aim.rel[1], dp[2] + aim.rel[2]];
    // Pointer on the plane (kept from the last valid intersection if the ray now misses it).
    if (this.rayPlane(ctx, aim.x, aim.y, anchor, aim.normal, this.hit)) { aim.q[0] = this.hit[0] - dp[0]; aim.q[1] = this.hit[1] - dp[1]; aim.q[2] = this.hit[2] - dp[2]; }
    let dx = aim.q[0] - aim.rel[0], dy = aim.q[1] - aim.rel[1], dz = aim.q[2] - aim.rel[2];
    const dl = Math.hypot(dx, dy, dz);
    if (!(dl > 0)) return null;
    dx /= dl; dy /= dl; dz /= dl;
    const speed = Math.hypot(aim.x - aim.sx, aim.y - aim.sy) * ctx.app.launch.speedPerPixel;
    const on = ctx.indexOf(aim.onId);
    let start = anchor;
    if (on >= 0) {
      // Leave from just above the surface, on the side the launch points to.
      const lift = (ctx.bodies[on].radius + tpl.radius) * 1.02;
      start = [anchor[0] + dx * lift, anchor[1] + dy * lift, anchor[2] + dz * lift];
    }
    const pos = this.v3;
    ctx.toInertial(start[0], start[1], start[2], pos);
    const p: [number, number, number] = [pos[0], pos[1], pos[2]];
    ctx.dirToInertial(dx * speed, dy * speed, dz * speed, pos);
    const vel: [number, number, number] = [pos[0], pos[1], pos[2]];
    const f = ctx.sample?.frame;
    if (ctx.app.launch.relative && dom >= 0 && f) { vel[0] += f.vel[dom * 3]; vel[1] += f.vel[dom * 3 + 1]; vel[2] += f.vel[dom * 3 + 2]; }
    let relSpeed = speed;
    if (dom >= 0 && f) relSpeed = Math.hypot(vel[0] - f.vel[dom * 3], vel[1] - f.vel[dom * 3 + 1], vel[2] - f.vel[dom * 3 + 2]);
    const dist = Math.hypot(start[0] - dp[0], start[1] - dp[1], start[2] - dp[2]);
    const body: NewBody = {
      name: this.uniqueName(ctx, tpl.name), kind: tpl.kind, mass: tpl.mass, radius: tpl.radius, color: tpl.color,
      pos: p, vel, luminosity: tpl.luminosity, visual: { style: tpl.style, seed: (this.seq++ * 7919 + 13) % 100000 },
    };
    return { body, speed, start, dir: [dx, dy, dz], dom, dist, relSpeed };
  }

  private requestPreview(ctx: RenderContext, aim: AimState, c: NonNullable<ReturnType<ToolsLayer['candidate']>>): void {
    const nowMs = performance.now();
    if (aim.pending || !aim.dirty || nowMs - aim.lastReq < 70 || c.dom < 0) return;
    const mu = ctx.app.config.G * (ctx.bodies[c.dom].mass + c.body.mass);
    const en = 0.5 * c.relSpeed * c.relSpeed - mu / Math.max(c.dist, 1);
    let duration: number;
    if (en < 0) { const a = -mu / (2 * en); duration = 2 * Math.PI * Math.sqrt(a * a * a / mu); }
    else duration = Math.max(5 * c.dist, 0.6 * ctx.cameraDistance) / Math.max(c.relSpeed, 1); // unbound: far enough to read on screen
    if (!(duration > 0) || !Number.isFinite(duration)) return;
    aim.pending = true; aim.dirty = false; aim.lastReq = nowMs;
    ctx.client.predict({ candidate: c.body, duration, samples: 181, relativeTo: aim.domId }).then((pr) => {
      aim.pending = false;
      if (this.aim === aim) aim.pred = pr;
    }, () => { aim.pending = false; });
  }

  /* ------------------------------------------ frame --------------------------------------- */

  update(ctx: RenderContext): void {
    const L = this.lines;
    L.begin(ctx);
    const tool = ctx.app.tool;
    if (tool !== this.hintTool) {
      this.hintTool = tool;
      if (tool === 'launch') { this.hint.innerHTML = '<b>Launch</b> — press, drag to set the velocity, release · Esc cancels'; this.hint.style.display = ''; }
      else if (tool === 'move') { this.hint.innerHTML = '<b>Move</b> — drag a body · hold Shift to stop it relative to its primary · right-drag orbits the camera'; this.hint.style.display = ''; }
      else this.hint.style.display = 'none';
      if (tool !== 'launch' && this.aim) this.cancelAim();
      if (tool !== 'move' && this.move) this.endMove(true);
      if (tool === 'select') ctx.canvas.style.cursor = '';
    }
    if (this.move) this.flushMove(ctx);

    const aim = this.aim;
    if (aim && ctx.sample) {
      const c = this.candidate(ctx, aim);
      const drag = Math.hypot(aim.x - aim.sx, aim.y - aim.sy);
      if (c && drag >= 5) {
        this.requestPreview(ctx, aim, c);
        const dom = c.dom;
        const dp = dom >= 0 ? [ctx.pos[dom * 3], ctx.pos[dom * 3 + 1], ctx.pos[dom * 3 + 2]] : [0, 0, 0];
        // Velocity arrow from the launch point to the pointer.
        const tip = [dp[0] + aim.q[0], dp[1] + aim.q[1], dp[2] + aim.q[2]];
        const on = ctx.indexOf(aim.onId);
        const s = on >= 0
          ? [dp[0] + aim.rel[0] + c.dir[0] * ctx.displayRadius[on], dp[1] + aim.rel[1] + c.dir[1] * ctx.displayRadius[on], dp[2] + aim.rel[2] + c.dir[2] * ctx.displayRadius[on]]
          : c.start;
        L.line(s[0], s[1], s[2], tip[0], tip[1], tip[2], 1.0, 0.71, 0.33, 0.55, 1);
        const mpp = ctx.pixelAngle * Math.max(ctx.cameraDistance, 1);
        const e = ctx.camera.matrixWorld.elements;
        const fx = -e[8], fy = -e[9], fz = -e[10];
        let qx = c.dir[1] * fz - c.dir[2] * fy, qy = c.dir[2] * fx - c.dir[0] * fz, qz = c.dir[0] * fy - c.dir[1] * fx;
        const ql = Math.hypot(qx, qy, qz) || 1; qx /= ql; qy /= ql; qz /= ql;
        const h = 10 * mpp, w = 4.2 * mpp;
        L.line(tip[0], tip[1], tip[2], tip[0] - c.dir[0] * h + qx * w, tip[1] - c.dir[1] * h + qy * w, tip[2] - c.dir[2] * h + qz * w, 1.0, 0.71, 0.33, 1);
        L.line(tip[0], tip[1], tip[2], tip[0] - c.dir[0] * h - qx * w, tip[1] - c.dir[1] * h - qy * w, tip[2] - c.dir[2] * h - qz * w, 1.0, 0.71, 0.33, 1);
        // Launch point marker.
        L.circle(c.start[0], c.start[1], c.start[2], 4 * mpp, [e[0], e[1], e[2]], [e[4], e[5], e[6]], 20, 1.0, 0.71, 0.33, 0.9);

        // Predicted path (N-body), relative to the dominant body.
        const pr = aim.pred;
        if (pr && pr.count >= 2 && dom >= 0) {
          const m = ctx.frameMatrix;
          const base = L.alloc(pr.count);
          for (let k = 0; k < pr.count; k++) {
            const x = pr.points[k * 3], y = pr.points[k * 3 + 1], z = pr.points[k * 3 + 2];
            const u = k / (pr.count - 1);
            L.set(base + k, dp[0] + m[0] * x + m[1] * y + m[2] * z, dp[1] + m[3] * x + m[4] * y + m[5] * z, dp[2] + m[6] * x + m[7] * y + m[8] * z, 1.0, 0.9, 0.62, 0.95 - 0.7 * u);
          }
          L.strip(base, pr.count);
          if (pr.collided) {
            const k = (pr.count - 1) * 3;
            const x = pr.points[k], y = pr.points[k + 1], z = pr.points[k + 2];
            L.circle(dp[0] + m[0] * x + m[1] * y + m[2] * z, dp[1] + m[3] * x + m[4] * y + m[5] * z, dp[2] + m[6] * x + m[7] * y + m[8] * z, 6 * mpp, [e[0], e[1], e[2]], [e[4], e[5], e[6]], 16, 1.0, 0.45, 0.35, 1);
          }
        }

        // Read-out next to the pointer.
        let html = `<b>${fmtSpd(c.speed)}</b>`;
        if (dom >= 0) {
          const mu = ctx.app.config.G * ctx.bodies[dom].mass;
          const vc = Math.sqrt(mu / Math.max(c.dist, 1));
          const name = ctx.bodies[dom].name;
          const state = c.relSpeed >= Math.SQRT2 * vc ? '<span class="hi">escapes</span>' : 'bound';
          html += ctx.app.launch.relative ? ` <span class="lo">rel. ${escapeHtml(name)}</span>` : ` <span class="lo">inertial · ${fmtSpd(c.relSpeed)} rel. ${escapeHtml(name)}</span>`;
          html += `<br><span class="lo">circular</span> ${fmtSpd(vc)} · <span class="lo">escape</span> ${fmtSpd(Math.SQRT2 * vc)} · ${state}`;
          if (pr?.collided) html += '<br><span class="hi">impact predicted</span>';
        }
        this.readout.innerHTML = html;
        const rx = Math.min(aim.x + 16, ctx.width - 250), ry = Math.min(aim.y + 18, ctx.height - 64);
        this.readout.style.transform = `translate3d(${rx.toFixed(0)}px, ${ry.toFixed(0)}px, 0)`;
        this.readout.style.display = '';
      } else {
        this.readout.style.display = 'none';
      }
    }
    L.end();
  }

  dispose(): void {
    window.removeEventListener('keydown', this.onKey, true);
    this.lines.dispose();
    this.readout.remove(); this.hint.remove();
  }
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
}
