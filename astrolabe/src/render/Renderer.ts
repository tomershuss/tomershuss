/**
 * Renderer core. Owns the WebGL context, camera rig, per-frame scene geometry (RenderContext) and
 * pointer dispatch. Everything that is actually drawn lives in layers:
 *   visuals/   bodies, star surfaces, atmospheres, rings, sky, post-processing
 *   overlays/  trails, orbit lines, predictions, labels, particles, tools
 */
import * as THREE from 'three';
import type { SimClient } from '../sim/SimClient';
import type { Store } from '../app/store';
import { findPrimaryIndex } from '../physics/analysis';
import { SCALE, type Layer, type PointerInfo, type RenderContext } from './context';
import { CameraRig, type CameraState } from './CameraRig';
import { createVisualLayers } from './visuals';
import { createOverlayLayers } from './overlays';

/** Minimum apparent radius (CSS px) per kind in enhanced-scale mode. */
const MIN_PX: Record<string, number> = {
  star: 9, blackhole: 7, planet: 5, dwarf: 3.2, moon: 2.8, asteroid: 2, comet: 2.2, spacecraft: 1.8, fragment: 1.6,
};

export interface RendererOptions {
  /** Skip a group of layers (used by the development harness). */
  disable?: ('visuals' | 'overlays')[];
  preserveDrawingBuffer?: boolean;
}

export class Renderer {
  readonly ctx: RenderContext;
  readonly rig = new CameraRig();
  private layers: Layer[] = [];
  private raf = 0;
  private lastWall = performance.now();
  private structureVersion = -1;
  private focusIndexId: number | null = null;
  private lastFocusPos = new Float64Array(3);
  private haveFocusPos = false;
  private lastPrimaryWall = 0;
  private rotatingKey = '';
  private disposed = false;
  private pointer = { down: false, x: 0, y: 0, startX: 0, startY: 0, dragged: false, consumed: false, button: 0 };
  private cleanup: (() => void)[] = [];
  private fpsFrames = 0;
  private fpsTime = 0;
  /** Smoothed frames per second. */
  fps = 0;
  /** Replaceable final render call (post-processing layers install their composer here). */
  renderFn: (() => void) | null = null;
  /** Errors raised by layers (kept so a broken layer cannot blank the whole view). */
  layerErrors: string[] = [];
  private massScratch = new Float64Array(0);
  private radScratch = new Float64Array(0);
  private fitOnFocus = false;
  private shiftX = 0;
  private lastFocusRadius = 0;
  private shiftY = 0;

  constructor(canvas: HTMLCanvasElement, client: SimClient, store: Store, opts: RendererOptions = {}) {
    const gl = new THREE.WebGLRenderer({
      canvas, antialias: true, logarithmicDepthBuffer: true, powerPreference: 'high-performance',
      preserveDrawingBuffer: !!opts.preserveDrawingBuffer,
    });
    gl.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    gl.outputColorSpace = THREE.SRGBColorSpace;
    gl.toneMapping = THREE.ACESFilmicToneMapping;
    gl.toneMappingExposure = 1.0;
    gl.setClearColor(0x000000, 1);
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(45, 1, 1e-4, 1e13);
    camera.up.set(0, 0, 1);

    const self = this;
    const ctx: RenderContext = {
      scene, camera, gl, canvas, client, store, app: store.getState(),
      bodies: [], n: 0, sample: null,
      pos: new Float64Array(0), vel: new Float64Array(0), acc: new Float64Array(0),
      origin: new Float64Array(3), frameMatrix: new Float64Array([1, 0, 0, 0, 1, 0, 0, 0, 1]), frameOrigin: new Float64Array(3), rotating: false,
      displayRadius: new Float64Array(0), screen: new Float32Array(0), camDist: new Float64Array(0), fade: new Float32Array(0), primaryOf: new Int32Array(0),
      cameraDistance: 1, pixelAngle: 1e-3, width: 1, height: 1, dpr: 1, time: 0, wallDt: 0, wallTime: 0, frameCount: 0,
      indexOf: (id) => client.indexOf(id),
      scenePos(i, out) {
        const k = i * 3;
        return out.set((ctx.pos[k] - ctx.origin[0]) * SCALE, (ctx.pos[k + 1] - ctx.origin[1]) * SCALE, (ctx.pos[k + 2] - ctx.origin[2]) * SCALE);
      },
      toScene(x, y, z, out) {
        return out.set((x - ctx.origin[0]) * SCALE, (y - ctx.origin[1]) * SCALE, (z - ctx.origin[2]) * SCALE);
      },
      toViewFrame(x, y, z, out) {
        const m = ctx.frameMatrix, o = ctx.frameOrigin;
        const dx = x - o[0], dy = y - o[1], dz = z - o[2];
        out[0] = m[0] * dx + m[1] * dy + m[2] * dz;
        out[1] = m[3] * dx + m[4] * dy + m[5] * dz;
        out[2] = m[6] * dx + m[7] * dy + m[8] * dz;
      },
      toInertial(x, y, z, out) {
        const m = ctx.frameMatrix, o = ctx.frameOrigin;
        out[0] = m[0] * x + m[3] * y + m[6] * z + o[0];
        out[1] = m[1] * x + m[4] * y + m[7] * z + o[1];
        out[2] = m[2] * x + m[5] * y + m[8] * z + o[2];
      },
      dirToInertial(x, y, z, out) {
        const m = ctx.frameMatrix;
        out[0] = m[0] * x + m[3] * y + m[6] * z;
        out[1] = m[1] * x + m[4] * y + m[7] * z;
        out[2] = m[2] * x + m[5] * y + m[8] * z;
      },
      pick: (x, y, tol) => self.pick(x, y, tol),
      screenRay(x, y, origin, dir) {
        const v = new THREE.Vector3((x / ctx.width) * 2 - 1, -(y / ctx.height) * 2 + 1, 0.5).unproject(camera).sub(camera.position).normalize();
        origin[0] = camera.position.x / SCALE + ctx.origin[0];
        origin[1] = camera.position.y / SCALE + ctx.origin[1];
        origin[2] = camera.position.z / SCALE + ctx.origin[2];
        dir[0] = v.x; dir[1] = v.y; dir[2] = v.z;
      },
    };
    this.ctx = ctx;

    const disable = opts.disable ?? [];
    const addLayers = (group: string, make: () => Layer[]) => {
      try { this.layers.push(...make()); } catch (err) { this.reportLayerError(group, err); }
    };
    if (!disable.includes('visuals')) addLayers('visuals', () => createVisualLayers(ctx, this));
    if (!disable.includes('overlays')) addLayers('overlays', () => createOverlayLayers(ctx, this));

    this.bindEvents();
    this.resize();
    const ro = new ResizeObserver(() => this.resize());
    ro.observe(canvas.parentElement ?? canvas);
    this.cleanup.push(() => ro.disconnect());

    this.cleanup.push(client.onStructure.on((s) => {
      if (s.fresh) this.onFreshUniverse();
    }));
    const loop = () => {
      if (this.disposed) return;
      this.raf = requestAnimationFrame(loop);
      this.frame();
    };
    this.raf = requestAnimationFrame(loop);
  }

  dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    for (const c of this.cleanup) c();
    for (const l of this.layers) { try { l.dispose(); } catch { /* ignore */ } }
    this.ctx.gl.dispose();
  }

  private reportLayerError(name: string, err: unknown): void {
    const msg = `${name}: ${err instanceof Error ? err.message : String(err)}`;
    if (!this.layerErrors.includes(msg)) {
      this.layerErrors.push(msg);
      console.error(`[render] layer ${name} failed`, err);
    }
  }

  /* --------------------------------------- public API ------------------------------------- */

  /**
   * Move the camera's focus to a body. With `fit`, the distance is set so the body fills a good
   * part of the view; `distance` (metres) overrides that.
   */
  focusOn(id: number | null, opts: { fit?: boolean; distance?: number; instant?: boolean } = {}): void {
    const st = this.ctx.store.getState();
    if (st.focusId !== id) st.set({ focusId: id });
    if (opts.distance !== undefined) this.rig.setState({ distance: opts.distance }, !!opts.instant);
    else if (opts.fit) this.fitOnFocus = true;
    if (opts.instant) { this.rig.cancelTransition(); this.focusIndexId = id; this.haveFocusPos = false; }
  }

  getCamera(): CameraState { return this.rig.state(); }
  setCamera(s: Partial<CameraState>, instant = false): void { this.rig.setState(s, instant); }

  /** PNG data URL of the current view. */
  screenshot(): string {
    this.frame();
    return this.ctx.canvas.toDataURL('image/png');
  }

  private onFreshUniverse(): void {
    this.rig.cancelTransition();
    this.rig.minDistance = 10;
    this.haveFocusPos = false;
    this.rotatingKey = '';
    const view = this.ctx.client.structure?.view;
    if (view) {
      const s: Partial<CameraState> = {};
      if (view.distance !== undefined) s.distance = view.distance;
      if (view.azimuth !== undefined) s.azimuth = view.azimuth;
      if (view.elevation !== undefined) s.elevation = view.elevation;
      this.rig.setState(s, true);
    }
    for (const l of this.layers) { try { l.onReset?.(this.ctx); } catch (err) { this.reportLayerError(l.name, err); } }
  }

  /* ---------------------------------------- frame ----------------------------------------- */

  private resize(): void {
    const { canvas, gl, camera } = this.ctx;
    const parent = canvas.parentElement;
    const w = Math.max(1, parent ? parent.clientWidth : canvas.clientWidth);
    const h = Math.max(1, parent ? parent.clientHeight : canvas.clientHeight);
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    gl.setPixelRatio(dpr);
    gl.setSize(w, h, true);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    this.ctx.width = w; this.ctx.height = h; this.ctx.dpr = dpr;
    for (const l of this.layers) { try { l.onResize?.(this.ctx); } catch (err) { this.reportLayerError(l.name, err); } }
  }

  private ensureArrays(n: number): void {
    const ctx = this.ctx;
    if (ctx.pos.length >= n * 3 && ctx.fade.length >= n) return;
    const cap = Math.max(n, 16) * 2;
    ctx.pos = new Float64Array(cap * 3); ctx.vel = new Float64Array(cap * 3); ctx.acc = new Float64Array(cap * 3);
    ctx.displayRadius = new Float64Array(cap); ctx.screen = new Float32Array(cap * 4); ctx.camDist = new Float64Array(cap);
    ctx.fade = new Float32Array(cap).fill(1);
    const prim = new Int32Array(cap).fill(-1);
    ctx.primaryOf = prim;
    this.massScratch = new Float64Array(cap); this.radScratch = new Float64Array(cap);
    this.lastPrimaryWall = 0;
  }

  private frame(): void {
    const ctx = this.ctx;
    const nowMs = performance.now();
    const rawDt = (nowMs - this.lastWall) / 1000;
    // Animation time step: capped so a stall does not make the camera jump, but generously, so that
    // glides still take about their nominal time on a slow machine.
    const wallDt = Math.min(rawDt, 0.25);
    this.lastWall = nowMs;
    ctx.wallDt = wallDt; ctx.wallTime += wallDt; ctx.frameCount++;
    ctx.app = ctx.store.getState();
    this.fpsFrames++; this.fpsTime += rawDt; // real elapsed time: the read-out must not flatter slow frames
    if (this.fpsTime >= 0.5) { this.fps = this.fpsFrames / this.fpsTime; this.fpsFrames = 0; this.fpsTime = 0; }

    const sample = ctx.client.sample(nowMs);
    ctx.sample = sample;
    if (!sample) { this.render(); return; }
    const n = sample.n;
    const bodies = ctx.client.bodies;
    const structure = ctx.client.structure!;
    const structureChanged = structure.version !== this.structureVersion;
    this.ensureArrays(n);
    ctx.bodies = bodies; ctx.n = n; ctx.time = sample.time;
    if (structureChanged) {
      this.structureVersion = structure.version;
      for (let i = 0; i < n; i++) { this.massScratch[i] = bodies[i].mass; this.radScratch[i] = bodies[i].radius; }
      this.lastPrimaryWall = 0;
    }

    this.updateViewFrame(sample.pos, sample.vel, sample.acc, n);
    if (structureChanged || nowMs - this.lastPrimaryWall > 300) {
      this.lastPrimaryWall = nowMs;
      const view = { n, m: this.massScratch, R: this.radScratch, x: sample.pos, v: sample.vel };
      const G = ctx.app.config.G;
      if (n <= 400) for (let i = 0; i < n; i++) ctx.primaryOf[i] = findPrimaryIndex(view, G, i).index;
      else ctx.primaryOf.fill(-1, 0, n);
    }

    this.updateCamera(wallDt);
    this.updateScreenGeometry();

    if (structureChanged) for (const l of this.layers) { try { l.onStructure?.(ctx); } catch (err) { this.reportLayerError(l.name, err); } }
    for (const l of this.layers) { try { l.update(ctx); } catch (err) { this.reportLayerError(l.name, err); } }
    this.render();
  }

  private render(): void {
    if (this.renderFn) {
      try { this.renderFn(); return; } catch (err) { this.reportLayerError('post-processing', err); this.renderFn = null; }
    }
    this.ctx.gl.render(this.ctx.scene, this.ctx.camera);
  }

  /** Fill ctx.pos / vel / acc, applying the co-rotating frame if one is selected. */
  private updateViewFrame(pos: Float64Array, vel: Float64Array, acc: Float64Array, n: number): void {
    const ctx = this.ctx;
    const rot = ctx.app.view.rotating;
    const ia = rot ? ctx.indexOf(rot.a) : -1, ib = rot ? ctx.indexOf(rot.b) : -1;
    const key = ia >= 0 && ib >= 0 && ia !== ib ? `${rot!.a}:${rot!.b}` : '';
    const m = ctx.frameMatrix;
    if (key) {
      const a3 = ia * 3, b3 = ib * 3;
      let ux = pos[b3] - pos[a3], uy = pos[b3 + 1] - pos[a3 + 1], uz = pos[b3 + 2] - pos[a3 + 2];
      const wx0 = vel[b3] - vel[a3], wy0 = vel[b3 + 1] - vel[a3 + 1], wz0 = vel[b3 + 2] - vel[a3 + 2];
      const ul = Math.hypot(ux, uy, uz) || 1; ux /= ul; uy /= ul; uz /= ul;
      let nx = uy * wz0 - uz * wy0, ny = uz * wx0 - ux * wz0, nz = ux * wy0 - uy * wx0;
      const nl = Math.hypot(nx, ny, nz);
      if (nl > 0) { nx /= nl; ny /= nl; nz /= nl; } else { nx = 0; ny = 0; nz = 1; }
      const qx = ny * uz - nz * uy, qy = nz * ux - nx * uz, qz = nx * uy - ny * ux;
      m[0] = ux; m[1] = uy; m[2] = uz; m[3] = qx; m[4] = qy; m[5] = qz; m[6] = nx; m[7] = ny; m[8] = nz;
      ctx.frameOrigin[0] = pos[a3]; ctx.frameOrigin[1] = pos[a3 + 1]; ctx.frameOrigin[2] = pos[a3 + 2];
      const ox = pos[a3], oy = pos[a3 + 1], oz = pos[a3 + 2];
      const ovx = vel[a3], ovy = vel[a3 + 1], ovz = vel[a3 + 2];
      for (let i = 0, k = 0; i < n; i++, k += 3) {
        const dx = pos[k] - ox, dy = pos[k + 1] - oy, dz = pos[k + 2] - oz;
        ctx.pos[k] = m[0] * dx + m[1] * dy + m[2] * dz; ctx.pos[k + 1] = m[3] * dx + m[4] * dy + m[5] * dz; ctx.pos[k + 2] = m[6] * dx + m[7] * dy + m[8] * dz;
        const vx = vel[k] - ovx, vy = vel[k + 1] - ovy, vz = vel[k + 2] - ovz;
        ctx.vel[k] = m[0] * vx + m[1] * vy + m[2] * vz; ctx.vel[k + 1] = m[3] * vx + m[4] * vy + m[5] * vz; ctx.vel[k + 2] = m[6] * vx + m[7] * vy + m[8] * vz;
        const ax = acc[k], ay = acc[k + 1], az = acc[k + 2];
        ctx.acc[k] = m[0] * ax + m[1] * ay + m[2] * az; ctx.acc[k + 1] = m[3] * ax + m[4] * ay + m[5] * az; ctx.acc[k + 2] = m[6] * ax + m[7] * ay + m[8] * az;
      }
      ctx.rotating = true;
    } else {
      m[0] = 1; m[1] = 0; m[2] = 0; m[3] = 0; m[4] = 1; m[5] = 0; m[6] = 0; m[7] = 0; m[8] = 1;
      ctx.frameOrigin.fill(0);
      ctx.pos.set(pos.subarray(0, n * 3)); ctx.vel.set(vel.subarray(0, n * 3)); ctx.acc.set(acc.subarray(0, n * 3));
      ctx.rotating = false;
    }
    if (key !== this.rotatingKey) {
      const first = this.rotatingKey === '' && key === '' ;
      this.rotatingKey = key;
      if (!first) {
        this.haveFocusPos = false;
        this.rig.cancelTransition();
        for (const l of this.layers) { try { l.onReset?.(ctx); } catch (err) { this.reportLayerError(l.name, err); } }
      }
    }
  }

  private heaviest(): number {
    const ctx = this.ctx;
    let best = -1, m = -1;
    for (let i = 0; i < ctx.n; i++) if (ctx.bodies[i].mass > m) { m = ctx.bodies[i].mass; best = i; }
    return best;
  }

  private updateCamera(dt: number): void {
    const ctx = this.ctx;
    const wantId = ctx.app.focusId;
    let fi = ctx.indexOf(wantId);
    if (fi < 0 && wantId !== null && this.haveFocusPos) {
      // The focused body no longer exists (merged, torn apart, removed). Stay where the action is:
      // follow whatever is now closest to where it was — the merger survivor or a fragment.
      let best = -1, bd = Infinity;
      for (let i = 0, k = 0; i < ctx.n; i++, k += 3) {
        const d = (ctx.pos[k] - this.lastFocusPos[0]) ** 2 + (ctx.pos[k + 1] - this.lastFocusPos[1]) ** 2 + (ctx.pos[k + 2] - this.lastFocusPos[2]) ** 2;
        // Prefer massive bodies: weight distance by a mild penalty for negligible mass.
        if (d < bd) { bd = d; best = i; }
      }
      // …but only if something really is there (a merger survivor, a fragment). If the nearest body
      // is far away the focus was simply removed — e.g. the Sun deleted — and chasing whichever
      // planet happened to be closest would be arbitrary: fall back to the heaviest body instead.
      if (best >= 0 && Math.sqrt(bd) > 30 * (this.lastFocusRadius + ctx.bodies[best].radius)) best = this.heaviest();
      if (best >= 0) { fi = best; ctx.store.getState().set({ focusId: ctx.bodies[best].id }); }
    }
    if (fi < 0) fi = this.heaviest();
    const fx = fi >= 0 ? ctx.pos[fi * 3] : 0, fy = fi >= 0 ? ctx.pos[fi * 3 + 1] : 0, fz = fi >= 0 ? ctx.pos[fi * 3 + 2] : 0;
    const focusKey = fi >= 0 ? ctx.bodies[fi].id : null;
    if (focusKey !== this.focusIndexId) {
      if (this.haveFocusPos) this.rig.beginTransition(this.lastFocusPos, [fx, fy, fz]);
      this.focusIndexId = focusKey;
    }
    this.lastFocusPos[0] = fx; this.lastFocusPos[1] = fy; this.lastFocusPos[2] = fz;
    this.haveFocusPos = true;
    if (fi >= 0) {
      const R = ctx.bodies[fi].radius;
      this.lastFocusRadius = R;
      this.rig.minDistance = Math.max(R * 1.03, 10);
      if (this.fitOnFocus) { this.fitOnFocus = false; this.rig.setState({ distance: Math.max(R * 6, 100) }); }
    }
    if (ctx.camera.fov !== ctx.app.view.fov) { ctx.camera.fov = ctx.app.view.fov; }
    this.rig.update(dt, [fx, fy, fz], ctx.origin, ctx.camera, fi >= 0 ? ctx.bodies[fi].radius : 0);
    // Centre the scene in the part of the window not covered by panels: shear the projection so
    // the optical axis lands in the middle of the free area (eased, so panels opening do not jolt).
    const ins = ctx.app.viewInsets;
    const tx = (ins.left - ins.right) / 2, ty = (ins.bottom - ins.top) / 2;
    const ease = 1 - Math.exp(-dt * 7);
    this.shiftX += (tx - this.shiftX) * ease; this.shiftY += (ty - this.shiftY) * ease;
    const pe = ctx.camera.projectionMatrix.elements;
    pe[8] = -2 * this.shiftX / ctx.width; pe[9] = -2 * this.shiftY / ctx.height;
    ctx.camera.projectionMatrixInverse.copy(ctx.camera.projectionMatrix).invert();
    ctx.cameraDistance = this.rig.distance;
    ctx.pixelAngle = 2 * Math.tan((ctx.camera.fov * Math.PI / 180) / 2) / ctx.height;
  }

  /** Display radii, screen positions and satellite fading for every body. */
  private updateScreenGeometry(): void {
    const ctx = this.ctx, n = ctx.n, cam = ctx.camera;
    const enhanced = ctx.app.view.scaleMode === 'enhanced';
    const scale = ctx.app.view.bodyScale;
    const cx = cam.position.x / SCALE + ctx.origin[0], cy = cam.position.y / SCALE + ctx.origin[1], cz = cam.position.z / SCALE + ctx.origin[2];
    const e = cam.matrixWorldInverse.elements, p = cam.projectionMatrix.elements;
    const hw = ctx.width / 2, hh = ctx.height / 2;
    for (let i = 0, k = 0; i < n; i++, k += 3) {
      const dx = ctx.pos[k] - cx, dy = ctx.pos[k + 1] - cy, dz = ctx.pos[k + 2] - cz;
      const d = Math.hypot(dx, dy, dz);
      ctx.camDist[i] = d;
      const R = ctx.bodies[i].radius;
      let Rd = R;
      if (enhanced) {
        const minPx = (MIN_PX[ctx.bodies[i].kind] ?? 2) * scale;
        Rd = Math.max(R, minPx * ctx.pixelAngle * d);
      }
      ctx.displayRadius[i] = Rd;
      // Project (scene coordinates relative to the camera, in double precision until the divide).
      const sx = (ctx.pos[k] - ctx.origin[0]) * SCALE, sy = (ctx.pos[k + 1] - ctx.origin[1]) * SCALE, sz = (ctx.pos[k + 2] - ctx.origin[2]) * SCALE;
      const vx = e[0] * sx + e[4] * sy + e[8] * sz + e[12];
      const vy = e[1] * sx + e[5] * sy + e[9] * sz + e[13];
      const vz = e[2] * sx + e[6] * sy + e[10] * sz + e[14];
      const s4 = i * 4;
      if (vz < 0) {
        const w = -vz;
        ctx.screen[s4] = hw + hw * ((p[0] * vx) / w - p[8]);
        ctx.screen[s4 + 1] = hh - hh * ((p[5] * vy) / w - p[9]);
        ctx.screen[s4 + 2] = Rd / (ctx.pixelAngle * Math.max(d, 1e-9));
        ctx.screen[s4 + 3] = 1;
      } else {
        ctx.screen[s4] = -1e6; ctx.screen[s4 + 1] = -1e6; ctx.screen[s4 + 2] = 0; ctx.screen[s4 + 3] = -1;
      }
    }
    // Satellites fade out when they would sit on top of their primary.
    const sel = ctx.indexOf(ctx.app.selectedId), foc = ctx.indexOf(ctx.app.focusId);
    for (let i = 0; i < n; i++) {
      let f = 1;
      const pi = ctx.primaryOf[i];
      if (pi >= 0 && pi < n && i !== sel && i !== foc && ctx.bodies[i].kind !== 'star') {
        const s4 = i * 4, p4 = pi * 4;
        const trueRpx = ctx.bodies[i].radius / (ctx.pixelAngle * Math.max(ctx.camDist[i], 1e-9));
        if (trueRpx < 2 && ctx.screen[s4 + 3] > 0 && ctx.screen[p4 + 3] > 0) {
          const sep = Math.hypot(ctx.screen[s4] - ctx.screen[p4], ctx.screen[s4 + 1] - ctx.screen[p4 + 1]);
          const lo = Math.max(7, ctx.screen[p4 + 2] * 1.25 + ctx.screen[s4 + 2]);
          const hi = lo * 1.7 + 5;
          const t = Math.max(0, Math.min(1, (sep - lo) / (hi - lo)));
          f = t * t * (3 - 2 * t);
        }
      }
      ctx.fade[i] = f;
    }
  }

  /* --------------------------------------- pointer ---------------------------------------- */

  private pick(x: number, y: number, tolerance = 9): number {
    const ctx = this.ctx;
    let best = -1, bestScore = Infinity;
    for (let i = 0; i < ctx.n; i++) {
      const s4 = i * 4;
      if (ctx.screen[s4 + 3] < 0 || ctx.fade[i] < 0.15) continue;
      const r = Math.max(ctx.screen[s4 + 2], tolerance);
      const d = Math.hypot(ctx.screen[s4] - x, ctx.screen[s4 + 1] - y);
      if (d > r) continue;
      // Prefer the body whose disc the pointer is deepest inside; break ties toward the nearer one.
      const score = d / r + (ctx.camDist[i] / (ctx.cameraDistance * 1e6));
      if (score < bestScore) { bestScore = score; best = i; }
    }
    return best;
  }

  private dispatch(p: PointerInfo): boolean {
    for (let k = this.layers.length - 1; k >= 0; k--) {
      const l = this.layers[k];
      if (!l.onPointer) continue;
      try { if (l.onPointer(this.ctx, p)) return true; } catch (err) { this.reportLayerError(l.name, err); }
    }
    return false;
  }

  private bindEvents(): void {
    const canvas = this.ctx.canvas;
    const pt = this.pointer;
    const info = (e: PointerEvent | MouseEvent, type: PointerInfo['type'], dx = 0, dy = 0): PointerInfo => {
      const r = canvas.getBoundingClientRect();
      return { type, x: e.clientX - r.left, y: e.clientY - r.top, dx, dy, button: e.button, buttons: e.buttons, shift: e.shiftKey, alt: e.altKey, ctrl: e.ctrlKey || e.metaKey, dragged: pt.dragged };
    };
    const onDown = (e: PointerEvent) => {
      canvas.setPointerCapture?.(e.pointerId);
      const p = info(e, 'down');
      pt.down = true; pt.x = p.x; pt.y = p.y; pt.startX = p.x; pt.startY = p.y; pt.dragged = false; pt.button = e.button;
      pt.consumed = this.dispatch(p);
      if (!pt.consumed) this.rig.setDragging(true);
    };
    const onMove = (e: PointerEvent) => {
      const r = canvas.getBoundingClientRect();
      const x = e.clientX - r.left, y = e.clientY - r.top;
      const dx = x - pt.x, dy = y - pt.y;
      pt.x = x; pt.y = y;
      if (pt.down && !pt.dragged && Math.hypot(x - pt.startX, y - pt.startY) > 4) pt.dragged = true;
      const p = info(e, 'move', dx, dy);
      if (pt.down && pt.consumed) { this.dispatch(p); return; }
      if (pt.down) { if (pt.dragged) this.rig.rotate(dx, dy); return; }
      if (this.dispatch(p)) return;
      const hit = this.pick(x, y);
      const id = hit >= 0 ? this.ctx.bodies[hit].id : null;
      const st = this.ctx.store.getState();
      if (st.hoverId !== id) st.set({ hoverId: id });
      canvas.style.cursor = id !== null ? 'pointer' : '';
    };
    const onUp = (e: PointerEvent) => {
      if (!pt.down) return;
      pt.down = false;
      this.rig.setDragging(false);
      const p = info(e, 'up');
      if (pt.consumed) { this.dispatch(p); pt.consumed = false; return; }
      if (!pt.dragged && e.button === 0) {
        const click = info(e, 'click');
        if (this.dispatch(click)) return;
        const hit = this.pick(click.x, click.y);
        const st = this.ctx.store.getState();
        st.set({ selectedId: hit >= 0 ? this.ctx.bodies[hit].id : null });
      }
    };
    const onDbl = (e: MouseEvent) => {
      const p = info(e, 'dblclick');
      if (this.dispatch(p)) return;
      const hit = this.pick(p.x, p.y);
      if (hit >= 0) {
        const id = this.ctx.bodies[hit].id;
        this.ctx.store.getState().set({ selectedId: id });
        this.focusOn(id, { fit: true });
      }
    };
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const unit = e.deltaMode === 1 ? 33 : e.deltaMode === 2 ? 400 : 1;
      this.rig.zoom(Math.max(-400, Math.min(400, e.deltaY * unit)));
    };
    const onLeave = () => { const st = this.ctx.store.getState(); if (st.hoverId !== null) st.set({ hoverId: null }); };
    const onContext = (e: Event) => e.preventDefault();
    canvas.addEventListener('pointerdown', onDown);
    canvas.addEventListener('pointermove', onMove);
    canvas.addEventListener('pointerup', onUp);
    canvas.addEventListener('pointercancel', onUp);
    canvas.addEventListener('dblclick', onDbl);
    canvas.addEventListener('wheel', onWheel, { passive: false });
    canvas.addEventListener('pointerleave', onLeave);
    canvas.addEventListener('contextmenu', onContext);
    this.cleanup.push(() => {
      canvas.removeEventListener('pointerdown', onDown);
      canvas.removeEventListener('pointermove', onMove);
      canvas.removeEventListener('pointerup', onUp);
      canvas.removeEventListener('pointercancel', onUp);
      canvas.removeEventListener('dblclick', onDbl);
      canvas.removeEventListener('wheel', onWheel);
      canvas.removeEventListener('pointerleave', onLeave);
      canvas.removeEventListener('contextmenu', onContext);
    });
  }
}
