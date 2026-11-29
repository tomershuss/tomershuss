/**
 * Comet comae and tails.
 *
 * PURELY VISUAL: nothing here feeds back into the physics. The tails are shader-animated point
 * sprites laid out along two idealised directions:
 *   ion tail   narrow, bluish, straight away from the star (solar-wind driven);
 *   dust tail  broad, yellowish, bending back along the orbit (radiation pressure plus Keplerian lag).
 * Activity follows the stellar flux at the nucleus (full inside ~1.6 AU-equivalent of a Sun-like
 * star, zero beyond ~5 AU-equivalent), so it works for any luminosity.
 */
import * as THREE from 'three';
import { SCALE, type Layer, type RenderContext } from '../context';
import { AU, L_SUN } from '../../physics/constants';

const N_ION = 260, N_DUST = 420, N_COMA = 60;
const N_TOTAL = N_ION + N_DUST + N_COMA + 1;

const VERT = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_vertex>
attribute vec4 aSeed;
attribute float aType;
uniform vec3 uHead;
uniform vec3 uAnti;
uniform vec3 uLag;
uniform float uLenIon;
uniform float uLenDust;
uniform float uLenPx;
uniform float uComaPx;
uniform float uComaRad;
uniform float uTime;
uniform float uActivity;
uniform float uDpr;
varying vec3 vColor;
varying float vAlpha;
void main() {
  vec3 rnd = normalize(aSeed.yzw * 2.0 - 1.0 + 1e-4);
  vec3 pos = uHead;
  float sizePx; float alpha;
  float grow = clamp(uLenPx / 140.0, 1.0, 7.0);
  if (aType < 0.5) {
    float t = fract(aSeed.x + uTime * (0.10 + 0.10 * aSeed.y));
    pos += uAnti * uLenIon * t + rnd * uLenIon * 0.03 * t * (0.3 + aSeed.z);
    alpha = pow(1.0 - t, 1.7) * 0.30 * smoothstep(0.0, 0.06, t);
    sizePx = mix(2.2, 4.2, t) * grow;
    vColor = mix(vec3(0.35, 0.62, 1.0), vec3(0.55, 0.85, 1.0), aSeed.w);
  } else if (aType < 1.5) {
    float t = fract(aSeed.x + uTime * (0.035 + 0.05 * aSeed.y));
    pos += uAnti * uLenDust * t + uLag * uLenDust * 0.6 * t * t + rnd * uLenDust * 0.11 * t * (0.35 + aSeed.w);
    alpha = pow(1.0 - t, 1.25) * 0.20 * smoothstep(0.0, 0.08, t);
    sizePx = mix(2.6, 7.5, t) * grow;
    vColor = mix(vec3(1.0, 0.86, 0.62), vec3(1.0, 0.95, 0.85), aSeed.z);
  } else if (aType < 2.5) {
    pos += rnd * uComaRad * pow(aSeed.x, 1.5);
    alpha = 0.12;
    sizePx = max(1.5, uComaPx * 0.35);
    vColor = vec3(0.70, 0.95, 0.92);
  } else {
    alpha = 0.5;
    sizePx = uComaPx * 2.0;
    vColor = vec3(0.62, 0.92, 0.95);
  }
  vAlpha = alpha * uActivity;
  vec4 mv = modelViewMatrix * vec4(pos, 1.0);
  gl_Position = projectionMatrix * mv;
  gl_PointSize = min(sizePx, 160.0) * uDpr;
  #include <logdepthbuf_vertex>
}`;

const FRAG = /* glsl */ `
#include <logdepthbuf_pars_fragment>
varying vec3 vColor;
varying float vAlpha;
void main() {
  #include <logdepthbuf_fragment>
  float d = length(gl_PointCoord - 0.5) * 2.0;
  float a = vAlpha * pow(max(0.0, 1.0 - d), 1.8);
  gl_FragColor = vec4(vColor * a, a);
  #include <colorspace_fragment>
}`;

interface Tail { points: THREE.Points; mat: THREE.ShaderMaterial; used: boolean }

export class CometsLayer implements Layer {
  name = 'comets';
  private geo = new THREE.BufferGeometry();
  private tails = new Map<number, Tail>();
  private tmp = new THREE.Vector3();

  constructor(private ctx: RenderContext) {
    const seed = new Float32Array(N_TOTAL * 4), type = new Float32Array(N_TOTAL), pos = new Float32Array(N_TOTAL * 3);
    let s = 20240229;
    const r = () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; };
    for (let i = 0; i < N_TOTAL; i++) {
      for (let d = 0; d < 4; d++) seed[i * 4 + d] = r();
      type[i] = i < N_ION ? 0 : i < N_ION + N_DUST ? 1 : i < N_ION + N_DUST + N_COMA ? 2 : 3;
    }
    this.geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    this.geo.setAttribute('aSeed', new THREE.BufferAttribute(seed, 4));
    this.geo.setAttribute('aType', new THREE.BufferAttribute(type, 1));
  }

  private make(): Tail {
    const mat = new THREE.ShaderMaterial({
      vertexShader: VERT, fragmentShader: FRAG, transparent: true, depthWrite: false, depthTest: true,
      blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor,
      uniforms: {
        uHead: { value: new THREE.Vector3() }, uAnti: { value: new THREE.Vector3(1, 0, 0) }, uLag: { value: new THREE.Vector3(0, 1, 0) },
        uLenIon: { value: 1 }, uLenDust: { value: 1 }, uLenPx: { value: 100 }, uComaPx: { value: 4 }, uComaRad: { value: 1 },
        uTime: { value: 0 }, uActivity: { value: 0 }, uDpr: { value: 1 },
      },
    });
    const points = new THREE.Points(this.geo, mat);
    points.frustumCulled = false;
    points.renderOrder = 8;
    this.ctx.scene.add(points);
    return { points, mat, used: false };
  }

  onReset(): void { /* tails are stateless */ }

  update(ctx: RenderContext): void {
    for (const t of this.tails.values()) t.used = false;
    const P = ctx.pos, V = ctx.vel;
    const enhanced = ctx.app.view.scaleMode === 'enhanced';
    for (let i = 0; i < ctx.n; i++) {
      const b = ctx.bodies[i];
      if (b.kind !== 'comet' || ctx.fade[i] < 0.03) continue;
      const i3 = i * 3;
      // Flux-weighted direction to the light sources, and the brightest contributor.
      let fx = 0, fy = 0, fz = 0, flux = 0, best = -1, bestF = 0;
      for (let k = 0; k < ctx.n; k++) {
        const L = ctx.bodies[k].luminosity;
        if (!L || k === i) continue;
        const dx = P[k * 3] - P[i3], dy = P[k * 3 + 1] - P[i3 + 1], dz = P[k * 3 + 2] - P[i3 + 2];
        const d2 = dx * dx + dy * dy + dz * dz;
        if (!(d2 > 0)) continue;
        const f = L / (4 * Math.PI * d2), d = Math.sqrt(d2);
        fx += f * dx / d; fy += f * dy / d; fz += f * dz / d; flux += f;
        if (f > bestF) { bestF = f; best = k; }
      }
      if (!(flux > 0) || best < 0) continue;
      const dEq = Math.sqrt(L_SUN / (4 * Math.PI * flux)) / AU; // distance from the Sun with the same flux
      const act0 = Math.max(0, Math.min(1, (5.2 - dEq) / (5.2 - 1.6)));
      if (act0 <= 0.002) continue;
      const act = Math.pow(act0, 1.3) * ctx.fade[i];
      const fl = Math.hypot(fx, fy, fz) || 1;
      const ax = -fx / fl, ay = -fy / fl, az = -fz / fl;
      // Lag direction: opposite to the motion relative to the star, perpendicular to the tail axis.
      let lx = -(V[i3] - V[best * 3]), ly = -(V[i3 + 1] - V[best * 3 + 1]), lz = -(V[i3 + 2] - V[best * 3 + 2]);
      const along = lx * ax + ly * ay + lz * az;
      lx -= along * ax; ly -= along * ay; lz -= along * az;
      const ll = Math.hypot(lx, ly, lz);
      if (ll > 0) { lx /= ll; ly /= ll; lz /= ll; }

      let t = this.tails.get(b.id);
      if (!t) { t = this.make(); this.tails.set(b.id, t); }
      t.used = true;
      const u = t.mat.uniforms;
      const pxWorld = ctx.pixelAngle * ctx.camDist[i]; // metres per pixel at the comet
      let ion = 0.55 * AU * act0, dust = 0.32 * AU * act0;
      let comaPx = Math.max(1.2, 1.2e8 * act0 / pxWorld);
      if (enhanced) {
        // Keep the tail readable at system scale, within reason.
        ion = Math.min(Math.max(ion, 120 * act0 * pxWorld), Math.max(ion, 3 * AU * act0));
        dust = Math.min(Math.max(dust, 75 * act0 * pxWorld), Math.max(dust, 2 * AU * act0));
        comaPx = Math.max(comaPx, 2.5 + 4 * act0);
      }
      comaPx = Math.min(comaPx, 60);
      ctx.scenePos(i, this.tmp);
      (u.uHead.value as THREE.Vector3).copy(this.tmp);
      (u.uAnti.value as THREE.Vector3).set(ax, ay, az);
      (u.uLag.value as THREE.Vector3).set(lx, ly, lz);
      u.uLenIon.value = ion * SCALE; u.uLenDust.value = dust * SCALE;
      u.uLenPx.value = ion / pxWorld;
      u.uComaPx.value = comaPx;
      u.uComaRad.value = Math.max(comaPx * pxWorld * 0.6, b.radius * 3) * SCALE;
      u.uTime.value = ctx.wallTime;
      u.uActivity.value = act;
      u.uDpr.value = ctx.dpr;
      t.points.visible = true;
    }
    for (const [id, t] of this.tails) {
      if (t.used) continue;
      t.points.visible = false;
      if (ctx.indexOf(id) < 0) { ctx.scene.remove(t.points); t.mat.dispose(); this.tails.delete(id); }
    }
  }

  dispose(): void {
    for (const t of this.tails.values()) { this.ctx.scene.remove(t.points); t.mat.dispose(); }
    this.tails.clear();
    this.geo.dispose();
  }
}
