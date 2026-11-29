/**
 * Telemetry: time series for the charts. Self-starting — importing this module subscribes to the
 * simulation client and begins recording.
 *
 * Recording rules
 *  - Samples are taken at most ~20 times per wall-clock second into fixed-size buffers. When a
 *    buffer fills up, every second sample is dropped and the minimum spacing (in simulated time)
 *    doubles, so an arbitrarily long run always keeps its whole history at uniform resolution.
 *  - Series are always ordered in simulation time. Running backwards inside the recorded range
 *    (or scrubbing the timeline) discards the samples that lie in the new future; running
 *    backwards past the first sample prepends.
 *  - Conservation errors are measured against a baseline that is re-taken whenever the physics
 *    host reports a new `ledgerEpoch` (an edit or settings change that legitimately changes the
 *    totals) and whenever a universe is loaded.
 *
 * Chart specs (strings, body NAMES; scenarios provide them in `view.charts`):
 *   energy | angmom | energyparts | momentum
 *   distance:A:B
 *   element:Body:a|e|i|lonPeri|argPeri|lonAscNode|period|periapsis|apoapsis|r
 *   speed:Body            (speed in the simulation's inertial frame)
 *   speed:Body:Ref        (speed relative to Ref)
 */
import { create } from 'zustand';
import { client } from './runtime';
import { orbitOf, type StateView } from '../physics/analysis';
import type { OrbitalElements } from '../physics/kepler';
import type { Diagnostics } from '../physics/types';
import type { BodyInfo, Frame, Structure } from '../sim/protocol';
import { C_LIGHT, TWO_PI } from '../physics/constants';

/* ------------------------------------------------------------------------------------------ */
/* Series: a time-ordered double-ended ring buffer with one or more value channels             */
/* ------------------------------------------------------------------------------------------ */

export class Series {
  readonly cap: number;
  len = 0;
  private head = 0;
  private tb: Float64Array;
  private cb: Float64Array[];
  /** Minimum spacing between stored samples, in simulated seconds. Grows as the buffer decimates. */
  minDt = 0;

  constructor(readonly channels: string[], cap = 2048) {
    this.cap = cap;
    this.tb = new Float64Array(cap);
    this.cb = channels.map(() => new Float64Array(cap));
  }

  private idx(i: number): number { return (this.head + i) % this.cap; }
  t(i: number): number { return this.tb[this.idx(i)]; }
  v(i: number, ch = 0): number { return this.cb[ch][this.idx(i)]; }
  get firstT(): number { return this.len ? this.t(0) : NaN; }
  get lastT(): number { return this.len ? this.t(this.len - 1) : NaN; }
  lastV(ch = 0): number { return this.len ? this.v(this.len - 1, ch) : NaN; }
  firstV(ch = 0): number { return this.len ? this.v(0, ch) : NaN; }

  clear(): void { this.len = 0; this.head = 0; this.minDt = 0; }

  private decimate(): void {
    const n = this.len;
    const t2 = new Float64Array(this.cap);
    const c2 = this.cb.map(() => new Float64Array(this.cap));
    let w = 0;
    // Keep the newest sample exactly; drop every second one walking backwards from it.
    for (let i = (n - 1) % 2; i < n; i += 2) {
      t2[w] = this.t(i);
      for (let c = 0; c < this.cb.length; c++) c2[c][w] = this.v(i, c);
      w++;
    }
    this.tb = t2; this.cb = c2; this.head = 0; this.len = w;
    const span = Math.abs(this.lastT - this.firstT);
    this.minDt = Math.max(this.minDt * 2, w > 1 ? span / (w - 1) * 0.98 : 0);
  }

  private pushBack(t: number, vals: ArrayLike<number>): void {
    if (this.len === this.cap) this.decimate();
    const k = this.idx(this.len);
    this.tb[k] = t;
    for (let c = 0; c < this.cb.length; c++) this.cb[c][k] = vals[c];
    this.len++;
  }

  private pushFront(t: number, vals: ArrayLike<number>): void {
    if (this.len === this.cap) this.decimate();
    this.head = (this.head - 1 + this.cap) % this.cap;
    this.tb[this.head] = t;
    for (let c = 0; c < this.cb.length; c++) this.cb[c][this.head] = vals[c];
    this.len++;
  }

  /** Drop every sample later than t. */
  truncateAfter(t: number): void {
    while (this.len > 0 && this.lastT > t) this.len--;
  }

  /**
   * Offer a sample. Returns where it would go relative to the stored data: +1 appended,
   * −1 prepended, 0 replaced the newest sample or was skipped (too close to its neighbour).
   */
  add(t: number, vals: ArrayLike<number>): number {
    if (!Number.isFinite(t)) return 0;
    if (this.len === 0) { this.pushBack(t, vals); return 1; }
    const last = this.lastT;
    if (t === last) {
      const k = this.idx(this.len - 1);
      for (let c = 0; c < this.cb.length; c++) this.cb[c][k] = vals[c];
      return 0;
    }
    if (t > last) {
      if (t - last < this.minDt) return 0;
      this.pushBack(t, vals);
      return 1;
    }
    const first = this.firstT;
    if (t < first) {
      if (first - t < this.minDt) return 0;
      this.pushFront(t, vals);
      return -1;
    }
    // Inside the recorded range: time went backwards. The later samples are no longer the future.
    this.truncateAfter(t);
    if (this.len === 0 || t - this.lastT >= this.minDt) { if (this.len && this.lastT === t) return 0; this.pushBack(t, vals); }
    return 1;
  }

  /** Index of the sample nearest in time to t (−1 if empty). */
  nearest(t: number): number {
    if (!this.len) return -1;
    let lo = 0, hi = this.len - 1;
    while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (this.t(mid) <= t) lo = mid; else hi = mid; }
    return Math.abs(this.t(lo) - t) <= Math.abs(this.t(hi) - t) ? lo : hi;
  }
}

/** Least-squares straight line through one channel. Slope is per simulated second. */
export function linearFit(s: Series, ch = 0): { slope: number; intercept: number; n: number; span: number } | null {
  let n = 0, st = 0, sv = 0;
  const t0 = s.firstT;
  for (let i = 0; i < s.len; i++) { const v = s.v(i, ch); if (!Number.isFinite(v)) continue; n++; st += s.t(i) - t0; sv += v; }
  if (n < 8) return null;
  const mt = st / n, mv = sv / n;
  let stt = 0, stv = 0;
  for (let i = 0; i < s.len; i++) { const v = s.v(i, ch); if (!Number.isFinite(v)) continue; const dt = s.t(i) - t0 - mt; stt += dt * dt; stv += dt * (v - mv); }
  if (!(stt > 0)) return null;
  const slope = stv / stt;
  return { slope, intercept: mv - slope * mt, n, span: s.lastT - s.firstT };
}

/** GR perihelion advance rate (rad/s) for a two-body orbit: 6 pi mu / (c² a (1 − e²)) per orbit. */
export function grPrecessionRate(mu: number, a: number, e: number, cScale = 1): number {
  if (!(a > 0) || !(e < 1) || !(mu > 0)) return NaN;
  const c = C_LIGHT * (cScale > 0 ? cScale : 1);
  const perOrbit = 6 * Math.PI * mu / (c * c * a * (1 - e * e));
  const period = TWO_PI * Math.sqrt(a * a * a / mu);
  return perOrbit / period;
}

/* ------------------------------------------------------------------------------------------ */
/* Chart specs                                                                                 */
/* ------------------------------------------------------------------------------------------ */

export type ElementKey = 'a' | 'e' | 'i' | 'lonPeri' | 'argPeri' | 'lonAscNode' | 'period' | 'periapsis' | 'apoapsis' | 'r';
export const ELEMENT_KEYS: ElementKey[] = ['a', 'e', 'i', 'lonPeri', 'argPeri', 'lonAscNode', 'period', 'periapsis', 'apoapsis', 'r'];

export type ChartSpec =
  | { kind: 'energy' }
  | { kind: 'angmom' }
  | { kind: 'energyparts' }
  | { kind: 'momentum' }
  | { kind: 'distance'; a: number; b: number }
  | { kind: 'element'; body: number; element: ElementKey }
  | { kind: 'speed'; body: number; ref?: number };

export type Quantity = 'relerr' | 'energy' | 'momentum' | 'length' | 'angle' | 'time' | 'speed' | 'number';

export const ELEMENT_LABEL: Record<ElementKey, string> = {
  a: 'semi-major axis', e: 'eccentricity', i: 'inclination', lonPeri: 'longitude of periapsis', argPeri: 'argument of periapsis',
  lonAscNode: 'longitude of ascending node', period: 'orbital period', periapsis: 'periapsis distance', apoapsis: 'apoapsis distance', r: 'distance to primary',
};
const ELEMENT_QUANTITY: Record<ElementKey, Quantity> = {
  a: 'length', e: 'number', i: 'angle', lonPeri: 'angle', argPeri: 'angle', lonAscNode: 'angle', period: 'time', periapsis: 'length', apoapsis: 'length', r: 'length',
};

/** Stable identifier of a spec (uses body ids). */
export function specKey(s: ChartSpec): string {
  switch (s.kind) {
    case 'distance': return `distance:${s.a}:${s.b}`;
    case 'element': return `element:${s.body}:${s.element}`;
    case 'speed': return s.ref !== undefined ? `speed:${s.body}:${s.ref}` : `speed:${s.body}`;
    default: return s.kind;
  }
}

export function specQuantity(s: ChartSpec): Quantity {
  switch (s.kind) {
    case 'energy': case 'angmom': return 'relerr';
    case 'energyparts': return 'energy';
    case 'momentum': return 'momentum';
    case 'distance': return 'length';
    case 'speed': return 'speed';
    case 'element': return ELEMENT_QUANTITY[s.element];
  }
}

export function specChannels(s: ChartSpec): string[] {
  if (s.kind === 'energyparts') return ['Kinetic', 'Potential', 'Total'];
  return ['value'];
}

export function specBodies(s: ChartSpec): number[] {
  switch (s.kind) {
    case 'distance': return [s.a, s.b];
    case 'element': return [s.body];
    case 'speed': return s.ref !== undefined ? [s.body, s.ref] : [s.body];
    default: return [];
  }
}

export function specTitle(s: ChartSpec, bodies: BodyInfo[]): string {
  const nm = (id: number) => bodies.find((b) => b.id === id)?.name ?? '—';
  switch (s.kind) {
    case 'energy': return 'Energy error';
    case 'angmom': return 'Angular momentum error';
    case 'energyparts': return 'System energy';
    case 'momentum': return 'Linear momentum';
    case 'distance': return `${nm(s.a)} – ${nm(s.b)} distance`;
    case 'element': return `${nm(s.body)} · ${ELEMENT_LABEL[s.element]}`;
    case 'speed': return s.ref !== undefined ? `${nm(s.body)} · speed relative to ${nm(s.ref)}` : `${nm(s.body)} · speed`;
  }
}

/** One-sentence explanation shown as a tooltip on the chart title. */
export function specHelp(s: ChartSpec): string {
  switch (s.kind) {
    case 'energy': return 'Relative change of total orbital energy (kinetic + potential, plus energy booked to collisions) since the last edit. A perfect integrator keeps this at zero.';
    case 'angmom': return 'Relative change of the total angular momentum vector since the last edit (orbital angular momentum absorbed as spin in mergers is added back). Gravity conserves it exactly, so this measures numerical error.';
    case 'energyparts': return 'Kinetic, potential and total orbital energy of all massive bodies.';
    case 'momentum': return 'Magnitude of the total linear momentum of all massive bodies in the simulation frame.';
    case 'distance': return 'Centre-to-centre distance between the two bodies, from the simulated positions.';
    case 'speed': return s.ref !== undefined ? 'Speed relative to the reference body, from the simulated velocities.' : 'Speed in the simulation’s inertial frame, from the simulated velocity.';
    case 'element': return 'Osculating element: the Kepler orbit the body would follow if only its primary existed from this instant on. Perturbations from other bodies make it wobble and drift.';
  }
}

/** Parse a spec string that refers to bodies by name. Returns null if it cannot be resolved. */
export function parseChartSpec(str: string, bodies: BodyInfo[]): ChartSpec | null {
  const parts = str.split(':').map((p) => p.trim());
  const id = (name: string | undefined): number | null => {
    if (!name) return null;
    const b = bodies.find((q) => q.name === name) ?? bodies.find((q) => q.name.toLowerCase() === name.toLowerCase());
    return b ? b.id : null;
  };
  switch (parts[0]) {
    case 'energy': case 'angmom': case 'energyparts': case 'momentum': return { kind: parts[0] };
    case 'distance': { const a = id(parts[1]), b = id(parts[2]); return a !== null && b !== null && a !== b ? { kind: 'distance', a, b } : null; }
    case 'element': {
      const body = id(parts[1]);
      const el = parts[2] as ElementKey;
      return body !== null && ELEMENT_KEYS.includes(el) ? { kind: 'element', body, element: el } : null;
    }
    case 'speed': {
      const body = id(parts[1]);
      if (body === null) return null;
      if (parts[2]) { const ref = id(parts[2]); return ref !== null ? { kind: 'speed', body, ref } : null; }
      return { kind: 'speed', body };
    }
  }
  return null;
}

/* ------------------------------------------------------------------------------------------ */
/* Chart list (zustand)                                                                        */
/* ------------------------------------------------------------------------------------------ */

export interface ChartEntry { key: string; spec: ChartSpec; log: boolean }

interface ChartState {
  charts: ChartEntry[];
  add: (spec: ChartSpec) => void;
  remove: (key: string) => void;
  toggleLog: (key: string) => void;
  setCharts: (specs: ChartSpec[]) => void;
}

const entry = (spec: ChartSpec): ChartEntry => ({ key: specKey(spec), spec, log: spec.kind === 'energy' || spec.kind === 'angmom' });

export const useCharts = create<ChartState>()((set) => ({
  charts: [entry({ kind: 'energy' }), entry({ kind: 'angmom' })],
  add: (spec) => set((s) => (s.charts.some((c) => c.key === specKey(spec)) ? s : { charts: [...s.charts, entry(spec)] })),
  remove: (key) => set((s) => ({ charts: s.charts.filter((c) => c.key !== key) })),
  toggleLog: (key) => set((s) => ({ charts: s.charts.map((c) => (c.key === key ? { ...c, log: !c.log } : c)) })),
  setCharts: (specs) => set({ charts: specs.map(entry) }),
}));

/* ------------------------------------------------------------------------------------------ */
/* Recorder                                                                                    */
/* ------------------------------------------------------------------------------------------ */

const GLOBAL_SPECS: ChartSpec[] = [{ kind: 'energy' }, { kind: 'angmom' }, { kind: 'energyparts' }, { kind: 'momentum' }];

interface Tracked { spec: ChartSpec; series: Series }

const tracked = new Map<string, Tracked>();
for (const s of GLOBAL_SPECS) tracked.set(specKey(s), { spec: s, series: new Series(specChannels(s)) });

let version = 0;
let epoch = -1;
let needBaseline = true;
let base: { E: number; Escale: number; L: [number, number, number]; Lscale: number } | null = null;
let lastBodySeq = -10;
let viewVersion = -1;
let viewM = new Float64Array(0);
let viewR = new Float64Array(0);
const listeners = new Set<() => void>();

function ensureTracked(): void {
  const want = new Set<string>(GLOBAL_SPECS.map(specKey));
  for (const c of useCharts.getState().charts) {
    want.add(c.key);
    if (!tracked.has(c.key)) tracked.set(c.key, { spec: c.spec, series: new Series(specChannels(c.spec)) });
  }
  for (const k of [...tracked.keys()]) if (!want.has(k)) tracked.delete(k);
}
useCharts.subscribe(ensureTracked);

function stateView(f: Frame): StateView {
  const bodies = client.bodies;
  const sv = client.structure?.version ?? -1;
  if (sv !== viewVersion || viewM.length < bodies.length) {
    viewVersion = sv;
    if (viewM.length < bodies.length) { viewM = new Float64Array(bodies.length * 2 + 8); viewR = new Float64Array(bodies.length * 2 + 8); }
    for (let i = 0; i < bodies.length; i++) { viewM[i] = bodies[i].mass; viewR[i] = bodies[i].radius; }
  }
  return { n: f.n, m: viewM, R: viewR, x: f.pos, v: f.vel };
}

/** Σ m |r × v| about the origin: a scale for angular momentum when the vector sum is ~0. */
function angularScale(f: Frame, m: Float64Array): number {
  let s = 0;
  for (let i = 0, k = 0; i < f.n; i++, k += 3) {
    const lx = f.pos[k + 1] * f.vel[k + 2] - f.pos[k + 2] * f.vel[k + 1];
    const ly = f.pos[k + 2] * f.vel[k] - f.pos[k] * f.vel[k + 2];
    const lz = f.pos[k] * f.vel[k + 1] - f.pos[k + 1] * f.vel[k];
    s += m[i] * Math.hypot(lx, ly, lz);
  }
  return s;
}

/** Total angular momentum including what mergers and break-ups have absorbed as spin. */
function totalL(d: Diagnostics): [number, number, number] {
  const e = d.eventAngularMomentum ?? [0, 0, 0];
  return [d.angularMomentum[0] + e[0], d.angularMomentum[1] + e[1], d.angularMomentum[2] + e[2]];
}

function takeBaseline(f: Frame, d: Diagnostics): void {
  const view = stateView(f);
  const L = totalL(d);
  const Lm = Math.hypot(L[0], L[1], L[2]);
  const Ls = angularScale(f, view.m as Float64Array);
  const Es = Math.abs(d.kinetic) + Math.abs(d.potential);
  base = {
    E: d.energy + d.eventEnergy,
    Escale: Math.abs(d.energy) > 1e-6 * Es ? Math.abs(d.energy) : Es || 1,
    L,
    Lscale: Lm > 1e-9 * Ls ? Lm : Ls || 1,
  };
}

const one = [0];
const three = [0, 0, 0];

function elementValue(el: OrbitalElements, key: ElementKey, r: number): number {
  switch (key) {
    case 'a': return el.a;
    case 'e': return el.e;
    case 'i': return el.i;
    case 'lonPeri': return el.lonPeri;
    case 'argPeri': return el.argPeri;
    case 'lonAscNode': return el.lonAscNode;
    case 'period': return el.period;
    case 'periapsis': return el.periapsis;
    case 'apoapsis': return el.apoapsis;
    case 'r': return r;
  }
}

/** Choose the 2π branch of an angle that is continuous with a neighbouring stored value. */
function unwrapNear(raw: number, ref: number): number {
  if (!Number.isFinite(ref) || !Number.isFinite(raw)) return raw;
  return raw + TWO_PI * Math.round((ref - raw) / TWO_PI);
}

function onFrame(f: Frame): void {
  const st = client.structure;
  if (!st || f.structureVersion !== st.version || f.n !== client.bodies.length) return;
  if (f.ledgerEpoch !== epoch) { epoch = f.ledgerEpoch; needBaseline = true; }
  let changed = false;
  const t = f.time;

  if (f.diag) {
    const d = f.diag;
    if (needBaseline || !base) { takeBaseline(f, d); needBaseline = false; }
    const b = base!;
    one[0] = (d.energy + d.eventEnergy - b.E) / b.Escale;
    tracked.get('energy')!.series.add(t, one);
    const L = totalL(d);
    one[0] = Math.hypot(L[0] - b.L[0], L[1] - b.L[1], L[2] - b.L[2]) / b.Lscale;
    tracked.get('angmom')!.series.add(t, one);
    three[0] = d.kinetic; three[1] = d.potential; three[2] = d.energy;
    tracked.get('energyparts')!.series.add(t, three);
    one[0] = Math.hypot(d.momentum[0], d.momentum[1], d.momentum[2]);
    tracked.get('momentum')!.series.add(t, one);
    changed = true;
  }

  // Per-body series: every third physics frame (~20 Hz). Counting frames rather than wall-clock
  // time keeps the sampling even when the main thread is briefly busy and frames arrive in bursts.
  if (tracked.size > GLOBAL_SPECS.length && (f.seq - lastBodySeq >= 3 || f.seq < lastBodySeq || f.paused)) {
    lastBodySeq = f.seq;
    const view = stateView(f);
    const G = st.config.G;
    const orbitCache = new Map<number, ReturnType<typeof orbitOf>>();
    for (const tr of tracked.values()) {
      const s = tr.spec;
      let val = NaN;
      if (s.kind === 'distance') {
        const i = client.indexOf(s.a), j = client.indexOf(s.b);
        if (i < 0 || j < 0) continue;
        val = Math.hypot(f.pos[i * 3] - f.pos[j * 3], f.pos[i * 3 + 1] - f.pos[j * 3 + 1], f.pos[i * 3 + 2] - f.pos[j * 3 + 2]);
      } else if (s.kind === 'speed') {
        const i = client.indexOf(s.body);
        if (i < 0) continue;
        const j = s.ref !== undefined ? client.indexOf(s.ref) : -1;
        if (s.ref !== undefined && j < 0) continue;
        val = Math.hypot(f.vel[i * 3] - (j >= 0 ? f.vel[j * 3] : 0), f.vel[i * 3 + 1] - (j >= 0 ? f.vel[j * 3 + 1] : 0), f.vel[i * 3 + 2] - (j >= 0 ? f.vel[j * 3 + 2] : 0));
      } else if (s.kind === 'element') {
        const i = client.indexOf(s.body);
        if (i < 0) continue;
        let o = orbitCache.get(i);
        if (o === undefined) { o = orbitOf(view, G, i); orbitCache.set(i, o); }
        if (!o) continue;
        const r = Math.hypot(f.pos[i * 3] - o.primary.pos[0], f.pos[i * 3 + 1] - o.primary.pos[1], f.pos[i * 3 + 2] - o.primary.pos[2]);
        val = elementValue(o.elements, s.element, r);
        if (s.element === 'lonPeri' || s.element === 'argPeri' || s.element === 'lonAscNode') {
          const se = tr.series;
          if (se.len) val = unwrapNear(val, t >= se.lastT ? se.lastV() : t < se.firstT ? se.firstV() : se.v(se.nearest(t)));
        }
        if (!Number.isFinite(val)) val = NaN;
      } else continue;
      one[0] = val;
      tr.series.add(t, one);
      changed = true;
    }
  }
  if (changed) { version++; for (const l of listeners) l(); }
}

function onStructure(s: Structure): void {
  const charts = useCharts.getState();
  if (s.fresh) {
    for (const tr of tracked.values()) tr.series.clear();
    needBaseline = true; base = null;
    const wanted = (s.view?.charts ?? []).map((c) => parseChartSpec(c, s.bodies)).filter((c): c is ChartSpec => c !== null);
    charts.setCharts(wanted.length ? wanted : [{ kind: 'energy' }, { kind: 'angmom' }]);
  } else {
    const alive = new Set(s.bodies.map((b) => b.id));
    const keep = charts.charts.filter((c) => specBodies(c.spec).every((id) => alive.has(id)));
    if (keep.length !== charts.charts.length) charts.setCharts(keep.map((c) => c.spec));
  }
  ensureTracked();
  version++;
  for (const l of listeners) l();
}

client.onFrame.on(onFrame);
client.onStructure.on(onStructure);
if (client.structure) onStructure({ ...client.structure, fresh: true });

export const telemetry = {
  /** Series for a chart key (see `specKey`), if it is being recorded. */
  series(key: string): Series | undefined { return tracked.get(key)?.series; },
  /** Increments whenever any series changes. */
  get version(): number { return version; },
  /** Forget all recorded history (charts stay). */
  clear(): void { for (const tr of tracked.values()) tr.series.clear(); needBaseline = true; version++; for (const l of listeners) l(); },
  /** Re-take the conservation baseline now. */
  rebaseline(): void { needBaseline = true; },
  subscribe(fn: () => void): () => void { listeners.add(fn); return () => listeners.delete(fn); },
};
