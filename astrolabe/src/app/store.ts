/**
 * Application state (zustand). Shared contract between the UI, the renderer and the runtime glue.
 *
 * High-frequency data (positions, velocities) never goes through the store: the renderer reads it
 * straight from SimClient. The store holds what panels need, refreshed about ten times a second.
 */
import { create } from 'zustand';
import { subscribeWithSelector } from 'zustand/middleware';
import type { Diagnostics, PhysicsConfig, SimEvent, BodyKind } from '../physics/types';
import { DEFAULT_CONFIG } from '../physics/types';
import type { BodyInfo } from '../sim/protocol';
import { DAY } from '../physics/constants';

export type Tool = 'select' | 'move' | 'launch';
export type ScaleMode = 'true' | 'enhanced';
export type UnitSystem = 'si' | 'astro';
export type MassUnit = 'kg' | 'earth' | 'jupiter' | 'solar';

export interface ViewSettings {
  scaleMode: ScaleMode;
  /** Enhanced mode: multiplier on the minimum apparent size of bodies (1 = default). */
  bodyScale: number;
  trails: boolean;
  /** Trail length in stored points per body. */
  trailLength: number;
  /** Osculating (Keplerian) orbit lines. */
  orbits: boolean;
  /** N-body predicted trajectory of the selected body. */
  prediction: boolean;
  labels: boolean;
  grid: boolean;
  /** Velocity and acceleration arrows on the selected body. */
  vectors: boolean;
  particles: boolean;
  /** Lagrange points of the selected body with respect to its primary. */
  lagrange: boolean;
  /** Hill sphere and Roche limit of the selected body. */
  spheres: boolean;
  bloom: boolean;
  /** 0..2 */
  starBrightness: number;
  /** Fill light on night sides, 0..1. */
  ambient: number;
  /** Co-rotating frame: the view rotates about body `a` so that body `b` stays fixed. */
  rotating: { a: number; b: number } | null;
  /** Vertical field of view, degrees. */
  fov: number;
}

export interface Units { system: UnitSystem; mass: MassUnit }

export interface SimStats {
  /** Simulation time, seconds since the epoch. */
  time: number;
  epochJD: number;
  achievedRate: number;
  limited: boolean;
  integrator: string;
  dt: number;
  stepsPerSecond: number;
  stepCount: number;
  bodyCount: number;
  particleCount: number;
  fps: number;
  threaded: boolean;
  history: { start: number; end: number; count: number } | null;
}

/** Template used by the launch tool and the "add body" panel. */
export interface BodyTemplate {
  name: string;
  kind: BodyKind;
  mass: number;
  radius: number;
  color: string;
  style: string;
  luminosity?: number;
}

export interface LaunchSettings {
  template: BodyTemplate;
  /** Launch speed in m/s per screen pixel of drag. */
  speedPerPixel: number;
  /** Add the velocity of the dominant body at the launch point (so "zero drag" means co-moving). */
  relative: boolean;
}

export interface LoggedEvent extends SimEvent { key: number }

export interface AppState {
  ready: boolean;
  /** Name of the loaded universe and the scenario it came from (if any). */
  universeName: string;
  scenarioId: string | null;
  bodies: BodyInfo[];
  structureVersion: number;
  config: PhysicsConfig;

  paused: boolean;
  /** Requested speed magnitude: simulated seconds per real second. */
  rate: number;
  direction: 1 | -1;

  selectedId: number | null;
  focusId: number | null;
  hoverId: number | null;
  /** Second body for pair measurements (distance chart). */
  compareId: number | null;

  stats: SimStats;
  diag: Diagnostics | null;
  /** Baseline for conservation errors; reset whenever an edit legitimately changes the totals. */
  diag0: Diagnostics | null;
  events: LoggedEvent[];

  units: Units;
  view: ViewSettings;
  tool: Tool;
  launch: LaunchSettings;
  /** Pixels of the window covered by panels on each side; the camera centres the scene in what is left. */
  viewInsets: { left: number; right: number; top: number; bottom: number };

  set: (patch: Partial<AppState>) => void;
  setView: (patch: Partial<ViewSettings>) => void;
  setUnits: (patch: Partial<Units>) => void;
  setLaunch: (patch: Partial<LaunchSettings>) => void;
  select: (id: number | null) => void;
  pushEvents: (ev: SimEvent[]) => void;
  clearEvents: () => void;
}

export const DEFAULT_VIEW: ViewSettings = {
  scaleMode: 'enhanced',
  bodyScale: 1,
  trails: true,
  trailLength: 600,
  orbits: false,
  prediction: false,
  labels: true,
  grid: false,
  vectors: false,
  particles: true,
  lagrange: false,
  spheres: false,
  bloom: true,
  starBrightness: 1,
  ambient: 0.04,
  rotating: null,
  fov: 45,
};

export const DEFAULT_STATS: SimStats = {
  time: 0, epochJD: 2451545, achievedRate: 0, limited: false, integrator: 'ias15', dt: 0, stepsPerSecond: 0, stepCount: 0,
  bodyCount: 0, particleCount: 0, fps: 0, threaded: true, history: null,
};

let eventKey = 1;

export const useStore = create<AppState>()(subscribeWithSelector((set) => ({
  ready: false,
  universeName: '',
  scenarioId: null,
  bodies: [],
  structureVersion: -1,
  config: { ...DEFAULT_CONFIG },
  paused: false,
  rate: DAY,
  direction: 1,
  selectedId: null,
  focusId: null,
  hoverId: null,
  compareId: null,
  stats: { ...DEFAULT_STATS },
  diag: null,
  diag0: null,
  events: [],
  units: { system: 'astro', mass: 'earth' },
  view: { ...DEFAULT_VIEW },
  tool: 'select',
  launch: {
    template: { name: 'Probe', kind: 'spacecraft', mass: 1000, radius: 5, color: '#9fe8ff', style: 'metal' },
    speedPerPixel: 100,
    relative: true,
  },
  viewInsets: { left: 0, right: 0, top: 0, bottom: 0 },
  set: (patch) => set(patch),
  setView: (patch) => set((s) => ({ view: { ...s.view, ...patch } })),
  setUnits: (patch) => set((s) => ({ units: { ...s.units, ...patch } })),
  setLaunch: (patch) => set((s) => ({ launch: { ...s.launch, ...patch } })),
  select: (id) => set({ selectedId: id }),
  pushEvents: (ev) => set((s) => ({ events: [...s.events, ...ev.map((e) => ({ ...e, key: eventKey++ }))].slice(-200) })),
  clearEvents: () => set({ events: [] }),
})));

export type Store = typeof useStore;
