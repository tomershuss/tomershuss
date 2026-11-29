/**
 * Reference geometry: ecliptic grid, velocity/acceleration vectors, Lagrange points, and the Hill
 * sphere and Roche limit of the selected body.
 */
import type { Layer, RenderContext } from '../context';
import { AU } from '../../physics/constants';
import { hillRadius, lagrangePoints, rocheLimit } from '../../physics/analysis';
import { stateToElements } from '../../physics/kepler';
import { LineBatch, TagPool, fmtAcc, fmtLen, fmtSpd, overlayRoot, project } from './util';

const s2 = [0, 0];
const X: number[] = [1, 0, 0], Y: number[] = [0, 1, 0];

function niceStep(raw: number): number {
  const p = Math.pow(10, Math.floor(Math.log10(raw)));
  const m = raw / p;
  return (m >= 5 ? 5 : m >= 2 ? 2 : 1) * p;
}
function ringLabel(r: number, unit: number): string {
  if (unit === AU) return `${Number((r / AU).toPrecision(6))} AU`;
  const km = r / 1e3;
  if (km >= 1e6) return `${Number((km / 1e6).toPrecision(6)).toLocaleString('en-US')} M km`;
  return `${Number(km.toPrecision(6)).toLocaleString('en-US')} km`;
}

export class GuidesLayer implements Layer {
  name = 'guides';
  private grid: LineBatch;
  private lines: LineBatch;
  private tags: TagPool;
  private right = [1, 0, 0];
  private up = [0, 0, 1];
  private fwd = [0, 1, 0];

  constructor(private ctx: RenderContext) {
    this.grid = new LineBatch(ctx.scene, { depthTest: true, renderOrder: 2 });
    this.lines = new LineBatch(ctx.scene, { depthTest: false, renderOrder: 15 });
    this.tags = new TagPool(overlayRoot(ctx));
  }

  update(ctx: RenderContext): void {
    this.grid.begin(ctx); this.lines.begin(ctx); this.tags.begin();
    if (ctx.sample && ctx.n > 0) {
      const e = ctx.camera.matrixWorld.elements;
      this.right[0] = e[0]; this.right[1] = e[1]; this.right[2] = e[2];
      this.up[0] = e[4]; this.up[1] = e[5]; this.up[2] = e[6];
      this.fwd[0] = -e[8]; this.fwd[1] = -e[9]; this.fwd[2] = -e[10];
      const view = ctx.app.view;
      const sel = ctx.indexOf(ctx.app.selectedId);
      if (view.grid) this.drawGrid(ctx);
      if (sel >= 0) {
        if (view.vectors) this.drawVectors(ctx, sel);
        if (view.lagrange) this.drawLagrange(ctx, sel);
        if (view.spheres) this.drawSpheres(ctx, sel);
      }
    }
    this.grid.end(); this.lines.end(); this.tags.end();
  }

  /* ----------------------------------------- grid ----------------------------------------- */

  private drawGrid(ctx: RenderContext): void {
    let c = 0;
    for (let i = 1; i < ctx.n; i++) if (ctx.bodies[i].mass > ctx.bodies[c].mass) c = i;
    const cx = ctx.pos[c * 3], cy = ctx.pos[c * 3 + 1], cz = ctx.pos[c * 3 + 2];
    const E = ctx.cameraDistance;
    // Round ring spacing in the unit the labels use (AU for interplanetary scales, km below).
    const unit = E / 3.2 >= 0.0099 * AU ? AU : 1e3;
    const step = niceStep(E / 3.2 / unit) * unit;
    const fx = ctx.origin[0] - cx, fy = ctx.origin[1] - cy;
    const rho = Math.hypot(fx, fy);
    const g = this.grid;
    const R = 0.36, G = 0.52, B = 0.78;
    const hi = ctx.dpr > 1 ? 1.35 : 1;
    const a0 = 0.085 * hi, a1 = 0.19 * hi;
    let labelAz: number;
    let kMin: number, kMax: number;
    const full = rho < 6 * E;
    if (full) {
      kMin = 1; kMax = Math.min(48, Math.ceil((rho + 2.6 * E) / step));
      labelAz = rho > 0.4 * step ? Math.atan2(fy, fx) + 0.0 : Math.atan2(this.right[1], this.right[0]);
      for (let k = kMin; k <= kMax; k++) g.circle(cx, cy, cz, k * step, X, Y, 180, R, G, B, k % 5 === 0 ? a1 : a0);
      const rMax = kMax * step;
      for (let s = 0; s < 12; s++) {
        const t = (s / 12) * Math.PI * 2;
        g.line(cx, cy, cz, cx + Math.cos(t) * rMax, cy + Math.sin(t) * rMax, cz, R, G, B, s % 3 === 0 ? a0 : a0 * 0.55);
      }
    } else {
      // Far from the centre: draw only the arcs passing near the focus.
      kMin = Math.max(1, Math.floor((rho - 2.6 * E) / step)); kMax = Math.ceil((rho + 2.6 * E) / step);
      if (kMax - kMin > 40) kMax = kMin + 40;
      const az = Math.atan2(fy, fx);
      labelAz = az;
      const half = Math.min(Math.PI, 3.2 * E / rho);
      const segs = 96;
      for (let k = kMin; k <= kMax; k++) {
        const r = k * step, base = g.alloc(segs + 1);
        for (let s = 0; s <= segs; s++) {
          const t = az - half + (2 * half * s) / segs;
          g.set(base + s, cx + Math.cos(t) * r, cy + Math.sin(t) * r, cz, R, G, B, k % 5 === 0 ? a1 : a0);
        }
        g.strip(base, segs + 1);
      }
      g.line(cx + Math.cos(az) * kMin * step, cy + Math.sin(az) * kMin * step, cz, cx + Math.cos(az) * kMax * step, cy + Math.sin(az) * kMax * step, cz, R, G, B, a0);
    }
    // Distance labels along one azimuth; thin them so they never crowd.
    const ca = Math.cos(labelAz), sa = Math.sin(labelAz);
    let lastX = NaN, lastY = NaN, shown = 0;
    for (let k = kMin; k <= kMax && shown < 14; k++) {
      const r = k * step;
      if (!project(ctx, cx + ca * r, cy + sa * r, cz, s2)) continue;
      if (s2[0] < 8 || s2[1] < 8 || s2[0] > ctx.width - 60 || s2[1] > ctx.height - 16) continue;
      if (Number.isFinite(lastX) && Math.hypot(s2[0] - lastX, s2[1] - lastY) < 46) continue;
      this.tags.place(`g${k}`, ringLabel(r, unit), s2[0] + 4, s2[1] + 2, 'grid');
      lastX = s2[0]; lastY = s2[1]; shown++;
    }
  }

  /* ---------------------------------------- vectors --------------------------------------- */

  private arrow(ctx: RenderContext, i: number, dx: number, dy: number, dz: number, px: number, r: number, g: number, b: number, key: string, text: string, cls: string): void {
    const m = Math.hypot(dx, dy, dz);
    if (!(m > 0)) return;
    dx /= m; dy /= m; dz /= m;
    const i3 = i * 3;
    const x0 = ctx.pos[i3], y0 = ctx.pos[i3 + 1], z0 = ctx.pos[i3 + 2];
    const mpp = ctx.pixelAngle * ctx.camDist[i]; // metres per pixel at the body
    const len = px * mpp;
    const x1 = x0 + dx * len, y1 = y0 + dy * len, z1 = z0 + dz * len;
    const L = this.lines;
    L.line(x0, y0, z0, x1, y1, z1, r, g, b, 0.35, 1);
    // Barbs in the screen plane.
    const f = this.fwd;
    let qx = dy * f[2] - dz * f[1], qy = dz * f[0] - dx * f[2], qz = dx * f[1] - dy * f[0];
    const ql = Math.hypot(qx, qy, qz);
    if (ql > 1e-6) {
      qx /= ql; qy /= ql; qz /= ql;
      const h = 8 * mpp, w = 3.6 * mpp;
      L.line(x1, y1, z1, x1 - dx * h + qx * w, y1 - dy * h + qy * w, z1 - dz * h + qz * w, r, g, b, 1);
      L.line(x1, y1, z1, x1 - dx * h - qx * w, y1 - dy * h - qy * w, z1 - dz * h - qz * w, r, g, b, 1);
    }
    if (project(ctx, x1, y1, z1, s2)) this.tags.place(key, text, s2[0] + 6, s2[1] - 6, cls);
  }

  private drawVectors(ctx: RenderContext, i: number): void {
    const i3 = i * 3, p = ctx.primaryOf[i];
    let vx = ctx.vel[i3], vy = ctx.vel[i3 + 1], vz = ctx.vel[i3 + 2];
    let rel = '';
    if (p >= 0 && p < ctx.n && !ctx.rotating) {
      vx -= ctx.vel[p * 3]; vy -= ctx.vel[p * 3 + 1]; vz -= ctx.vel[p * 3 + 2];
      rel = ` rel. ${ctx.bodies[p].name}`;
    }
    const v = Math.hypot(vx, vy, vz);
    const ax = ctx.acc[i3], ay = ctx.acc[i3 + 1], az = ctx.acc[i3 + 2];
    const a = Math.hypot(ax, ay, az);
    const clamp = (x: number) => Math.max(26, Math.min(150, x));
    this.arrow(ctx, i, vx, vy, vz, clamp(34 + 16 * Math.log10(1 + v / 10)), 0.42, 0.78, 1.0, 'vel', `v ${fmtSpd(v)}${rel}`, 'vel');
    this.arrow(ctx, i, ax, ay, az, clamp(30 + 12 * Math.log10(1 + a / 1e-6)), 1.0, 0.70, 0.33, 'acc', `a ${fmtAcc(a)}`, 'acc');
  }

  /* ---------------------------------- Lagrange / spheres ---------------------------------- */

  private drawLagrange(ctx: RenderContext, i: number): void {
    const p = ctx.primaryOf[i];
    if (p < 0 || p >= ctx.n) return;
    const P = ctx.pos, V = ctx.vel, i3 = i * 3, p3 = p * 3;
    const m1 = ctx.bodies[p].mass, m2 = ctx.bodies[i].mass;
    if (!(m1 > 0) || !(m2 > 0) || m2 > m1) return;
    // The construction only uses differences and cross products, so view-frame vectors work as well as inertial ones.
    const pts = lagrangePoints([P[p3], P[p3 + 1], P[p3 + 2]], [V[p3], V[p3 + 1], V[p3 + 2]], m1, [P[i3], P[i3 + 1], P[i3 + 2]], [V[i3], V[i3 + 1], V[i3 + 2]], m2);
    const L = this.lines;
    const r = 0.72, g = 0.62, b = 1.0;
    // Line of syzygy (L3 – primary – L1 – body – L2) and the two equilateral triangles.
    L.line(pts[2][0], pts[2][1], pts[2][2], pts[1][0], pts[1][1], pts[1][2], r, g, b, 0.16);
    for (const k of [3, 4]) {
      L.line(P[p3], P[p3 + 1], P[p3 + 2], pts[k][0], pts[k][1], pts[k][2], r, g, b, 0.13);
      L.line(P[i3], P[i3 + 1], P[i3 + 2], pts[k][0], pts[k][1], pts[k][2], r, g, b, 0.13);
    }
    for (let k = 0; k < 5; k++) {
      if (!project(ctx, pts[k][0], pts[k][1], pts[k][2], s2)) continue;
      if (s2[0] < -20 || s2[1] < -20 || s2[0] > ctx.width + 20 || s2[1] > ctx.height + 20) continue;
      this.tags.place(`L${k}`, `L${k + 1}`, s2[0] - 0.5, s2[1] - 6.5, 'lag');
    }
  }

  private sphere(ctx: RenderContext, cx: number, cy: number, cz: number, rad: number, nrm: number[], r: number, g: number, b: number, key: string, text: string, cls: string): void {
    const L = this.lines;
    // In-plane circle (dashed) and the silhouette facing the camera (solid).
    let ux = nrm[1], uy = -nrm[0], uz = 0;
    let ul = Math.hypot(ux, uy, uz);
    if (ul < 1e-9) { ux = 1; uy = 0; uz = 0; ul = 1; }
    ux /= ul; uy /= ul; uz /= ul;
    const wx = nrm[1] * uz - nrm[2] * uy, wy = nrm[2] * ux - nrm[0] * uz, wz = nrm[0] * uy - nrm[1] * ux;
    L.circle(cx, cy, cz, rad, [ux, uy, uz], [wx, wy, wz], 144, r, g, b, 0.5, 2);
    L.circle(cx, cy, cz, rad, this.right, this.up, 144, r, g, b, 0.32);
    if (project(ctx, cx + this.up[0] * rad, cy + this.up[1] * rad, cz + this.up[2] * rad, s2) && s2[1] > 4 && s2[1] < ctx.height && s2[0] > 0 && s2[0] < ctx.width) {
      this.tags.place(key, text, s2[0] + 6, s2[1] - 14, cls);
    } else if (project(ctx, cx + ux * rad, cy + uy * rad, cz + uz * rad, s2)) {
      this.tags.place(key, text, s2[0] + 6, s2[1] - 14, cls);
    }
  }

  private drawSpheres(ctx: RenderContext, i: number): void {
    const p = ctx.primaryOf[i];
    if (p < 0 || p >= ctx.n) return;
    const P = ctx.pos, V = ctx.vel, i3 = i * 3, p3 = p * 3;
    const M = ctx.bodies[p].mass, m = ctx.bodies[i].mass;
    if (!(M > 0) || !(m > 0)) return;
    const rx = P[i3] - P[p3], ry = P[i3 + 1] - P[p3 + 1], rz = P[i3 + 2] - P[p3 + 2];
    const el = stateToElements([rx, ry, rz], [V[i3] - V[p3], V[i3 + 1] - V[p3 + 1], V[i3 + 2] - V[p3 + 2]], ctx.app.config.G * (M + m));
    const hm = Math.hypot(el.h[0], el.h[1], el.h[2]);
    const nrm = hm > 0 ? [el.h[0] / hm, el.h[1] / hm, el.h[2] / hm] : [0, 0, 1];
    const dist = Math.hypot(rx, ry, rz);
    const rH = el.bound ? hillRadius(el.a, el.e, m, M) : dist * Math.cbrt(m / (3 * M));
    const mpp = ctx.pixelAngle * Math.max(ctx.camDist[i], 1);
    if (rH > ctx.bodies[i].radius && rH / mpp > 6) {
      this.sphere(ctx, P[i3], P[i3 + 1], P[i3 + 2], rH, nrm, 0.56, 0.85, 0.69, 'hill', `Hill sphere  ${fmtLen(rH)}`, 'hill');
    }
    const dR = rocheLimit(ctx.app.config.rocheCoefficient, M, m, ctx.bodies[i].radius);
    const mppP = ctx.pixelAngle * Math.max(ctx.camDist[p], 1);
    if (dR > 0 && dR / mppP > 6) {
      this.sphere(ctx, P[p3], P[p3 + 1], P[p3 + 2], dR, nrm, 1.0, 0.55, 0.47, 'roche', `Roche limit for ${ctx.bodies[i].name}  ${fmtLen(dR)}`, 'roche');
    }
  }

  dispose(): void { this.grid.dispose(); this.lines.dispose(); this.tags.dispose(); void this.ctx; }
}
