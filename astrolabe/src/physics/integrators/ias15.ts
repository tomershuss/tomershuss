/**
 * IAS15 — a 15th-order implicit integrator with adaptive step size, built on Gauss–Radau
 * quadrature (Everhart 1985; Rein & Spiegel 2015, MNRAS 446, 1424).
 *
 * Within a step of length dt the acceleration of every coordinate is represented as a 7th-degree
 * polynomial in the step fraction h in [0, 1]:
 *     a(h) = a0 + b1 h + b2 h² + ... + b7 h⁷
 * The coefficients are found by a predictor–corrector iteration that makes the polynomial agree
 * with the true force at the seven Gauss–Radau nodes. The step is then chosen so the last term,
 * b7, is a fraction `epsilon` of the acceleration, which keeps the truncation error near machine
 * precision. This file is an independent implementation written from the published algorithm; all
 * coefficient tables are derived numerically from the node positions below.
 */
import { accelerations, stepInfo } from '../forces';
import type { Core } from './core';

/** Gauss–Radau nodes on [0, 1] (8 points, left endpoint included). */
export const RADAU_NODES = [
  0.0,
  0.0562625605369221464656521910318,
  0.180240691736892364987579942780,
  0.352624717113169637373907769648,
  0.547153626330555383001448554766,
  0.734210177215410531523210605558,
  0.885320946839095768090359771030,
  0.977520613561287501891174488626,
];
const H = RADAU_NODES;

// rr[n][m] = 1 / (H[n] − H[m])
const RR: number[][] = [];
// CC[j][p]: coefficient of h^p in N_j(h) = prod_{m<j} (h − H[m])   (Newton basis → monomials)
const CC: number[][] = [];
// DD[p][j]: h^p = sum_j DD[p][j] N_j(h)                                (monomials → Newton basis)
const DD: number[][] = [];
// BIN[j][k] = binomial(j, k)
const BIN: number[][] = [];
(function init() {
  for (let n = 0; n < 8; n++) { RR.push([]); for (let m = 0; m < n; m++) RR[n][m] = 1 / (H[n] - H[m]); }
  let poly = [1];
  CC.push([1]);
  for (let j = 1; j <= 7; j++) {
    const next = new Array(poly.length + 1).fill(0);
    for (let p = 0; p < poly.length; p++) { next[p + 1] += poly[p]; next[p] -= H[j - 1] * poly[p]; }
    poly = next;
    CC.push(poly.slice());
  }
  DD.push([1]);
  for (let p = 1; p <= 7; p++) {
    const mono = new Array(8).fill(0); mono[p] = 1;
    const row = new Array(8).fill(0);
    for (let j = p; j >= 1; j--) {
      const coef = mono[j];
      row[j] = coef;
      for (let q = 0; q <= j; q++) mono[q] -= coef * CC[j][q];
    }
    DD.push(row);
  }
  for (let j = 0; j <= 8; j++) { BIN.push([]); for (let k = 0; k <= j; k++) BIN[j][k] = k === 0 || k === j ? 1 : BIN[j - 1][k - 1] + BIN[j - 1][k]; }
})();

const SAFETY = 0.25;
const MIN_DT = 1e-3; // s; below this a step is accepted regardless (avoids stalling at singularities)

export class IAS15 {
  private cap = 0;
  private x0 = new Float64Array(0);
  private v0 = new Float64Array(0);
  private a0 = new Float64Array(0);
  private at = new Float64Array(0);
  private csx = new Float64Array(0);
  private csv = new Float64Array(0);
  private g: Float64Array[] = [];
  private b: Float64Array[] = [];
  private e: Float64Array[] = [];
  private bd: Float64Array[] = [];
  /** Suggested magnitude of the next step (s). 0 = not yet known. */
  dtNext = 0;
  /** Magnitude of the step the current predictor coefficients were scaled for. */
  private dtPred = 0;
  /** Direction of the last step. */
  private lastDir = 0;
  /** True while the predictor holds no information (first step, or after it was cleared). */
  private fresh = true;
  evals = 0;
  iterations = 0;
  rejected = 0;

  /** Forget history. Call after any external change to the state. */
  reset(): void { this.dtNext = 0; this.dtPred = 0; this.lastDir = 0; this.cap = 0; this.fresh = true; }

  private ensure(n3: number): void {
    if (this.cap === n3) return;
    this.cap = n3;
    const mk = () => new Float64Array(n3);
    this.x0 = mk(); this.v0 = mk(); this.a0 = mk(); this.at = mk(); this.csx = mk(); this.csv = mk();
    this.g = []; this.b = []; this.e = []; this.bd = [];
    for (let k = 0; k < 7; k++) { this.g.push(mk()); this.b.push(mk()); this.e.push(mk()); this.bd.push(mk()); }
    this.dtPred = 0;
    this.fresh = true;
  }

  private clearPredictor(): void {
    for (let k = 0; k < 7; k++) { this.b[k].fill(0); this.e[k].fill(0); this.g[k].fill(0); }
    this.fresh = true;
  }

  /** Rescale predictor coefficients when the step changes by the factor q. */
  private rescale(q: number): void {
    if (q > 8 || q < 1 / 64) {
      // The step changed too much for the old polynomial to be a useful guess (and scaling by up
      // to q⁷ would swamp the corrector with round-off). Start the iteration from zero instead.
      this.clearPredictor();
      return;
    }
    let f = q;
    for (let k = 0; k < 7; k++) {
      const bk = this.b[k], ek = this.e[k];
      for (let i = 0; i < this.cap; i++) { bk[i] *= f; ek[i] *= f; }
      f *= q;
    }
    this.syncG();
  }

  /** Recompute Newton-basis coefficients g from monomial coefficients b. */
  private syncG(): void {
    const n3 = this.cap;
    for (let j = 1; j <= 7; j++) {
      const gj = this.g[j - 1];
      gj.fill(0);
      for (let p = j; p <= 7; p++) {
        const d = DD[p][j];
        if (d === 0) continue;
        const bp = this.b[p - 1];
        for (let i = 0; i < n3; i++) gj[i] += d * bp[i];
      }
    }
  }

  /**
   * Take one step in direction `dir` (+1 or −1) no longer than `limit` seconds.
   * Returns the signed step actually taken.
   */
  step(c: Core, dir: 1 | -1, limit: number): number {
    const n = c.n, n3 = n * 3;
    this.ensure(n3);
    const { x, v, m, fm } = c;
    const { x0, v0, a0, at, g, b, e, bd, csx, csv } = this;
    const eps = c.cfg.ias15Epsilon;

    if (this.lastDir !== dir) {
      // Reversing time invalidates the predictor.
      this.clearPredictor();
      this.dtPred = 0;
      this.lastDir = dir;
    }

    accelerations(n, m, x, v, a0, fm, this.dtNext === 0);
    this.evals++;
    if (this.dtNext === 0) {
      const tau = Math.sqrt(stepInfo.tau2);
      this.dtNext = Number.isFinite(tau) && tau > 0 ? 0.02 * tau : limit;
    }
    x0.set(x.subarray(0, n3)); v0.set(v.subarray(0, n3));

    // If the caller's limit is within a hair of the step the integrator wants, take the limit:
    // otherwise the remainder would have to be covered by a vanishingly small extra step.
    const wanted = this.dtNext;
    let dtm = limit < wanted * (1 + 1e-9) ? limit : wanted;
    if (!(dtm > 0)) return 0;
    let dtNewM = dtm;
    let rejectedOnce = false;

    for (let attempt = 0; attempt < 40; attempt++) {
      if (this.dtPred > 0 && this.dtPred !== dtm) this.rescale(dtm / this.dtPred);
      this.dtPred = dtm;
      const dt = dir * dtm;

      // Predictor–corrector iterations.
      let lastErr = Infinity;
      let maxA = 0;
      for (let iter = 0; iter < 12; iter++) {
        this.iterations++;
        let maxDb6 = 0;
        maxA = 0;
        for (let nn = 1; nn <= 7; nn++) {
          const h = H[nn];
          const b0 = b[0], b1 = b[1], b2 = b[2], b3 = b[3], b4 = b[4], b5 = b[5], b6 = b[6];
          const dth = dt * h;
          for (let k = 0; k < n3; k++) {
            x[k] = x0[k] + dth * (v0[k] + dth * (a0[k] * 0.5 + h * (b0[k] / 6 + h * (b1[k] / 12 + h * (b2[k] / 20
              + h * (b3[k] / 30 + h * (b4[k] / 42 + h * (b5[k] / 56 + h * b6[k] / 72))))))));
            v[k] = v0[k] + dth * (a0[k] + h * (b0[k] / 2 + h * (b1[k] / 3 + h * (b2[k] / 4
              + h * (b3[k] / 5 + h * (b4[k] / 6 + h * (b5[k] / 7 + h * b6[k] / 8)))))));
          }
          accelerations(n, m, x, v, at, fm, false);
          this.evals++;
          const rr = RR[nn], cc = CC[nn], gn = g[nn - 1];
          for (let k = 0; k < n3; k++) {
            let gk = (at[k] - a0[k]) * rr[0];
            for (let mm = 1; mm < nn; mm++) gk = (gk - g[mm - 1][k]) * rr[mm];
            const d = gk - gn[k];
            gn[k] = gk;
            for (let p = 0; p < nn; p++) b[p][k] += cc[p + 1] * d;
            if (nn === 7) {
              const ad = Math.abs(d); if (ad > maxDb6) maxDb6 = ad;
              const aa = Math.abs(at[k]); if (aa > maxA) maxA = aa;
            }
          }
        }
        const err = maxA > 0 ? maxDb6 / maxA : 0;
        // `err` is the size of the correction just applied to b7, relative to the acceleration.
        // The iteration contracts by roughly three orders of magnitude per pass, so once a
        // correction is below 3e-10 the remaining error is at round-off level.
        // `err` is the size of the correction just applied to b7, relative to the acceleration.
        // Iterate until it vanishes at round-off level or stops shrinking (typically 3 passes).
        // Stopping earlier is tempting — two passes usually suffice — but when the step has just
        // been cut or stretched the predictor is poorer and the shortfall accumulates.
        if (err < 1e-16) break;
        if (iter >= 2 && err >= lastErr) break;
        lastErr = err;
      }

      // Step-size control (Pham, Rein & Spiegel 2024). For every body, form the dynamical time
      //   tau² = 2 |a|² / ( |a'|² + |a| |a''| )
      // from the acceleration and its first two time derivatives at the end of the step (read off
      // the polynomial), and take dt = tau_min · (5040 · epsilon)^(1/7). Unlike the original
      // criterion based on the last coefficient b7, this does not amplify round-off, so moons of
      // distant planets (whose separations are tiny compared with their barycentric coordinates)
      // do not collapse the step.
      let minT2 = Infinity;
      {
        const b0 = b[0], b1 = b[1], b2 = b[2], b3 = b[3], b4 = b[4], b5 = b[5], b6 = b[6];
        for (let i = 0, k = 0; i < n; i++, k += 3) {
          let y2 = 0, y3 = 0, y4 = 0;
          for (let d = 0; d < 3; d++) {
            const q = k + d;
            const a1 = a0[q] + b0[q] + b1[q] + b2[q] + b3[q] + b4[q] + b5[q] + b6[q];
            const j1 = b0[q] + 2 * b1[q] + 3 * b2[q] + 4 * b3[q] + 5 * b4[q] + 6 * b5[q] + 7 * b6[q];
            const s1 = 2 * b1[q] + 6 * b2[q] + 12 * b3[q] + 20 * b4[q] + 30 * b5[q] + 42 * b6[q];
            y2 += a1 * a1; y3 += j1 * j1; y4 += s1 * s1;
          }
          if (!(y2 > 0)) continue;
          const den = y3 + Math.sqrt(y4 * y2);
          if (!(den > 0)) continue;
          const t2 = 2 * y2 / den;
          if (t2 < minT2) minT2 = t2;
        }
      }
      dtNewM = Number.isFinite(minT2) ? dtm * Math.sqrt(minT2) * Math.pow(5040 * eps, 1 / 7) : dtm / SAFETY;
      if (!Number.isFinite(dtNewM)) dtNewM = dtm * SAFETY;
      if (dtNewM < SAFETY * dtm && dtm > MIN_DT) {
        // Reject and retry with the smaller step.
        this.rejected++;
        rejectedOnce = true;
        dtm = Math.max(dtNewM, MIN_DT);
        continue;
      }
      // Limit growth to 4× per step — measured against the step the integrator itself wanted, not
      // against a step the caller happened to cut short (e.g. the last sliver of a frame).
      if (!rejectedOnce && dtm < wanted) {
        // The caller cut this step short (the last sliver of a frame, or slow motion). Its
        // estimate may still shrink the next step, but must not grow it; and for a sliver so short
        // that the polynomial is mostly round-off, the estimate is ignored altogether.
        dtNewM = dtm < 1e-3 * wanted ? wanted : Math.min(dtNewM, wanted);
      } else if (dtNewM > dtm / SAFETY) {
        dtNewM = dtm / SAFETY; // limit growth to 4× per step
      }
      break;
    }

    // Advance to the end of the step (compensated summation).
    const dt = dir * dtm;
    {
      const b0 = b[0], b1 = b[1], b2 = b[2], b3 = b[3], b4 = b[4], b5 = b[5], b6 = b[6];
      const dt2 = dt * dt;
      for (let k = 0; k < n3; k++) {
        const dxk = dt * v0[k] + dt2 * (a0[k] / 2 + b0[k] / 6 + b1[k] / 12 + b2[k] / 20 + b3[k] / 30 + b4[k] / 42 + b5[k] / 56 + b6[k] / 72);
        const yx = dxk - csx[k]; const tx = x0[k] + yx; csx[k] = (tx - x0[k]) - yx; x[k] = tx;
        const dvk = dt * (a0[k] + b0[k] / 2 + b1[k] / 3 + b2[k] / 4 + b3[k] / 5 + b4[k] / 6 + b5[k] / 7 + b6[k] / 8);
        const yv = dvk - csv[k]; const tv = v0[k] + yv; csv[k] = (tv - v0[k]) - yv; v[k] = tv;
      }
    }

    // Predict coefficients for the next step: shift the polynomial origin to h = 1 and rescale by
    // q = dt_next / dt, then add the correction that was needed this step. If the step is about to
    // change drastically the extrapolation would only amplify round-off, so start clean instead.
    this.dtNext = Math.max(dtNewM, MIN_DT);
    const q = this.dtNext / dtm;
    if (q > 8 || q < 1 / 64) {
      this.clearPredictor();
      this.dtPred = 0;
      return dt;
    }
    // The correction term b − e is meaningful only if e was a real prediction.
    if (this.fresh) { for (let k = 0; k < 7; k++) bd[k].fill(0); }
    else for (let k = 0; k < 7; k++) { const bk = b[k], ek = e[k], dk = bd[k]; for (let i = 0; i < n3; i++) dk[i] = bk[i] - ek[i]; }
    this.fresh = false;
    let qp = q;
    for (let k = 0; k < 7; k++) {
      const ek = e[k];
      ek.fill(0);
      for (let j = k; j < 7; j++) {
        const w = BIN[j + 1][k + 1] * qp;
        const bj = b[j];
        for (let i = 0; i < n3; i++) ek[i] += w * bj[i];
      }
      qp *= q;
    }
    for (let k = 0; k < 7; k++) { const bk = b[k], ek = e[k], dk = bd[k]; for (let i = 0; i < n3; i++) bk[i] = ek[i] + dk[i]; }
    this.dtPred = this.dtNext;
    this.syncG();
    return dt;
  }
}
