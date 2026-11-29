/** Conserved-quantity diagnostics. Sums use Neumaier compensation to stay accurate over many bodies. */
import type { Vec3 } from './types';
import { potentialEnergy, type ForceModel } from './forces';

class Acc {
  s = 0; c = 0;
  add(v: number): void {
    const t = this.s + v;
    this.c += Math.abs(this.s) >= Math.abs(v) ? (this.s - t) + v : (v - t) + this.s;
    this.s = t;
  }
  get value(): number { return this.s + this.c; }
}

export function kineticEnergy(n: number, m: Float64Array, v: Float64Array): number {
  const acc = new Acc();
  for (let i = 0, k = 0; i < n; i++, k += 3) acc.add(0.5 * m[i] * (v[k] * v[k] + v[k + 1] * v[k + 1] + v[k + 2] * v[k + 2]));
  return acc.value;
}

export function totalEnergy(n: number, m: Float64Array, x: Float64Array, v: Float64Array, fm: ForceModel): { kinetic: number; potential: number } {
  return { kinetic: kineticEnergy(n, m, v), potential: potentialEnergy(n, m, x, v, fm) };
}

export function momentum(n: number, m: Float64Array, v: Float64Array): Vec3 {
  const ax = new Acc(), ay = new Acc(), az = new Acc();
  for (let i = 0, k = 0; i < n; i++, k += 3) { ax.add(m[i] * v[k]); ay.add(m[i] * v[k + 1]); az.add(m[i] * v[k + 2]); }
  return [ax.value, ay.value, az.value];
}

export function angularMomentum(n: number, m: Float64Array, x: Float64Array, v: Float64Array): Vec3 {
  const ax = new Acc(), ay = new Acc(), az = new Acc();
  for (let i = 0, k = 0; i < n; i++, k += 3) {
    ax.add(m[i] * (x[k + 1] * v[k + 2] - x[k + 2] * v[k + 1]));
    ay.add(m[i] * (x[k + 2] * v[k] - x[k] * v[k + 2]));
    az.add(m[i] * (x[k] * v[k + 1] - x[k + 1] * v[k]));
  }
  return [ax.value, ay.value, az.value];
}

export function centerOfMass(n: number, m: Float64Array, x: Float64Array): { com: Vec3; mass: number } {
  const ax = new Acc(), ay = new Acc(), az = new Acc(), am = new Acc();
  for (let i = 0, k = 0; i < n; i++, k += 3) { ax.add(m[i] * x[k]); ay.add(m[i] * x[k + 1]); az.add(m[i] * x[k + 2]); am.add(m[i]); }
  const M = am.value || 1;
  return { com: [ax.value / M, ay.value / M, az.value / M], mass: am.value };
}
