/** Formatting helpers and small presentational pieces shared by the inspector tabs. */
import { useEffect, useState, type ReactNode } from 'react';
import { AU } from '../../physics/constants';
import type { Vec3 } from '../../physics/types';
import type { Units } from '../../app/store';
import type { Provenance } from '../components/primitives';

/** Re-render the calling component `hz` times per second. */
export function useTick(hz = 8): number {
  const [n, setN] = useState(0);
  useEffect(() => {
    const id = window.setInterval(() => setN((v) => (v + 1) % 1_000_000), 1000 / hz);
    return () => window.clearInterval(id);
  }, [hz]);
  return n;
}

/** Short number for dense tables: 5 significant digits, e-notation outside 1e-3..1e5. */
export function compact(v: number, sig = 5): string {
  if (!Number.isFinite(v)) return Number.isNaN(v) ? '—' : v > 0 ? '∞' : '−∞';
  if (v === 0) return '0';
  const a = Math.abs(v);
  let s: string;
  if (a >= 1e5 || a < 1e-3) s = v.toExponential(sig - 2).replace('e+', 'e');
  else s = v.toPrecision(sig);
  return s.replace('-', '−').replace('e−', 'e−');
}

/** Scientific notation with a real minus sign, for dimensionless errors. */
export function sci(v: number, digits = 2): string {
  if (!Number.isFinite(v)) return '—';
  if (v === 0) return '0';
  return v.toExponential(digits).replace('-', '−').replace('e+', 'e').replace('e−', 'e−');
}

export type VecKind = 'length' | 'speed' | 'accel';

/** A common unit for the three components of a vector, chosen from its magnitude. */
export function vecUnit(mag: number, kind: VecKind, u: Units): { factor: number; label: string } {
  if (kind === 'accel') return { factor: 1, label: 'm/s²' };
  if (kind === 'speed') return u.system === 'si' || mag < 1e3 ? { factor: 1, label: 'm/s' } : { factor: 1e3, label: 'km/s' };
  if (u.system === 'si') return mag < 1e4 ? { factor: 1, label: 'm' } : { factor: 1e3, label: 'km' };
  if (mag < 1e3) return { factor: 1, label: 'm' };
  if (mag < 0.01 * AU) return { factor: 1e3, label: 'km' };
  return { factor: AU, label: 'AU' };
}

const PROV_TIP: Record<Provenance, string> = {
  sim: 'Simulated: integrated state',
  derived: 'Derived exactly from the simulated state',
  model: 'Model estimate beyond point-mass gravity',
  input: 'Parameter you set',
};

/** A vector read-out: label and magnitude on one line, the three components beneath. */
export function VecRow(p: { label: ReactNode; v: Vec3; kind: VecKind; units: Units; prov: Provenance; tip?: string }) {
  const mag = Math.hypot(p.v[0], p.v[1], p.v[2]);
  const { factor, label } = vecUnit(mag, p.kind, p.units);
  return (
    <div className="vec">
      <div className="kv">
        <span className={`prov ${p.prov}`} data-tip={PROV_TIP[p.prov]} data-tip-pos="right" />
        <span className="k" title={p.tip}>{p.label}</span>
        <span className="v">{compact(mag / factor, 6)} {label}</span>
      </div>
      <div className="vec-comps">
        {(['x', 'y', 'z'] as const).map((ax, d) => (
          <span key={ax}><i>{ax}</i>{compact(p.v[d] / factor)}</span>
        ))}
      </div>
    </div>
  );
}

export function Note(p: { children: ReactNode; tone?: 'warn' | 'info' }) {
  return <div className={`insp-note${p.tone === 'warn' ? ' warn' : ''}`}>{p.children}</div>;
}

export function ProvenanceLegend() {
  return (
    <div className="legend">
      <div><span className="prov sim" /><span><b>Simulated</b> — read directly from the integrated positions, velocities and forces.</span></div>
      <div><span className="prov derived" /><span><b>Derived</b> — an exact function of the simulated state (for orbits: the osculating two-body orbit at this instant).</span></div>
      <div><span className="prov model" /><span><b>Model</b> — an estimate that needs physics beyond point-mass gravity (temperature, Roche and Hill limits, stellar relations).</span></div>
      <div><span className="prov input" /><span><b>Input</b> — a parameter of the body or the scenario; edit it and the simulation follows.</span></div>
    </div>
  );
}
