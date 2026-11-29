/**
 * Physics settings. Content for a ~330 px popover; the shell provides the chrome.
 * Every change is sent to the physics host immediately and takes effect on the next step.
 */
import { useState } from 'react';
import '../styles/instruments.css';
import * as runtime from '../../app/runtime';
import { useStore } from '../../app/store';
import { LENGTH_UNITS, TIME_UNITS, fmtNum } from '../../app/units';
import { C_LIGHT, G_SI } from '../../physics/constants';
import { DEFAULT_CONFIG, type CollisionMode, type ForceLaw, type IntegratorKind } from '../../physics/types';
import { Button, NumberField, Section, Segmented, Select, Slider, Toggle } from '../components/primitives';
import { Hint, SetRow, SliderRow } from './common';

const LAW_TEXT: Record<ForceLaw, string> = {
  newton: 'F = G m₁m₂ / r². The inverse-square law: bound orbits are closed ellipses.',
  power: 'F = G m₁m₂ r₀ⁿ⁻² / rⁿ. Matches Newton at the reference distance r₀ and differs everywhere else.',
  yukawa: 'F = G m₁m₂ e^(−r/λ) (1/r² + 1/λr). Newtonian up close, exponentially screened beyond λ.',
};

const INTEGRATORS: { value: IntegratorKind; label: string; text: string }[] = [
  { value: 'auto', label: 'Automatic', text: 'IAS15 for up to 96 bodies, leapfrog above that.' },
  { value: 'ias15', label: 'IAS15 — adaptive, 15th order', text: 'Machine-precision accuracy and a step that shrinks automatically in close encounters. The reference choice.' },
  { value: 'leapfrog', label: 'Leapfrog — symplectic, 2nd order', text: 'Fast and time-reversible; energy error stays bounded but orbital phase drifts. Best for hundreds of bodies.' },
  { value: 'yoshida4', label: 'Yoshida — symplectic, 4th order', text: 'Three leapfrog sub-steps per step; much smaller error than leapfrog at similar cost.' },
  { value: 'wh', label: 'Wisdom–Holman — planetary map', text: 'Exact Kepler motion about one dominant star plus planet–planet kicks. For long runs of planets without moons; hands over to IAS15 during encounters.' },
];
const ACTIVE_NAME: Record<string, string> = { ias15: 'IAS15', leapfrog: 'Leapfrog', yoshida4: 'Yoshida 4', wh: 'Wisdom–Holman' };

const COLLISION_TEXT: Record<CollisionMode, string> = {
  merge: 'Touching bodies merge, conserving mass and momentum. The lost kinetic energy is booked as heat.',
  fragment: 'Energetic impacts shed fragments following a simplified catastrophic-disruption scaling law (model); gentle ones merge.',
  bounce: 'Hard spheres rebound with the chosen restitution.',
  none: 'Bodies pass through each other as point masses.',
};

const mult = (v: number): string => `${v >= 10 ? v.toFixed(1) : v >= 1 ? v.toFixed(2) : v.toPrecision(2)}×`;

export function PhysicsPanel() {
  const cfg = useStore((s) => s.config);
  const active = useStore((s) => s.stats.integrator);
  const set = runtime.setConfig;
  const [r0U, setR0U] = useState('au');
  const [lamU, setLamU] = useState('au');
  const [softU, setSoftU] = useState('km');
  const [maxU, setMaxU] = useState('d');
  const [whU, setWhU] = useState('d');
  const [minU, setMinU] = useState('h');
  const [minRU, setMinRU] = useState('km');
  const gMult = cfg.G / G_SI;
  const integ = INTEGRATORS.find((i) => i.value === cfg.integrator) ?? INTEGRATORS[0];
  const activeBase = active.split(' ')[0];
  const fallback = active.includes('encounter');
  const mismatch = cfg.integrator !== 'auto' && activeBase !== cfg.integrator;
  const exponentNote = cfg.exponent === 2 ? 'n = 2 is Newton.' : cfg.exponent >= 3 ? 'n ≥ 3: circular orbits are unstable — bodies spiral in or escape.' : cfg.exponent < 2 ? 'n < 2: gravity reaches farther; orbits precess backwards into rosettes.' : 'n > 2: gravity falls off faster; orbits precess forwards into rosettes.';

  return (
    <div className="settings">
      <Section title="Gravity">
        <SliderRow label="Gravitational constant" tip="Multiplier on the measured value 6.6743 × 10⁻¹¹ m³ kg⁻¹ s⁻²." value={`${mult(gMult)} G`}>
          <Slider value={Math.max(0.01, Math.min(100, gMult))} min={0.01} max={100} log onChange={(v) => set({ G: G_SI * Number(v.toPrecision(3)) })} />
        </SliderRow>
        <SetRow label="Exact multiplier">
          <div className="row" style={{ gap: 6 }}>
            <NumberField value={gMult} onCommit={(v) => v > 0 && set({ G: G_SI * v })} min={1e-9} width={110} />
            <Button small onClick={() => set({ G: G_SI })} disabled={gMult === 1} tip="Back to the measured value">Reset</Button>
          </div>
        </SetRow>
        <SetRow label="Force law" wide>
          <Segmented<ForceLaw>
            value={cfg.forceLaw} onChange={(v) => set({ forceLaw: v })}
            options={[{ value: 'newton', label: 'Newton 1/r²' }, { value: 'power', label: 'Power law 1/rⁿ' }, { value: 'yukawa', label: 'Yukawa' }]}
          />
        </SetRow>
        <Hint>{LAW_TEXT[cfg.forceLaw]}</Hint>
        {cfg.forceLaw === 'power' && (
          <>
            <SliderRow label="Exponent n" value={cfg.exponent.toFixed(2)}>
              <Slider value={cfg.exponent} min={1} max={3} step={0.01} onChange={(v) => set({ exponent: Number(v.toFixed(2)) })} />
            </SliderRow>
            <SetRow label="Reference distance r₀" tip="Distance at which the force equals Newton’s.">
              <NumberField value={cfg.refLength} onCommit={(v) => set({ refLength: v })} units={LENGTH_UNITS} unitId={r0U} onUnit={setR0U} min={1} />
            </SetRow>
            <Hint>{exponentNote}</Hint>
          </>
        )}
        {cfg.forceLaw === 'yukawa' && (
          <SetRow label="Screening length λ">
            <NumberField value={cfg.yukawaLength} onCommit={(v) => set({ yukawaLength: v })} units={LENGTH_UNITS} unitId={lamU} onUnit={setLamU} min={1} />
          </SetRow>
        )}
        {cfg.forceLaw !== 'newton' && <Hint>Bertrand’s theorem: only F ∝ 1/r² and F ∝ r make every bound orbit a closed curve. Orbital elements in the inspector still assume 1/r².</Hint>}
      </Section>

      <Section title="General relativity">
        <SetRow label="Post-Newtonian correction" tip="Adds the first-order relativistic term from every body heavier than 10²⁸ kg (stars, black holes).">
          <Toggle checked={cfg.gr} onChange={(v) => set({ gr: v })} />
        </SetRow>
        <SliderRow label="Speed of light" tip="Lowering c exaggerates relativistic effects so the precession becomes visible within a few orbits." value={cfg.cScale === 1 ? 'c (real)' : `${fmtNum(cfg.cScale, 2)} c = ${fmtNum(C_LIGHT * cfg.cScale / 1000, 3)} km/s`}>
          <Slider value={Math.max(0.001, Math.min(1, cfg.cScale))} min={0.001} max={1} log disabled={!cfg.gr} onChange={(v) => set({ cScale: v > 0.97 ? 1 : Number(v.toPrecision(2)) })} />
        </SliderRow>
        <Hint tone="model">Approximation: first order in v²/c² (Schwarzschild term). Reproduces Mercury’s 43″ per century; not valid near an event horizon, and no gravitational waves.</Hint>
      </Section>

      <Section title="Integrator">
        <Select<IntegratorKind> value={cfg.integrator} onChange={(v) => set({ integrator: v })} options={INTEGRATORS.map((i) => ({ value: i.value, label: i.label }))} />
        <Hint>{integ.text}</Hint>
        <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
          <span className="dim" style={{ fontSize: 'var(--fs-sm)' }}>Running now</span>
          <span className={`chip ${fallback || mismatch ? 'warn' : 'cool'}`}>{ACTIVE_NAME[activeBase] ?? active}{fallback ? ' · encounter' : ''}</span>
        </div>
        {mismatch && !fallback && cfg.integrator === 'wh' && <Hint tone="warn">Wisdom–Holman needs Newtonian gravity, no softening and one body holding over 90 % of the mass. IAS15 is running instead.</Hint>}
      </Section>

      <Section title="Collisions and tides">
        <SetRow label="On contact" wide>
          <Segmented<CollisionMode>
            value={cfg.collisions} onChange={(v) => set({ collisions: v })}
            options={[{ value: 'merge', label: 'Merge' }, { value: 'fragment', label: 'Fragment' }, { value: 'bounce', label: 'Bounce' }, { value: 'none', label: 'Ignore' }]}
          />
        </SetRow>
        <Hint tone={cfg.collisions === 'fragment' ? 'model' : undefined}>{COLLISION_TEXT[cfg.collisions]}</Hint>
        {cfg.collisions === 'bounce' && (
          <SliderRow label="Restitution" tip="1 = perfectly elastic, 0 = the bodies stop relative to each other along the line of centres." value={cfg.restitution.toFixed(2)}>
            <Slider value={cfg.restitution} min={0} max={1} step={0.01} onChange={(v) => set({ restitution: Number(v.toFixed(2)) })} />
          </SliderRow>
        )}
        <SetRow label="Roche disruption" tip="A self-gravitating body inside the Roche limit of a heavier one is replaced by fragments; the tidal field then shears them into an arc or ring.">
          <Toggle checked={cfg.roche} onChange={(v) => set({ roche: v })} />
        </SetRow>
        {cfg.roche && (
          <>
            <SetRow label="Body strength" tip="Roche coefficient: 2.44 for a fluid body that deforms freely, 1.26 for a rigid sphere." wide>
              <Segmented value={Math.abs(cfg.rocheCoefficient - 2.44) < 0.01 ? 'fluid' : Math.abs(cfg.rocheCoefficient - 1.26) < 0.01 ? 'rigid' : 'custom'} onChange={(v) => v !== 'custom' && set({ rocheCoefficient: v === 'fluid' ? 2.44 : 1.26 })} options={[{ value: 'fluid', label: 'Fluid · 2.44' }, { value: 'rigid', label: 'Rigid · 1.26' }, ...(Math.abs(cfg.rocheCoefficient - 2.44) < 0.01 || Math.abs(cfg.rocheCoefficient - 1.26) < 0.01 ? [] : [{ value: 'custom', label: `Custom · ${cfg.rocheCoefficient.toFixed(2)}` }])]} />
            </SetRow>
            <SliderRow label="Fragments per disruption" value={String(cfg.rocheFragments)}>
              <Slider value={cfg.rocheFragments} min={4} max={48} step={1} onChange={(v) => set({ rocheFragments: Math.round(v) })} />
            </SliderRow>
            <Hint tone="model">Model: d = C · R · (M/m)^⅓. Real bodies deform and shed mass gradually; here disruption is one event.</Hint>
          </>
        )}
        <SliderRow label="Debris particles" tip="Massless particles spawned by disruptions and fragmenting impacts. They follow gravity but exert none." value={String(cfg.debrisParticles)}>
          <Slider value={cfg.debrisParticles} min={0} max={2000} step={50} onChange={(v) => set({ debrisParticles: Math.round(v) })} />
        </SliderRow>
      </Section>

      <Section title="Advanced accuracy" defaultOpen={false}>
        <SliderRow label="Symplectic step η" tip="Leapfrog and Yoshida take steps no longer than η × the shortest pair dynamical time (rounded down to a power of two seconds). Smaller is more accurate and slower." value={cfg.eta.toPrecision(2)}>
          <Slider value={cfg.eta} min={0.002} max={0.2} log onChange={(v) => set({ eta: Number(v.toPrecision(2)) })} />
        </SliderRow>
        <SliderRow label="IAS15 precision ε" tip="Dimensionless accuracy parameter of the adaptive step. 10⁻⁹ gives round-off-level error; larger values trade accuracy for speed." value={cfg.ias15Epsilon.toExponential(0).replace('e-', ' × 10⁻').replace(/^1 × /, '')}>
          <Slider value={cfg.ias15Epsilon} min={1e-12} max={1e-5} log onChange={(v) => set({ ias15Epsilon: Number(v.toPrecision(1)) })} />
        </SliderRow>
        <SetRow label="Maximum step" tip="Upper limit for any integration step. 0 = no limit.">
          <NumberField value={cfg.maxStep} onCommit={(v) => set({ maxStep: Math.max(0, v) })} units={TIME_UNITS} unitId={maxU} onUnit={setMaxU} min={0} />
        </SetRow>
        <SetRow label="Minimum step" tip="Floor on the leapfrog / Yoshida step. 0 = none. Speeds up crowded systems by refusing to resolve the closest encounters.">
          <NumberField value={cfg.minStep ?? 0} onCommit={(v) => set({ minStep: Math.max(0, v) })} units={TIME_UNITS} unitId={minU} onUnit={setMinU} min={0} />
        </SetRow>
        {(cfg.minStep ?? 0) > 0 && <Hint tone="warn">A minimum step reduces accuracy: close encounters shorter than it are under-resolved, so energy is no longer conserved through them. Set it to 0 for trustworthy results.</Hint>}
        <SetRow label="WH map step" tip="Fixed step of the planetary map. 0 = automatic: 1/25 of the shortest periapsis period.">
          <NumberField value={cfg.whStep} onCommit={(v) => set({ whStep: Math.max(0, v) })} units={TIME_UNITS} unitId={whU} onUnit={setWhU} min={0} />
        </SetRow>
        <SetRow label="Softening length" tip="Plummer softening: the force uses √(r² + ε²). Suppresses the singularity in close passes at the cost of weakening gravity at short range. 0 = exact point masses.">
          <NumberField value={cfg.softening} onCommit={(v) => set({ softening: Math.max(0, v) })} units={LENGTH_UNITS} unitId={softU} onUnit={setSoftU} min={0} />
        </SetRow>
        <SetRow label="Min. tidal radius" tip="Bodies smaller than this radius are held together by material strength and never tidally disrupt.">
          <NumberField value={cfg.rocheMinRadius} onCommit={(v) => set({ rocheMinRadius: Math.max(0, v) })} units={LENGTH_UNITS.slice(0, 2)} unitId={minRU} onUnit={setMinRU} min={0} />
        </SetRow>
        <SliderRow label="Test-particle step" tip="Step parameter for massless particles (belts, debris). They are integrated with a simpler scheme than the massive bodies." value={cfg.particleEta.toPrecision(2)}>
          <Slider value={cfg.particleEta} min={0.01} max={0.3} log onChange={(v) => set({ particleEta: Number(v.toPrecision(2)) })} />
        </SliderRow>
        <SliderRow label="Maximum massive bodies" tip="Fragmentation stops creating bodies beyond this count." value={String(cfg.maxBodies)}>
          <Slider value={cfg.maxBodies} min={50} max={1200} step={50} onChange={(v) => set({ maxBodies: Math.round(v) })} />
        </SliderRow>
      </Section>

      <div className="settings-foot">
        <Button small onClick={() => set({ ...DEFAULT_CONFIG })} tip="Restore every physics setting to its default">Reset physics to defaults</Button>
      </div>
    </div>
  );
}
