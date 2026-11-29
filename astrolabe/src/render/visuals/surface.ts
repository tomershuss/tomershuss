/**
 * Procedural surface shader for planets, moons, small bodies and fragments.
 *
 * One GLSL program per surface class (selected with a #define), parameterised per body through
 * uniforms: palette, seed and a few class-specific numbers. Patterns are evaluated from 3D noise
 * on the unit sphere, so there are no texture seams or poles pinching.
 */
import * as THREE from 'three';
import { CRATERS, FRAG_COMMON, FRAG_OUT, LIGHTING, NOISE, RINGS, VERT_COMMON } from './glsl';

export type SurfaceClass = 'ROCKY' | 'ICE' | 'GAS' | 'EARTH' | 'LAVA' | 'METAL';

const VERT = /* glsl */ `
${VERT_COMMON}
varying vec3 vObj;
varying vec3 vWorldN;
varying vec3 vWorldPos;
uniform vec4 uTide; // xyz: unit direction to the primary (scene axes), w: elongation
void main() {
  vObj = normalize(position);
  vec3 w = mat3(modelMatrix) * position;
  vWorldN = w;
  // Equilibrium-tide stretch toward the primary (volume preserving); zero for almost every body.
  float al = dot(w, uTide.xyz);
  w = (w - al * uTide.xyz) * inversesqrt(1.0 + uTide.w) + uTide.xyz * al * (1.0 + uTide.w);
  vec4 wp = vec4(modelMatrix[3].xyz + w, 1.0);
  vWorldPos = wp.xyz;
  gl_Position = projectionMatrix * viewMatrix * wp;
  #include <logdepthbuf_vertex>
}
`;

const FRAG = /* glsl */ `
${FRAG_COMMON}
${NOISE}
${CRATERS}
${RINGS}
${LIGHTING}
varying vec3 vObj;
varying vec3 vWorldN;
varying vec3 vWorldPos;
uniform vec3 uPal[4];
uniform vec4 uP1;       // class-specific parameters
uniform vec4 uP2;
uniform vec4 uSpot;     // gas: lat, lon, size, strength
uniform float uSeed;
uniform float uAnim;    // slow animation clock (wall seconds)
uniform float uDetail;  // 0..1 level of detail from apparent size
uniform float uFade;
uniform mat3 uObjToWorld;
#ifdef EARTH
uniform sampler2D uLand;
#endif

vec3 pal3(float t) {
  t = clamp(t, 0.0, 1.0);
  return t < 0.5 ? mix(uPal[0], uPal[1], t * 2.0) : mix(uPal[1], uPal[2], (t - 0.5) * 2.0);
}

struct Surf { vec3 albedo; vec3 normal; vec3 emissive; float spec; float gloss; float wrap; float night; };

#ifdef ROCKY
// uP1: crater density, maria amount, polar cap latitude (0 = none), roughness
// uP2: accent amount, large-scale contrast, bump strength, banding
void surface(vec3 p, vec3 n, out Surf s) {
  vec3 sp = p + uSeed;
  float big = fbm(sp * 1.6, 5);
  float mid = fbm(sp * 6.0 + 3.1, 5);
  float fine = fbm(sp * 28.0, 4);
  float h = 0.55 * big + 0.3 * mid + 0.15 * fine;
  float t = clamp(0.5 + (h - 0.5) * (1.4 + uP2.y), 0.0, 1.0);
  vec3 col = pal3(t);
  // Dark basaltic plains (maria).
  float maria = smoothstep(0.52, 0.42, fbm(sp * 1.15 + 9.0, 4) + 0.08 * mid) * uP1.y;
  col = mix(col, uPal[0] * 0.85, maria);
  // Accent material (iron oxide dust, sulphur, tholins...).
  float acc = smoothstep(0.5, 0.75, fbm(sp * 2.4 + 21.0, 4)) * uP2.x;
  col = mix(col, uPal[3], acc);
  vec3 grad = vec3(0.0);
  float fresh = 0.0;
  float ch = 0.0;
  if (uDetail > 0.12 && uP1.x > 0.0) {
    ch += craterLayer(p, 5.0, 0.55 * uP1.x, uSeed, grad, fresh);
    ch += craterLayer(p, 13.0, 0.7 * uP1.x, uSeed + 7.0, grad, fresh);
    if (uDetail > 0.45) ch += craterLayer(p, 34.0, 0.8 * uP1.x, uSeed + 13.0, grad, fresh);
    if (uDetail > 0.8) ch += craterLayer(p, 90.0, 0.8 * uP1.x, uSeed + 19.0, grad, fresh);
    col *= clamp(1.0 + 1.6 * ch, 0.62, 1.35);
    col = mix(col, uPal[2] * 1.1, clamp(fresh * (1.0 - maria * 0.3), 0.0, 0.5));
  }
  // Bump from the terrain and craters.
  if (uDetail > 0.25) {
    float e = 0.004;
    float h0 = fbm(sp * 6.0 + 3.1, 4);
    vec3 g = vec3(fbm((sp + vec3(e, 0, 0)) * 6.0 + 3.1, 4) - h0, fbm((sp + vec3(0, e, 0)) * 6.0 + 3.1, 4) - h0, fbm((sp + vec3(0, 0, e)) * 6.0 + 3.1, 4) - h0) / e;
    grad = grad * 0.02 + g * 0.012;
    grad -= dot(grad, p) * p;
    n = normalize(n - uObjToWorld * grad * uP2.z);
  }
  // Polar caps.
  if (uP1.z > 0.0) {
    float lat = abs(asin(clamp(p.z, -1.0, 1.0)));
    float cap = smoothstep(uP1.z - 0.05, uP1.z + 0.04, lat + 0.09 * (mid - 0.5) + 0.03 * fine);
    col = mix(col, vec3(0.93, 0.94, 0.96), cap);
  }
  s.albedo = col; s.normal = n; s.emissive = vec3(0.0); s.spec = 0.0; s.gloss = 8.0; s.wrap = 0.0; s.night = 0.0;
}
#endif

#ifdef ICE
// uP1: crack amount, crater density, crack tint strength, gloss
void surface(vec3 p, vec3 n, out Surf s) {
  vec3 sp = p + uSeed;
  float big = fbm(sp * 2.0, 5);
  float fine = fbm(sp * 18.0, 4);
  vec3 col = pal3(clamp(0.25 + 0.9 * big + 0.25 * (fine - 0.5), 0.0, 1.0));
  // Lineae: long, thin fractures traced by ridged noise in a warped domain.
  vec3 wq = sp * 3.2 + 1.5 * vec3(fbm(sp * 1.3 + 4.0, 3), fbm(sp * 1.3 + 8.0, 3), fbm(sp * 1.3 + 12.0, 3));
  float cr = pow(ridged(wq, 4), 5.0) + 0.6 * pow(ridged(wq * 2.7 + 3.0, 3), 6.0);
  float cracks = smoothstep(0.18, 0.55, cr) * uP1.x;
  col = mix(col, uPal[3], cracks * uP1.z);
  vec3 grad = vec3(0.0); float fresh = 0.0;
  if (uDetail > 0.2 && uP1.y > 0.0) {
    float ch = craterLayer(p, 9.0, 0.5 * uP1.y, uSeed, grad, fresh) + craterLayer(p, 26.0, 0.6 * uP1.y, uSeed + 5.0, grad, fresh);
    col *= clamp(1.0 + 1.3 * ch, 0.7, 1.3);
    col = mix(col, uPal[2], clamp(fresh, 0.0, 0.4));
    grad -= dot(grad, p) * p;
    n = normalize(n - uObjToWorld * grad * 0.02);
  }
  s.albedo = col; s.normal = n; s.emissive = vec3(0.0); s.spec = 0.12 * uP1.w; s.gloss = 24.0; s.wrap = 0.0; s.night = 0.0;
}
#endif

#ifdef GAS
// uP1: band count, band contrast, turbulence, flow speed
// uP2: haze (0 sharp .. 1 featureless), polar darkening, storm amount, band wobble
vec3 bandColor(float v) {
  v = clamp(v, 0.0, 1.0) * 3.0;
  if (v < 1.0) return mix(uPal[0], uPal[1], v);
  if (v < 2.0) return mix(uPal[1], uPal[2], v - 1.0);
  return mix(uPal[2], uPal[3], v - 2.0);
}
vec3 gasSample(vec3 p, float phase) {
  float lat = asin(clamp(p.z, -1.0, 1.0));
  // Zonal jets: alternating east/west flow, strongest at the equator.
  float jet = sin(lat * uP1.x * 1.0 + 0.6) + 0.5 * cos(lat * 2.0);
  float ang = jet * phase * uP1.w;
  float ca = cos(ang), sa = sin(ang);
  vec3 q = vec3(ca * p.x - sa * p.y, sa * p.x + ca * p.y, p.z) + uSeed;
  // Stretch along longitude so eddies form streaks.
  vec3 st = vec3(q.x * 2.2, q.y * 2.2, q.z * 9.0);
  float warp = fbm(st * 1.3, 4) - 0.5;
  float eddy = fbm(st * 4.0 + warp * 2.0, 5) - 0.5;
  float y = lat * uP1.x / 3.14159 + uP2.w * (0.55 * warp + 0.3 * eddy) * uP1.z;
  float v = 0.5 + 0.5 * sin(y * 6.28318) * 0.6 + 0.4 * (vnoise(vec3(y * 2.3 + uSeed, 3.3, 7.7)) - 0.5) + 0.35 * (vnoise(vec3(y * 0.9 + uSeed * 1.7, 9.1, 2.2)) - 0.5);
  v += (eddy * 0.5 + (fbm(st * 14.0, 3) - 0.5) * 0.18) * uP1.z;
  v = 0.5 + (v - 0.5) * uP1.y;
  vec3 col = bandColor(v);
  // Small bright storms.
  if (uP2.z > 0.0) {
    float storm = smoothstep(0.78, 0.9, vnoise(vec3(q.x * 9.0, q.y * 9.0, q.z * 26.0)));
    col = mix(col, uPal[3] * 1.08, storm * uP2.z * 0.5);
  }
  return col;
}
void surface(vec3 p, vec3 n, out Surf s) {
  // Two phase-shifted samples of the sheared flow, cross-faded, so the pattern never winds up.
  float t = uAnim * 0.02;
  float f1 = fract(t), f2 = fract(t + 0.5);
  float w1 = 1.0 - abs(2.0 * f1 - 1.0);
  vec3 col = gasSample(p, f1 - 0.5) * w1 + gasSample(p, f2 - 0.5) * (1.0 - w1);
  float lat = asin(clamp(p.z, -1.0, 1.0));
  // Long-lived anticyclone (Great Red Spot style).
  if (uSpot.w > 0.0) {
    float lon = atan(p.y, p.x) + uAnim * 0.002;
    float dl = atan(sin(lon - uSpot.y), cos(lon - uSpot.y));
    vec2 d = vec2(dl * cos(uSpot.x) / (uSpot.z * 1.9), (lat - uSpot.x) / uSpot.z);
    float r2 = dot(d, d);
    float swirl = fbm(vec3(d * 3.0 + vec2(cos(r2 * 5.0), sin(r2 * 5.0)) * 0.5, uSeed), 3);
    float m = smoothstep(1.0, 0.55, r2);
    col = mix(col, mix(uPal[0] * vec3(1.25, 0.72, 0.55), uPal[3], swirl * 0.35) , m * uSpot.w);
    col *= 1.0 - 0.18 * smoothstep(0.6, 1.0, r2) * smoothstep(1.5, 1.0, r2) * uSpot.w;
  }
  col = mix(col, uPal[1] * 0.6 + uPal[2] * 0.4, uP2.x);
  col *= 1.0 - uP2.y * smoothstep(0.9, 1.5, abs(lat));
  s.albedo = col; s.normal = n; s.emissive = vec3(0.0); s.spec = 0.0; s.gloss = 8.0; s.wrap = 0.12; s.night = 0.0;
}
#endif

#ifdef EARTH
// uP1: cloud cover, cloud drift speed, city light strength, unused
void surface(vec3 p, vec3 n, out Surf s) {
  float lon = atan(p.y, p.x), lat = asin(clamp(p.z, -1.0, 1.0));
  vec2 uv = vec2(lon / 6.2831853 + 0.5, lat / 3.14159265 + 0.5);
  // Derivatives of a wrapped coordinate break at the seam: supply them from the smooth position.
  vec2 dx = vec2(length(dFdx(p.xy)) / max(length(p.xy), 0.05) / 6.2831853, length(dFdx(p)) / 3.14159265);
  vec2 dy = vec2(length(dFdy(p.xy)) / max(length(p.xy), 0.05) / 6.2831853, length(dFdy(p)) / 3.14159265);
  vec4 tex = textureGrad(uLand, uv, dx, dy);
  float landMask = smoothstep(0.42, 0.58, tex.r);
  float interior = tex.g;                     // blurred mask: 0 open ocean .. 1 deep inland
  float alat = abs(lat);
  float n1 = fbm(p * 5.0 + 2.0, 5), n2 = fbm(p * 21.0, 4), n3 = fbm(p * 60.0, 3);
  // --- land biomes ---
  float arid = smoothstep(0.2, 0.36, alat) * (1.0 - smoothstep(0.5, 0.66, alat)) * smoothstep(0.62, 0.92, interior + 0.3 * (n1 - 0.5));
  arid = max(arid, smoothstep(0.86, 1.0, interior) * smoothstep(0.6, 0.8, alat) * (1.0 - smoothstep(0.8, 0.95, alat)) * 0.55);
  float cold = smoothstep(0.85, 1.12, alat + 0.12 * (n1 - 0.5));
  vec3 jungle = vec3(0.03, 0.11, 0.028), grass = vec3(0.085, 0.16, 0.045), forest = vec3(0.035, 0.09, 0.035);
  vec3 desert = mix(vec3(0.50, 0.38, 0.22), vec3(0.40, 0.25, 0.14), n2), tundra = vec3(0.2, 0.2, 0.14), rock = vec3(0.22, 0.19, 0.16);
  vec3 veg = mix(jungle, mix(grass, forest, smoothstep(0.55, 0.95, alat)), smoothstep(0.12, 0.5, alat));
  veg = mix(veg, grass * 1.15, 0.4 * n2);
  vec3 land = mix(veg, desert, clamp(arid * 1.25, 0.0, 1.0));
  land = mix(land, tundra, cold);
  float mount = smoothstep(0.58, 0.8, ridged(p * 7.0 + 4.0, 5)) * smoothstep(0.35, 0.8, interior);
  land = mix(land, rock, mount * 0.6);
  land *= 0.8 + 0.4 * n3;
  // Permanent ice: Antarctica, Greenland, high Arctic land; snow on high mountains.
  float greenland = smoothstep(1.05, 1.16, lat) * smoothstep(-1.25, -1.05, lon) * (1.0 - smoothstep(-0.42, -0.28, lon));
  float ice = max(smoothstep(1.06, 1.14, -lat + 0.05 * n1), smoothstep(1.28, 1.36, lat + 0.06 * n1));
  ice = max(ice, greenland);
  ice = max(ice, mount * smoothstep(0.5, 0.95, alat + 0.25 * n2) * 0.8);
  land = mix(land, vec3(0.86, 0.89, 0.93), clamp(ice, 0.0, 1.0));
  // --- ocean ---
  vec3 deep = vec3(0.006, 0.028, 0.085), shelf = vec3(0.015, 0.11, 0.17);
  vec3 sea = mix(deep, shelf, smoothstep(0.16, 0.46, interior)) * (0.9 + 0.2 * n1);
  float seaIce = smoothstep(1.3, 1.38, lat + 0.07 * n2) + smoothstep(1.16, 1.24, -lat + 0.06 * n2);
  sea = mix(sea, vec3(0.8, 0.85, 0.9), clamp(seaIce, 0.0, 1.0));
  vec3 col = mix(sea, land, landMask);
  float water = (1.0 - landMask) * (1.0 - clamp(seaIce, 0.0, 1.0));
  // --- clouds: warped fbm, drifting, with large frontal structures ---
  float tc = uAnim * uP1.y;
  vec3 cq = vec3(cos(tc) * p.x - sin(tc) * p.y, sin(tc) * p.x + cos(tc) * p.y, p.z);
  vec3 cw = cq * 2.6 + 0.9 * vec3(fbm(cq * 2.2 + 3.0, 4), fbm(cq * 2.2 + 13.0, 4), fbm(cq * 2.2 + 23.0, 4));
  float cl = fbm(cw + vec3(0.0, 0.0, tc * 3.0), 6);
  float detail = fbm(cq * 11.0 + cl * 2.0, 5);
  float bandITCZ = exp(-sq(lat / 0.14)) * 0.07 + 0.08 * smoothstep(0.6, 1.0, alat) - 0.05 * exp(-sq((alat - 0.42) / 0.14));
  float cv = cl + bandITCZ + 0.22 * (detail - 0.5);
  float cloud = smoothstep(0.66 - uP1.x * 0.2, 0.86 - uP1.x * 0.16, cv);
  cloud *= 0.6 + 0.4 * smoothstep(0.35, 0.7, detail);
  cloud *= 0.95;
  s.albedo = mix(col, vec3(0.92, 0.93, 0.95), cloud);
  s.normal = n;
  // City lights: clustered on temperate, non-desert land near coasts and rivers.
  float pop = landMask * (1.0 - ice) * (1.0 - 0.85 * arid) * smoothstep(1.15, 0.75, alat) * smoothstep(0.98, 0.5, interior);
  float metro = smoothstep(0.5, 0.68, fbm(p * 9.0 + 9.0, 4));
  float towns = smoothstep(0.58, 0.8, fbm(p * 70.0 + 5.0, 4)) * (0.35 + 0.65 * smoothstep(0.6, 0.8, vnoise(p * 260.0)));
  float sparkle = smoothstep(0.86, 0.97, vnoise(p * 520.0 + 3.0));
  float cities = (metro * towns * 1.5 + sparkle * (0.25 + 0.75 * metro) * 0.9) * (0.6 + 0.8 * n3);
  s.night = pop * cities * uP1.z * (1.0 - cloud * 0.8);
  s.emissive = vec3(0.0);
  s.spec = water * (1.0 - cloud) * 0.9;
  s.gloss = 90.0;
  s.wrap = 0.1;
}
#endif

#ifdef LAVA
// uP1: glow strength, crust coverage
void surface(vec3 p, vec3 n, out Surf s) {
  vec3 sp = p + uSeed;
  float crust = fbm(sp * 3.0, 5);
  float cracks = pow(ridged(sp * 4.0 + 2.0 * fbm(sp * 2.0, 3), 5), 3.0);
  float heat = clamp(smoothstep(0.25, 0.75, cracks) + smoothstep(uP1.y, uP1.y - 0.25, crust) * 0.8, 0.0, 1.0);
  heat *= 0.75 + 0.25 * sin(uAnim * 1.3 + crust * 20.0);
  vec3 rock = mix(vec3(0.035, 0.03, 0.03), vec3(0.14, 0.11, 0.1), crust);
  vec3 glow = mix(vec3(1.0, 0.16, 0.02), vec3(1.0, 0.82, 0.35), heat * heat);
  s.albedo = rock * (1.0 - heat * 0.8); s.normal = n; s.emissive = glow * heat * uP1.x; s.spec = 0.0; s.gloss = 8.0; s.wrap = 0.0; s.night = 0.0;
}
#endif

#ifdef METAL
void surface(vec3 p, vec3 n, out Surf s) {
  float panels = step(0.5, fract(p.z * 4.0 + 0.25)) * 0.5 + 0.5;
  float foil = fbm(p * 30.0 + uSeed, 3);
  vec3 col = mix(uPal[1], uPal[2], panels) * (0.8 + 0.4 * foil);
  col = mix(col, uPal[3], step(0.86, abs(p.z)));
  s.albedo = col; s.normal = normalize(n + uObjToWorld * (vec3(foil - 0.5) * 0.25)); s.emissive = vec3(0.0); s.spec = 0.9; s.gloss = 40.0; s.wrap = 0.0; s.night = 0.0;
}
#endif

void main() {
  #include <logdepthbuf_fragment>
  vec3 p = normalize(vObj);
  vec3 N = normalize(vWorldN);
  Surf s;
  surface(p, N, s);
  vec3 V = normalize(cameraPosition - vWorldPos);
  vec3 P = N * uTrueRadius;
  vec3 lit = vec3(0.0);
  vec3 spec = vec3(0.0);
  float dayness = 0.0;
  for (int k = 0; k < MAX_LIGHTS; k++) {
    if (k >= uNumLights) break;
    vec3 L = normalize(uLightPos[k]);
    float ndl = dot(s.normal, L);
    float geo = dot(N, L);
    // Finite angular size of the star softens the terminator.
    float soft = clamp(uLightRad[k] / length(uLightPos[k]), 0.004, 0.3) + s.wrap;
    float term = smoothstep(-soft, soft, geo);
    float diff = max(ndl + s.wrap, 0.0) / (1.0 + s.wrap) * term;
    float sh = 1.0;
    if (geo > -soft) sh = eclipse(P, k) * ringShadow(N, L);
    lit += uLightCol[k] * diff * sh;
    dayness += term * sh * max(max(uLightCol[k].r, uLightCol[k].g), uLightCol[k].b);
    if (s.spec > 0.0) {
      vec3 H = normalize(L + V);
      float sp = pow(max(dot(s.normal, H), 0.0), s.gloss) * (0.25 + 0.75 * pow(clamp(1.0 - dot(V, H), 0.0, 1.0), 5.0)) * (s.gloss + 8.0) / 25.0;
      spec += uLightCol[k] * sp * s.spec * term * sh;
    }
  }
  float head = uHeadlight * max(dot(N, V), 0.0);
  vec3 col = s.albedo * (lit + uAmbient + head) + spec + s.emissive;
  #ifdef EARTH
  col += vec3(1.0, 0.74, 0.38) * s.night * (1.0 - smoothstep(0.0, 0.18, dayness)) * 1.6;
  #endif
  gl_FragColor = vec4(col, uFade);
  ${FRAG_OUT}
}
`;

const materials = new Map<SurfaceClass, THREE.ShaderMaterial>();

export function lightingUniforms(): Record<string, THREE.IUniform> {
  return {
    uNumLights: { value: 0 },
    uLightPos: { value: [new THREE.Vector3(1, 0, 0), new THREE.Vector3(1, 0, 0), new THREE.Vector3(1, 0, 0), new THREE.Vector3(1, 0, 0)] },
    uLightCol: { value: [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()] },
    uLightRad: { value: [0, 0, 0, 0] },
    uNumOcc: { value: 0 },
    uOcc: { value: [new THREE.Vector4(), new THREE.Vector4(), new THREE.Vector4(), new THREE.Vector4()] },
    uTrueRadius: { value: 1 },
    uAmbient: { value: 0.04 },
    uHeadlight: { value: 0 },
    uRingNormal: { value: new THREE.Vector3(0, 0, 1) },
    uRing: { value: new THREE.Vector4(0, 0, 0, 0) },
  };
}

/** A new material instance for one body (programs are shared between bodies of the same class). */
export function createSurfaceMaterial(cls: SurfaceClass, landTexture: THREE.Texture | null): THREE.ShaderMaterial {
  let base = materials.get(cls);
  if (!base) {
    base = new THREE.ShaderMaterial({
      vertexShader: VERT,
      fragmentShader: FRAG,
      defines: { [cls]: 1 },
      uniforms: {},
    });
    materials.set(cls, base);
  }
  const m = base.clone();
  m.uniforms = {
    ...lightingUniforms(),
    uPal: { value: [new THREE.Vector3(0.1, 0.1, 0.1), new THREE.Vector3(0.4, 0.4, 0.4), new THREE.Vector3(0.8, 0.8, 0.8), new THREE.Vector3(0.6, 0.5, 0.4)] },
    uP1: { value: new THREE.Vector4() },
    uP2: { value: new THREE.Vector4() },
    uSpot: { value: new THREE.Vector4() },
    uSeed: { value: 0 },
    uAnim: { value: 0 },
    uDetail: { value: 1 },
    uFade: { value: 1 },
    uObjToWorld: { value: new THREE.Matrix3() },
    uTide: { value: new THREE.Vector4(1, 0, 0, 0) },
    uLand: { value: landTexture },
  };
  return m;
}
