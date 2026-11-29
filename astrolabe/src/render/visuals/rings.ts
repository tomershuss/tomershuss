/**
 * Planetary rings: a flat annulus with a procedural radial optical-depth profile. Lit from both
 * sides (reflected light on the sunlit face, forward-scattered light on the dark face, which makes
 * thin regions such as the C ring and the Cassini division glow there), with the planet's shadow.
 * The shader works in the ring's own frame: xy = ring plane, lengths in planet radii.
 */
import * as THREE from 'three';
import { FRAG_COMMON, FRAG_OUT, NOISE, RINGS, VERT_COMMON } from './glsl';
import type { RingSpec } from '../../physics/types';

const VERT = /* glsl */ `
${VERT_COMMON}
varying vec3 vLocal;
void main() {
  vLocal = position;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  #include <logdepthbuf_vertex>
}`;

const FRAG = /* glsl */ `
${FRAG_COMMON}
${NOISE}
${RINGS}
varying vec3 vLocal;
uniform vec4 uRing;        // inner, outer, style, opacity
uniform vec3 uLightDir;    // toward the star, ring frame
uniform vec3 uLightCol;
uniform vec3 uCam;         // camera position, ring frame, planet radii
uniform float uAmbient;
uniform float uFade;
uniform float uStarAngle;  // angular radius of the star (rad), for the shadow penumbra
void main() {
  #include <logdepthbuf_fragment>
  float rr = length(vLocal.xy);
  int style = int(uRing.z + 0.5);
  float dens = ringDensity(rr, style, uRing.x, uRing.y);
  // Anti-alias the fine structure when the ring is small on screen.
  float fw = fwidth(rr) * 60.0;
  dens = mix(dens, dens * 0.9, clamp(fw, 0.0, 1.0));
  float tau = dens * 2.6 * uRing.w;
  if (tau < 0.002) discard;
  vec3 V = normalize(uCam - vLocal);
  float muV = max(abs(V.z), 0.03);
  float mu0 = max(abs(uLightDir.z), 0.03);
  float alpha = 1.0 - exp(-tau / muV);
  // Planet shadow (unit sphere at the origin), with a penumbra that widens along the shadow.
  float al = dot(vLocal, uLightDir);
  float perp = sqrt(max(dot(vLocal, vLocal) - al * al, 0.0));
  float pen = 0.004 + uStarAngle * max(-al, 0.0);
  float shadow = al < 0.0 ? smoothstep(1.0 - pen, 1.0 + pen, perp) : 1.0;
  bool sameSide = V.z * uLightDir.z > 0.0;
  float refl = (1.0 - exp(-tau * (1.0 / mu0 + 1.0 / muV))) * (0.35 + 0.65 * mu0 / (mu0 + muV)) * 0.92;
  float trans = exp(-tau / mu0) * (1.0 - exp(-tau / muV)) * 0.7 + (1.0 - exp(-tau * 0.6)) * 0.03;
  float lit = sameSide ? refl : trans;
  // Forward-scattering boost when looking toward the star through the ring.
  float cosPh = dot(-V, uLightDir);
  lit *= 1.0 + 0.6 * pow(max(cosPh, 0.0), 6.0) + 0.15 * pow(max(-cosPh, 0.0), 4.0);
  vec3 tint;
  if (style == 1) {
    float x = (rr - 1.15) / 1.2;
    tint = mix(vec3(0.62, 0.52, 0.42), vec3(0.93, 0.85, 0.70), smoothstep(0.3, 0.75, x));
    tint = mix(tint, vec3(0.86, 0.82, 0.76), smoothstep(0.78, 1.0, x));
    tint *= 0.9 + 0.2 * ringNoise(rr * 53.0);
  } else if (style == 2) {
    tint = vec3(0.42, 0.44, 0.47);
  } else {
    tint = mix(vec3(0.72, 0.74, 0.8), vec3(0.95, 0.96, 1.0), ringNoise(rr * 31.0));
  }
  vec3 col = tint * (uLightCol * lit * shadow + uAmbient * 0.6);
  gl_FragColor = vec4(col * alpha * uFade, alpha * uFade);
  ${FRAG_OUT}
}`;

let base: THREE.ShaderMaterial | null = null;

export function ringStyleId(spec: RingSpec): number { return spec.style === 'saturn' ? 1 : spec.style === 'faint' ? 2 : 3; }

export function createRings(spec: RingSpec): { mesh: THREE.Mesh; mat: THREE.ShaderMaterial } {
  if (!base) {
    base = new THREE.ShaderMaterial({
      vertexShader: VERT, fragmentShader: FRAG, uniforms: {},
      transparent: true, depthWrite: false, depthTest: true, side: THREE.DoubleSide,
      blending: THREE.CustomBlending, blendEquation: THREE.AddEquation,
      blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
      blendSrcAlpha: THREE.OneFactor, blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
    });
  }
  const mat = base.clone();
  mat.uniforms = {
    uRing: { value: new THREE.Vector4(spec.inner, spec.outer, ringStyleId(spec), spec.opacity ?? 1) },
    uLightDir: { value: new THREE.Vector3(1, 0, 0.3).normalize() }, uLightCol: { value: new THREE.Vector3(1, 1, 1) },
    uCam: { value: new THREE.Vector3(0, 0, 10) }, uAmbient: { value: 0.02 }, uFade: { value: 1 }, uStarAngle: { value: 0.005 },
  };
  const geo = new THREE.RingGeometry(spec.inner, spec.outer, 256, 4);
  const mesh = new THREE.Mesh(geo, mat);
  mesh.renderOrder = 2;
  return { mesh, mat };
}
