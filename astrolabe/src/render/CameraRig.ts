/**
 * Orbit camera with logarithmic zoom, built for astronomical scale ranges: one wheel notch always
 * changes the distance by the same factor, whether the camera is 100 km above a moon or 500 AU
 * from the Sun. Focus changes glide: the look-at point moves smoothly from the old body to the
 * new one while the distance interpolates in log space.
 */
import * as THREE from 'three';
import { SCALE } from './context';

export interface CameraState {
  /** Distance to the focus point, metres. */
  distance: number;
  /** Radians. Azimuth is measured in the ecliptic plane from +x; elevation above the plane. */
  azimuth: number;
  elevation: number;
}

const ease = (t: number): number => t * t * (3 - 2 * t);

export class CameraRig {
  distance = 5e11;
  azimuth = -Math.PI / 2;
  elevation = 0.5;
  targetDistance = 5e11;
  minDistance = 1e3;
  maxDistance = 3e17;
  /** Offset (view-frame metres) of the look-at point from the focus body, decaying during a transition. */
  private offset = [0, 0, 0];
  private offsetStart = [0, 0, 0];
  private transT = 1;
  private transDuration = 1.4;
  private velAz = 0;
  private velEl = 0;
  private dragging = false;
  /** 0 when looking at the body's centre, 1 when looking along its horizon (surface view). */
  tilt = 0;

  state(): CameraState { return { distance: this.targetDistance, azimuth: this.azimuth, elevation: this.elevation }; }

  setState(s: Partial<CameraState>, instant = false): void {
    if (s.distance !== undefined) {
      // Do not clamp against minDistance here: it belongs to whatever body was focused before and
      // may be stale (e.g. the Sun's radius when the next scene frames a moon). update() clamps
      // against the current focus every frame.
      this.targetDistance = Math.max(1, Math.min(this.maxDistance, s.distance));
      if (instant) this.distance = this.targetDistance;
    }
    if (s.azimuth !== undefined) this.azimuth = s.azimuth;
    if (s.elevation !== undefined) this.elevation = Math.max(-1.55, Math.min(1.55, s.elevation));
  }

  private clampDist(d: number): number { return Math.max(this.minDistance, Math.min(this.maxDistance, d)); }

  /** Begin a glide: `from` and `to` are the old and new focus positions (view-frame metres). */
  beginTransition(from: ArrayLike<number>, to: ArrayLike<number>, duration = 1.4): void {
    for (let d = 0; d < 3; d++) {
      this.offset[d] = from[d] + this.offset[d] - to[d];
      this.offsetStart[d] = this.offset[d];
    }
    this.transT = 0;
    this.transDuration = duration;
  }

  cancelTransition(): void { this.offset = [0, 0, 0]; this.transT = 1; }

  rotate(dxPx: number, dyPx: number): void {
    const k = 0.0052;
    this.azimuth -= dxPx * k;
    this.elevation = Math.max(-1.55, Math.min(1.55, this.elevation + dyPx * k));
    this.velAz = -dxPx * k; this.velEl = dyPx * k;
  }

  zoom(deltaY: number): void {
    this.targetDistance = this.clampDist(this.targetDistance * Math.exp(deltaY * 0.0011));
  }

  setDragging(v: boolean): void { this.dragging = v; if (v) { this.velAz = 0; this.velEl = 0; } }

  /**
   * Advance animations and place the camera. `focus` is the focus body's view-frame position.
   * Writes the look-at point (metres) to `origin`.
   */
  update(dt: number, focus: ArrayLike<number>, origin: Float64Array, camera: THREE.PerspectiveCamera, focusRadius = 0): void {
    if (this.transT < 1) {
      this.transT = Math.min(1, this.transT + dt / this.transDuration);
      const k = 1 - ease(this.transT);
      for (let d = 0; d < 3; d++) this.offset[d] = this.offsetStart[d] * k;
    }
    // Inertia after a drag.
    if (!this.dragging && (Math.abs(this.velAz) > 1e-5 || Math.abs(this.velEl) > 1e-5)) {
      this.azimuth += this.velAz; this.elevation = Math.max(-1.55, Math.min(1.55, this.elevation + this.velEl));
      const damp = Math.exp(-dt * 7);
      this.velAz *= damp; this.velEl *= damp;
    }
    // Log-space distance smoothing.
    const ld = Math.log(this.distance), lt = Math.log(this.clampDist(this.targetDistance));
    const a = 1 - Math.exp(-dt * 9);
    this.distance = Math.exp(ld + (lt - ld) * a);
    for (let d = 0; d < 3; d++) origin[d] = focus[d] + this.offset[d];
    const ce = Math.cos(this.elevation), se = Math.sin(this.elevation);
    const r = this.distance * SCALE;
    camera.position.set(r * ce * Math.cos(this.azimuth), r * ce * Math.sin(this.azimuth), r * se);
    camera.up.set(0, 0, 1);
    // Surface view: within ~2.5 radii of the focus body the gaze lifts from the body's centre
    // toward its horizon, so skimming low over a planet shows the limb, the atmosphere and the sky
    // instead of a wall of ground. Higher up the camera looks at the centre as usual.
    let lx = 0, ly = 0, lz = 0;
    this.tilt = 0;
    if (focusRadius > 0) {
      const alt = this.distance / focusRadius;
      const t = 1 - Math.max(0, Math.min(1, (alt - 1.06) / (2.5 - 1.06)));
      if (t > 0 && alt > 1) {
        const k = t * t * (3 - 2 * t);
        const limb = alt / Math.sqrt(alt * alt - 1);          // tangent-plane offset that hits the horizon
        const sft = k * Math.min(limb * 0.88, 7) * focusRadius * SCALE;
        // Local "up" on screen: the direction of increasing elevation.
        lx = -se * Math.cos(this.azimuth) * sft; ly = -se * Math.sin(this.azimuth) * sft; lz = ce * sft;
        this.tilt = k;
      }
    }
    camera.lookAt(lx, ly, lz);
    camera.near = Math.max(r * 2e-4, 1e-7);
    camera.far = 1e13;
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld(true);
  }

  get inTransition(): boolean { return this.transT < 1; }
}
