/**
 * Shared rendering contract. The Renderer core owns the WebGL context, the camera and the
 * per-frame geometry of the scene (where every body is, how big it is drawn, where it lands on
 * screen). Visual and overlay layers read this context and add their own Three.js objects.
 *
 * Coordinates
 *  - Physics: metres, inertial frame, +z = ecliptic north, float64.
 *  - View frame: metres, float64. Identical to the inertial frame unless a co-rotating frame is
 *    active, in which case positions are expressed in axes that rotate with a chosen pair.
 *  - Scene: (viewFrame − origin) × SCALE, float32-safe. `origin` is the camera's focus point, so
 *    whatever the camera is looking at sits at the scene origin (floating origin: no jitter).
 *    The scene is z-up, like the physics.
 */
import type * as THREE from 'three';
import type { SimClient, Sample } from '../sim/SimClient';
import type { BodyInfo } from '../sim/protocol';
import type { AppState, Store } from '../app/store';

/** Scene units per metre (1 scene unit = 1000 km). */
export const SCALE = 1e-6;

export interface PointerInfo {
  type: 'down' | 'move' | 'up' | 'click' | 'dblclick' | 'cancel';
  /** CSS pixels relative to the canvas, origin top-left. */
  x: number;
  y: number;
  /** Movement since the previous event. */
  dx: number;
  dy: number;
  button: number;
  buttons: number;
  shift: boolean;
  alt: boolean;
  ctrl: boolean;
  /** True on move/up if the pointer travelled more than a few pixels since 'down'. */
  dragged: boolean;
}

export interface Layer {
  name: string;
  /** Called once per rendered frame, after the context has been refreshed. */
  update(ctx: RenderContext): void;
  dispose(): void;
  /** The list of bodies changed (added, removed, merged, edited). Arrays in ctx are already resized. */
  onStructure?(ctx: RenderContext): void;
  /** A new universe was loaded or the view frame changed: drop accumulated history (trails, ...). */
  onReset?(ctx: RenderContext): void;
  /** Return true to consume the event (the camera and selection logic will then ignore it). */
  onPointer?(ctx: RenderContext, p: PointerInfo): boolean;
  onResize?(ctx: RenderContext): void;
}

export interface RenderContext {
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  gl: THREE.WebGLRenderer;
  canvas: HTMLCanvasElement;
  client: SimClient;
  store: Store;
  /** Snapshot of the store taken at the start of the frame. */
  app: AppState;

  /** Bodies, in the same order as every per-body array below. */
  bodies: BodyInfo[];
  n: number;
  sample: Sample | null;
  /** View-frame positions and velocities (metres, m/s), 3n. */
  pos: Float64Array;
  vel: Float64Array;
  /** Accelerations rotated into the view frame (m/s²), 3n. */
  acc: Float64Array;
  /** View-frame coordinates of the scene origin (metres). */
  origin: Float64Array;
  /** Rotation from inertial to view-frame axes (row-major 3×3). Identity when not rotating. */
  frameMatrix: Float64Array;
  /** Inertial position of the view frame's origin (zero when not rotating). */
  frameOrigin: Float64Array;
  /** True while a co-rotating frame is active. */
  rotating: boolean;

  /** Radius at which each body is drawn (metres); larger than the true radius in enhanced mode. */
  displayRadius: Float64Array;
  /** Per body: screen x, y (CSS px), drawn radius (px), and +1 / −1 for in front of / behind the camera. */
  screen: Float32Array;
  /** Distance from the camera to each body (metres). */
  camDist: Float64Array;
  /** 0..1 visibility: satellites fade out when they would overlap their primary on screen. */
  fade: Float32Array;
  /** Index of each body's dominant body (−1 if none). Refreshed a few times per second. */
  primaryOf: Int32Array;

  /** Distance from the camera to its focus point (metres). */
  cameraDistance: number;
  /** Angle subtended by one CSS pixel at the centre of the view (radians). */
  pixelAngle: number;
  width: number;
  height: number;
  dpr: number;
  /** Simulation time shown this frame (s). */
  time: number;
  /** Wall-clock seconds since the previous frame, and since the renderer started. */
  wallDt: number;
  wallTime: number;
  frameCount: number;

  /** Index of a body id in the per-body arrays, or −1. */
  indexOf(id: number | null | undefined): number;
  /** Scene-space position of body i. */
  scenePos(i: number, out: THREE.Vector3): THREE.Vector3;
  /** Scene-space position of an arbitrary view-frame point (metres). */
  toScene(x: number, y: number, z: number, out: THREE.Vector3): THREE.Vector3;
  /** Convert an inertial point (metres) to the view frame. */
  toViewFrame(x: number, y: number, z: number, out: Float64Array | number[]): void;
  /** Convert a view-frame point (metres) to the inertial frame. */
  toInertial(x: number, y: number, z: number, out: Float64Array | number[]): void;
  /** Rotate a view-frame direction/velocity into inertial axes. */
  dirToInertial(x: number, y: number, z: number, out: Float64Array | number[]): void;
  /** Body under the screen point, or −1. */
  pick(x: number, y: number, tolerance?: number): number;
  /** World ray through a screen point: origin and unit direction in view-frame metres. */
  screenRay(x: number, y: number, origin: Float64Array | number[], dir: Float64Array | number[]): void;
}
