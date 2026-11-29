/** Shared, serialisable data types for the physics engine. No DOM or rendering dependencies. */

export type Vec3 = [number, number, number];

export type BodyKind =
  | 'star'
  | 'planet'
  | 'dwarf'
  | 'moon'
  | 'asteroid'
  | 'comet'
  | 'blackhole'
  | 'spacecraft'
  | 'fragment';

export interface RingSpec {
  /** Inner and outer radius in units of the body's radius. */
  inner: number;
  outer: number;
  style: 'saturn' | 'faint' | 'icy';
  opacity?: number;
}

export interface AtmosphereSpec {
  /** Scattering colour at the limb (CSS colour). */
  color: string;
  /** 0..1 visual strength. */
  density: number;
  /** Scale thickness as a fraction of the body radius (visual). */
  height: number;
  /** Sunset tint. */
  sunset?: string;
}

/** Everything the renderer needs to draw a body. Ignored by the physics engine. */
export interface VisualSpec {
  /** Named procedural surface ('earth', 'jupiter', ...) or a generic class ('rocky', 'gas', 'ice', 'lava', 'star', 'blackhole', 'metal'). */
  style: string;
  seed?: number;
  /** Palette override for generic styles (CSS colours, dark to light). */
  palette?: string[];
  atmosphere?: AtmosphereSpec;
  clouds?: number;
  rings?: RingSpec;
  /** Spin axis (unit vector, ecliptic J2000 frame). */
  pole?: Vec3;
  /** Sidereal rotation period in seconds; negative for retrograde. */
  rotationPeriod?: number;
}

export interface BodyState {
  id: number;
  name: string;
  kind: BodyKind;
  /** kg */
  mass: number;
  /** m */
  radius: number;
  /** m, inertial frame (ecliptic J2000 axes) */
  pos: Vec3;
  /** m/s */
  vel: Vec3;
  /** CSS colour used for trails, labels and markers. */
  color: string;
  /** Radiated power in W (stars). Used for equilibrium temperatures and lighting. */
  luminosity?: number;
  /** Bond albedo, used for the equilibrium temperature estimate. */
  albedo?: number;
  visual?: VisualSpec;
  /** Fragment generation: 0 for original bodies, 1+ for collision or tidal debris. */
  gen?: number;
}

export type ForceLaw = 'newton' | 'power' | 'yukawa';
export type IntegratorKind = 'auto' | 'ias15' | 'leapfrog' | 'yoshida4' | 'wh';
export type CollisionMode = 'merge' | 'fragment' | 'bounce' | 'none';

export interface PhysicsConfig {
  /** Gravitational constant in SI units. */
  G: number;
  forceLaw: ForceLaw;
  /** Exponent n of the power law F = G m1 m2 r0^(n-2) / r^n. n = 2 is Newton. */
  exponent: number;
  /** Reference length r0 (m) at which the power law matches Newton's force. */
  refLength: number;
  /** Yukawa screening length lambda (m): F = G m1 m2 e^(-r/lambda) (1/r^2 + 1/(lambda r)). */
  yukawaLength: number;
  /** Plummer softening length (m). 0 disables softening. */
  softening: number;
  integrator: IntegratorKind;
  /** Symplectic step parameter eta: dt <= eta * (shortest pair dynamical time). */
  eta: number;
  /** IAS15 precision parameter (dimensionless). */
  ias15Epsilon: number;
  /** Upper limit for any step (s). 0 = no limit. */
  maxStep: number;
  /**
   * Lower limit for the symplectic (leapfrog / Yoshida) step (s). 0 = none. A non-zero value trades
   * accuracy in close encounters for speed; used by many-body scenarios such as planet formation.
   */
  minStep: number;
  /** Wisdom–Holman step (s). 0 = automatic (1/25 of the shortest periapsis period). */
  whStep: number;
  /** First-order post-Newtonian correction. */
  gr: boolean;
  /** Multiplier on the speed of light used by the GR term (values < 1 exaggerate relativity). */
  cScale: number;
  collisions: CollisionMode;
  /** Coefficient of restitution for 'bounce'. */
  restitution: number;
  /** Tidal (Roche) disruption of self-gravitating bodies. */
  roche: boolean;
  /** Roche coefficient: 2.44 fluid, 1.26 rigid. */
  rocheCoefficient: number;
  /** Bodies smaller than this are held together by material strength and never tidally disrupt (m). */
  rocheMinRadius: number;
  /** Number of massive fragments produced by a tidal disruption. */
  rocheFragments: number;
  /** Massless debris particles spawned by disruptions and fragmenting collisions. */
  debrisParticles: number;
  /** Test-particle step parameter. */
  particleEta: number;
  /** Hard cap on the number of massive bodies (fragmentation stops creating bodies beyond it). */
  maxBodies: number;
}

export interface ParticleState {
  count: number;
  /** 3*count positions (m). Stored as plain arrays when serialised. */
  pos: number[] | Float64Array;
  vel: number[] | Float64Array;
  /** Visual tag per particle: 0 rock, 1 hot debris, 2 ice, 3 trojan/marker. */
  tag: number[] | Uint8Array;
}

export interface ViewHints {
  focus?: string;
  /** Camera distance from the focus in metres. */
  distance?: number;
  /** Simulated seconds per real second. */
  rate?: number;
  azimuth?: number;
  elevation?: number;
  /** Body names: render in the frame co-rotating with `rotatingWith` about `focus`. */
  rotatingWith?: string;
  scaleMode?: 'true' | 'enhanced';
  select?: string;
  trails?: boolean;
  paused?: boolean;
  /** Suggested charts: e.g. 'energy', 'distance:Earth:Moon', 'element:Mercury:lonPeri'. */
  charts?: string[];
}

export interface UniverseState {
  format: 'astrolabe-universe';
  version: 1;
  name: string;
  /** Simulation time in seconds since the epoch. */
  time: number;
  /** Julian date of t = 0. */
  epochJD: number;
  bodies: BodyState[];
  particles?: ParticleState;
  config: PhysicsConfig;
  view?: ViewHints;
  scenarioId?: string;
}

export type SimEventType =
  | 'merge'
  | 'fragment'
  | 'bounce'
  | 'roche'
  | 'unbound'
  | 'capture'
  | 'integrator'
  | 'info'
  | 'warning';

export interface SimEvent {
  type: SimEventType;
  /** Simulation time (s). */
  time: number;
  message: string;
  bodyIds?: number[];
  /** Location of the event (m) for visual effects. */
  pos?: Vec3;
  /** Energy released (J), when meaningful. */
  energy?: number;
}

export interface Diagnostics {
  kinetic: number;
  potential: number;
  /** kinetic + potential (+ 1PN correction when GR is active). */
  energy: number;
  /** Energy removed from the orbital ledger by collisions, mergers and disruptions (J). */
  eventEnergy: number;
  /** Kinetic energy turned into heat in collisions (J). */
  dissipated: number;
  /**
   * Orbital angular momentum absorbed as spin when bodies merged or broke up (kg m²/s).
   * angularMomentum + eventAngularMomentum is conserved.
   */
  eventAngularMomentum: Vec3;
  momentum: Vec3;
  angularMomentum: Vec3;
  centerOfMass: Vec3;
  totalMass: number;
}

export const DEFAULT_CONFIG: PhysicsConfig = {
  G: 6.6743e-11,
  forceLaw: 'newton',
  exponent: 2,
  refLength: 149_597_870_700,
  yukawaLength: 10 * 149_597_870_700,
  softening: 0,
  integrator: 'auto',
  eta: 0.03,
  ias15Epsilon: 1e-9,
  maxStep: 0,
  minStep: 0,
  whStep: 0,
  gr: false,
  cScale: 1,
  collisions: 'merge',
  restitution: 1,
  roche: true,
  rocheCoefficient: 2.44,
  rocheMinRadius: 2e5,
  rocheFragments: 18,
  debrisParticles: 400,
  particleEta: 0.05,
  maxBodies: 600,
};
