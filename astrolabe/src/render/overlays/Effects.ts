/**
 * Transient event effects: an expanding flash where bodies merge, shatter or are tidally torn
 * apart. Driven by simulation events; intensity scales with the logarithm of the energy involved.
 */
import * as THREE from 'three';
import { SCALE, type Layer, type RenderContext } from '../context';
import type { SimEvent } from '../../physics/types';

const MAX = 24;

const VERT = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_vertex>
attribute float aSize;
attribute float aAge;
attribute vec3 aTint;
uniform float uDpr;
varying float vAge;
varying vec3 vTint;
void main() {
  vAge = aAge; vTint = aTint;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mv;
  gl_PointSize = aSize * uDpr;
  #include <logdepthbuf_vertex>
}`;

const FRAG = /* glsl */ `
#include <logdepthbuf_pars_fragment>
varying float vAge;
varying vec3 vTint;
void main() {
  #include <logdepthbuf_fragment>
  float d = length(gl_PointCoord - 0.5) * 2.0;
  float core = pow(max(0.0, 1.0 - d), 2.5) * (1.0 - vAge);
  // Expanding shock ring
  float rr = mix(0.15, 0.92, sqrt(vAge));
  float ring = smoothstep(0.10, 0.0, abs(d - rr)) * (1.0 - vAge) * 0.6;
  float a = (core * 1.3 + ring) * (1.0 - vAge * vAge);
  vec3 col = mix(vec3(1.0, 0.97, 0.9), vTint, clamp(d * 1.2 + vAge * 0.6, 0.0, 1.0));
  gl_FragColor = vec4(col * a, a);
  #include <colorspace_fragment>
}`;

interface Flash { bodyId: number; pos: [number, number, number]; t0: number; life: number; size: number; tint: [number, number, number] }

export class EffectsLayer implements Layer {
  name = 'effects';
  private geo = new THREE.BufferGeometry();
  private mat: THREE.ShaderMaterial;
  private points: THREE.Points;
  private pos = new Float32Array(MAX * 3);
  private size = new Float32Array(MAX);
  private age = new Float32Array(MAX);
  private tint = new Float32Array(MAX * 3);
  private flashes: Flash[] = [];
  private off: () => void;
  private v = [0, 0, 0];

  constructor(private ctx: RenderContext) {
    for (const [name, arr, n] of [['position', this.pos, 3], ['aSize', this.size, 1], ['aAge', this.age, 1], ['aTint', this.tint, 3]] as const) {
      const a = new THREE.BufferAttribute(arr, n); a.setUsage(THREE.DynamicDrawUsage); this.geo.setAttribute(name, a);
    }
    this.mat = new THREE.ShaderMaterial({
      vertexShader: VERT, fragmentShader: FRAG, transparent: true, depthWrite: false, depthTest: false,
      blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor,
      uniforms: { uDpr: { value: 1 } },
    });
    this.points = new THREE.Points(this.geo, this.mat);
    this.points.frustumCulled = false;
    this.points.renderOrder = 20;
    this.points.visible = false;
    ctx.scene.add(this.points);
    this.off = ctx.client.onEvents.on((ev) => this.onEvents(ev));
  }

  private onEvents(events: SimEvent[]): void {
    const nowS = performance.now() / 1000;
    for (const e of events) {
      if (!e.pos || (e.type !== 'merge' && e.type !== 'fragment' && e.type !== 'roche')) continue;
      // Size from the energy on a log scale: 1e20 J (small impact) .. 1e33 J (planets colliding).
      const le = Math.log10(Math.max(e.energy ?? 1e22, 1));
      const k = Math.max(0, Math.min(1, (le - 20) / 14));
      const tint: [number, number, number] = e.type === 'roche' ? [0.75, 0.82, 1.0] : e.type === 'fragment' ? [1.0, 0.45, 0.15] : [1.0, 0.62, 0.28];
      const size = e.type === 'fragment' ? 30 + 110 * k : e.type === 'roche' ? 24 + 60 * k : 12 + 55 * k;
      const f: Flash = { bodyId: e.bodyIds?.[0] ?? -1, pos: [e.pos[0], e.pos[1], e.pos[2]], t0: nowS, life: 0.7 + 0.9 * k, size, tint };
      if (this.flashes.length >= MAX) this.flashes.shift();
      this.flashes.push(f);
    }
  }

  onReset(): void { this.flashes.length = 0; }

  update(ctx: RenderContext): void {
    const nowS = performance.now() / 1000;
    let n = 0;
    for (let k = 0; k < this.flashes.length; k++) {
      const f = this.flashes[k];
      const age = (nowS - f.t0) / f.life;
      if (age >= 1) { this.flashes.splice(k--, 1); continue; }
      // Follow the surviving body if it still exists; otherwise stay where the event happened.
      const bi = ctx.indexOf(f.bodyId);
      let x: number, y: number, z: number;
      if (bi >= 0) { x = ctx.pos[bi * 3]; y = ctx.pos[bi * 3 + 1]; z = ctx.pos[bi * 3 + 2]; }
      else { ctx.toViewFrame(f.pos[0], f.pos[1], f.pos[2], this.v); x = this.v[0]; y = this.v[1]; z = this.v[2]; }
      this.pos[n * 3] = (x - ctx.origin[0]) * SCALE; this.pos[n * 3 + 1] = (y - ctx.origin[1]) * SCALE; this.pos[n * 3 + 2] = (z - ctx.origin[2]) * SCALE;
      // Never smaller than the body it engulfs.
      const bodyPx = bi >= 0 ? Math.min(ctx.screen[bi * 4 + 2] * 2.6, 260) : 0;
      this.size[n] = Math.min(600, Math.max(f.size, bodyPx) * (0.55 + 0.75 * Math.sqrt(age)));
      this.age[n] = age;
      this.tint[n * 3] = f.tint[0]; this.tint[n * 3 + 1] = f.tint[1]; this.tint[n * 3 + 2] = f.tint[2];
      n++;
    }
    this.points.visible = n > 0;
    if (!n) return;
    this.geo.setDrawRange(0, n);
    for (const name of ['position', 'aSize', 'aAge', 'aTint']) (this.geo.getAttribute(name) as THREE.BufferAttribute).needsUpdate = true;
    this.mat.uniforms.uDpr.value = ctx.dpr;
  }

  dispose(): void { this.off(); this.ctx.scene.remove(this.points); this.geo.dispose(); this.mat.dispose(); }
}
