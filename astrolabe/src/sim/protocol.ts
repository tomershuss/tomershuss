/** Message protocol between the main thread (SimClient) and the physics host (worker). */
import type { BodyKind, BodyState, Diagnostics, PhysicsConfig, SimEvent, UniverseState, ViewHints, VisualSpec } from '../physics/types';
import type { NewBody } from '../physics/simulation';

/** Static (slowly changing) description of a body. Index in `bodies` matches frame array offsets. */
export interface BodyInfo {
  id: number;
  name: string;
  kind: BodyKind;
  mass: number;
  radius: number;
  color: string;
  luminosity?: number;
  albedo?: number;
  visual?: VisualSpec;
  gen: number;
}

export interface Structure {
  version: number;
  bodies: BodyInfo[];
  name: string;
  scenarioId?: string;
  config: PhysicsConfig;
  epochJD: number;
  view?: ViewHints;
  /** True when this structure message follows a load/reset (the UI should reset view state). */
  fresh: boolean;
}

export interface Frame {
  seq: number;
  structureVersion: number;
  ledgerEpoch: number;
  /** Simulation time (s since epoch). */
  time: number;
  n: number;
  /** 3n each; inertial frame, SI units. */
  pos: Float64Array;
  vel: Float64Array;
  acc: Float64Array;
  /** Test particles: 3*count positions (m). Present when the count is non-zero. */
  particles?: Float64Array;
  particleCount: number;
  /** Present when the particle set changed (new tags). */
  particleTags?: Uint8Array;
  paused: boolean;
  /** Requested rate: simulated seconds per real second (signed). */
  rate: number;
  /** Rate actually achieved over the last half second. */
  achievedRate: number;
  /** True when the physics cannot keep up with the requested rate at the configured accuracy. */
  limited: boolean;
  integrator: string;
  /** Last step length (s). */
  dt: number;
  stepsPerSecond: number;
  stepCount: number;
  /** Updated ~10 times per second. */
  diag?: Diagnostics;
  events?: SimEvent[];
  /** Range of stored keyframes (simulation times), for the timeline. */
  history?: { start: number; end: number; count: number };
  /** Milliseconds (main-thread performance.now()) when the frame arrived. Set by SimClient. */
  receivedAt?: number;
}

export interface PredictRequest {
  type: 'predict';
  requestId: number;
  /** Existing body to predict, or … */
  bodyId?: number;
  /** … a hypothetical body to add first. */
  candidate?: NewBody;
  /** Seconds of simulated time to look ahead. */
  duration: number;
  samples: number;
  /** Report positions relative to this body (id). Omit for inertial coordinates. */
  relativeTo?: number;
}

export interface Prediction {
  requestId: number;
  /** 3 * count positions (m), relative to `relativeTo` at each sample time. */
  points: Float64Array;
  count: number;
  /** Seconds between samples. */
  step: number;
  relativeTo?: number;
  /** The predicted body merged with another before the horizon. */
  collided: boolean;
  collidedWith?: string;
  /** Simulation time at the first sample. */
  startTime: number;
}

export type ToHost =
  | { type: 'load'; universe: UniverseState }
  | { type: 'reset' }
  | { type: 'setRate'; rate: number }
  | { type: 'setPaused'; paused: boolean }
  | { type: 'step'; count: number; dir: 1 | -1 }
  | { type: 'setConfig'; patch: Partial<PhysicsConfig> }
  | { type: 'addBody'; body: NewBody; requestId: number }
  | { type: 'removeBody'; id: number }
  | { type: 'updateBody'; id: number; patch: Partial<BodyState> }
  | { type: 'addParticles'; pos: number[]; vel: number[]; tag: number }
  | { type: 'clearParticles' }
  | PredictRequest
  | { type: 'restore'; time: number }
  | { type: 'getUniverse'; requestId: number }
  | { type: 'recenter' };

export type FromHost =
  | { type: 'ready' }
  | { type: 'structure'; structure: Structure }
  | { type: 'frame'; frame: Frame }
  | { type: 'prediction'; prediction: Prediction }
  | { type: 'universe'; requestId: number; universe: UniverseState }
  | { type: 'bodyAdded'; requestId: number; id: number };
