/**
 * Object inspector. Renders content only (the shell provides the panel chrome): fills its
 * container, scrolls internally. Live numbers are refreshed ~8 times a second from the latest
 * physics frame; every read-out carries a provenance marker.
 */
import { useEffect, useRef, useState } from 'react';
import '../styles/instruments.css';
import '../../app/telemetry';
import * as runtime from '../../app/runtime';
import { client } from '../../app/runtime';
import { useStore } from '../../app/store';
import { fmtAccel, fmtAngleDeg, fmtDensity, fmtDuration, fmtEnergy, fmtForce, fmtLength, fmtMass, fmtNum, fmtSpeed, fmtTemperature } from '../../app/units';
import { kindLabel } from '../../physics/analysis';
import { L_SUN } from '../../physics/constants';
import { IconButton, Icons, KV, Section, Tabs } from '../components/primitives';
import { bodyReport, type BodyReport } from './report';
import { compact, Note, useTick, VecRow } from './format';
import { EditTab } from './EditTab';
import { SystemSummary } from './SystemSummary';

type TabId = 'props' | 'orbit' | 'dyn' | 'edit';
let rememberedTab: TabId = 'props';

export function Inspector() {
  const selectedId = useStore((s) => s.selectedId);
  return (
    <div className="insp">
      {selectedId === null ? <SystemSummary /> : <BodyInspector key={selectedId} id={selectedId} />}
    </div>
  );
}

function NameField(p: { id: number; name: string }) {
  const [text, setText] = useState(p.name);
  const focused = useRef(false);
  useEffect(() => { if (!focused.current) setText(p.name); }, [p.name]);
  const commit = () => {
    const t = text.trim();
    if (t && t !== p.name) runtime.updateBody(p.id, { name: t }); else setText(p.name);
  };
  return (
    <input
      className="insp-name" value={text} spellCheck={false} aria-label="Name"
      onFocus={() => { focused.current = true; }}
      onBlur={() => { focused.current = false; commit(); }}
      onChange={(e) => setText(e.target.value)}
      onKeyDown={(e) => { if (e.key === 'Enter' || e.key === 'Escape') { if (e.key === 'Escape') setText(p.name); (e.target as HTMLInputElement).blur(); } e.stopPropagation(); }}
    />
  );
}

function duplicate(r: BodyReport): void {
  const b = client.bodyState(r.info.id);
  if (!b) return;
  let pos = b.pos, vel = b.vel;
  if (r.primary && r.rel && r.el) {
    // Co-orbital copy: rotate the relative state 20° about the orbit normal.
    const h = r.el.h, hm = Math.hypot(h[0], h[1], h[2]);
    if (hm > 0) {
      const n = [h[0] / hm, h[1] / hm, h[2] / hm], a = 20 * Math.PI / 180, c = Math.cos(a), s = Math.sin(a);
      const rot = (v: number[]) => {
        const d = n[0] * v[0] + n[1] * v[1] + n[2] * v[2];
        const cx = n[1] * v[2] - n[2] * v[1], cy = n[2] * v[0] - n[0] * v[2], cz = n[0] * v[1] - n[1] * v[0];
        return [v[0] * c + cx * s + n[0] * d * (1 - c), v[1] * c + cy * s + n[1] * d * (1 - c), v[2] * c + cz * s + n[2] * d * (1 - c)];
      };
      const rp = rot(r.rel.pos), rv = rot(r.rel.vel);
      pos = [r.primary.pos[0] + rp[0], r.primary.pos[1] + rp[1], r.primary.pos[2] + rp[2]];
      vel = [r.primary.vel[0] + rv[0], r.primary.vel[1] + rv[1], r.primary.vel[2] + rv[2]];
    }
  } else {
    pos = [b.pos[0] + 20 * b.radius, b.pos[1], b.pos[2]];
  }
  const taken = new Set(client.bodies.map((q) => q.name));
  let name = `${b.name} copy`;
  for (let k = 2; taken.has(name); k++) name = `${b.name} copy ${k}`;
  runtime.addBody({ name, kind: b.kind, mass: b.mass, radius: b.radius, pos, vel, color: b.color, luminosity: b.luminosity, albedo: b.albedo, visual: b.visual })
    .then((id) => useStore.getState().set({ selectedId: id }));
}

function BodyInspector({ id }: { id: number }) {
  useTick(8);
  const units = useStore((s) => s.units);
  const compareId = useStore((s) => s.compareId);
  const rotating = useStore((s) => s.view.rotating);
  const focusId = useStore((s) => s.focusId);
  const forceLaw = useStore((s) => s.config.forceLaw);
  const [tab, setTabState] = useState<TabId>(rememberedTab);
  const setTab = (t: TabId) => { rememberedTab = t; setTabState(t); };
  const last = useRef<BodyReport | null>(null);
  const fresh = bodyReport(id);
  if (fresh) last.current = fresh;
  const r = fresh ?? last.current;
  if (!r) return <div className="insp-empty dim">Waiting for the first physics frame…</div>;
  const info = r.info;
  const st = useStore.getState();
  const isRot = !!rotating && r.primary !== null && rotating.a === r.primary.id && rotating.b === id;
  const inside = r.roche !== null && r.rel !== null && r.rel.dist < r.roche;

  return (
    <>
      <header className="insp-head">
        <div className="row" style={{ gap: 8 }}>
          <span className="insp-dot" style={{ background: info.color, boxShadow: `0 0 10px ${info.color}66` }} />
          <NameField id={id} name={info.name} />
          <span className="chip">{kindLabel(info.kind)}</span>
        </div>
        <div className="insp-sub">
          {r.primary ? (
            <>
              {r.primary.bound ? 'orbits ' : 'passing '}
              <button type="button" className="link" onClick={() => st.set({ selectedId: r.primary!.id })}>{r.primary.name}</button>
              {r.primary.partnerName ? <> + {r.primary.partnerName} <span className="dim">(barycentre)</span></> : null}
              <span className="dim"> · {fmtLength(r.rel?.dist ?? NaN, units, 4)}</span>
              {!r.primary.bound && <span className="chip warn" style={{ marginLeft: 6 }}>unbound</span>}
            </>
          ) : <span className="dim">dominant body — no primary</span>}
        </div>
        <div className="insp-actions">
          <IconButton tip="Centre the camera here" tipPos="below" active={focusId === id} onClick={() => runtime.focusBody(id, false)}>{Icons.target}</IconButton>
          <IconButton tip="Fly to and frame" tipPos="below" onClick={() => runtime.focusBody(id, true)}>{Icons.expand}</IconButton>
          <IconButton tip={compareId === id ? 'Comparison body (click to clear)' : 'Use as comparison body for pair charts'} tipPos="below" active={compareId === id} onClick={() => st.set({ compareId: compareId === id ? null : id })}>{Icons.chart}</IconButton>
          <IconButton
            tip={r.primary ? (isRot ? 'Leave the co-rotating frame' : `View in the frame co-rotating with ${r.primary.name}`) : 'Co-rotating frame needs a primary'}
            tipPos="below" active={isRot} disabled={!r.primary}
            onClick={() => r.primary && st.setView({ rotating: isRot ? null : { a: r.primary.id, b: id } })}
          >{Icons.orbit}</IconButton>
          <span className="grow" />
          <IconButton tip="Duplicate" tipPos="below" onClick={() => duplicate(r)}>{Icons.copy}</IconButton>
          <IconButton tip="Delete" tipPos="below" onClick={() => { runtime.removeBody(id); st.set({ selectedId: null }); }}>{Icons.trash}</IconButton>
        </div>
      </header>
      <Tabs<TabId>
        value={tab} onChange={setTab}
        options={[{ value: 'props', label: 'Properties' }, { value: 'orbit', label: 'Orbit' }, { value: 'dyn', label: 'Dynamics' }, { value: 'edit', label: 'Edit' }]}
      />
      <div className="insp-body">
        {tab === 'props' && (
          <>
            <Section title="Physical">
              <KV prov="input" k="Mass" v={fmtMass(info.mass, units, 5)} tip="Gravitational mass. Derived from the measured GM for catalogue bodies." />
              <KV prov="input" k="Radius" v={fmtLength(info.radius, units, 5)} tip="Mean radius; used for collisions, Roche disruption and drawing." />
              <KV prov="derived" k="Mean density" v={fmtDensity(r.density, units)} tip="Mass divided by the volume of a sphere of this radius." />
              <KV prov="derived" k="Surface gravity" v={`${fmtAccel(r.gravity, units)}${r.gravity > 0.5 && r.gravity < 500 ? `  (${(r.gravity / 9.80665).toFixed(2)} g)` : ''}`} tip="G m / R² for a non-rotating sphere." />
              <KV prov="derived" k="Escape velocity" v={fmtSpeed(r.vesc, units)} tip="√(2 G m / R): speed needed at the surface to leave this body, ignoring everything else." />
              {info.luminosity ? (
                <>
                  <KV prov="input" k="Luminosity" v={`${fmtNum(info.luminosity / L_SUN, 4)} L☉`} tip="Radiated power. Sets the lighting and every equilibrium temperature." />
                  <KV prov="model" k="Effective temperature" v={fmtTemperature(r.teff ?? NaN)} tip="Black-body temperature that radiates this luminosity from this radius (Stefan–Boltzmann law)." />
                </>
              ) : null}
              {info.kind === 'blackhole' ? (
                <KV prov="derived" k="Schwarzschild radius" v={fmtLength(r.rs ?? NaN, units)} tip="2 G m / c²: the event-horizon radius of a non-rotating black hole. Used as its collision radius." />
              ) : null}
            </Section>
            <Section title="Radiation environment">
              <KV prov="derived" k="Stellar irradiance" v={`${fmtNum(r.irradiance, 4)} W/m²`} tip="Flux from every luminous body at this distance, L / 4πd², summed. Eclipses are ignored." />
              <KV prov="model" k="Equilibrium temperature" v={info.kind === 'star' ? '—' : fmtTemperature(r.teq)} tip="Temperature of a fast-rotating grey sphere that re-radiates what it absorbs. No greenhouse effect or internal heat: Earth comes out near 255 K, not 288 K." />
              <KV prov="input" k="Bond albedo" v={r.albedo.toFixed(3)} tip="Fraction of incoming light reflected. Edit it in the Edit tab." />
            </Section>
            {r.primary && r.rel ? (
              <Section title={`Around ${r.primary.name}`}>
                <KV prov="sim" k="Distance" v={fmtLength(r.rel.dist, units, 6)} tip="Centre-to-centre distance to the primary, from the integrated positions." />
                <KV prov="model" k="Hill radius" v={r.hill !== null ? fmtLength(r.hill, units) : '—'} tip="a(1−e)·(m/3M)^⅓: inside roughly half of this, satellites of this body can stay bound against the primary’s tide." />
                <KV prov="model" k="Roche limit" v={r.roche !== null ? fmtLength(r.roche, units) : '—'} tip="Distance from the primary inside which a self-gravitating body of this density is pulled apart by tides. Coefficient set in Physics." />
                <KV prov="derived" k="Distance / Roche limit" v={r.roche ? <span style={{ color: inside ? 'var(--danger)' : undefined }}>{(r.rel.dist / r.roche).toFixed(2)}×</span> : '—'} tip="Below 1 the body is inside its Roche limit." />
                <KV prov="derived" k="Tidal acceleration" v={r.tidal !== null ? fmtAccel(r.tidal, units) : '—'} tip="2 G M R / d³: difference in the primary’s pull between the near side and the centre of this body." />
                {inside && <Note tone="warn">Inside the Roche limit: a body larger than the strength threshold is being torn apart.</Note>}
              </Section>
            ) : null}
          </>
        )}

        {tab === 'orbit' && (r.primary && r.el && r.rel ? (
          <>
            <Note>
              Osculating elements about <b>{r.primary.name}{r.primary.partnerName ? ` + ${r.primary.partnerName}` : ''}</b>: the Kepler orbit this body would follow from this instant if nothing else existed.
              They wobble because every other body perturbs the real path.
            </Note>
            <Section title="Size and shape" right={<span className={`chip ${r.el.bound ? 'ok' : 'warn'}`}>{r.el.bound ? 'bound' : r.el.e > 1 ? 'hyperbolic' : 'unbound'}</span>}>
              <KV prov="derived" k="Semi-major axis" v={fmtLength(r.el.a, units, 6)} tip="Half the long axis of the ellipse. Negative for an unbound (hyperbolic) orbit." />
              <KV prov="derived" k="Eccentricity" v={r.el.e.toFixed(6)} tip="0 is a circle, below 1 an ellipse, above 1 a hyperbola." />
              <KV prov="derived" k="Periapsis distance" v={fmtLength(r.el.periapsis, units, 6)} tip="Closest approach to the primary’s centre on this orbit." />
              <KV prov="derived" k="Apoapsis distance" v={fmtLength(r.el.apoapsis, units, 6)} tip="Farthest distance from the primary’s centre. Infinite when unbound." />
              <KV prov="derived" k="Orbital period" v={fmtDuration(r.el.period, units, 6)} tip="2π√(a³/μ) with μ = G(M + m)." />
            </Section>
            <Section title="Orientation">
              <KV prov="derived" k="Inclination" v={fmtAngleDeg(r.el.i)} tip="Tilt of the orbit to the ecliptic (the simulation’s reference plane). Above 90° is retrograde." />
              <KV prov="derived" k="Longitude of ascending node" v={fmtAngleDeg(r.el.lonAscNode)} tip="Where the orbit crosses the reference plane going north." />
              <KV prov="derived" k="Argument of periapsis" v={fmtAngleDeg(r.el.argPeri)} tip="Angle from the ascending node to periapsis, in the orbit plane." />
              <KV prov="derived" k="Longitude of periapsis" v={fmtAngleDeg(r.el.lonPeri)} tip="Node longitude + argument of periapsis. Its slow drift is the precession of the orbit." />
              <KV prov="derived" k="True anomaly" v={fmtAngleDeg(r.el.trueAnomaly)} tip="Angle from periapsis to the body’s current position." />
              <KV prov="derived" k="Mean anomaly" v={r.el.bound ? fmtAngleDeg(r.el.meanAnomaly) : '—'} tip="Fraction of the period elapsed since periapsis, as an angle." />
            </Section>
            <Section title="Speed and energy">
              <KV prov="sim" k={`Speed relative to ${r.primary.name}`} v={fmtSpeed(r.rel.speed, units, 6)} />
              <KV prov="derived" k="Circular speed here" v={fmtSpeed(r.vcirc ?? NaN, units, 6)} tip="√(μ/r): speed of a circular orbit at the current distance." />
              <KV prov="derived" k="Escape speed here" v={fmtSpeed(r.vescLocal ?? NaN, units, 6)} tip="√(2μ/r): above this the body is unbound from the primary." />
              {r.vinf !== null && <KV prov="derived" k="Hyperbolic excess speed" v={fmtSpeed(r.vinf, units, 6)} tip="Speed the body keeps after escaping to large distance, √(2ε)." />}
              <KV prov="derived" k="Specific orbital energy" v={`${compact(r.el.energy, 6)} J/kg`} tip="ε = v²/2 − μ/r. Negative means bound." />
              <KV prov="derived" k="Specific angular momentum" v={`${compact(Math.hypot(r.el.h[0], r.el.h[1], r.el.h[2]), 6)} m²/s`} tip="|r × v| relative to the primary." />
            </Section>
          </>
        ) : (
          <Note>This is the dominant body of the system, so it has no primary to orbit. Its motion is the small reflex wobble about the system’s barycentre.</Note>
        ))}

        {tab === 'dyn' && (
          <>
            <Section title="State · inertial frame">
              <VecRow prov="sim" label="Position" v={r.pos} kind="length" units={units} tip="Ecliptic J2000 axes; origin at the scenario’s initial barycentre." />
              <VecRow prov="sim" label="Velocity" v={r.vel} kind="speed" units={units} />
            </Section>
            {r.primary && r.rel ? (
              <Section title={`State · relative to ${r.primary.name}`}>
                <VecRow prov="sim" label="Position" v={r.rel.pos} kind="length" units={units} />
                <VecRow prov="sim" label="Velocity" v={r.rel.vel} kind="speed" units={units} />
              </Section>
            ) : null}
            <Section title="Gravity acting on this body">
              <VecRow prov="sim" label="Acceleration" v={r.acc} kind="accel" units={units} tip="Sum of the pulls of every other body under the active force law (plus the relativistic term when enabled)." />
              <KV prov="derived" k="Net gravitational force" v={fmtForce(r.force, units)} tip="Mass × acceleration." />
              {r.pulls.length > 0 && <div className="pulls-head dim">Strongest individual pulls</div>}
              {r.pulls.map((p) => (
                <KV
                  key={p.id} prov="derived"
                  k={<button type="button" className="link" onClick={() => st.set({ selectedId: p.id })}>{p.name}</button>}
                  v={<>{fmtAccel(p.accel, units)} <span className="dim">{(p.share * 100).toFixed(p.share > 0.0995 ? 1 : 2).padStart(5, ' ')}%</span></>}
                />
              ))}
            </Section>
            <Section title="Energy">
              <KV prov="derived" k="Kinetic energy" v={fmtEnergy(r.ke, units)} tip="½ m v² in the frame where the system’s centre of mass is at rest." />
              <KV prov="derived" k="Potential energy" v={fmtEnergy(r.pe, units)} tip="Sum of this body’s pair potentials with every other body (each pair’s energy is shared, so these do not add up to the system total)." />
              <KV prov="derived" k="Kinetic + potential" v={fmtEnergy(r.ke + r.pe, units)} tip="Negative means the body cannot leave the system without an energy exchange." />
              {r.eorb !== null && r.primary && <KV prov="derived" k={`Orbital energy about ${r.primary.name}`} v={fmtEnergy(r.eorb, units)} tip="Two-body energy: reduced mass × (v²/2 − μ/r)." />}
              {forceLaw !== 'newton' && <Note>Potentials use the active force law ({forceLaw}); orbital elements still assume a 1/r² two-body orbit.</Note>}
            </Section>
          </>
        )}

        {tab === 'edit' && <EditTab r={r} />}
      </div>
    </>
  );
}
