/**
 * Sky: a procedural star field and a faint Milky Way band. Both are centred on the camera every
 * frame (stars are effectively at infinity) and oriented with the view frame, so they neither
 * swim when zooming nor stay fixed when the co-rotating frame turns.
 */
import * as THREE from 'three';
import type { Layer, RenderContext } from '../context';
import { blackbodyColor } from '../../physics/analysis';
import { NOISE } from './glsl';


// Galactic frame expressed in ecliptic J2000 axes: north galactic pole and the galactic centre.
const DEG = Math.PI / 180;
const fromLonLat = (lon: number, lat: number) => new THREE.Vector3(Math.cos(lat * DEG) * Math.cos(lon * DEG), Math.cos(lat * DEG) * Math.sin(lon * DEG), Math.sin(lat * DEG));
const G_POLE = fromLonLat(180.02, 29.81);
const G_CENTRE = fromLonLat(266.84, -5.54);

function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    let t = (s += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export class SkyLayer implements Layer {
  name = 'sky';
  private group = new THREE.Group();
  private stars: THREE.Points;
  private starMat: THREE.ShaderMaterial;
  private milky: THREE.Mesh;
  private milkyMat: THREE.ShaderMaterial;
  private bake: THREE.WebGLRenderTarget;
  private m4 = new THREE.Matrix4();
  private scaleV = new THREE.Vector3(1, 1, 1);

  constructor(private ctx: RenderContext) {
    const N = 16000;
    const r = rng(20240607);
    const pos = new Float32Array(N * 3), col = new Float32Array(N * 3), size = new Float32Array(N);
    const gx = G_CENTRE.clone().sub(G_POLE.clone().multiplyScalar(G_CENTRE.dot(G_POLE))).normalize();
    const gz = G_POLE.clone().normalize();
    const gy = gz.clone().cross(gx);
    const gauss = () => (r() + r() + r() + r() - 2) / 0.58;
    for (let i = 0; i < N; i++) {
      // Two populations: an isotropic halo and a disc concentrated on the galactic plane.
      let dir: THREE.Vector3;
      if (r() < 0.45) {
        const z = 2 * r() - 1, a = 2 * Math.PI * r(), s = Math.sqrt(1 - z * z);
        dir = new THREE.Vector3(s * Math.cos(a), s * Math.sin(a), z);
      } else {
        const b = gauss() * 11 * DEG;
        // Slightly more stars toward the galactic centre.
        let l = 2 * Math.PI * r();
        if (r() < 0.3) l = gauss() * 50 * DEG;
        const cb = Math.cos(b);
        dir = gx.clone().multiplyScalar(cb * Math.cos(l)).add(gy.clone().multiplyScalar(cb * Math.sin(l))).add(gz.clone().multiplyScalar(Math.sin(b)));
      }
      pos[i * 3] = dir.x; pos[i * 3 + 1] = dir.y; pos[i * 3 + 2] = dir.z;
      // Apparent magnitudes: counts rise ~10^(0.5 m); range about -1 .. 7.5.
      const m = -1.2 + 8.7 * Math.pow(r(), 0.28);
      const flux = Math.pow(10, -0.4 * (m - 1.5));
      // Colour temperatures skewed toward cool stars with a tail of hot blue ones.
      const T = 2800 + 26000 * Math.pow(r(), 3.2) + 3200 * r();
      const c = blackbodyColor(T);
      // Push saturation down: naked-eye stars look nearly white.
      const sat = 0.55;
      const lum = Math.min(1.6, 0.22 + Math.pow(flux, 0.42) * 0.62);
      col[i * 3] = (1 - sat + sat * c[0]) * lum; col[i * 3 + 1] = (1 - sat + sat * c[1]) * lum; col[i * 3 + 2] = (1 - sat + sat * c[2]) * lum;
      size[i] = Math.max(0.9, Math.min(3.4, 0.75 + 1.25 * Math.pow(flux, 0.3)));
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    geo.setAttribute('size', new THREE.BufferAttribute(size, 1));
    this.starMat = new THREE.ShaderMaterial({
      uniforms: { uBright: { value: 1 }, uDpr: { value: 1 } },
      vertexShader: /* glsl */ `
        attribute float size;
        attribute vec3 color;
        varying vec3 vColor;
        uniform float uDpr;
        uniform float uBright;
        void main() {
          vColor = color * uBright;
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          gl_Position = projectionMatrix * mv;
          gl_PointSize = size * uDpr * (0.85 + 0.15 * min(uBright, 2.0));
        }`,
      fragmentShader: /* glsl */ `
        varying vec3 vColor;
        void main() {
          vec2 d = gl_PointCoord - 0.5;
          float r2 = dot(d, d) * 4.0;
          float a = exp(-r2 * 3.2) * (1.0 - smoothstep(0.7, 1.0, r2));
          gl_FragColor = vec4(vColor * a, 1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
      // Not flagged transparent on purpose: the sky must be drawn in the opaque pass, before the
      // bodies, so that planets cover the stars behind them. Additive blending still applies.
      blending: THREE.AdditiveBlending, depthTest: false, depthWrite: false, transparent: false,
    });
    this.stars = new THREE.Points(geo, this.starMat);
    this.stars.frustumCulled = false;
    this.stars.renderOrder = -9;

    // The Milky Way is static in inertial space, so its (fairly expensive) procedural shader is
    // evaluated once into an equirectangular texture; per frame it costs a single texture fetch.
    // Stored as sqrt(4·radiance) in 8 bits to keep precision in the dim gradients.
    this.bake = new THREE.WebGLRenderTarget(2048, 1024, { depthBuffer: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, wrapS: THREE.RepeatWrapping, wrapT: THREE.ClampToEdgeWrapping, generateMipmaps: false });
    const bakeMat = new THREE.ShaderMaterial({
      uniforms: { uPole: { value: G_POLE.clone() }, uCentre: { value: gx.clone() } },
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`,
      fragmentShader: /* glsl */ `
        ${NOISE}
        varying vec2 vUv;
        uniform vec3 uPole;
        uniform vec3 uCentre;
        void main() {
          float lon = (vUv.x - 0.5) * 6.28318530718, lat = (vUv.y - 0.5) * 3.14159265359;
          vec3 d = vec3(cos(lat) * cos(lon), cos(lat) * sin(lon), sin(lat));
          float sb = dot(d, uPole);
          float b = asin(clamp(sb, -1.0, 1.0));
          vec3 inPlane = normalize(d - sb * uPole);
          float cl = dot(inPlane, uCentre);            // cos(galactic longitude)
          float bulge = exp(-(1.0 - cl) * 2.6);
          float width = 0.11 + 0.1 * bulge;
          float cloud = fbmg(d * 4.0 + 3.0, 5);
          float fine = fbmg(d * 19.0, 5);
          float disc = exp(-sq(b / width)) * (0.45 + 0.75 * bulge);
          // Dust lanes: dark filaments hugging the mid-plane.
          float dust = smoothstep(0.46, 0.66, fbmg(d * 7.0 + vec3(1.7, 4.2, 0.3), 6)) * exp(-sq(b / (width * 0.42)));
          float glow = disc * (0.55 + 0.9 * cloud) * (0.8 + 0.4 * fine) * (1.0 - 0.72 * dust);
          vec3 tint = mix(vec3(0.62, 0.70, 1.0), vec3(1.0, 0.86, 0.68), clamp(bulge * 1.1 + (cloud - 0.5) * 0.5, 0.0, 1.0));
          vec3 col = tint * glow * 0.05;
          gl_FragColor = vec4(sqrt(clamp(col * 4.0, 0.0, 1.0)), 1.0);
        }`,
      depthTest: false, depthWrite: false, toneMapped: false,
    });
    {
      const scene = new THREE.Scene();
      const quadMesh = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), bakeMat);
      quadMesh.frustumCulled = false;
      scene.add(quadMesh);
      const cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
      const prev = ctx.gl.getRenderTarget();
      ctx.gl.setRenderTarget(this.bake);
      ctx.gl.render(scene, cam);
      ctx.gl.setRenderTarget(prev);
      quadMesh.geometry.dispose();
      bakeMat.dispose();
    }
    this.milkyMat = new THREE.ShaderMaterial({
      uniforms: { uBright: { value: 1 }, uMap: { value: this.bake.texture } },
      vertexShader: /* glsl */ `
        varying vec3 vDir;
        void main() {
          vDir = position;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }`,
      fragmentShader: /* glsl */ `
        varying vec3 vDir;
        uniform float uBright;
        uniform sampler2D uMap;
        float hash12(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
        void main() {
          vec3 d = normalize(vDir);
          vec2 uv = vec2(atan(d.y, d.x) / 6.28318530718 + 0.5, asin(clamp(d.z, -1.0, 1.0)) / 3.14159265359 + 0.5);
          vec3 e = texture2D(uMap, uv).rgb;
          vec3 col = e * e * 0.25;
          // Dither to hide banding in the dim gradients.
          col += (hash12(gl_FragCoord.xy) - 0.5) * 0.0035;
          gl_FragColor = vec4(max(col, 0.0) * uBright, 1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
      side: THREE.BackSide, depthTest: false, depthWrite: false,
    });
    this.milky = new THREE.Mesh(new THREE.SphereGeometry(0.9, 64, 32), this.milkyMat);
    this.milky.frustumCulled = false;
    this.milky.renderOrder = -10;
    this.group.add(this.milky, this.stars);
    this.group.matrixAutoUpdate = false;
    ctx.scene.add(this.group);
  }

  update(ctx: RenderContext): void {
    const m = ctx.frameMatrix;
    // frameMatrix rotates inertial directions into the view frame; the sky lives in inertial axes.
    this.m4.set(m[0], m[1], m[2], 0, m[3], m[4], m[5], 0, m[6], m[7], m[8], 0, 0, 0, 0, 1);
    // The sky is drawn at a fixed multiple of the near-plane distance. With a float32 projection
    // matrix, anything much farther than that has clip-space z indistinguishable from w and gets
    // clipped erratically against the far plane.
    const s = ctx.camera.near * 1e4;
    this.m4.scale(this.scaleV.set(s, s, s));
    this.m4.setPosition(ctx.camera.position);
    this.group.matrix.copy(this.m4);
    this.group.matrixWorldNeedsUpdate = true;
    const b = ctx.app.view.starBrightness;
    this.starMat.uniforms.uBright.value = b;
    this.starMat.uniforms.uDpr.value = ctx.dpr;
    this.milkyMat.uniforms.uBright.value = b;
    this.group.visible = b > 0.001;
  }

  dispose(): void {
    this.ctx.scene.remove(this.group);
    this.stars.geometry.dispose(); this.starMat.dispose();
    this.milky.geometry.dispose(); this.milkyMat.dispose();
    this.bake.dispose();
  }
}
