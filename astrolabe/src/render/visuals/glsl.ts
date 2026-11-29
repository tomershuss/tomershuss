/** Shared GLSL snippets: hashing, value noise, fbm, craters, ring profiles and analytic shadows. */

export const NOISE = /* glsl */ `
float sq(float x) { return x * x; }
float hash11(float p) { p = fract(p * 0.1031); p *= p + 33.33; p *= p + p; return fract(p); }
float hash13(vec3 p3) { p3 = fract(p3 * 0.1031); p3 += dot(p3, p3.zyx + 31.32); return fract((p3.x + p3.y) * p3.z); }
vec3 hash33(vec3 p3) {
  p3 = fract(p3 * vec3(0.1031, 0.1030, 0.0973));
  p3 += dot(p3, p3.yxz + 33.33);
  return fract((p3.xxy + p3.yxx) * p3.zyx);
}
float vnoise(vec3 p) {
  vec3 i = floor(p), f = fract(p);
  vec3 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  float a = hash13(i), b = hash13(i + vec3(1, 0, 0)), c = hash13(i + vec3(0, 1, 0)), d = hash13(i + vec3(1, 1, 0));
  float e = hash13(i + vec3(0, 0, 1)), f1 = hash13(i + vec3(1, 0, 1)), g = hash13(i + vec3(0, 1, 1)), h = hash13(i + vec3(1, 1, 1));
  return mix(mix(mix(a, b, u.x), mix(c, d, u.x), u.y), mix(mix(e, f1, u.x), mix(g, h, u.x), u.y), u.z);
}
const mat3 FBM_ROT = mat3(0.00, 0.80, 0.60, -0.80, 0.36, -0.48, -0.60, -0.48, 0.64);
float fbm(vec3 p, int oct) {
  float s = 0.0, a = 0.5, n = 0.0;
  for (int i = 0; i < 8; i++) {
    if (i >= oct) break;
    s += a * vnoise(p); n += a;
    p = FBM_ROT * p * 2.03 + 11.7; a *= 0.5;
  }
  return s / n;
}
// Gradient (Perlin-style) noise: no lattice-aligned blockiness, used where large smooth structures show.
float gnoise(vec3 p) {
  vec3 i = floor(p), f = fract(p);
  vec3 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  float n000 = dot(hash33(i) * 2.0 - 1.0, f);
  float n100 = dot(hash33(i + vec3(1, 0, 0)) * 2.0 - 1.0, f - vec3(1, 0, 0));
  float n010 = dot(hash33(i + vec3(0, 1, 0)) * 2.0 - 1.0, f - vec3(0, 1, 0));
  float n110 = dot(hash33(i + vec3(1, 1, 0)) * 2.0 - 1.0, f - vec3(1, 1, 0));
  float n001 = dot(hash33(i + vec3(0, 0, 1)) * 2.0 - 1.0, f - vec3(0, 0, 1));
  float n101 = dot(hash33(i + vec3(1, 0, 1)) * 2.0 - 1.0, f - vec3(1, 0, 1));
  float n011 = dot(hash33(i + vec3(0, 1, 1)) * 2.0 - 1.0, f - vec3(0, 1, 1));
  float n111 = dot(hash33(i + vec3(1, 1, 1)) * 2.0 - 1.0, f - vec3(1, 1, 1));
  float v = mix(mix(mix(n000, n100, u.x), mix(n010, n110, u.x), u.y), mix(mix(n001, n101, u.x), mix(n011, n111, u.x), u.y), u.z);
  return clamp(0.5 + 0.62 * v, 0.0, 1.0);
}
float fbmg(vec3 p, int oct) {
  float s = 0.0, a = 0.5, n = 0.0;
  for (int i = 0; i < 8; i++) {
    if (i >= oct) break;
    s += a * gnoise(p); n += a;
    p = FBM_ROT * p * 2.03 + 11.7; a *= 0.5;
  }
  return s / n;
}
float ridged(vec3 p, int oct) {
  float s = 0.0, a = 0.5, n = 0.0;
  for (int i = 0; i < 8; i++) {
    if (i >= oct) break;
    float v = 1.0 - abs(2.0 * vnoise(p) - 1.0);
    s += a * v * v; n += a;
    p = FBM_ROT * p * 2.07 + 5.3; a *= 0.5;
  }
  return s / n;
}
`;

/**
 * Impact craters as a 3D cellular pattern evaluated on the sphere. Returns the height profile
 * (bowl below zero, raised rim) and accumulates its 3D gradient for bump shading.
 */
export const CRATERS = /* glsl */ `
float craterLayer(vec3 p, float scale, float density, float seed, inout vec3 grad, inout float fresh) {
  vec3 q = p * scale;
  vec3 cell = floor(q);
  float h = 0.0;
  for (int x = -1; x <= 1; x++) for (int y = -1; y <= 1; y++) for (int z = -1; z <= 1; z++) {
    vec3 c = cell + vec3(float(x), float(y), float(z));
    vec3 rnd = hash33(c + seed);
    float pick = hash13(c * 1.7 + seed + 4.1);
    if (pick > density) continue;
    vec3 centre = c + 0.2 + 0.6 * rnd;
    float rad = 0.16 + 0.3 * rnd.x * rnd.y;
    vec3 dv = q - centre;
    float d = length(dv) / rad;
    if (d > 1.6) continue;
    // Bowl inside, rim at d = 1, ejecta apron fading outside.
    float bowl = smoothstep(1.0, 0.0, d);
    float rim = exp(-sq((d - 1.0) / 0.16));
    float prof = -0.55 * bowl * bowl + 0.45 * rim;
    float dprof = (-1.1 * bowl * (-(6.0 * d * (1.0 - d)) * step(d, 1.0)) + 0.45 * rim * (-2.0 * (d - 1.0) / 0.0256)) / rad;
    h += prof * rad;
    grad += dprof * rad * normalize(dv + 1e-5) * scale;
    fresh += rim * step(0.82, pick / density) * rad * 2.0;
  }
  return h;
}
`;

/** Radial optical-depth profiles of ring systems. `rr` is the radius in body radii. */
export const RINGS = /* glsl */ `
float ringNoise(float x) { float i = floor(x), f = fract(x); f = f * f * (3.0 - 2.0 * f); return mix(hash11(i), hash11(i + 1.0), f); }
float band(float r, float a, float b, float soft) { return smoothstep(a - soft, a + soft, r) * (1.0 - smoothstep(b - soft, b + soft, r)); }
float gap(float r, float c, float w) { return 1.0 - exp(-sq((r - c) / w)); }
// style: 1 = Saturn, 2 = faint narrow rings (Uranus-like), 3 = generic icy ring
float ringDensity(float rr, int style, float inner, float outer) {
  if (rr < inner || rr > outer) return 0.0;
  float x = (rr - inner) / (outer - inner);
  if (style == 1) {
    // Radii in units of Saturn's mean radius: D 1.15-1.28, C 1.28-1.58, B 1.58-2.02,
    // Cassini division 2.02-2.10, A 2.10-2.35 with the Encke (2.294) and Keeler (2.345) gaps.
    float fine = 0.55 * ringNoise(rr * 310.0) + 0.3 * ringNoise(rr * 97.0) + 0.15 * ringNoise(rr * 1230.0);
    float coarse = ringNoise(rr * 23.0);
    float d = 0.0;
    d += band(rr, 1.15, 1.28, 0.01) * 0.035 * (0.5 + coarse);
    d += band(rr, 1.283, 1.578, 0.004) * (0.10 + 0.14 * smoothstep(1.28, 1.58, rr) + 0.12 * step(0.72, ringNoise(rr * 61.0))) * (0.75 + 0.5 * fine);
    d += band(rr, 1.582, 2.018, 0.003) * (0.72 + 0.28 * smoothstep(1.58, 1.75, rr)) * (0.72 + 0.4 * fine) * (0.86 + 0.2 * coarse);
    d += band(rr, 2.022, 2.098, 0.003) * 0.07 * (0.4 + 1.2 * fine) * gap(rr, 2.03, 0.004);
    d += band(rr, 2.102, 2.349, 0.003) * (0.52 + 0.1 * smoothstep(2.35, 2.1, rr)) * (0.82 + 0.3 * fine) * gap(rr, 2.294, 0.0032) * gap(rr, 2.3445, 0.0012);
    return clamp(d, 0.0, 1.0);
  }
  if (style == 2) {
    // A handful of narrow, dark rings.
    float d = 0.0;
    for (int k = 0; k < 9; k++) {
      float c = 0.06 + 0.105 * float(k) + 0.03 * hash11(float(k) * 7.3 + 1.0);
      float w = k == 8 ? 0.02 : 0.006;
      d += exp(-sq((x - c) / w)) * (k == 8 ? 1.0 : 0.55);
    }
    return clamp(d + 0.03 * ringNoise(rr * 40.0), 0.0, 1.0);
  }
  float fine = 0.6 * ringNoise(rr * 140.0) + 0.4 * ringNoise(rr * 37.0);
  float d = band(x, 0.02, 0.98, 0.02) * (0.35 + 0.6 * fine) * gap(x, 0.62, 0.03) * gap(x, 0.3, 0.012);
  return clamp(d, 0.0, 1.0);
}
`;

/**
 * Lighting uniforms and analytic shadows shared by surface shaders.
 * All vectors are in scene axes; positions are relative to the body centre in scene units and use
 * the TRUE radii, so eclipses stay geometrically right when bodies are drawn enlarged.
 */
export const LIGHTING = /* glsl */ `
#define MAX_LIGHTS 4
#define MAX_OCC 4
uniform int uNumLights;
uniform vec3 uLightPos[MAX_LIGHTS];
uniform vec3 uLightCol[MAX_LIGHTS];
uniform float uLightRad[MAX_LIGHTS];
uniform int uNumOcc;
uniform vec4 uOcc[MAX_OCC];
uniform float uTrueRadius;
uniform float uAmbient;
uniform float uHeadlight;
uniform vec3 uRingNormal;
uniform vec4 uRing; // inner, outer, style, opacity (style 0 = none)

// Fraction of a star's disc left visible at point P when sphere occluders are in the way.
float eclipse(vec3 P, int li) {
  vec3 sv = uLightPos[li] - P;
  float ds = length(sv);
  vec3 sdir = sv / ds;
  float aS = uLightRad[li] / ds;
  float vis = 1.0;
  for (int k = 0; k < MAX_OCC; k++) {
    if (k >= uNumOcc) break;
    vec3 ov = uOcc[k].xyz - P;
    float d0 = length(ov);
    float along = dot(ov, sdir);
    if (along <= 0.0 || d0 >= ds) continue;
    float aO = min(uOcc[k].w / d0, 1.5);
    float sep = acos(clamp(along / d0, -1.0, 1.0));
    float full = aO >= aS ? 1.0 : (aO * aO) / (aS * aS);
    float cover = full * (1.0 - smoothstep(abs(aO - aS), aO + aS, sep));
    vis *= 1.0 - cover;
  }
  return vis;
}

// Light transmitted through the ring system toward a surface point (unit-sphere coordinates).
float ringShadow(vec3 Pn, vec3 L) {
  if (uRing.z < 0.5) return 1.0;
  float dn = dot(L, uRingNormal);
  if (abs(dn) < 1e-4) return 1.0;
  float t = -dot(Pn, uRingNormal) / dn;
  if (t <= 0.0) return 1.0;
  float rr = length(Pn + L * t);
  float dens = ringDensity(rr, int(uRing.z + 0.5), uRing.x, uRing.y) * uRing.w;
  return exp(-2.6 * dens / max(abs(dn), 0.08));
}
`;

export const VERT_COMMON = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_vertex>
`;

export const FRAG_COMMON = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_fragment>
// A single NaN or infinite pixel would be smeared over the whole frame by the bloom blur.
vec3 sane(vec3 c) {
  return vec3(c.r >= 0.0 ? min(c.r, 64.0) : 0.0, c.g >= 0.0 ? min(c.g, 64.0) : 0.0, c.b >= 0.0 ? min(c.b, 64.0) : 0.0);
}
`;

export const FRAG_OUT = /* glsl */ `
gl_FragColor.rgb = sane(gl_FragColor.rgb);
#include <tonemapping_fragment>
#include <colorspace_fragment>
`;
