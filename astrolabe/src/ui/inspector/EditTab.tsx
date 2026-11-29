/** Live editor for one body. Every commit goes straight to the physics host and takes effect on the next step. */
import { useState } from 'react';
import * as runtime from '../../app/runtime';
import { client } from '../../app/runtime';
import { useStore } from '../../app/store';
import { LENGTH_UNITS, MASS_UNITS, SPEED_UNITS, pickUnit, type UnitOption } from '../../app/units';
import { L_SUN } from '../../physics/constants';
import { stellarLuminosity, stellarRadius } from '../../physics/analysis';
import type { BodyKind, Vec3 } from '../../physics/types';
import { Button, NumberField, Section, Segmented, Select } from '../components/primitives';
import { bodyReport, type BodyReport } from './report';
import { Note } from './format';

const KINDS: { value: BodyKind; label: string }[] = [
  { value: 'star', label: 'Star' }, { value: 'planet', label: 'Planet' }, { value: 'dwarf', label: 'Dwarf planet' }, { value: 'moon', label: 'Moon' },
  { value: 'asteroid', label: 'Asteroid' }, { value: 'comet', label: 'Comet' }, { value: 'blackhole', label: 'Black hole' },
  { value: 'spacecraft', label: 'Spacecraft' }, { value: 'fragment', label: 'Fragment' },
];
const DENSITY_UNITS: UnitOption[] = [{ id: 'kgm3', label: 'kg/m³', factor: 1 }, { id: 'gcm3', label: 'g/cm³', factor: 1000 }];
const LUM_UNITS: UnitOption[] = [{ id: 'lsun', label: 'L☉', factor: L_SUN }, { id: 'w', label: 'W', factor: 1 }];

function Row(p: { label: string; tip?: string; children: React.ReactNode }) {
  return <div className="form-row"><label title={p.tip}>{p.label}</label>{p.children}</div>;
}

export function EditTab({ r }: { r: BodyReport }) {
  const id = r.info.id;
  const info = r.info;
  const systemUnits = useStore((s) => s.units);
  const [frame, setFrame] = useState<'primary' | 'absolute'>(r.primary ? 'primary' : 'absolute');
  const rel = frame === 'primary' && r.primary && r.rel;
  const pos = rel ? r.rel!.pos : r.pos;
  const vel = rel ? r.rel!.vel : r.vel;
  const [massU, setMassU] = useState(() => {
    if (systemUnits.system === 'si') return 'kg';
    // Largest unit in which the mass is at least 0.01 (the Moon reads 0.0123 M⊕, not 7.3e22 kg).
    let best = MASS_UNITS[0];
    for (const o of MASS_UNITS) if (info.mass >= o.factor * 0.01) best = o;
    return best.id;
  });
  const [radU, setRadU] = useState(() => (info.radius < 1e4 ? 'm' : systemUnits.system !== 'si' && info.radius >= 1e8 ? 'rsun' : 'km'));
  const [denU, setDenU] = useState('kgm3');
  const [posU, setPosU] = useState(() => (systemUnits.system === 'si' ? 'km' : pickUnit(Math.hypot(pos[0], pos[1], pos[2]), [LENGTH_UNITS[1], LENGTH_UNITS[4]]).id));
  const [velU, setVelU] = useState(() => (systemUnits.system === 'si' ? 'm/s' : 'km/s'));
  const [lumU, setLumU] = useState('lsun');

  /** Fresh state at the moment of the edit (the simulation may be running). */
  const now = (): BodyReport => bodyReport(id) ?? r;

  const setPosComp = (d: number, value: number) => {
    const q = now();
    const base: Vec3 = frame === 'primary' && q.primary ? [q.primary.pos[0], q.primary.pos[1], q.primary.pos[2]] : [0, 0, 0];
    const cur: Vec3 = frame === 'primary' && q.rel ? [...q.rel.pos] as Vec3 : [...q.pos] as Vec3;
    cur[d] = value;
    runtime.updateBody(id, { pos: [base[0] + cur[0], base[1] + cur[1], base[2] + cur[2]] });
  };
  const setVelComp = (d: number, value: number) => {
    const q = now();
    const base: Vec3 = frame === 'primary' && q.primary ? [q.primary.vel[0], q.primary.vel[1], q.primary.vel[2]] : [0, 0, 0];
    const cur: Vec3 = frame === 'primary' && q.rel ? [...q.rel.vel] as Vec3 : [...q.vel] as Vec3;
    cur[d] = value;
    runtime.updateBody(id, { vel: [base[0] + cur[0], base[1] + cur[1], base[2] + cur[2]] });
  };

  /** Replace the velocity relative to the primary (or the absolute velocity if there is none). */
  const setRelVel = (f: (q: BodyReport, v: Vec3) => Vec3 | null) => {
    const q = now();
    const base: Vec3 = q.primary ? q.primary.vel : [0, 0, 0];
    const cur: Vec3 = q.rel ? q.rel.vel : q.vel;
    const nv = f(q, cur);
    if (!nv || !nv.every(Number.isFinite)) return;
    runtime.updateBody(id, { vel: [base[0] + nv[0], base[1] + nv[1], base[2] + nv[2]] });
  };
  const scale = (k: number) => setRelVel((_q, v) => [v[0] * k, v[1] * k, v[2] * k]);
  /** Direction of motion; if at rest, a direction perpendicular to the radius in the ecliptic. */
  const direction = (q: BodyReport, v: Vec3): Vec3 => {
    const s = Math.hypot(v[0], v[1], v[2]);
    if (s > 0) return [v[0] / s, v[1] / s, v[2] / s];
    const p = q.rel ? q.rel.pos : q.pos;
    const t: Vec3 = [-p[1], p[0], 0];
    const tm = Math.hypot(t[0], t[1], t[2]) || 1;
    return [t[0] / tm, t[1] / tm, t[2] / tm];
  };
  const circularise = () => setRelVel((q, v) => {
    if (!q.rel || !q.vcirc) return null;
    // Keep the orbital plane and sense: tangential direction = (r × v) × r.
    const p = q.rel.pos;
    let h: Vec3 = [p[1] * v[2] - p[2] * v[1], p[2] * v[0] - p[0] * v[2], p[0] * v[1] - p[1] * v[0]];
    if (Math.hypot(h[0], h[1], h[2]) < 1e-12 * q.rel.dist * (Math.hypot(v[0], v[1], v[2]) || 1)) h = [0, 0, 1];
    const t: Vec3 = [h[1] * p[2] - h[2] * p[1], h[2] * p[0] - h[0] * p[2], h[0] * p[1] - h[1] * p[0]];
    const tm = Math.hypot(t[0], t[1], t[2]);
    if (!(tm > 0)) return null;
    return [t[0] / tm * q.vcirc, t[1] / tm * q.vcirc, t[2] / tm * q.vcirc];
  });
  const toEscape = () => setRelVel((q, v) => {
    if (!q.vescLocal) return null;
    const d = direction(q, v), s = 1.01 * q.vescLocal;
    return [d[0] * s, d[1] * s, d[2] * s];
  });

  const setMass = (m: number) => {
    if (info.kind === 'star' && info.luminosity !== undefined) {
      // Keep user-edited stars self-consistent only when asked: mass alone does not touch radius or luminosity.
    }
    runtime.updateBody(id, { mass: m });
  };
  const applyMainSequence = () => {
    const L = stellarLuminosity(info.mass);
    runtime.updateBody(id, { radius: stellarRadius(info.mass), luminosity: L });
  };

  const changeKind = (k: BodyKind) => {
    if (k === info.kind) return;
    const keep = { pole: info.visual?.pole, rotationPeriod: info.visual?.rotationPeriod, seed: info.visual?.seed };
    if (k === 'star') {
      // A star needs a luminosity and a stellar surface; derive both from the mass (model).
      runtime.updateBody(id, { kind: k, luminosity: info.luminosity || stellarLuminosity(info.mass), visual: { ...keep, style: 'star' } });
    } else if (k === 'blackhole') {
      // Passing the mass makes the host recompute the Schwarzschild radius.
      runtime.updateBody(id, { kind: k, mass: info.mass, luminosity: 0, visual: { ...keep, style: 'blackhole' } });
    } else if (info.kind === 'star' || info.kind === 'blackhole') {
      runtime.updateBody(id, { kind: k, luminosity: 0, visual: { ...keep, style: info.mass > 3e26 ? 'gas' : 'rocky' } });
    } else {
      runtime.updateBody(id, { kind: k });
    }
  };

  const axis = ['x', 'y', 'z'];
  return (
    <>
      <Section title="Identity">
        <Row label="Kind" tip="Changes how the body is drawn and labelled. A black hole’s radius follows its mass.">
          <Select value={info.kind} options={KINDS} onChange={changeKind} />
        </Row>
        <Row label="Colour" tip="Colour of the trail, label and marker.">
          <input type="color" className="color-field" value={/^#[0-9a-f]{6}$/i.test(info.color) ? info.color : '#cccccc'} onChange={(e) => runtime.updateBody(id, { color: e.target.value })} />
        </Row>
      </Section>
      <Section title="Bulk properties">
        <Row label="Mass"><NumberField value={info.mass} onCommit={setMass} units={MASS_UNITS} unitId={massU} onUnit={setMassU} min={0} /></Row>
        <Row label="Radius"><NumberField value={info.radius} onCommit={(v) => runtime.updateBody(id, { radius: v })} units={LENGTH_UNITS.slice(0, 4)} unitId={radU} onUnit={setRadU} min={1e-3} disabled={info.kind === 'blackhole'} /></Row>
        <Row label="Density" tip="Editing density changes the radius at fixed mass.">
          <NumberField
            value={r.density} units={DENSITY_UNITS} unitId={denU} onUnit={setDenU} min={1e-12} disabled={info.kind === 'blackhole' || !(info.mass > 0)}
            onCommit={(rho) => runtime.updateBody(id, { radius: Math.cbrt(3 * info.mass / (4 * Math.PI * rho)) })}
          />
        </Row>
        {info.kind === 'star' || info.luminosity ? (
          <Row label="Luminosity"><NumberField value={info.luminosity ?? 0} onCommit={(v) => runtime.updateBody(id, { luminosity: v })} units={LUM_UNITS} unitId={lumU} onUnit={setLumU} min={0} /></Row>
        ) : (
          <Row label="Bond albedo" tip="Used only for the equilibrium-temperature estimate."><NumberField value={r.albedo} onCommit={(v) => runtime.updateBody(id, { albedo: Math.max(0, Math.min(1, v)) })} min={0} /></Row>
        )}
        {info.kind === 'star' && (
          <div className="row">
            <Button small onClick={applyMainSequence} tip="Set radius and luminosity from main-sequence scaling relations (model)">Main-sequence radius &amp; luminosity</Button>
          </div>
        )}
        {info.kind === 'blackhole' && <Note>A black hole’s radius is its Schwarzschild radius, 2Gm/c², and follows the mass.</Note>}
      </Section>
      <Section
        title="Position and velocity"
        right={r.primary ? (
          <Segmented value={frame} onChange={setFrame} options={[{ value: 'primary', label: `rel. ${r.primary.name}`, tip: 'Components relative to the primary' }, { value: 'absolute', label: 'inertial', tip: 'Components in the simulation frame' }]} />
        ) : undefined}
      >
        {axis.map((ax, d) => (
          <Row key={`p${ax}`} label={`Position ${ax}`}>
            <NumberField value={pos[d]} onCommit={(v) => setPosComp(d, v)} units={LENGTH_UNITS} unitId={posU} onUnit={setPosU} />
          </Row>
        ))}
        <div className="sep" />
        {axis.map((ax, d) => (
          <Row key={`v${ax}`} label={`Velocity ${ax}`}>
            <NumberField value={vel[d]} onCommit={(v) => setVelComp(d, v)} units={SPEED_UNITS} unitId={velU} onUnit={setVelU} />
          </Row>
        ))}
        <div className="edit-actions">
          <Button small onClick={() => scale(0)} tip={r.primary ? `Zero velocity relative to ${r.primary.name}: it falls straight in` : 'Stop'}>Stop</Button>
          <Button small onClick={() => scale(0.5)} tip="Halve the speed">× 0.5</Button>
          <Button small onClick={() => scale(Math.SQRT2)} tip="Multiply the speed by √2 (circular → escape)">× √2</Button>
          <Button small onClick={circularise} disabled={!r.primary} tip="Circular orbit at the current distance, same plane and sense">Circularise</Button>
          <Button small onClick={toEscape} disabled={!r.primary} tip="1.01 × local escape speed, same direction">Escape</Button>
          <Button small onClick={() => scale(-1)} tip="Reverse the direction of motion">Reverse</Button>
        </div>
        <Note>Edits apply immediately, even while the simulation runs. Conservation baselines restart after every edit.</Note>
      </Section>
    </>
  );
}

void client;
