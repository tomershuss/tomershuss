/** Camera and visualisation settings. Content for a ~330 px popover; the shell provides the chrome. */
import '../styles/instruments.css';
import { client } from '../../app/runtime';
import { useStore, DEFAULT_VIEW, type ScaleMode } from '../../app/store';
import { Button, Section, Segmented, Select, Slider, Toggle } from '../components/primitives';
import { bodyReport } from '../inspector/report';
import { Hint, SetRow, SliderRow } from './common';

export function ViewPanel() {
  const view = useStore((s) => s.view);
  const setView = useStore((s) => s.setView);
  const selectedId = useStore((s) => s.selectedId);
  const bodies = useStore((s) => s.bodies);
  const sel = bodies.find((b) => b.id === selectedId);
  const rot = view.rotating;
  const nameOf = (id: number) => bodies.find((b) => b.id === id)?.name ?? '—';
  const pairOptions = bodies.filter((b) => b.gen === 0).slice(0, 80).map((b) => ({ value: String(b.id), label: b.name }));

  const enterRotating = () => {
    const r = selectedId !== null ? bodyReport(selectedId) : null;
    if (r?.primary) { setView({ rotating: { a: r.primary.id, b: r.info.id } }); return; }
    // No usable selection: fall back to the two heaviest bodies.
    const sorted = [...bodies].sort((p, q) => q.mass - p.mass);
    if (sorted.length >= 2) setView({ rotating: { a: sorted[0].id, b: sorted[1].id } });
  };

  return (
    <div className="settings">
      <Section title="Scale">
        <SetRow label="Body sizes" wide>
          <Segmented<ScaleMode>
            value={view.scaleMode} onChange={(v) => setView({ scaleMode: v })}
            options={[{ value: 'true', label: 'True scale', tip: 'Real radii: planets are sub-pixel dots at system scale' }, { value: 'enhanced', label: 'Enhanced', tip: 'Bodies never shrink below a few pixels; true size once you are close' }]}
          />
        </SetRow>
        <Hint>{view.scaleMode === 'true' ? 'Radii and distances are both to scale. Small bodies are shown as markers until you approach them.' : 'Distances are to scale; bodies are enlarged only while they would otherwise be too small to see. Physics always uses the true radii.'}</Hint>
        <SliderRow label="Minimum apparent size" value={`${view.bodyScale.toFixed(2)}×`}>
          <Slider value={view.bodyScale} min={0.4} max={4} log disabled={view.scaleMode !== 'enhanced'} onChange={(v) => setView({ bodyScale: Number(v.toFixed(2)) })} />
        </SliderRow>
      </Section>

      <Section title="Paths">
        <SetRow label="Trails" tip="The path each body has actually travelled, from the simulated positions."><Toggle checked={view.trails} onChange={(v) => setView({ trails: v })} /></SetRow>
        <SliderRow label="Trail length" value={`${view.trailLength} points`}>
          <Slider value={view.trailLength} min={50} max={4000} log disabled={!view.trails} onChange={(v) => setView({ trailLength: Math.round(v / 10) * 10 })} />
        </SliderRow>
        <SetRow label="Osculating orbits" tip="Kepler ellipses computed from each body’s current state about its primary. An approximation: the true path differs because of perturbations."><Toggle checked={view.orbits} onChange={(v) => setView({ orbits: v })} /></SetRow>
        <SetRow label="N-body prediction" tip="Look-ahead for the selected body, integrated with every relevant body included."><Toggle checked={view.prediction} onChange={(v) => setView({ prediction: v })} /></SetRow>
      </Section>

      <Section title="Annotations">
        <SetRow label="Labels"><Toggle checked={view.labels} onChange={(v) => setView({ labels: v })} /></SetRow>
        <SetRow label="Ecliptic grid" tip="Distance rings in the reference plane."><Toggle checked={view.grid} onChange={(v) => setView({ grid: v })} /></SetRow>
        <SetRow label="Velocity and acceleration vectors" tip="Arrows on the selected body."><Toggle checked={view.vectors} onChange={(v) => setView({ vectors: v })} /></SetRow>
        <SetRow label="Lagrange points" tip="L1–L5 of the selected body with respect to its primary (restricted three-body model)."><Toggle checked={view.lagrange} onChange={(v) => setView({ lagrange: v })} /></SetRow>
        <SetRow label="Hill sphere and Roche limit" tip="Model radii drawn around the selected body and its primary."><Toggle checked={view.spheres} onChange={(v) => setView({ spheres: v })} /></SetRow>
        <SetRow label="Belts and debris" tip="Massless test particles."><Toggle checked={view.particles} onChange={(v) => setView({ particles: v })} /></SetRow>
      </Section>

      <Section title="Reference frame">
        <SetRow label="Frame" wide>
          <Segmented
            value={rot ? 'rot' : 'inertial'}
            onChange={(v) => (v === 'rot' ? enterRotating() : setView({ rotating: null }))}
            options={[{ value: 'inertial', label: 'Inertial' }, { value: 'rot', label: 'Co-rotating' }]}
          />
        </SetRow>
        {rot ? (
          <>
            <SetRow label="Rotates about">
              <Select value={String(rot.a)} options={pairOptions.some((o) => o.value === String(rot.a)) ? pairOptions : [{ value: String(rot.a), label: nameOf(rot.a) }, ...pairOptions]} onChange={(v) => Number(v) !== rot.b && setView({ rotating: { a: Number(v), b: rot.b } })} />
            </SetRow>
            <SetRow label="Held fixed">
              <Select value={String(rot.b)} options={pairOptions.some((o) => o.value === String(rot.b)) ? pairOptions : [{ value: String(rot.b), label: nameOf(rot.b) }, ...pairOptions]} onChange={(v) => Number(v) !== rot.a && setView({ rotating: { a: rot.a, b: Number(v) } })} />
            </SetRow>
            <Hint>The view turns with the line from {nameOf(rot.a)} to {nameOf(rot.b)}, so {nameOf(rot.b)} stays put. Trails are drawn in this frame: Trojans trace tadpoles, horseshoe orbits look like horseshoes.</Hint>
          </>
        ) : (
          <Hint>{sel ? `Co-rotating will follow ${sel.name} around its primary.` : 'Select a body, then choose Co-rotating to follow it around its primary.'}</Hint>
        )}
        <div className="row">
          <Button small onClick={() => client.recenter()} tip="Shift the whole system so its centre of mass is at rest at the origin (a change of inertial frame; the dynamics are unchanged)">Recentre on barycentre</Button>
        </div>
      </Section>

      <Section title="Appearance">
        <SetRow label="Bloom" tip="Glow around bright sources."><Toggle checked={view.bloom} onChange={(v) => setView({ bloom: v })} /></SetRow>
        <SliderRow label="Star field brightness" value={view.starBrightness.toFixed(2)}>
          <Slider value={view.starBrightness} min={0} max={2} step={0.05} onChange={(v) => setView({ starBrightness: Number(v.toFixed(2)) })} />
        </SliderRow>
        <SliderRow label="Night-side fill light" tip="0 is physically dark night sides; raise it to see unlit hemispheres." value={view.ambient.toFixed(2)}>
          <Slider value={view.ambient} min={0} max={0.6} step={0.01} onChange={(v) => setView({ ambient: Number(v.toFixed(2)) })} />
        </SliderRow>
        <SliderRow label="Field of view" value={`${Math.round(view.fov)}°`}>
          <Slider value={view.fov} min={15} max={90} step={1} onChange={(v) => setView({ fov: Math.round(v) })} />
        </SliderRow>
      </Section>

      <div className="settings-foot">
        <Button small onClick={() => setView({ ...DEFAULT_VIEW, rotating: view.rotating })} tip="Restore the default visualisation settings">Reset view settings</Button>
      </div>
    </div>
  );
}
