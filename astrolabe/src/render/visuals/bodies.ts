/**
 * Bodies layer: one visual per simulated body — surface sphere (planet, moon, star or event
 * horizon), optional atmosphere shell, rings and glow — plus point markers for bodies that are
 * smaller than a pixel so they stay findable at any scale.
 *
 * Lighting is computed per body from the luminous bodies in the simulation; eclipse and ring
 * shadows are analytic and use true (not display-enlarged) geometry.
 */
import * as THREE from 'three';
import type { Layer, RenderContext } from '../context';
import { SCALE } from '../context';
import type { BodyInfo } from '../../sim/protocol';
import { blackbodyColor, effectiveTemperature } from '../../physics/analysis';
import { L_SUN } from '../../physics/constants';
import { createSurfaceMaterial } from './surface';
import { hashString, surfaceParams, visualSignature } from './styles';
import { landTexture } from './earthTexture';
import { createBlackHoleGlow, createGlow, createHorizonMaterial, createStarMaterial } from './star';
import { createAtmosphere } from './atmosphere';
import { createRings, ringStyleId } from './rings';
import { FRAG_COMMON, FRAG_OUT, VERT_COMMON } from './glsl';
import { visualState } from './state';

function sphere(w: number, h: number): THREE.SphereGeometry {
  const g = new THREE.SphereGeometry(1, w, h);
  g.rotateX(Math.PI / 2); // poles on the z axis: object z = spin axis
  return g;
}
const GEO_HI = sphere(128, 64), GEO_MID = sphere(48, 24), GEO_LO = sphere(16, 8);

type VisualType = 'surface' | 'star' | 'blackhole';

interface BodyVisual {
  id: number;
  sig: string;
  type: VisualType;
  mesh: THREE.Mesh;
  mat: THREE.ShaderMaterial;
  atmo?: { mesh: THREE.Mesh; mat: THREE.ShaderMaterial; inside: boolean };
  rings?: { mesh: THREE.Mesh; mat: THREE.ShaderMaterial };
  glow?: { mesh: THREE.Mesh; mat: THREE.ShaderMaterial };
  poleQ: THREE.Quaternion;
  pole: THREE.Vector3;
  spin: number;
  w0: number;
  starColor: THREE.Vector3;
  occ: number[];
  seed: number;
}

const srgbToLinear = (c: string, out: THREE.Vector3): THREE.Vector3 => {
  const col = new THREE.Color(c); // THREE.Color converts sRGB hex to linear working space
  return out.set(col.r, col.g, col.b);
};

const DOT_PX: Record<string, number> = { star: 5.0, blackhole: 4.5, planet: 4.6, dwarf: 3.6, moon: 3.2, asteroid: 2.6, comet: 3.2, spacecraft: 3.0, fragment: 2.4 };

export class BodiesLayer implements Layer {
  name = 'bodies';
  private group = new THREE.Group();
  private visuals = new Map<number, BodyVisual>();
  private frameQ = new THREE.Quaternion();
  private frameM4 = new THREE.Matrix4();
  private tmpV = new THREE.Vector3();
  private tmpV2 = new THREE.Vector3();
  private tmpQ = new THREE.Quaternion();
  private tmpQ2 = new THREE.Quaternion();
  private tmpM3 = new THREE.Matrix3();
  private tmpM4 = new THREE.Matrix4();
  private stars: { i: number; L: number; color: THREE.Vector3 }[] = [];
  private children: number[][] = [];
  private occFrame = -100;
  private fluxScratch: { s: number; f: number }[] = [];
  // markers
  private dots: THREE.Points;
  private dotMat: THREE.ShaderMaterial;
  private dotPos = new Float32Array(0);
  private dotCol = new Float32Array(0);
  private dotSize = new Float32Array(0);
  private dotCap = 0;
  private colorCache = new Map<string, THREE.Vector3>();

  constructor(private ctx: RenderContext) {
    ctx.scene.add(this.group);
    this.dotMat = new THREE.ShaderMaterial({
      uniforms: { uDpr: { value: 1 } },
      vertexShader: /* glsl */ `
        ${VERT_COMMON}
        attribute vec4 color;
        attribute float size;
        varying vec4 vColor;
        uniform float uDpr;
        void main() {
          vColor = color;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          gl_PointSize = size * uDpr;
          #include <logdepthbuf_vertex>
        }`,
      fragmentShader: /* glsl */ `
        ${FRAG_COMMON}
        varying vec4 vColor;
        void main() {
          #include <logdepthbuf_fragment>
          vec2 d = gl_PointCoord - 0.5;
          float r = length(d) * 2.0;
          float a = (1.0 - smoothstep(0.55, 1.0, r)) * vColor.a;
          if (a < 0.01) discard;
          gl_FragColor = vec4(vColor.rgb * a, a);
          ${FRAG_OUT}
        }`,
      transparent: true, depthWrite: false, depthTest: true,
      blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
      blendSrcAlpha: THREE.OneFactor, blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
    });
    this.dots = new THREE.Points(new THREE.BufferGeometry(), this.dotMat);
    this.dots.frustumCulled = false;
    this.dots.renderOrder = 4;
    ctx.scene.add(this.dots);
  }

  /* ---------------------------------------- lifecycle -------------------------------------- */

  private typeOf(b: BodyInfo): VisualType {
    const style = b.visual?.style;
    if (b.kind === 'blackhole' || style === 'blackhole') return 'blackhole';
    if (b.kind === 'star' || (b.luminosity ?? 0) > 0 || style === 'sun' || style === 'star') return 'star';
    return 'surface';
  }

  private build(b: BodyInfo): BodyVisual {
    const type = this.typeOf(b);
    const pole = new THREE.Vector3(0, 0, 1);
    if (b.visual?.pole) pole.set(b.visual.pole[0], b.visual.pole[1], b.visual.pole[2]).normalize();
    // Body frame: z = pole, x = ascending node of the equator on the ecliptic.
    const ex = new THREE.Vector3(-pole.y, pole.x, 0);
    if (ex.lengthSq() < 1e-12) ex.set(1, 0, 0); else ex.normalize();
    const ey = new THREE.Vector3().crossVectors(pole, ex);
    const poleQ = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(ex, ey, pole));
    const seed = b.visual?.seed !== undefined ? b.visual.seed % 1000 : hashString(b.name) * 100;
    let mat: THREE.ShaderMaterial;
    const starColor = new THREE.Vector3(1, 1, 1);
    let w0 = 0;
    if (type === 'star') {
      mat = createStarMaterial();
      mat.uniforms.uSeed.value = seed;
    } else if (type === 'blackhole') {
      mat = createHorizonMaterial();
    } else {
      const sp = surfaceParams(b);
      mat = createSurfaceMaterial(sp.cls, sp.cls === 'EARTH' ? landTexture() : null);
      const u = mat.uniforms;
      for (let k = 0; k < 4; k++) srgbToLinear(sp.pal[k], u.uPal.value[k]);
      u.uP1.value.fromArray(sp.p1); u.uP2.value.fromArray(sp.p2);
      if (sp.spot) u.uSpot.value.fromArray(sp.spot);
      u.uSeed.value = sp.seed;
      // Earth: put the prime meridian where it was at J2000 (Greenwich sidereal angle 280.46°,
      // measured from the equinox; the body x axis points at right ascension 180°).
      if (sp.cls === 'EARTH') w0 = (280.46 - 180) * Math.PI / 180;
    }
    const mesh = new THREE.Mesh(GEO_MID, mat);
    this.group.add(mesh);
    const v: BodyVisual = { id: b.id, sig: visualSignature(b), type, mesh, mat, poleQ, pole, spin: w0, w0, starColor, occ: [], seed };
    if (type === 'surface' && b.visual?.atmosphere && b.visual.atmosphere.density > 0) {
      const a = createAtmosphere();
      const spec = b.visual.atmosphere;
      srgbToLinear(spec.color, a.mat.uniforms.uColor.value);
      srgbToLinear(spec.sunset ?? spec.color, a.mat.uniforms.uSunset.value);
      a.mat.uniforms.uDensity.value = spec.density;
      a.mat.uniforms.uH.value = Math.max(spec.height * 0.36, 0.002);
      a.mat.uniforms.uTop.value = 1 + Math.max(spec.height * 2.6, 0.02);
      this.group.add(a.mesh);
      v.atmo = { ...a, inside: false };
    }
    if (type === 'surface' && b.visual?.rings && b.visual.rings.outer > b.visual.rings.inner) {
      v.rings = createRings(b.visual.rings);
      this.group.add(v.rings.mesh);
      mat.uniforms.uRing.value.set(b.visual.rings.inner, b.visual.rings.outer, ringStyleId(b.visual.rings), b.visual.rings.opacity ?? 1);
    }
    if (type === 'star') { v.glow = createGlow(); this.group.add(v.glow.mesh); }
    if (type === 'blackhole') { v.glow = createBlackHoleGlow(); this.group.add(v.glow.mesh); }
    return v;
  }

  private destroy(v: BodyVisual): void {
    this.group.remove(v.mesh); v.mat.dispose();
    if (v.atmo) { this.group.remove(v.atmo.mesh); v.atmo.mat.dispose(); }
    if (v.rings) { this.group.remove(v.rings.mesh); v.rings.mat.dispose(); v.rings.mesh.geometry.dispose(); }
    if (v.glow) { this.group.remove(v.glow.mesh); v.glow.mat.dispose(); }
  }

  onStructure(ctx: RenderContext): void {
    const seen = new Set<number>();
    for (const b of ctx.bodies) {
      seen.add(b.id);
      const cur = this.visuals.get(b.id);
      const sig = visualSignature(b);
      if (cur && cur.sig === sig) continue;
      if (cur) this.destroy(cur);
      this.visuals.set(b.id, this.build(b));
    }
    for (const [id, v] of this.visuals) if (!seen.has(id)) { this.destroy(v); this.visuals.delete(id); }
    this.occFrame = -100;
  }

  onReset(): void {
    for (const v of this.visuals.values()) v.spin = v.w0;
  }

  dispose(): void {
    for (const v of this.visuals.values()) this.destroy(v);
    this.visuals.clear();
    this.ctx.scene.remove(this.group);
    this.ctx.scene.remove(this.dots);
    this.dots.geometry.dispose(); this.dotMat.dispose();
  }

  /* ------------------------------------------ frame ---------------------------------------- */

  private linearColor(hex: string): THREE.Vector3 {
    let c = this.colorCache.get(hex);
    if (!c) { c = new THREE.Vector3(); try { srgbToLinear(hex, c); } catch { c.set(0.8, 0.8, 0.8); } this.colorCache.set(hex, c); }
    return c;
  }

  private refreshStars(ctx: RenderContext): void {
    this.stars.length = 0;
    for (let i = 0; i < ctx.n; i++) {
      const b = ctx.bodies[i];
      const L = b.luminosity ?? 0;
      const v = this.visuals.get(b.id);
      if (!v) continue;
      if (v.type === 'star') {
        const T = L > 0 ? effectiveTemperature(L, b.radius) : 2200;
        const c = blackbodyColor(Math.max(1500, Math.min(30000, T)));
        const mx = Math.max(c[0], c[1], c[2]) || 1;
        v.starColor.set(c[0] / mx, c[1] / mx, c[2] / mx);
      }
      if (L > 0) this.stars.push({ i, L, color: v.starColor });
    }
  }

  private refreshOccluders(ctx: RenderContext): void {
    const n = ctx.n;
    while (this.children.length < n) this.children.push([]);
    for (let i = 0; i < n; i++) this.children[i].length = 0;
    for (let i = 0; i < n; i++) { const p = ctx.primaryOf[i]; if (p >= 0 && p < n) this.children[p].push(i); }
    const cand: { j: number; a: number }[] = [];
    for (let i = 0; i < n; i++) {
      const v = this.visuals.get(ctx.bodies[i].id);
      if (!v) continue;
      v.occ.length = 0;
      if (v.type !== 'surface' || ctx.screen[i * 4 + 2] < 1.5) continue;
      cand.length = 0;
      const consider = (j: number) => {
        if (j === i || j < 0 || (ctx.bodies[j].luminosity ?? 0) > 0) return;
        const dx = ctx.pos[j * 3] - ctx.pos[i * 3], dy = ctx.pos[j * 3 + 1] - ctx.pos[i * 3 + 1], dz = ctx.pos[j * 3 + 2] - ctx.pos[i * 3 + 2];
        const d = Math.hypot(dx, dy, dz);
        const a = ctx.bodies[j].radius / Math.max(d, 1);
        if (a > 3e-4) cand.push({ j, a });
      };
      const p = ctx.primaryOf[i];
      if (p >= 0 && p < n) {
        consider(p);
        const sib = this.children[p];
        if (sib.length <= 64) for (const j of sib) consider(j);
      }
      const ch = this.children[i];
      if (ch.length <= 64) for (const j of ch) consider(j);
      cand.sort((x, y) => y.a - x.a);
      for (let k = 0; k < Math.min(4, cand.length); k++) v.occ.push(cand[k].j);
    }
  }

  update(ctx: RenderContext): void {
    const n = ctx.n;
    const view = ctx.app.view;
    // Rotation from inertial axes to the view frame (identity unless co-rotating).
    const fm = ctx.frameMatrix;
    this.frameM4.set(fm[0], fm[1], fm[2], 0, fm[3], fm[4], fm[5], 0, fm[6], fm[7], fm[8], 0, 0, 0, 0, 1);
    this.frameQ.setFromRotationMatrix(this.frameM4);

    this.refreshStars(ctx);
    if (ctx.frameCount - this.occFrame >= 8) { this.occFrame = ctx.frameCount; this.refreshOccluders(ctx); }

    const noStars = this.stars.length === 0;
    // The slider is perceptual: map it to a small linear fill so night sides stay dark by default.
    const amb = view.ambient * (0.3 + 0.2 * view.ambient);
    const ambient = noStars ? Math.max(amb, 0.05) : amb;
    const headlight = noStars ? 0.2 : 0;
    const cam = ctx.camera.position;
    const anim = ctx.wallTime;
    const rate = Math.abs(ctx.sample?.frame.achievedRate ?? 0);
    const paused = ctx.sample?.frame.paused ?? true;

    if (this.dotCap < n) {
      this.dotCap = Math.max(64, n * 2);
      this.dotPos = new Float32Array(this.dotCap * 3); this.dotCol = new Float32Array(this.dotCap * 4); this.dotSize = new Float32Array(this.dotCap);
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(this.dotPos, 3).setUsage(THREE.DynamicDrawUsage));
      g.setAttribute('color', new THREE.BufferAttribute(this.dotCol, 4).setUsage(THREE.DynamicDrawUsage));
      g.setAttribute('size', new THREE.BufferAttribute(this.dotSize, 1).setUsage(THREE.DynamicDrawUsage));
      this.dots.geometry.dispose();
      this.dots.geometry = g;
    }
    let nd = 0;
    visualState.starDiscPx = 0;

    for (let i = 0; i < n; i++) {
      const b = ctx.bodies[i];
      const v = this.visuals.get(b.id);
      if (!v) continue;
      const s4 = i * 4;
      const fade = ctx.fade[i];
      const screenR = ctx.screen[s4 + 2];
      const inFront = ctx.screen[s4 + 3] > 0;
      const pos = ctx.scenePos(i, this.tmpV);
      const Rd = ctx.displayRadius[i] * SCALE;
      const shown = fade > 0.015;
      const drawSphere = shown && screenR >= 0.8;

      // --- sub-pixel marker ---
      if (shown && inFront && screenR < 1.35) {
        const a = fade * (1 - Math.max(0, Math.min(1, (screenR - 0.8) / 0.55)));
        if (a > 0.01) {
          const c = this.linearColor(b.color);
          this.dotPos[nd * 3] = pos.x; this.dotPos[nd * 3 + 1] = pos.y; this.dotPos[nd * 3 + 2] = pos.z;
          // Lift the colour toward white and over-expose slightly so markers stand out from the star field.
          this.dotCol[nd * 4] = (c.x * 0.8 + 0.2) * 1.5; this.dotCol[nd * 4 + 1] = (c.y * 0.8 + 0.2) * 1.5; this.dotCol[nd * 4 + 2] = (c.z * 0.8 + 0.2) * 1.5; this.dotCol[nd * 4 + 3] = a;
          this.dotSize[nd] = DOT_PX[b.kind] ?? 2;
          nd++;
        }
      }

      v.mesh.visible = drawSphere;
      if (v.atmo) v.atmo.mesh.visible = false;
      if (v.rings) v.rings.mesh.visible = false;

      // --- glow billboards (stars, black holes) are drawn even when the disc is sub-pixel ---
      if (v.glow) {
        v.glow.mesh.visible = shown && inFront;
        if (v.glow.mesh.visible) {
          v.glow.mesh.position.copy(pos);
          const u = v.glow.mat.uniforms;
          const px2scene = ctx.pixelAngle * ctx.camDist[i] * SCALE;
          if (v.type === 'star') {
            const L = Math.max(b.luminosity ?? 0, 1e-6 * L_SUN);
            const basePx = 30 * Math.max(0.4, Math.min(2.4, 1 + 0.3 * Math.log10(L / L_SUN)));
            const glowPx = Math.max(basePx, screenR * 3.2);
            u.uSize.value = glowPx * px2scene;
            u.uDisc.value = Math.min(0.9, screenR / glowPx);
            u.uColor.value.set(Math.pow(v.starColor.x, 3.0), Math.pow(v.starColor.y, 3.0), Math.pow(v.starColor.z, 3.0));
            const close = Math.max(0, Math.min(1, (screenR - 20) / 200));
            u.uIntensity.value = (1.25 - 0.85 * close) * fade * ((b.luminosity ?? 0) > 0 ? 1 : 0.25);
            u.uAnim.value = anim;
            u.uRays.value = Math.max(0, Math.min(1, (screenR - 4) / 30));
          } else {
            const discPx = Math.max(screenR, 2.5);
            const glowPx = discPx * 6.5;
            u.uSize.value = glowPx * px2scene;
            u.uDisc.value = 1 / 6.5;
            u.uAnim.value = anim;
            u.uIntensity.value = fade;
          }
        }
      }
      if (!drawSphere) continue;

      // --- transform ---
      const period = b.visual?.rotationPeriod;
      if (period && Number.isFinite(period) && period !== 0) {
        // Skip updates when one frame would turn the body by a large angle (it would only alias).
        if (paused || rate / 60 / Math.abs(period) < 0.12) {
          const turns = ctx.time / period;
          v.spin = v.w0 + (turns - Math.floor(turns)) * 2 * Math.PI;
        }
      }
      this.tmpQ.setFromAxisAngle(AXIS_Z, v.spin);
      this.tmpQ2.copy(this.frameQ).multiply(v.poleQ);          // view-frame orientation of the body frame (no spin)
      v.mesh.quaternion.copy(this.tmpQ2).multiply(this.tmpQ);
      v.mesh.position.copy(pos);
      v.mesh.scale.setScalar(Rd);
      v.mesh.geometry = screenR > 90 ? GEO_HI : screenR > 9 ? GEO_MID : GEO_LO;
      const transparent = fade < 0.995;
      if (v.mat.transparent !== transparent) { v.mat.transparent = transparent; v.mat.needsUpdate = true; }

      const u = v.mat.uniforms;
      if (v.type === 'blackhole') continue;
      const detail = Math.max(0, Math.min(1, screenR / 64));

      if (v.type === 'star') {
        const boost = (b.luminosity ?? 0) > 0 ? 1 : 0.25;
        // Exaggerate the photosphere's hue (cool stars deep orange, Sun golden, hot stars blue-white).
        const warm = v.starColor.z < 0.97 ? 1 : 0;
        u.uColor.value.set(Math.pow(v.starColor.x, 5.0), Math.pow(v.starColor.y, 5.0) * (1 - 0.06 * warm), Math.pow(v.starColor.z, 5.0) * (1 - 0.42 * warm));
        u.uAnim.value = anim;
        u.uDetail.value = detail;
        u.uFade.value = fade;
        // A distant star is a brilliant point; up close the exposure drops so the surface reads.
        const closeT = Math.max(0, Math.min(1, (screenR - 10) / 110));
        u.uBright.value = (2.6 - 1.6 * closeT * closeT * (3 - 2 * closeT)) * boost;
        if (inFront && screenR > visualState.starDiscPx) visualState.starDiscPx = screenR;
        continue;
      }

      // --- lights ---
      const fl = this.fluxScratch;
      fl.length = 0;
      for (let s = 0; s < this.stars.length; s++) {
        const st = this.stars[s];
        if (st.i === i) continue;
        const dx = ctx.pos[st.i * 3] - ctx.pos[i * 3], dy = ctx.pos[st.i * 3 + 1] - ctx.pos[i * 3 + 1], dz = ctx.pos[st.i * 3 + 2] - ctx.pos[i * 3 + 2];
        const d2 = dx * dx + dy * dy + dz * dz;
        fl.push({ s, f: st.L / Math.max(d2, 1) });
      }
      fl.sort((a, c) => c.f - a.f);
      const nl = Math.min(4, fl.length);
      const fmax = nl ? fl[0].f : 1;
      let used = 0;
      for (let k = 0; k < nl; k++) {
        const w = fl[k].f / fmax;
        if (w < 2e-3) break;
        const st = this.stars[fl[k].s];
        const j3 = st.i * 3, i3 = i * 3;
        u.uLightPos.value[used].set((ctx.pos[j3] - ctx.pos[i3]) * SCALE, (ctx.pos[j3 + 1] - ctx.pos[i3 + 1]) * SCALE, (ctx.pos[j3 + 2] - ctx.pos[i3 + 2]) * SCALE);
        u.uLightCol.value[used].copy(st.color).multiplyScalar(w * 1.12);
        u.uLightRad.value[used] = ctx.bodies[st.i].radius * SCALE;
        used++;
      }
      u.uNumLights.value = used;
      u.uAmbient.value = ambient;
      u.uHeadlight.value = headlight;
      u.uTrueRadius.value = b.radius * SCALE;
      // --- occluders ---
      let no = 0;
      for (const j of v.occ) {
        if (j >= n || no >= 4) break;
        const j3 = j * 3, i3 = i * 3;
        u.uOcc.value[no].set((ctx.pos[j3] - ctx.pos[i3]) * SCALE, (ctx.pos[j3 + 1] - ctx.pos[i3 + 1]) * SCALE, (ctx.pos[j3 + 2] - ctx.pos[i3 + 2]) * SCALE, ctx.bodies[j].radius * SCALE);
        no++;
      }
      u.uNumOcc.value = no;
      u.uAnim.value = anim;
      u.uDetail.value = detail;
      u.uFade.value = fade;
      this.tmpM4.makeRotationFromQuaternion(v.mesh.quaternion);
      u.uObjToWorld.value.setFromMatrix4(this.tmpM4);

      // --- tidal stretch toward the primary ---
      let tide = 0;
      const p = ctx.primaryOf[i];
      if (p >= 0 && p < n && b.mass > 0) {
        const p3 = p * 3, i3 = i * 3;
        const dx = ctx.pos[p3] - ctx.pos[i3], dy = ctx.pos[p3 + 1] - ctx.pos[i3 + 1], dz = ctx.pos[p3 + 2] - ctx.pos[i3 + 2];
        const d = Math.hypot(dx, dy, dz);
        const x = (ctx.bodies[p].mass / b.mass) * Math.pow(b.radius / Math.max(d, b.radius), 3);
        if (x > 2e-3) { tide = Math.min(0.85, 7.5 * x); u.uTide.value.set(dx / d, dy / d, dz / d, tide); }
      }
      if (tide === 0 && u.uTide.value.w !== 0) u.uTide.value.w = 0;

      // Strongest light, for the atmosphere and rings.
      const L0 = used > 0 ? this.tmpV2.copy(u.uLightPos.value[0]).normalize() : this.tmpV2.set(0, 0, 1);

      // --- rings ---
      if (v.rings) {
        const spec = b.visual!.rings!;
        const show = screenR * spec.outer > 1.6;
        v.rings.mesh.visible = show;
        // Ring plane normal in scene axes, for the shadow the rings cast on the planet.
        u.uRingNormal.value.set(0, 0, 1).applyQuaternion(this.tmpQ2);
        if (show) {
          const rm = v.rings.mesh, ru = v.rings.mat.uniforms;
          rm.position.copy(pos); rm.scale.setScalar(Rd); rm.quaternion.copy(this.tmpQ2);
          const inv = this.tmpQ.copy(this.tmpQ2).invert();
          ru.uLightDir.value.copy(L0).applyQuaternion(inv);
          if (used > 0) ru.uLightCol.value.copy(u.uLightCol.value[0]); else ru.uLightCol.value.set(0, 0, 0);
          ru.uCam.value.set((cam.x - pos.x) / Rd, (cam.y - pos.y) / Rd, (cam.z - pos.z) / Rd).applyQuaternion(inv);
          ru.uAmbient.value = ambient + headlight * 0.5;
          ru.uFade.value = fade;
          ru.uStarAngle.value = used > 0 ? Math.min(0.2, u.uLightRad.value[0] / u.uLightPos.value[0].length()) : 0.005;
        }
      }

      // --- atmosphere ---
      if (v.atmo && screenR > 2.5) {
        const am = v.atmo.mesh, au = v.atmo.mat.uniforms;
        const top = au.uTop.value as number;
        am.visible = true;
        am.position.copy(pos); am.scale.setScalar(Rd * top);
        au.uCam.value.set((cam.x - pos.x) / Rd, (cam.y - pos.y) / Rd, (cam.z - pos.z) / Rd);
        const inside = au.uCam.value.length() < top * 1.001;
        if (inside !== v.atmo.inside) {
          v.atmo.inside = inside;
          v.atmo.mat.side = inside ? THREE.BackSide : THREE.FrontSide;
          v.atmo.mat.depthTest = !inside;
          v.atmo.mat.needsUpdate = true;
        }
        const nla = Math.min(2, used);
        for (let k = 0; k < nla; k++) {
          au.uLightDir.value[k].copy(u.uLightPos.value[k]).normalize();
          au.uLightCol.value[k].copy(u.uLightCol.value[k]);
        }
        au.uNumLights.value = nla;
        au.uAmbient.value = ambient;
        au.uFade.value = fade;
      }
    }

    const g = this.dots.geometry;
    g.setDrawRange(0, nd);
    if (nd > 0) {
      (g.attributes.position as THREE.BufferAttribute).needsUpdate = true;
      (g.attributes.color as THREE.BufferAttribute).needsUpdate = true;
      (g.attributes.size as THREE.BufferAttribute).needsUpdate = true;
    }
    this.dots.visible = nd > 0;
    this.dotMat.uniforms.uDpr.value = ctx.dpr;
  }
}

const AXIS_Z = new THREE.Vector3(0, 0, 1);
