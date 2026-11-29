/** Star surfaces, their glow billboards, and the (illustrative) black-hole look. */
import * as THREE from 'three';
import { FRAG_COMMON, FRAG_OUT, NOISE, VERT_COMMON } from './glsl';

const STAR_VERT = /* glsl */ `
${VERT_COMMON}
varying vec3 vObj;
varying vec3 vWorldN;
varying vec3 vWorldPos;
void main() {
  vObj = normalize(position);
  vWorldN = mat3(modelMatrix) * position;
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorldPos = wp.xyz;
  gl_Position = projectionMatrix * viewMatrix * wp;
  #include <logdepthbuf_vertex>
}`;

const STAR_FRAG = /* glsl */ `
${FRAG_COMMON}
${NOISE}
varying vec3 vObj;
varying vec3 vWorldN;
varying vec3 vWorldPos;
uniform vec3 uColor;
uniform float uAnim;
uniform float uSeed;
uniform float uDetail;
uniform float uBright;
uniform float uFade;
void main() {
  #include <logdepthbuf_fragment>
  vec3 p = normalize(vObj);
  vec3 N = normalize(vWorldN);
  vec3 V = normalize(cameraPosition - vWorldPos);
  float mu = clamp(dot(N, V), 0.0, 1.0);
  float t = uAnim;
  float I = 1.0;
  if (uDetail > 0.08) {
    // Convection: granules that boil (time enters as a fourth-dimension-like drift), on top of
    // slower supergranulation, plus bright faculae toward the limb.
    vec3 sp = p + uSeed;
    float sg = fbm(sp * 6.0 + vec3(0.0, 0.0, t * 0.02), 4);
    float gr = 0.0;
    if (uDetail > 0.3) {
      float g1 = vnoise(sp * 70.0 + vec3(t * 0.25, 0.0, t * 0.17));
      float g2 = vnoise(sp * 150.0 - vec3(0.0, t * 0.4, t * 0.21));
      gr = (1.0 - abs(2.0 * g1 - 1.0)) * 0.6 + (1.0 - abs(2.0 * g2 - 1.0)) * 0.4;
    }
    I *= 0.78 + 0.42 * sg + 0.4 * (gr - 0.5) * smoothstep(0.3, 0.6, uDetail);
    // Sunspots in two activity belts, with umbra and penumbra.
    float lat = asin(clamp(p.z, -1.0, 1.0));
    float belt = smoothstep(0.08, 0.2, abs(lat)) * (1.0 - smoothstep(0.42, 0.6, abs(lat)));
    float sn = fbm(sp * 11.0 + 31.0 + vec3(0.0, 0.0, t * 0.004), 5) + 0.06 * fbm(sp * 60.0, 3);
    float pen = smoothstep(0.705, 0.725, sn) * belt;
    float umb = smoothstep(0.735, 0.75, sn) * belt;
    I *= 1.0 - 0.3 * pen - 0.5 * umb;
    float fac = smoothstep(0.6, 0.7, sn) * (1.0 - pen) * belt * (1.0 - mu);
    I += 0.35 * fac;
  }
  // Limb darkening (and reddening): the limb shows cooler, higher layers.
  float ld = 0.3 + 0.7 * pow(mu, 0.6);
  // Hot granule centres are whiter, the cooler lanes between them more saturated.
  vec3 cool = uColor * uColor * vec3(1.0, 0.55, 0.3);
  vec3 hot = mix(uColor, vec3(1.0, 0.97, 0.9), 0.3);
  vec3 col = mix(cool, hot, clamp(I * 1.5 - 0.72, 0.0, 1.0)) * (0.3 + 0.75 * I);
  col *= mix(vec3(1.0, 0.6, 0.34), vec3(1.0), pow(mu, 0.75)) * ld * uBright;
  gl_FragColor = vec4(col, uFade);
  ${FRAG_OUT}
}`;

let starBase: THREE.ShaderMaterial | null = null;
export function createStarMaterial(): THREE.ShaderMaterial {
  if (!starBase) starBase = new THREE.ShaderMaterial({ vertexShader: STAR_VERT, fragmentShader: STAR_FRAG, uniforms: {} });
  const m = starBase.clone();
  m.uniforms = {
    uColor: { value: new THREE.Vector3(1, 0.9, 0.7) }, uAnim: { value: 0 }, uSeed: { value: 0 }, uDetail: { value: 1 },
    uBright: { value: 2.6 }, uFade: { value: 1 },
  };
  return m;
}

/* ---------------------------------------- glow billboard ---------------------------------- */

const BILL_VERT = /* glsl */ `
${VERT_COMMON}
varying vec2 vUv;
uniform float uSize; // half-size in scene units
void main() {
  vUv = position.xy;
  vec4 mv = modelViewMatrix * vec4(0.0, 0.0, 0.0, 1.0);
  mv.xy += position.xy * uSize;
  gl_Position = projectionMatrix * mv;
  #include <logdepthbuf_vertex>
}`;

const GLOW_FRAG = /* glsl */ `
${FRAG_COMMON}
varying vec2 vUv;
uniform vec3 uColor;
uniform float uIntensity;
uniform float uDisc;  // disc radius as a fraction of the billboard half-size
uniform float uAnim;
uniform float uRays;
void main() {
  #include <logdepthbuf_fragment>
  float r = length(vUv);
  if (r > 1.0) discard;
  float edge = 1.0 - smoothstep(0.72, 1.0, r);
  // Halo measured from the limb outward: a tight inner corona and a wide faint skirt.
  float x = max(r - uDisc, 0.0) / max(1.0 - uDisc, 1e-3);
  float core = exp(-x * 26.0) * 1.1;
  float mid = exp(-x * 7.0) * 0.32;
  float wide = 0.06 / (1.0 + 30.0 * x * x);
  // Soft, slowly breathing streamers.
  float a = atan(vUv.y, vUv.x);
  float rays = 0.5 + 0.5 * sin(a * 6.0 + sin(a * 3.0 + uAnim * 0.05) * 1.5) ;
  rays = mix(1.0, 0.7 + 0.6 * rays * rays, uRays * smoothstep(0.0, 0.25, x) * (1.0 - smoothstep(0.3, 0.9, x)));
  float v = (core + mid * rays + wide) * edge;
  // Inside the disc (when the star itself is too small to draw) the glow saturates to white.
  float inside = smoothstep(uDisc, 0.0, r) * step(uDisc, 0.06);
  vec3 col = mix(uColor, vec3(1.0), clamp(core * 0.8 + inside, 0.0, 1.0)) * v * uIntensity;
  gl_FragColor = vec4(col, 1.0);
  ${FRAG_OUT}
}`;

const quad = new THREE.PlaneGeometry(2, 2);

export function createGlow(): { mesh: THREE.Mesh; mat: THREE.ShaderMaterial } {
  const mat = new THREE.ShaderMaterial({
    vertexShader: BILL_VERT, fragmentShader: GLOW_FRAG,
    uniforms: { uSize: { value: 1 }, uColor: { value: new THREE.Vector3(1, 0.9, 0.7) }, uIntensity: { value: 1 }, uDisc: { value: 0.1 }, uAnim: { value: 0 }, uRays: { value: 1 } },
    blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, depthTest: true,
  });
  const mesh = new THREE.Mesh(quad, mat);
  mesh.frustumCulled = false;
  mesh.renderOrder = 3;
  return { mesh, mat };
}

/* ------------------------------------------ black hole ------------------------------------ */

// Purely illustrative: a dark disc with a thin photon ring and a stylised, Doppler-brightened
// accretion glow. No ray tracing or gravitational lensing of the background is attempted.
const BH_FRAG = /* glsl */ `
${FRAG_COMMON}
${NOISE}
varying vec2 vUv;
uniform float uDisc;
uniform float uAnim;
uniform float uIntensity;
void main() {
  #include <logdepthbuf_fragment>
  float r = length(vUv);
  if (r > 1.0) discard;
  float x = r / uDisc;                       // radius in units of the event-horizon disc
  float edge = 1.0 - smoothstep(0.8, 1.0, r);
  float ring = exp(-sq((x - 1.07) / 0.03)) * 1.0 + exp(-sq((x - 1.16) / 0.1)) * 0.22;
  // Tilted accretion disc with brightness asymmetry between the approaching and receding sides.
  vec2 q = vec2(vUv.x, vUv.y * 3.4) / uDisc;
  float rd = length(q);
  float a = atan(q.y, q.x);
  float swirl = fbm(vec3(rd * 2.2 - uAnim * 0.25, a * 2.0 + rd * 1.3 - uAnim * 0.12, 1.0), 4);
  float disc = smoothstep(1.35, 1.9, rd) * exp(-(rd - 1.6) * 0.42) * (0.5 + 0.9 * swirl);
  float doppler = 0.55 + 0.75 * smoothstep(-1.0, 1.0, -vUv.x / max(r, 1e-4));
  // Light bent over the top of the shadow.
  float arc = exp(-sq((x - 1.22) / 0.12)) * (0.45 + 0.4 * swirl) * smoothstep(-0.2, 0.9, abs(vUv.y) / max(r, 1e-4));
  vec3 hot = mix(vec3(1.0, 0.45, 0.12), vec3(1.0, 0.92, 0.75), clamp(1.8 - rd * 0.35, 0.0, 1.0));
  vec3 col = hot * (disc * doppler * 0.8 + arc * doppler * 0.6) + vec3(1.0, 0.86, 0.66) * ring;
  float halo = 0.05 / (1.0 + 6.0 * (x - 1.0) * (x - 1.0));
  col += vec3(1.0, 0.6, 0.3) * halo * step(1.0, x);
  col *= step(1.0, x) + smoothstep(0.985, 1.0, x) * 0.0;
  gl_FragColor = vec4(col * edge * uIntensity, 1.0);
  ${FRAG_OUT}
}`;

export function createBlackHoleGlow(): { mesh: THREE.Mesh; mat: THREE.ShaderMaterial } {
  const mat = new THREE.ShaderMaterial({
    vertexShader: BILL_VERT, fragmentShader: BH_FRAG,
    uniforms: { uSize: { value: 1 }, uDisc: { value: 0.16 }, uAnim: { value: 0 }, uIntensity: { value: 1 } },
    blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, depthTest: true,
  });
  const mesh = new THREE.Mesh(quad, mat);
  mesh.frustumCulled = false;
  mesh.renderOrder = 3;
  return { mesh, mat };
}

/** Flat black sphere for the event horizon (occludes whatever is behind it). */
export function createHorizonMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    vertexShader: /* glsl */ `
      ${VERT_COMMON}
      void main() { gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        #include <logdepthbuf_vertex>
      }`,
    fragmentShader: /* glsl */ `
      ${FRAG_COMMON}
      void main() {
        #include <logdepthbuf_fragment>
        gl_FragColor = vec4(0.0, 0.0, 0.0, 1.0);
      }`,
  });
}
