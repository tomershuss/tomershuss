/** Shown when nothing is selected: totals for the whole system and the health of the integration. */
import { useRef } from 'react';
import { useStore } from '../../app/store';
import { fmtDuration, fmtEnergy, fmtLength, fmtMass, fmtNum } from '../../app/units';
import { kindLabel } from '../../physics/analysis';
import type { BodyKind, Diagnostics } from '../../physics/types';
import { KV, Section } from '../components/primitives';
import { Note, ProvenanceLegend, sci } from './format';

const KIND_ORDER: BodyKind[] = ['star', 'blackhole', 'planet', 'dwarf', 'moon', 'asteroid', 'comet', 'spacecraft', 'fragment'];
const INTEGRATOR_NAME: Record<string, string> = { ias15: 'IAS15 (15th order, adaptive)', leapfrog: 'Leapfrog (2nd order, symplectic)', yoshida4: 'Yoshida (4th order, symplectic)', wh: 'Wisdom–Holman (symplectic map)' };

function relError(d: Diagnostics, d0: Diagnostics): { energy: number; angmom: number; drift: number } {
  const scaleE = Math.abs(d0.energy) > 1e-6 * (Math.abs(d0.kinetic) + Math.abs(d0.potential)) ? Math.abs(d0.energy) : Math.abs(d0.kinetic) + Math.abs(d0.potential) || 1;
  const energy = (d.energy + d.eventEnergy - d0.energy - d0.eventEnergy) / scaleE;
  // Orbital angular momentum absorbed as spin by mergers and break-ups is added back, as for energy.
  const tot = (q: Diagnostics) => { const e = q.eventAngularMomentum ?? [0, 0, 0]; return [q.angularMomentum[0] + e[0], q.angularMomentum[1] + e[1], q.angularMomentum[2] + e[2]]; };
  const a = tot(d), a0 = tot(d0);
  const L0 = Math.hypot(a0[0], a0[1], a0[2]);
  const dL = Math.hypot(a[0] - a0[0], a[1] - a0[1], a[2] - a0[2]);
  const drift = Math.hypot(d.centerOfMass[0] - d0.centerOfMass[0], d.centerOfMass[1] - d0.centerOfMass[1], d.centerOfMass[2] - d0.centerOfMass[2]);
  return { energy, angmom: L0 > 0 ? dL / L0 : NaN, drift };
}

export function SystemSummary() {
  const bodies = useStore((s) => s.bodies);
  const diag = useStore((s) => s.diag);
  const diag0 = useStore((s) => s.diag0);
  const stats = useStore((s) => s.stats);
  const units = useStore((s) => s.units);
  const name = useStore((s) => s.universeName);
  const t0 = useRef<{ d0: Diagnostics | null; time: number }>({ d0: null, time: 0 });
  if (t0.current.d0 !== diag0) t0.current = { d0: diag0, time: stats.time };

  const counts = new Map<BodyKind, number>();
  for (const b of bodies) counts.set(b.kind, (counts.get(b.kind) ?? 0) + 1);
  const err = diag && diag0 ? relError(diag, diag0) : null;
  // Uniform centre-of-mass motion is physical; only the departure from it is numerical drift.
  let comDrift = NaN;
  if (diag && diag0 && err && diag0.totalMass > 0) {
    const dt = stats.time - t0.current.time;
    comDrift = Math.hypot(
      diag.centerOfMass[0] - diag0.centerOfMass[0] - diag0.momentum[0] / diag0.totalMass * dt,
      diag.centerOfMass[1] - diag0.centerOfMass[1] - diag0.momentum[1] / diag0.totalMass * dt,
      diag.centerOfMass[2] - diag0.centerOfMass[2] - diag0.momentum[2] / diag0.totalMass * dt,
    );
  }
  const base = stats.integrator.split(' ')[0];

  return (
    <>
      <header className="insp-head">
        <div className="panel-title">System</div>
        <div className="insp-title">{name || 'Universe'}</div>
        <div className="insp-sub dim">Select a body to inspect it. These are totals for everything that has mass.</div>
      </header>
      <div className="insp-body">
        <Section title="Contents">
          {KIND_ORDER.filter((k) => counts.has(k)).map((k) => (
            <KV key={k} prov="input" k={`${kindLabel(k)}${(counts.get(k) ?? 0) > 1 ? 's' : ''}`.replace('Spacecrafts', 'Spacecraft')} v={counts.get(k)} />
          ))}
          {stats.particleCount > 0 && <KV prov="model" k="Massless test particles" v={stats.particleCount.toLocaleString('en-US')} tip="Belts and debris: they feel gravity but exert none, and are integrated with a simpler scheme." />}
          <KV prov="sim" k="Total mass" v={diag ? fmtMass(diag.totalMass, units, 5) : '—'} />
        </Section>
        <Section title="Conserved quantities">
          <KV prov="sim" k="Total energy" v={diag ? fmtEnergy(diag.energy, units, 6) : '—'} tip="Kinetic + potential energy of all massive bodies. Negative for a bound system." />
          <KV prov="sim" k="Relative energy error" v={err ? sci(err.energy) : '—'} tip="Change since the last edit, divided by the starting energy. Energy removed by collisions is added back so only numerical error remains." />
          <KV prov="sim" k="Angular momentum" v={diag ? `${fmtNum(Math.hypot(diag.angularMomentum[0], diag.angularMomentum[1], diag.angularMomentum[2]), 6)} kg·m²/s` : '—'} tip="Magnitude of the total angular momentum about the origin." />
          <KV prov="sim" k="Relative ang. mom. error" v={err ? sci(err.angmom) : '—'} tip="Length of the change of the angular-momentum vector since the last edit, divided by its starting length." />
          <KV prov="sim" k="Linear momentum" v={diag ? `${fmtNum(Math.hypot(diag.momentum[0], diag.momentum[1], diag.momentum[2]), 4)} kg·m/s` : '—'} tip="Near zero when the scenario was set up in its centre-of-mass frame." />
          <KV prov="sim" k="Centre-of-mass drift" v={Number.isFinite(comDrift) ? fmtLength(comDrift, units, 3) : '—'} tip="Departure of the centre of mass from uniform straight-line motion since the last edit. Should stay at round-off level." />
          {diag && diag.dissipated > 0 && <KV prov="model" k="Heat from collisions" v={fmtEnergy(diag.dissipated, units)} tip="Kinetic energy removed by mergers, fragmentation and inelastic bounces." />}
          {diag && diag.eventAngularMomentum && Math.hypot(diag.eventAngularMomentum[0], diag.eventAngularMomentum[1], diag.eventAngularMomentum[2]) > 0 && (
            <KV prov="model" k="Spin from mergers" v={`${fmtNum(Math.hypot(diag.eventAngularMomentum[0], diag.eventAngularMomentum[1], diag.eventAngularMomentum[2]), 4)} kg·m²/s`} tip="Orbital angular momentum that mergers and break-ups turned into spin of the merged bodies (spin is not simulated, so it is booked here)." />
          )}
          {diag && diag.eventEnergy !== 0 && <KV prov="model" k="Energy booked to events" v={fmtEnergy(diag.eventEnergy, units)} tip="Orbital energy removed from the ledger by mergers and disruptions, so the error above still measures only the integrator." />}
        </Section>
        <Section title="Integration">
          <KV prov="input" k="Integrator" v={INTEGRATOR_NAME[base] ?? stats.integrator} />
          {stats.integrator.includes('encounter') && <Note tone="warn">Close encounter: IAS15 has temporarily replaced the Wisdom–Holman map.</Note>}
          <KV prov="sim" k="Current step" v={fmtDuration(Math.abs(stats.dt), units, 4)} tip="Length of the most recent integration step." />
          <KV prov="sim" k="Steps per second" v={fmtNum(stats.stepsPerSecond, 3)} />
          <KV prov="sim" k="Steps taken" v={stats.stepCount.toLocaleString('en-US')} />
          <KV prov="input" k="Physics thread" v={stats.threaded ? 'Web Worker' : 'main thread (fallback)'} />
        </Section>
        <Section title="How to read the markers">
          <ProvenanceLegend />
        </Section>
      </div>
    </>
  );
}
