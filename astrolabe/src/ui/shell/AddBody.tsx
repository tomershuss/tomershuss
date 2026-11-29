import { useEffect, useMemo, useState } from 'react';
import { useStore, type BodyTemplate } from '../../app/store';
import * as runtime from '../../app/runtime';
import type { BodyKind, VisualSpec } from '../../physics/types';
import { AU, DEG, L_SUN, M_EARTH, M_JUPITER, M_MOON, M_SUN, R_EARTH, R_JUPITER, R_SUN, TWO_PI } from '../../physics/constants';
import { blackbodyColor, colorToHex, effectiveTemperature, kindLabel, rocheLimit, schwarzschildRadius, stellarLuminosity, stellarRadius } from '../../physics/analysis';
import { elementsToState } from '../../physics/kepler';
import { LENGTH_UNITS, MASS_UNITS, fmtDuration, fmtLength, fmtSpeed, pickUnit } from '../../app/units';
import { Button, Icons, NumberField, Section, Slider, Toggle } from '../components/primitives';
import { useUI } from '../uiStore';
import { freeze } from './actions';

interface Tpl {
  id: string;
  label: string;
  name: string;
  kind: BodyKind;
  mass: number;
  radius: number;
  color: string;
  style: string;
  luminosity?: number;
  /** CSS background for the picker swatch. */
  swatch: string;
  /** How radius follows mass when "auto" is on. */
  relation: 'star' | 'blackhole' | 'density';
}

const TEMPLATES: Tpl[] = [
  { id: 'sun', label: 'Sun-like star', name: 'Star', kind: 'star', mass: M_SUN, radius: R_SUN, color: '#ffd27a', style: 'star', luminosity: L_SUN, swatch: 'radial-gradient(circle at 40% 35%, #fff6d8, #ffc24a 55%, #d9791a)', relation: 'star' },
  { id: 'dwarf', label: 'Red dwarf', name: 'Red dwarf', kind: 'star', mass: 0.2 * M_SUN, radius: stellarRadius(0.2 * M_SUN), color: '#ff8a5c', style: 'star', luminosity: stellarLuminosity(0.2 * M_SUN), swatch: 'radial-gradient(circle at 40% 35%, #ffd0a8, #ff7a45 55%, #a62c12)', relation: 'star' },
  { id: 'giant', label: 'Gas giant', name: 'Gas giant', kind: 'planet', mass: M_JUPITER, radius: R_JUPITER, color: '#d9b38c', style: 'gas', swatch: 'linear-gradient(175deg, #e9cfa8 0 22%, #b98a5e 22% 38%, #ead9bb 38% 55%, #a8744c 55% 70%, #dcc19b 70%)', relation: 'density' },
  { id: 'earth', label: 'Earth-like', name: 'Terra', kind: 'planet', mass: M_EARTH, radius: R_EARTH, color: '#6ea8ff', style: 'earth', swatch: 'radial-gradient(circle at 38% 34%, #9fd0ff, #2f6fd0 55%, #123a78)', relation: 'density' },
  { id: 'moon', label: 'Moon', name: 'Moon', kind: 'moon', mass: M_MOON, radius: 1.7374e6, color: '#cfcfcf', style: 'moon', swatch: 'radial-gradient(circle at 38% 34%, #f1f1f1, #9c9c9c 60%, #555)', relation: 'density' },
  { id: 'asteroid', label: 'Asteroid', name: 'Asteroid', kind: 'asteroid', mass: 2.6e18, radius: 6.0e4, color: '#a79a8b', style: 'rocky', swatch: 'radial-gradient(circle at 38% 34%, #c9bcab, #7d7265 60%, #3d372f)', relation: 'density' },
  { id: 'comet', label: 'Comet', name: 'Comet', kind: 'comet', mass: 2.2e14, radius: 5.5e3, color: '#9fe8ff', style: 'comet', swatch: 'radial-gradient(circle at 60% 60%, #eaffff, #7fdcff 40%, rgba(127,220,255,0.15) 72%)', relation: 'density' },
  { id: 'bh', label: 'Black hole', name: 'Black hole', kind: 'blackhole', mass: 10 * M_SUN, radius: 29532, color: '#b79cff', style: 'blackhole', swatch: 'radial-gradient(circle, #000 42%, #ffb454 46%, #7a3b12 62%, #000 74%)', relation: 'blackhole' },
  { id: 'probe', label: 'Spacecraft', name: 'Probe', kind: 'spacecraft', mass: 1000, radius: 5, color: '#9fe8ff', style: 'metal', swatch: 'linear-gradient(135deg, #e8f4ff, #7f93a8 55%, #39475a)', relation: 'density' },
];

/** Largest mass unit in which the value is at least 0.01. */
function massUnitFor(m: number): string {
  let best = MASS_UNITS[0];
  for (const u of MASS_UNITS) if (m >= u.factor * 0.01) best = u;
  return best.id;
}

function uniqueName(base: string): string {
  const names = new Set(useStore.getState().bodies.map((b) => b.name));
  if (!names.has(base)) return base;
  for (let k = 2; k < 10000; k++) if (!names.has(`${base} ${k}`)) return `${base} ${k}`;
  return `${base} ${Date.now()}`;
}

function visualFor(t: Tpl, seed: number): VisualSpec {
  const v: VisualSpec = { style: t.style, seed };
  if (t.id === 'earth') { v.clouds = 0.5; v.atmosphere = { color: '#5d9bff', density: 0.9, height: 0.025, sunset: '#ff8a4a' }; v.rotationPeriod = 86164; }
  if (t.id === 'giant') { v.atmosphere = { color: '#e6c9a3', density: 0.35, height: 0.012 }; v.rotationPeriod = 36000; }
  return v;
}

export function AddBody() {
  const bodies = useStore((s) => s.bodies);
  const selectedId = useStore((s) => s.selectedId);
  const units = useStore((s) => s.units);
  const config = useStore((s) => s.config);
  const launch = useStore((s) => s.launch);
  const tool = useStore((s) => s.tool);
  const [tplId, setTplId] = useState('earth');
  const tpl = TEMPLATES.find((t) => t.id === tplId)!;
  const [name, setName] = useState(tpl.name);
  const [mass, setMass] = useState(tpl.mass);
  const [radius, setRadius] = useState(tpl.radius);
  const [color, setColor] = useState(tpl.color);
  const [luminosity, setLuminosity] = useState<number | undefined>(tpl.luminosity);
  const [auto, setAuto] = useState(true);
  const [massUnit, setMassUnit] = useState(massUnitFor(tpl.mass));
  const [radiusUnit, setRadiusUnit] = useState('km');
  const [parentChoice, setParentChoice] = useState<number | 'auto'>('auto');
  const [distance, setDistance] = useState(AU);
  const [distTouched, setDistTouched] = useState(false);
  const [distUnit, setDistUnit] = useState('au');
  const [ecc, setEcc] = useState(0);
  const [inc, setInc] = useState(0);
  const [retro, setRetro] = useState(false);

  const heaviest = useMemo(() => bodies.reduce<typeof bodies[number] | null>((a, b) => (!a || b.mass > a.mass ? b : a), null), [bodies]);
  const parent = parentChoice === 'auto'
    ? (bodies.find((b) => b.id === selectedId) ?? heaviest)
    : (bodies.find((b) => b.id === parentChoice) ?? heaviest);
  const parentOptions = useMemo(() => [...bodies].filter((b) => b.gen === 0).sort((a, b) => b.mass - a.mass).slice(0, 80), [bodies]);

  const applyTemplate = (t: Tpl) => {
    setTplId(t.id); setName(t.name); setMass(t.mass); setRadius(t.radius); setColor(t.color); setLuminosity(t.luminosity); setAuto(true);
    setMassUnit(massUnitFor(t.mass));
    setRadiusUnit(t.radius >= 1e5 ? 'km' : t.radius >= 1e3 ? 'km' : 'm');
    setDistTouched(false);
  };

  /** Model relations that tie radius (and luminosity, colour) to mass. */
  const derive = (m: number) => {
    if (tpl.relation === 'star') {
      const R = stellarRadius(m), L = stellarLuminosity(m);
      setRadius(R); setLuminosity(L);
      setColor(L > 0 ? colorToHex(blackbodyColor(effectiveTemperature(L, R))) : '#8b4a2b');
    } else if (tpl.relation === 'blackhole') {
      setRadius(schwarzschildRadius(config.G, m, config.cScale > 0 ? config.cScale : 1));
    } else {
      setRadius(tpl.radius * Math.cbrt(m / tpl.mass));
    }
  };
  const commitMass = (m: number) => { setMass(m); if (auto || tpl.relation === 'blackhole') derive(m); };
  useEffect(() => { if (tpl.relation === 'blackhole') derive(mass); /* keep the horizon consistent with G and c */ // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [config.G, config.cScale, tplId]);

  // A sensible default distance for the chosen parent, until the user types one.
  useEffect(() => {
    if (distTouched || !parent) return;
    let d: number;
    if (parent.kind === 'star' || parent.kind === 'blackhole') d = tpl.kind === 'star' || tpl.kind === 'blackhole' ? 5 * AU : AU;
    else d = Math.max(parent.radius * (tpl.kind === 'spacecraft' ? 1.6 : 12), (parent.radius + radius) * 1.5);
    if (parent.kind === 'blackhole') d = Math.max(d, parent.radius * 50);
    setDistance(d);
    setDistUnit(pickUnit(d, LENGTH_UNITS.filter((u) => u.id === 'km' || u.id === 'au')).id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [parent?.id, tplId, distTouched]);

  const mu = parent ? config.G * (parent.mass + mass) : 0;
  const a = distance / (1 - Math.min(ecc, 0.99));
  const vPeri = mu > 0 ? Math.sqrt(mu * (1 + ecc) / distance) : 0;
  const period = mu > 0 ? TWO_PI * Math.sqrt(a * a * a / mu) : Infinity;
  const tooClose = parent ? distance <= parent.radius + radius : false;
  const roche = parent && config.roche && radius >= config.rocheMinRadius && tpl.kind !== 'blackhole' && tpl.kind !== 'spacecraft' && mass < 0.5 * parent.mass
    ? rocheLimit(config.rocheCoefficient, parent.mass, mass, radius) : 0;
  const template: BodyTemplate = { name: name.trim() || tpl.name, kind: tpl.kind, mass, radius, color, style: tpl.style, luminosity };

  const place = async () => {
    if (!parent) return;
    // Read the parent's state from a paused frame: at high time-warp a live frame is already stale.
    const resume = await freeze();
    const ps = runtime.client.bodyState(parent.id);
    if (!ps) { resume(); return; }
    const phase = Math.random() * TWO_PI;
    const incRad = (retro ? 180 - inc : inc) * DEG;
    const s = elementsToState({ a, e: Math.min(ecc, 0.99), i: incRad, lonAscNode: phase, argPeri: Math.random() * TWO_PI, trueAnomaly: 0 }, mu);
    const body = {
      name: uniqueName(template.name), kind: tpl.kind, mass, radius, color, luminosity: luminosity && luminosity > 0 ? luminosity : undefined,
      albedo: tpl.kind === 'star' ? undefined : 0.3,
      visual: visualFor(tpl, Math.floor(Math.random() * 1e6)),
      pos: [ps.pos[0] + s.pos[0], ps.pos[1] + s.pos[1], ps.pos[2] + s.pos[2]] as [number, number, number],
      vel: [ps.vel[0] + s.vel[0], ps.vel[1] + s.vel[1], ps.vel[2] + s.vel[2]] as [number, number, number],
    };
    const id = await runtime.addBody(body);
    resume();
    useStore.getState().set({ selectedId: id });
    useUI.getState().notify(`Added ${body.name} in orbit around ${parent.name}`, { kind: 'ok' });
  };

  const armLaunch = () => {
    const st = useStore.getState();
    st.setLaunch({ template: { ...template, name: uniqueName(template.name) } });
    st.set({ tool: 'launch' });
  };

  return (
    <div className="left-body" data-tour="add">
      <div className="left-scroll">
        <Section title="Template">
          <div className="tpl-grid">
            {TEMPLATES.map((t) => (
              <button type="button" key={t.id} className={`tpl${t.id === tplId ? ' on' : ''}`} onClick={() => applyTemplate(t)} aria-pressed={t.id === tplId}>
                <span className="orb" style={{ background: t.swatch }} />{t.label}
              </button>
            ))}
          </div>
        </Section>
        <Section title="Properties">
          <div className="form-row">
            <label htmlFor="add-name">Name</label>
            <div className="row" style={{ gap: 4 }}>
              <input id="add-name" className="field grow" value={name} spellCheck={false} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.stopPropagation()} />
              <input type="color" className="color-field" value={color} onChange={(e) => setColor(e.target.value)} title="Trail and label colour" aria-label="Colour" />
            </div>
          </div>
          <div className="form-row">
            <label>Mass</label>
            <NumberField value={mass} onCommit={commitMass} units={MASS_UNITS} unitId={massUnit} onUnit={setMassUnit} min={0} />
          </div>
          <div className="form-row">
            <label>Radius</label>
            <NumberField value={radius} onCommit={(r) => { setRadius(r); setAuto(false); }} units={LENGTH_UNITS} unitId={radiusUnit} onUnit={setRadiusUnit} min={1e-3} disabled={tpl.relation === 'blackhole'} />
          </div>
          {tpl.relation !== 'blackhole' && (
            <Toggle checked={auto} onChange={(v) => { setAuto(v); if (v) derive(mass); }} label={tpl.relation === 'star' ? 'Radius, luminosity and colour follow mass' : 'Radius follows mass (constant density)'} />
          )}
          <div className="hint">
            <span className="prov model" style={{ marginRight: 6 }} />
            {tpl.relation === 'star' && (luminosity && luminosity > 0
              ? `Main-sequence scaling: ${(luminosity / L_SUN).toPrecision(3)} L☉, ${Math.round(effectiveTemperature(luminosity, radius)).toLocaleString('en-US')} K.`
              : 'Below 0.075 M☉ hydrogen fusion cannot start: this is a brown dwarf and emits no light here.')}
            {tpl.relation === 'blackhole' && `Radius is the Schwarzschild radius 2GM/c² = ${fmtLength(radius, units, 3)}. Anything touching it is absorbed.`}
            {tpl.relation === 'density' && `${kindLabel(tpl.kind)} with mean density ${Math.round(mass / ((4 / 3) * Math.PI * radius ** 3)).toLocaleString('en-US')} kg/m³.`}
          </div>
        </Section>
        <Section title="Place in orbit">
          <div className="form-row">
            <label htmlFor="add-parent">Around</label>
            <select id="add-parent" className="field" value={String(parentChoice)} onChange={(e) => { setParentChoice(e.target.value === 'auto' ? 'auto' : Number(e.target.value)); setDistTouched(false); }}>
              <option value="auto">{selectedId !== null && bodies.some((b) => b.id === selectedId) ? `Selected: ${bodies.find((b) => b.id === selectedId)!.name}` : `Heaviest: ${heaviest?.name ?? '—'}`}</option>
              {parentOptions.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
            </select>
          </div>
          <div className="form-row">
            <label>{ecc > 0 ? 'Periapsis' : 'Distance'}</label>
            <NumberField value={distance} onCommit={(d) => { setDistance(d); setDistTouched(true); }} units={LENGTH_UNITS} unitId={distUnit} onUnit={setDistUnit} min={1} />
          </div>
          <div className="form-row">
            <label>Eccentricity</label>
            <div className="row"><Slider value={ecc} min={0} max={0.95} step={0.01} onChange={setEcc} /><span className="num dim" style={{ width: 34, textAlign: 'right' }}>{ecc.toFixed(2)}</span></div>
          </div>
          <div className="form-row">
            <label>Inclination</label>
            <div className="row"><Slider value={inc} min={0} max={90} step={1} onChange={setInc} /><span className="num dim" style={{ width: 34, textAlign: 'right' }}>{inc.toFixed(0)}°</span></div>
          </div>
          <Toggle checked={retro} onChange={setRetro} label="Retrograde" />
          <div className="hint num">
            <span className="prov derived" style={{ marginRight: 6 }} />
            {parent ? `${fmtSpeed(vPeri, units, 3)} · period ${fmtDuration(period, units, 3)}` : 'No body to orbit yet'}
          </div>
          {tooClose && <div className="hint warn">That distance is inside {parent?.name}: the new body would merge immediately.</div>}
          {!tooClose && roche > 0 && distance < roche && <div className="hint warn">Inside the Roche limit ({fmtLength(roche, units, 3)}): tides will tear it apart.</div>}
          <Button variant="primary" className="block" onClick={() => { void place(); }} disabled={!parent || tooClose}>{Icons.plus} Add {template.name} around {parent?.name ?? '…'}</Button>
        </Section>
        <Section title="Or launch with the mouse">
          <div className="hint">Arms the Launch tool with this body. Press on the view where it should start, drag to set direction and speed, release to launch. A dashed line previews the N-body trajectory.</div>
          <div className="form-row">
            <label>Speed per pixel</label>
            <div className="row"><Slider value={launch.speedPerPixel} min={1} max={1e5} log onChange={(v) => useStore.getState().setLaunch({ speedPerPixel: v })} /><span className="num dim" style={{ width: 62, textAlign: 'right', whiteSpace: 'nowrap' }}>{fmtSpeed(launch.speedPerPixel, units, 2)}</span></div>
          </div>
          <Toggle checked={launch.relative} onChange={(v) => useStore.getState().setLaunch({ relative: v })} label="Velocity relative to the dominant body" />
          <Button className="block" active={tool === 'launch'} onClick={armLaunch}>{Icons.launch} {tool === 'launch' ? 'Launch tool armed: drag on the view' : `Launch ${template.name} with the mouse`}</Button>
        </Section>
      </div>
    </div>
  );
}
