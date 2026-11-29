import type { ForceModel } from '../forces';
import type { PhysicsConfig } from '../types';

/** The slice of simulation state that integrators read and write. */
export interface Core {
  n: number;
  m: Float64Array;
  x: Float64Array;
  v: Float64Array;
  a: Float64Array;
  fm: ForceModel;
  cfg: PhysicsConfig;
}
