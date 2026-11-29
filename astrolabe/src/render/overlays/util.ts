/**
 * Shared helpers for overlay layers: a batched line renderer that is refilled every frame
 * (floating-origin safe), a pool of positioned HTML tags, and screen projection.
 */
import * as THREE from 'three';
import { SCALE, type RenderContext } from '../context';

/* ------------------------------------------------------------------------------------------ */
/* Projection                                                                                  */
/* ------------------------------------------------------------------------------------------ */

/**
 * Project a view-frame point (metres) to CSS pixels. Writes [x, y] into `out` and returns false
 * if the point is behind the camera.
 */
export function project(ctx: RenderContext, x: number, y: number, z: number, out: number[] | Float32Array): boolean {
  const cam = ctx.camera;
  const e = cam.matrixWorldInverse.elements, p = cam.projectionMatrix.elements;
  const sx = (x - ctx.origin[0]) * SCALE, sy = (y - ctx.origin[1]) * SCALE, sz = (z - ctx.origin[2]) * SCALE;
  const vx = e[0] * sx + e[4] * sy + e[8] * sz + e[12];
  const vy = e[1] * sx + e[5] * sy + e[9] * sz + e[13];
  const vz = e[2] * sx + e[6] * sy + e[10] * sz + e[14];
  if (vz >= 0) return false;
  const w = -vz, hw = ctx.width / 2, hh = ctx.height / 2;
  // p[8] and p[9] carry the off-centre shift the renderer applies to keep the scene clear of panels.
  out[0] = hw + hw * ((p[0] * vx) / w - p[8]);
  out[1] = hh - hh * ((p[5] * vy) / w - p[9]);
  return true;
}

/** Camera position in view-frame metres. */
export function cameraPosition(ctx: RenderContext, out: number[] | Float64Array): void {
  out[0] = ctx.camera.position.x / SCALE + ctx.origin[0];
  out[1] = ctx.camera.position.y / SCALE + ctx.origin[1];
  out[2] = ctx.camera.position.z / SCALE + ctx.origin[2];
}

/* ------------------------------------------------------------------------------------------ */
/* Colours                                                                                     */
/* ------------------------------------------------------------------------------------------ */

const colorCache = new Map<string, [number, number, number]>();
const tmpColor = new THREE.Color();

/** Linear-RGB components of a CSS colour (cached). */
export function linearColor(css: string): [number, number, number] {
  let c = colorCache.get(css);
  if (!c) {
    try { tmpColor.set(css); } catch { tmpColor.set('#ffffff'); }
    c = [tmpColor.r, tmpColor.g, tmpColor.b];
    if (colorCache.size > 2000) colorCache.clear();
    colorCache.set(css, c);
  }
  return c;
}

/* ------------------------------------------------------------------------------------------ */
/* LineBatch                                                                                   */
/* ------------------------------------------------------------------------------------------ */

export interface LineBatchOptions {
  depthTest?: boolean;
  additive?: boolean;
  renderOrder?: number;
}

/**
 * One draw call of line segments whose vertices are rewritten every frame. Vertices are given in
 * view-frame metres and converted to scene coordinates (relative to the floating origin) here, in
 * double precision, so no absolute coordinate ever reaches a float32 buffer.
 */
export class LineBatch {
  readonly mesh: THREE.LineSegments;
  private geo = new THREE.BufferGeometry();
  private pos = new Float32Array(0);
  private col = new Float32Array(0);
  private idx = new Uint32Array(0);
  private posAttr!: THREE.BufferAttribute;
  private colAttr!: THREE.BufferAttribute;
  private idxAttr!: THREE.BufferAttribute;
  private nv = 0;
  private ni = 0;
  private ox = 0; private oy = 0; private oz = 0;

  constructor(private scene: THREE.Scene, opts: LineBatchOptions = {}) {
    const mat = new THREE.LineBasicMaterial({
      vertexColors: true, transparent: true, depthWrite: false, depthTest: opts.depthTest ?? true,
      blending: opts.additive ? THREE.AdditiveBlending : THREE.NormalBlending, toneMapped: false,
    });
    this.mesh = new THREE.LineSegments(this.geo, mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = opts.renderOrder ?? 10;
    this.mesh.visible = false;
    this.allocate(1024, 2048);
    scene.add(this.mesh);
  }

  private allocate(nv: number, ni: number): void {
    if (nv > this.pos.length / 3) {
      const cap = Math.max(nv, Math.ceil(this.pos.length / 3 * 1.6));
      const p = new Float32Array(cap * 3); p.set(this.pos.subarray(0, this.nv * 3));
      const c = new Float32Array(cap * 4); c.set(this.col.subarray(0, this.nv * 4));
      this.pos = p; this.col = c;
      this.posAttr = new THREE.BufferAttribute(p, 3); this.posAttr.setUsage(THREE.DynamicDrawUsage);
      this.colAttr = new THREE.BufferAttribute(c, 4); this.colAttr.setUsage(THREE.DynamicDrawUsage);
      this.geo.setAttribute('position', this.posAttr);
      this.geo.setAttribute('color', this.colAttr);
    }
    if (ni > this.idx.length) {
      const cap = Math.max(ni, Math.ceil(this.idx.length * 1.6));
      const x = new Uint32Array(cap); x.set(this.idx.subarray(0, this.ni));
      this.idx = x;
      this.idxAttr = new THREE.BufferAttribute(x, 1); this.idxAttr.setUsage(THREE.DynamicDrawUsage);
      this.geo.setIndex(this.idxAttr);
    }
  }

  begin(ctx: RenderContext): void {
    this.nv = 0; this.ni = 0;
    this.ox = ctx.origin[0]; this.oy = ctx.origin[1]; this.oz = ctx.origin[2];
  }

  /** Reserve n vertices and return the index of the first. */
  alloc(n: number): number {
    const base = this.nv;
    if ((base + n) * 3 > this.pos.length) this.allocate(base + n, 0);
    this.nv += n;
    return base;
  }

  /** Set vertex i from a view-frame position (metres) and a linear RGBA colour. */
  set(i: number, x: number, y: number, z: number, r: number, g: number, b: number, a: number): void {
    const p = this.pos, c = this.col, k = i * 3, q = i * 4;
    p[k] = (x - this.ox) * SCALE; p[k + 1] = (y - this.oy) * SCALE; p[k + 2] = (z - this.oz) * SCALE;
    c[q] = r; c[q + 1] = g; c[q + 2] = b; c[q + 3] = a;
  }

  /** Connect vertices base..base+n−1 as a polyline. `skip` = 2 draws every other segment (dashes). */
  strip(base: number, n: number, closed = false, skip = 1): void {
    const segs = closed ? n : n - 1;
    if (segs <= 0) return;
    if (this.ni + segs * 2 > this.idx.length) this.allocate(0, this.ni + segs * 2);
    const x = this.idx;
    let k = this.ni;
    for (let s = 0; s < segs; s += skip) { x[k++] = base + s; x[k++] = base + (s + 1) % n; }
    this.ni = k;
  }

  /** Connect two existing vertices. */
  seg(a: number, b: number): void {
    if (this.ni + 2 > this.idx.length) this.allocate(0, this.ni + 2);
    this.idx[this.ni++] = a; this.idx[this.ni++] = b;
  }

  /** A single segment between two view-frame points. */
  line(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, r: number, g: number, b: number, a: number, a1 = a): void {
    const base = this.alloc(2);
    this.set(base, x0, y0, z0, r, g, b, a);
    this.set(base + 1, x1, y1, z1, r, g, b, a1);
    this.strip(base, 2);
  }

  /** Circle of radius `rad` about c in the plane spanned by unit vectors u and v. */
  circle(cx: number, cy: number, cz: number, rad: number, u: ArrayLike<number>, v: ArrayLike<number>, segs: number, r: number, g: number, b: number, a: number, skip = 1): void {
    const base = this.alloc(segs);
    for (let s = 0; s < segs; s++) {
      const t = (s / segs) * Math.PI * 2, c = Math.cos(t) * rad, sn = Math.sin(t) * rad;
      this.set(base + s, cx + c * u[0] + sn * v[0], cy + c * u[1] + sn * v[1], cz + c * u[2] + sn * v[2], r, g, b, a);
    }
    this.strip(base, segs, true, skip);
  }

  end(): void {
    this.mesh.visible = this.ni > 0;
    if (!this.mesh.visible) return;
    this.geo.setDrawRange(0, this.ni);
    this.posAttr.clearUpdateRanges(); this.posAttr.addUpdateRange(0, this.nv * 3); this.posAttr.needsUpdate = true;
    this.colAttr.clearUpdateRanges(); this.colAttr.addUpdateRange(0, this.nv * 4); this.colAttr.needsUpdate = true;
    this.idxAttr.clearUpdateRanges(); this.idxAttr.addUpdateRange(0, this.ni); this.idxAttr.needsUpdate = true;
  }

  dispose(): void {
    this.scene.remove(this.mesh);
    this.geo.dispose();
    (this.mesh.material as THREE.Material).dispose();
  }
}

/* ------------------------------------------------------------------------------------------ */
/* HTML overlay                                                                                */
/* ------------------------------------------------------------------------------------------ */

const roots = new WeakMap<HTMLElement, HTMLDivElement>();

/** The shared HTML overlay container (sibling of the canvas, pointer-transparent). */
export function overlayRoot(ctx: RenderContext): HTMLDivElement {
  const parent = ctx.canvas.parentElement ?? document.body;
  let root = roots.get(parent);
  if (!root || !root.isConnected) {
    root = document.createElement('div');
    root.className = 'ov-root';
    // Directly after the canvas, so anything the application places later in the same container stacks above it.
    if (ctx.canvas.parentElement === parent) ctx.canvas.insertAdjacentElement('afterend', root); else parent.appendChild(root);
    roots.set(parent, root);
  }
  return root;
}

interface Tag { el: HTMLDivElement; used: boolean; text: string; cls: string; shown: boolean }

/** Pool of small positioned text tags, keyed by string; unused tags are hidden each frame. */
export class TagPool {
  private tags = new Map<string, Tag>();
  private layer: HTMLDivElement;

  constructor(root: HTMLElement, private baseClass = 'ov-tag') {
    this.layer = document.createElement('div');
    this.layer.className = 'ov-layer';
    root.appendChild(this.layer);
  }

  begin(): void { for (const t of this.tags.values()) t.used = false; }

  /** Show tag `key` with its anchor at (x, y) CSS px. `align`: 'l' text to the right of the point, 'c' centred, 'r' to the left. */
  place(key: string, text: string, x: number, y: number, cls = '', opacity = 1): void {
    let t = this.tags.get(key);
    if (!t) {
      const el = document.createElement('div');
      el.className = this.baseClass;
      this.layer.appendChild(el);
      t = { el, used: false, text: '', cls: '', shown: false };
      this.tags.set(key, t);
    }
    t.used = true;
    if (t.text !== text) { t.el.textContent = text; t.text = text; }
    if (t.cls !== cls) { t.el.className = cls ? `${this.baseClass} ${cls}` : this.baseClass; t.cls = cls; }
    t.el.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0)`;
    t.el.style.opacity = opacity >= 0.995 ? '' : opacity.toFixed(2);
    if (!t.shown) { t.el.style.display = ''; t.shown = true; }
  }

  end(): void {
    for (const [key, t] of this.tags) {
      if (t.used) continue;
      if (t.shown) { t.el.style.display = 'none'; t.shown = false; }
      if (this.tags.size > 400) { t.el.remove(); this.tags.delete(key); }
    }
  }

  dispose(): void { this.layer.remove(); this.tags.clear(); }
}

/** Compact magnitude formatting for on-canvas read-outs (independent of the UI's unit settings). */
export function fmtLen(m: number): string {
  const a = Math.abs(m);
  const AU = 149_597_870_700;
  if (a >= 0.01 * AU) return `${trim(m / AU)} AU`;
  if (a >= 1e3) return `${trim(m / 1e3)} km`;
  return `${trim(m)} m`;
}
export function fmtSpd(v: number): string {
  const a = Math.abs(v);
  if (a >= 1e3) return `${trim(v / 1e3)} km/s`;
  return `${trim(v)} m/s`;
}
export function fmtAcc(v: number): string {
  const a = Math.abs(v);
  if (a >= 0.01) return `${trim(v)} m/s²`;
  if (a >= 1e-5) return `${trim(v * 1e3)} mm/s²`;
  return `${v.toExponential(2)} m/s²`;
}
function trim(v: number): string {
  const a = Math.abs(v);
  if (a >= 1e5) return v.toLocaleString('en-US', { maximumFractionDigits: 0 });
  if (a >= 100) return v.toFixed(0);
  if (a >= 10) return v.toFixed(1);
  if (a >= 1) return v.toFixed(2);
  return v.toPrecision(2);
}
