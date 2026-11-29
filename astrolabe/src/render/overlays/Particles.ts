/**
 * Test-particle clouds (asteroid belt, Trojans, debris) drawn as one THREE.Points.
 * Positions arrive in float64 from the physics worker and are re-based to the floating origin
 * every frame. Colour and size come from the per-particle tag.
 */
import * as THREE from 'three';
import { SCALE, type Layer, type RenderContext } from '../context';
import type { Frame } from '../../sim/protocol';
import { AU } from '../../physics/constants';

const VERT = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_vertex>
attribute float tag;
uniform float uPxPerRad;
uniform float uDpr;
uniform float uFadeDist;
uniform float uGain;
varying vec3 vColor;
varying float vAlpha;
float hash(float n) { return fract(sin(n * 12.9898) * 43758.5453); }
void main() {
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mv;
  float dist = max(-mv.z, 1e-9);
  float h = hash(float(gl_VertexID) + 0.37);
  float world; float minPx; float maxPx; float alpha;
  if (tag < 0.5) {        // rock
    vColor = mix(vec3(0.50, 0.44, 0.37), vec3(0.74, 0.70, 0.64), h); world = 60.0; minPx = 1.3; maxPx = 2.6; alpha = 0.62;
  } else if (tag < 1.5) { // hot debris
    vColor = mix(vec3(1.0, 0.42, 0.12), vec3(1.0, 0.86, 0.55), h * h); world = 0.5; minPx = 1.4; maxPx = 3.4; alpha = 0.85;
  } else if (tag < 2.5) { // ice
    vColor = mix(vec3(0.45, 0.62, 0.80), vec3(0.78, 0.90, 1.0), h); world = 300.0; minPx = 1.15; maxPx = 2.6; alpha = 0.50;
  } else {                // Trojans and markers
    vColor = mix(vec3(0.45, 0.80, 0.55), vec3(0.80, 1.0, 0.86), h); world = 60.0; minPx = 1.3; maxPx = 2.8; alpha = 0.62;
  }
  float px = clamp(world / dist * uPxPerRad, minPx, maxPx) * (0.8 + 0.4 * h);
  // Distant clouds would otherwise pile up into a solid blob: thin them out with distance.
  float far = clamp(pow(uFadeDist / dist, 0.75), 0.22, 1.0);
  vAlpha = alpha * far * uGain;
  gl_PointSize = px * uDpr;
  #include <logdepthbuf_vertex>
}`;

const FRAG = /* glsl */ `
#include <logdepthbuf_pars_fragment>
varying vec3 vColor;
varying float vAlpha;
void main() {
  #include <logdepthbuf_fragment>
  float d = length(gl_PointCoord - 0.5) * 2.0;
  float a = vAlpha * smoothstep(1.0, 0.25, d);
  gl_FragColor = vec4(vColor * a, a);
  #include <colorspace_fragment>
}`;

export class ParticlesLayer implements Layer {
  name = 'particles';
  private points: THREE.Points;
  private geo = new THREE.BufferGeometry();
  private mat: THREE.ShaderMaterial;
  private pos = new Float32Array(0);
  private tag = new Uint8Array(0);
  private posAttr!: THREE.BufferAttribute;
  private tagAttr!: THREE.BufferAttribute;
  private tagsRef: Uint8Array | null = null;
  private cur: Frame | null = null;
  private prev: Frame | null = null;
  private prevTags: Uint8Array | null = null;
  private curTags: Uint8Array | null = null;

  constructor(private ctx: RenderContext) {
    this.mat = new THREE.ShaderMaterial({
      vertexShader: VERT, fragmentShader: FRAG, transparent: true, depthWrite: false, depthTest: true,
      blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor,
      uniforms: { uPxPerRad: { value: 1000 }, uDpr: { value: 1 }, uFadeDist: { value: 8 * AU * SCALE }, uGain: { value: 1 } },
    });
    this.points = new THREE.Points(this.geo, this.mat);
    this.points.frustumCulled = false;
    this.points.renderOrder = 4;
    this.points.visible = false;
    this.ensure(4096);
    ctx.scene.add(this.points);
  }

  private ensure(n: number): void {
    if (n * 3 <= this.pos.length) return;
    const cap = Math.max(n, Math.ceil(this.pos.length / 3 * 1.5));
    this.pos = new Float32Array(cap * 3);
    const t = new Uint8Array(cap); t.set(this.tag.subarray(0, Math.min(this.tag.length, cap))); this.tag = t;
    this.posAttr = new THREE.BufferAttribute(this.pos, 3); this.posAttr.setUsage(THREE.DynamicDrawUsage);
    this.tagAttr = new THREE.BufferAttribute(this.tag, 1); this.tagAttr.setUsage(THREE.DynamicDrawUsage);
    this.geo.setAttribute('position', this.posAttr);
    this.geo.setAttribute('tag', this.tagAttr);
    this.tagsRef = null;
  }

  onReset(): void { this.cur = null; this.prev = null; }

  update(ctx: RenderContext): void {
    const frame = ctx.sample?.frame;
    const src = frame?.particles;
    const count = frame ? Math.min(frame.particleCount, src ? src.length / 3 : 0) : 0;
    if (!ctx.app.view.particles || !frame || !src || count === 0) { this.points.visible = false; this.cur = frame ?? null; this.prev = null; return; }
    if (frame !== this.cur) { this.prev = this.cur; this.prevTags = this.curTags; this.cur = frame; this.curTags = ctx.client.particleTags; }
    this.ensure(count);

    // Particles carry no velocities; estimate them from the previous physics frame so they can be
    // extrapolated to the display time exactly like the bodies (otherwise debris orbiting a
    // planet would lag behind it by one physics frame and visibly jitter).
    let k = 0;
    const prev = this.prev, pp = prev?.particles;
    const dtEx = ctx.time - frame.time;
    if (pp && prev && prev.particleCount === frame.particleCount && this.prevTags === this.curTags && frame.time !== prev.time && dtEx !== 0) {
      k = Math.max(-2, Math.min(2, dtEx / (frame.time - prev.time)));
    }
    const out = this.pos;
    const ox = ctx.origin[0], oy = ctx.origin[1], oz = ctx.origin[2];
    const n3 = count * 3;
    if (!ctx.rotating) {
      if (k !== 0 && pp) {
        for (let i = 0; i < n3; i += 3) {
          out[i] = (src[i] + (src[i] - pp[i]) * k - ox) * SCALE;
          out[i + 1] = (src[i + 1] + (src[i + 1] - pp[i + 1]) * k - oy) * SCALE;
          out[i + 2] = (src[i + 2] + (src[i + 2] - pp[i + 2]) * k - oz) * SCALE;
        }
      } else {
        for (let i = 0; i < n3; i += 3) { out[i] = (src[i] - ox) * SCALE; out[i + 1] = (src[i + 1] - oy) * SCALE; out[i + 2] = (src[i + 2] - oz) * SCALE; }
      }
    } else {
      const m = ctx.frameMatrix, fo = ctx.frameOrigin;
      for (let i = 0; i < n3; i += 3) {
        let x = src[i], y = src[i + 1], z = src[i + 2];
        if (k !== 0 && pp) { x += (x - pp[i]) * k; y += (y - pp[i + 1]) * k; z += (z - pp[i + 2]) * k; }
        const dx = x - fo[0], dy = y - fo[1], dz = z - fo[2];
        out[i] = (m[0] * dx + m[1] * dy + m[2] * dz - ox) * SCALE;
        out[i + 1] = (m[3] * dx + m[4] * dy + m[5] * dz - oy) * SCALE;
        out[i + 2] = (m[6] * dx + m[7] * dy + m[8] * dz - oz) * SCALE;
      }
    }
    this.posAttr.clearUpdateRanges(); this.posAttr.addUpdateRange(0, n3); this.posAttr.needsUpdate = true;

    const tags = ctx.client.particleTags;
    if (tags !== this.tagsRef) {
      this.tagsRef = tags;
      const m = Math.min(tags.length, this.tag.length);
      this.tag.set(tags.subarray(0, m));
      this.tagAttr.clearUpdateRanges(); this.tagAttr.addUpdateRange(0, m); this.tagAttr.needsUpdate = true;
    }
    this.geo.setDrawRange(0, count);
    const u = this.mat.uniforms;
    u.uPxPerRad.value = 1 / ctx.pixelAngle;
    u.uDpr.value = ctx.dpr;
    this.points.visible = true;
  }

  dispose(): void { this.ctx.scene.remove(this.points); this.geo.dispose(); this.mat.dispose(); }
}
