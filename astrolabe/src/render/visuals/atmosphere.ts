/**
 * Atmosphere shell: single scattering integrated along the view ray through an exponential
 * atmosphere, with a planet-shadow terminator and reddening of light that has crossed a long
 * slant path. Colours and thickness come from the body's AtmosphereSpec, so this is a visual
 * approximation tuned per world rather than a spectral model.
 */
import * as THREE from 'three';
import { FRAG_COMMON, FRAG_OUT, VERT_COMMON } from './glsl';

const VERT = /* glsl */ `
${VERT_COMMON}
varying vec3 vRel;   // position relative to the planet centre, in planet radii (scene axes)
uniform float uTop;
void main() {
  vRel = position * uTop;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  #include <logdepthbuf_vertex>
}`;

const FRAG = /* glsl */ `
${FRAG_COMMON}
varying vec3 vRel;
uniform vec3 uCam;        // camera relative to the planet centre, in planet radii
uniform float uTop;       // top of the atmosphere, planet radii
uniform float uH;         // scale height, planet radii
uniform float uDensity;
uniform vec3 uColor;
uniform vec3 uSunset;
uniform int uNumLights;
uniform vec3 uLightDir[2];
uniform vec3 uLightCol[2];
uniform float uAmbient;
uniform float uFade;
const int STEPS = 10;
void main() {
  #include <logdepthbuf_fragment>
  vec3 ro = uCam;
  vec3 rd = normalize(vRel - uCam);
  float b = dot(ro, rd);
  float c = dot(ro, ro) - uTop * uTop;
  float disc = b * b - c;
  if (disc <= 0.0) discard;
  float sq = sqrt(disc);
  float t0 = max(-b - sq, 0.0);
  float t1 = -b + sq;
  float c2 = dot(ro, ro) - 1.0;
  float d2 = b * b - c2;
  bool ground = false;
  if (d2 > 0.0) {
    float tg = -b - sqrt(d2);
    if (tg > 0.0) { t1 = min(t1, tg); ground = true; }
  }
  if (t1 <= t0) discard;
  float ds = (t1 - t0) / float(STEPS);
  float k = uDensity * 16.0;       // overall optical thickness
  float odV = 0.0;
  vec3 acc = vec3(0.0);
  for (int i = 0; i < STEPS; i++) {
    vec3 p = ro + rd * (t0 + (float(i) + 0.5) * ds);
    float r = length(p);
    float dens = exp(-(r - 1.0) / uH);
    odV += dens * ds;
    vec3 up = p / r;
    float tv = exp(-odV * k * 0.35);
    for (int l = 0; l < 2; l++) {
      if (l >= uNumLights) break;
      float cz = dot(up, uLightDir[l]);
      // Planet shadow: distance of the sun-ward ray from the planet centre.
      float perp = r * sqrt(max(1.0 - cz * cz, 0.0));
      float lit = cz > 0.0 ? 1.0 : smoothstep(1.0 - uH * 0.5, 1.0 + uH * 2.5, perp);
      // Slant optical depth toward the star (Chapman-like).
      float ch = cz > 0.0 ? 1.0 / (cz + 0.12) : 8.3 + 22.0 * (-cz);
      float odS = dens * uH * ch;
      float ts = exp(-odS * k * 0.5);
      vec3 sc = mix(uSunset, uColor, clamp(pow(ts, 0.4) * 1.25, 0.0, 1.0));
      float mu = dot(rd, uLightDir[l]);
      float phase = 0.6 * (1.0 + mu * mu) + 0.55 * pow(max(mu, 0.0), 12.0) * (1.0 - ts);
      acc += sc * uLightCol[l] * (dens * ds * tv * ts * lit * phase);
    }
  }
  vec3 col = acc * k * 1.15 + uColor * uAmbient * (1.0 - exp(-odV * k)) * 0.25;
  // Haze over the surface (or over space at the limb).
  float alpha = (1.0 - exp(-odV * k * (ground ? 0.33 : 0.6))) * (ground ? 0.85 : 1.0);
  gl_FragColor = vec4(col * uFade, clamp(alpha, 0.0, 1.0) * uFade * (ground ? 1.0 : 0.0));
  ${FRAG_OUT}
}`;

let base: THREE.ShaderMaterial | null = null;
const shell = new THREE.SphereGeometry(1, 96, 48);
shell.rotateX(Math.PI / 2);

export function createAtmosphere(): { mesh: THREE.Mesh; mat: THREE.ShaderMaterial } {
  if (!base) {
    base = new THREE.ShaderMaterial({
      vertexShader: VERT, fragmentShader: FRAG, uniforms: {},
      transparent: true, depthWrite: false, depthTest: true,
      blending: THREE.CustomBlending, blendEquation: THREE.AddEquation,
      blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
      blendSrcAlpha: THREE.OneFactor, blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
    });
  }
  const mat = base.clone();
  mat.uniforms = {
    uCam: { value: new THREE.Vector3(0, 0, 5) }, uTop: { value: 1.1 }, uH: { value: 0.01 }, uDensity: { value: 1 },
    uColor: { value: new THREE.Vector3(0.3, 0.5, 1) }, uSunset: { value: new THREE.Vector3(1, 0.5, 0.2) },
    uNumLights: { value: 0 }, uLightDir: { value: [new THREE.Vector3(1, 0, 0), new THREE.Vector3(1, 0, 0)] },
    uLightCol: { value: [new THREE.Vector3(), new THREE.Vector3()] }, uAmbient: { value: 0 }, uFade: { value: 1 },
  };
  const mesh = new THREE.Mesh(shell, mat);
  mesh.renderOrder = 1;
  return { mesh, mat };
}
