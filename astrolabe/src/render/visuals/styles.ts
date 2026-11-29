/** Maps a body's VisualSpec to a surface class and its shader parameters. */
import type { BodyInfo } from '../../sim/protocol';
import type { SurfaceClass } from './surface';

export interface SurfaceParams {
  cls: SurfaceClass;
  /** Four colours: dark, mid, light, accent (sRGB hex). */
  pal: [string, string, string, string];
  p1: [number, number, number, number];
  p2: [number, number, number, number];
  spot?: [number, number, number, number];
  seed: number;
}

type Preset = Omit<SurfaceParams, 'seed'>;

const P: Record<string, Preset> = {
  // ROCKY — p1: crater density, maria, polar-cap latitude (rad), roughness; p2: accent, contrast, bump, -
  mercury: { cls: 'ROCKY', pal: ['#3b3632', '#7a726a', '#b3aaa0', '#8f7f6c'], p1: [1.0, 0.25, 0, 1], p2: [0.25, 0.1, 1.0, 0] },
  moon: { cls: 'ROCKY', pal: ['#34343a', '#7d7b78', '#c2beb6', '#9a958c'], p1: [1.0, 0.9, 0, 1], p2: [0.1, 0.0, 1.0, 0] },
  mars: { cls: 'ROCKY', pal: ['#4a2416', '#a8552f', '#d99466', '#6e3a26'], p1: [0.35, 0.55, 1.36, 1], p2: [0.35, 0.3, 0.7, 0] },
  pluto: { cls: 'ROCKY', pal: ['#4a2f22', '#a98a70', '#efe4d2', '#f4ede2'], p1: [0.3, 0.6, 0, 1], p2: [0.55, 0.5, 0.5, 0] },
  callisto: { cls: 'ROCKY', pal: ['#241f1b', '#4f463c', '#8f8475', '#c9c0b0'], p1: [1.0, 0.1, 0, 1], p2: [0.1, 0.0, 0.8, 0] },
  ganymede: { cls: 'ROCKY', pal: ['#3b332b', '#7c7061', '#b9ad9c', '#d8d0c2'], p1: [0.6, 0.7, 0, 1], p2: [0.45, 0.2, 0.6, 0] },
  io: { cls: 'ROCKY', pal: ['#6b4a12', '#d3ab3a', '#f3e6a0', '#c4521c'], p1: [0.0, 0.35, 0, 1], p2: [0.6, 0.6, 0.3, 0] },
  comet: { cls: 'ROCKY', pal: ['#0d0c0b', '#2a2622', '#4c463f', '#3a332b'], p1: [0.5, 0.0, 0, 1], p2: [0.2, 0.6, 1.4, 0] },
  rocky: { cls: 'ROCKY', pal: ['#3a3632', '#7a7067', '#b0a79c', '#8a7462'], p1: [0.8, 0.4, 0, 1], p2: [0.25, 0.2, 0.9, 0] },
  // ICE — p1: crack amount, crater density, crack tint, gloss
  europa: { cls: 'ICE', pal: ['#b9a98c', '#ddd2bb', '#f4efe2', '#7a4a2e'], p1: [1.0, 0.08, 0.75, 1], p2: [0, 0, 0, 0] },
  ice: { cls: 'ICE', pal: ['#8c8f96', '#c9ccd2', '#f2f3f5', '#7d8590'], p1: [0.5, 0.6, 0.4, 0.6], p2: [0, 0, 0, 0] },
  // GAS — p1: bands, contrast, turbulence, flow speed; p2: haze, polar darkening, storms, wobble; spot: lat, lon, size, strength
  jupiter: { cls: 'GAS', pal: ['#8a5a3a', '#c9a27a', '#efe2c8', '#f7f1e4'], p1: [13, 1.25, 1.0, 1.0], p2: [0.0, 0.35, 0.5, 1.0], spot: [-0.384, 1.0, 0.12, 1.0] },
  saturn: { cls: 'GAS', pal: ['#a98f5e', '#d6c08c', '#eadcae', '#f5ecc8'], p1: [16, 0.7, 0.45, 0.8], p2: [0.25, 0.25, 0.15, 0.6] },
  uranus: { cls: 'GAS', pal: ['#7fcfd6', '#a4e2e6', '#c3eef0', '#e2f8f8'], p1: [6, 0.35, 0.2, 0.4], p2: [0.6, 0.1, 0.05, 0.4] },
  neptune: { cls: 'GAS', pal: ['#1b3a9e', '#2f55cc', '#4f77e2', '#c9d8ff'], p1: [7, 0.5, 0.45, 0.9], p2: [0.3, 0.3, 0.3, 0.8], spot: [-0.36, 2.4, 0.09, 0.7] },
  venus: { cls: 'GAS', pal: ['#c9a964', '#e6cf96', '#f3e6bf', '#fbf5df'], p1: [4, 0.55, 1.6, 1.2], p2: [0.25, 0.1, 0.0, 2.2] },
  titan: { cls: 'GAS', pal: ['#b6742a', '#d9983f', '#e8b05a', '#f0c070'], p1: [3, 0.3, 0.3, 0.3], p2: [0.75, 0.3, 0.0, 0.5] },
  gas: { cls: 'GAS', pal: ['#7a5a48', '#b99a7c', '#e3d2b6', '#f3ead8'], p1: [11, 1.0, 0.9, 1.0], p2: [0.05, 0.3, 0.4, 1.0] },
  // EARTH — p1: cloud cover, cloud drift, city lights
  earth: { cls: 'EARTH', pal: ['#000000', '#000000', '#000000', '#000000'], p1: [0.55, 0.004, 1.0, 0], p2: [0, 0, 0, 0] },
  // LAVA — p1: glow, crust coverage
  lava: { cls: 'LAVA', pal: ['#000000', '#000000', '#000000', '#000000'], p1: [1.7, 0.5, 0, 0], p2: [0, 0, 0, 0] },
  // METAL
  metal: { cls: 'METAL', pal: ['#2a2a2e', '#8c8f96', '#d9dce2', '#caa64a'], p1: [0, 0, 0, 0], p2: [0, 0, 0, 0] },
};

const GAS_PALETTES: [string, string, string, string][] = [
  ['#8a5a3a', '#c9a27a', '#efe2c8', '#f7f1e4'],
  ['#a98f5e', '#d6c08c', '#eadcae', '#f5ecc8'],
  ['#2a4fa0', '#4f78d9', '#86a6f0', '#e0e9ff'],
  ['#5fb9c4', '#96dbe0', '#c3eef0', '#effafa'],
  ['#5a2f3f', '#a0566a', '#d79aa0', '#f1d6d0'],
  ['#3d3a5c', '#6f6aa0', '#b0a8d8', '#e6e0f7'],
  ['#5c4a2a', '#9c8450', '#cdb98a', '#efe6c8'],
];

const ROCKY_PALETTES: [string, string, string, string][] = [
  ['#3a3632', '#7a7067', '#b0a79c', '#8a7462'],
  ['#3f2a20', '#8a5a40', '#c49a78', '#6a4636'],
  ['#2c2f35', '#646a74', '#a3a9b2', '#7c8794'],
  ['#3a3424', '#7d7350', '#b8ad84', '#93835a'],
  ['#2a2422', '#5c514c', '#978a82', '#b09a8c'],
];

function mix(a: string, b: string, t: number): string {
  const pa = parseInt(a.slice(1), 16), pb = parseInt(b.slice(1), 16);
  const ch = (s: number) => Math.round(((pa >> s) & 255) * (1 - t) + ((pb >> s) & 255) * t);
  return `#${((ch(16) << 16) | (ch(8) << 8) | ch(0)).toString(16).padStart(6, '0')}`;
}

/** Stable small hash of a string, for default seeds. */
export function hashString(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return (h >>> 0) / 4294967296;
}

function genericFor(b: BodyInfo): string {
  switch (b.kind) {
    case 'planet': return b.mass > 3e25 ? 'gas' : 'rocky';
    case 'comet': return 'comet';
    case 'spacecraft': return 'metal';
    case 'dwarf': case 'moon': case 'asteroid': return 'rocky';
    case 'fragment': return 'rocky';
    default: return 'rocky';
  }
}

export function surfaceParams(b: BodyInfo): SurfaceParams {
  const v = b.visual;
  let style = v?.style ?? genericFor(b);
  if (!P[style]) style = genericFor(b);
  const preset = P[style];
  const seedUnit = v?.seed !== undefined ? ((v.seed * 0.6180339887) % 1 + 1) % 1 : hashString(b.name);
  let pal = preset.pal;
  const named = !['rocky', 'gas', 'ice', 'metal', 'lava'].includes(style);
  if (!named && style === 'gas') pal = GAS_PALETTES[Math.floor(seedUnit * GAS_PALETTES.length) % GAS_PALETTES.length];
  if (!named && style === 'rocky' && !v?.palette) pal = ROCKY_PALETTES[Math.floor(seedUnit * ROCKY_PALETTES.length) % ROCKY_PALETTES.length];
  // Debris keeps the look of whatever it came from: derive its palette from the body colour.
  if (b.kind === 'fragment' && style === 'rocky' && !v?.palette && /^#[0-9a-fA-F]{6}$/.test(b.color)) {
    pal = [mix(b.color, '#000000', 0.74), mix(b.color, '#000000', 0.42), mix(b.color, '#ffffff', 0.05), mix(b.color, '#6b5d52', 0.5)];
  }
  const up = v?.palette?.filter((c) => /^#[0-9a-fA-F]{6}$/.test(c));
  if (up && up.length >= 2) {
    // Palette overrides are given dark -> light; derive the accent from the body colour.
    const dark = up[0], light = up[up.length - 1], midc = up.length >= 3 ? up[Math.floor(up.length / 2)] : mix(dark, light, 0.5);
    const accent = up.length >= 4 ? up[3] : /^#[0-9a-fA-F]{6}$/.test(b.color) ? mix(midc, b.color, 0.5) : midc;
    pal = [dark, midc, light, accent];
  }
  const p1 = [...preset.p1] as [number, number, number, number];
  const p2 = [...preset.p2] as [number, number, number, number];
  if (style === 'earth' && v?.clouds !== undefined) p1[0] = v.clouds;
  if (!named && style === 'gas') { p1[0] = 7 + Math.floor(seedUnit * 97 % 9); p2[2] = 0.2 + 0.5 * ((seedUnit * 13) % 1); }
  let spot = preset.spot;
  if (!named && style === 'gas' && (seedUnit * 7) % 1 > 0.5) spot = [(((seedUnit * 31) % 1) - 0.5) * 0.9, seedUnit * 6.28, 0.07 + 0.06 * ((seedUnit * 17) % 1), 0.8];
  return { cls: preset.cls, pal, p1, p2, spot, seed: seedUnit * 97.0 + 1.0 };
}

/** Signature of everything that requires rebuilding a body's visual objects. */
export function visualSignature(b: BodyInfo): string {
  return JSON.stringify([b.kind, b.visual ?? null, (b.luminosity ?? 0) > 0, b.color]);
}
