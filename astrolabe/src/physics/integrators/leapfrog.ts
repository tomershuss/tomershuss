/**
 * Symplectic integrators: kick–drift–kick leapfrog (velocity Verlet, 2nd order) and Yoshida's
 * 4th-order composition of three leapfrog sub-steps.
 *
 * Both are time-reversible and symplectic for a constant step. The caller keeps the step constant
 * (a power of two seconds) unless the pair dynamical time forces a change.
 */
import { accelerations, stepInfo } from '../forces';
import type { Core } from './core';

const CBRT2 = Math.cbrt(2);
const Y_W1 = 1 / (2 - CBRT2);
const Y_W0 = -CBRT2 * Y_W1;

export class Leapfrog {
  /** True when core.a holds accelerations for the current positions. */
  accValid = false;
  /** Square of the shortest pair dynamical time at the last force evaluation. */
  tau2 = Infinity;
  /** Force evaluations performed (for diagnostics). */
  evals = 0;

  invalidate(): void { this.accValid = false; }

  prepare(c: Core): void {
    if (this.accValid) return;
    accelerations(c.n, c.m, c.x, c.v, c.a, c.fm, true);
    this.tau2 = stepInfo.tau2;
    this.accValid = true;
    this.evals++;
  }

  private kdk(c: Core, h: number): void {
    const n3 = c.n * 3, x = c.x, v = c.v, a = c.a, hh = 0.5 * h;
    for (let k = 0; k < n3; k++) { v[k] += a[k] * hh; x[k] += v[k] * h; }
    accelerations(c.n, c.m, x, v, a, c.fm, true);
    this.evals++;
    for (let k = 0; k < n3; k++) v[k] += a[k] * hh;
  }

  /** One step of size h (may be negative). order = 2 or 4. */
  step(c: Core, h: number, order: 2 | 4): void {
    this.prepare(c);
    if (order === 2) {
      this.kdk(c, h);
    } else {
      this.kdk(c, h * Y_W1);
      this.kdk(c, h * Y_W0);
      this.kdk(c, h * Y_W1);
    }
    this.tau2 = stepInfo.tau2;
  }
}
