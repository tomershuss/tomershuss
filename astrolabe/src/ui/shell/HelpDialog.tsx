import { useUI, type HelpTab } from '../uiStore';
import { Button, Icons, Tabs } from '../components/primitives';
import { Modal } from './Modal';

const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);
const K = (p: { children: string }) => <span className="kbd">{p.children}</span>;

const SHORTCUTS: [string, string[]][] = [
  ['Play / pause', ['Space']],
  ['Slower / faster', [',', '.']],
  ['Reverse time', ['R']],
  ['Search bodies and scenarios', [isMac ? '⌘ K' : 'Ctrl K', '/']],
  ['Focus camera on selection', ['F']],
  ['Select / Move / Launch tool', ['1', '2', '3']],
  ['Trails', ['T']],
  ['Orbit lines', ['O']],
  ['Labels', ['L']],
  ['Ecliptic grid', ['G']],
  ['Charts', ['C']],
  ['Inspector', ['I']],
  ['Remove selected body', ['Delete']],
  ['Cancel tool · deselect · close', ['Esc']],
  ['This help', ['?']],
];
const MOUSE: [string, string][] = [
  ['Orbit the camera', 'Drag'],
  ['Zoom (logarithmic, surface to interstellar)', 'Scroll'],
  ['Select a body', 'Click'],
  ['Focus and frame a body', 'Double-click'],
];

function Shortcuts() {
  return (
    <div className="prose">
      <h3>Mouse</h3>
      <div className="keys">{MOUSE.map(([a, b]) => <div className="k" key={a}><span>{a}</span><span><K>{b}</K></span></div>)}</div>
      <h3>Keyboard</h3>
      <div className="keys">{SHORTCUTS.map(([a, keys]) => <div className="k" key={a}><span>{a}</span><span>{keys.map((k) => <K key={k}>{k}</K>)}</span></div>)}</div>
      <div style={{ marginTop: 16 }}>
        <Button onClick={() => useUI.getState().set({ dialog: null, tutorialStep: 0 })}>{Icons.book} Start the guided tour</Button>
      </div>
    </div>
  );
}

const METHODS: [string, string][] = [
  ['Gravity', 'Every massive body attracts every other one directly (O(N²) pair sum) in 64-bit SI units. Nothing follows a stored path.'],
  ['IAS15', '15th-order Gauss–Radau predictor–corrector with adaptive step (Rein & Spiegel 2015). Energy error near machine precision; resolves close encounters. Default up to 96 bodies.'],
  ['Leapfrog · Yoshida 4', 'Symplectic, time-reversible schemes of order 2 and 4. The shared step is a power of two seconds and stays constant in a quiet system, halving only when a pair’s dynamical time demands it.'],
  ['Wisdom–Holman', 'Symplectic mapping in democratic-heliocentric coordinates with an exact Kepler solver, for planetary systems over millions of years. Hands over to IAS15 automatically while two bodies are within a few Hill radii.'],
  ['Relativity', 'First-order post-Newtonian (Schwarzschild) correction from every body above 10²⁸ kg. Reproduces Mercury’s 43″ per century. Not full general relativity: no frame dragging, no gravitational waves.'],
  ['Other force laws', 'F ∝ 1/rⁿ for any n, Yukawa screening and Plummer softening, each with a consistent potential energy so conservation can still be checked.'],
  ['Collisions', 'Sphere overlap plus a swept closest-approach test. Outcomes: perfect merger, fragmentation by a simplified catastrophic-disruption scaling law (Leinhardt & Stewart 2012), or elastic bounce. Lost kinetic energy is booked as heat so the ledger still balances.'],
  ['Tides and Roche limit', 'A self-gravitating body inside d = 2.44 R (M/m)^⅓ is replaced by fragments with the same mass, momentum and volume. Their spreading into an arc or ring is produced by the simulated tidal field, not scripted.'],
  ['Test particles', 'Belts, Trojans and debris are massless: they feel all massive bodies but exert no force, and use their own kick–drift–kick step.'],
  ['Initial conditions', 'JPL approximate planetary elements at J2000, measured GM values, IAU pole orientations and published satellite mean elements. Accurate to arcminutes near the year 2000, not ephemeris grade.'],
];

function Physics() {
  return (
    <div className="prose">
      <p>Astrolabe integrates Newton’s equations for every body at once. The table lists what is computed from first principles and where a model takes over.</p>
      <table className="method-table"><tbody>{METHODS.map(([a, b]) => <tr key={a}><td>{a}</td><td>{b}</td></tr>)}</tbody></table>
      <h3>What is not modelled</h3>
      <ul>
        <li>Bodies are point masses with a collision radius: no oblateness (J₂), no spin dynamics, no tidal dissipation or tidal heating.</li>
        <li>No gas drag, radiation pressure or outgassing forces. Comet tails and atmospheres are drawn, not simulated.</li>
        <li>Stars do not evolve. Luminosity, radius and colour of stars you create come from main-sequence scaling relations.</li>
        <li>Equilibrium temperatures ignore greenhouse warming and internal heat.</li>
        <li>Collision outcomes are scaling laws, not hydrodynamics.</li>
      </ul>
      <h3>Speed and accuracy</h3>
      <p>The time step is chosen by the integrator from the dynamics alone. If you ask for more simulated time per second than your device can compute, the simulation runs slower than requested and says so in the time bar. It never takes larger steps to keep up.</p>
      <h3>Validation</h3>
      <p>The repository includes an automated test suite that compares the engine with analytic solutions and reference values (Kepler’s laws, Earth’s period, energy and momentum conservation, escape velocity, free-fall time, Mercury’s relativistic precession) with explicit tolerances. See <strong>docs/VALIDATION.md</strong>.</p>
    </div>
  );
}

function Legend() {
  return (
    <div className="prose">
      <p>Every number in the inspector carries a marker that says how it was obtained.</p>
      <div className="legend-row"><span className="prov sim" /><strong>Simulated</strong><span>Read directly from the integrated state: positions, velocities, accelerations, energies, momenta.</span></div>
      <div className="legend-row"><span className="prov derived" /><strong>Derived</strong><span>An exact function of the simulated state under a stated assumption, such as osculating orbital elements (the two-body orbit that matches the current position and velocity) or escape velocity.</span></div>
      <div className="legend-row"><span className="prov model" /><strong>Model</strong><span>An estimate that needs physics beyond point-mass gravity: equilibrium temperature, Roche limit, stellar luminosity, Hill radius.</span></div>
      <div className="legend-row"><span className="prov input" /><strong>Input</strong><span>A parameter you (or the scenario) set: mass, radius, albedo, the gravitational constant.</span></div>
      <h3>Units</h3>
      <p>Switch between SI and astronomical units in the top bar. Masses can be shown in kilograms, Earth masses, Jupiter masses or solar masses. Internally everything is SI.</p>
      <h3>Scale</h3>
      <p>In <strong>enhanced</strong> scale, bodies are never drawn smaller than a few pixels so the system stays readable; they return to true size as you approach. In <strong>true</strong> scale nothing is exaggerated. Collisions always use true radii.</p>
    </div>
  );
}

export function HelpDialog() {
  const tab = useUI((s) => s.helpTab);
  const ui = useUI.getState();
  return (
    <Modal
      title="Help" wide onClose={() => ui.set({ dialog: null })}
      tabs={<Tabs<HelpTab> value={tab} onChange={(helpTab) => ui.set({ helpTab })} options={[{ value: 'shortcuts', label: 'Controls' }, { value: 'physics', label: 'About the physics' }, { value: 'legend', label: 'Reading the numbers' }]} />}
    >
      {tab === 'shortcuts' && <Shortcuts />}
      {tab === 'physics' && <Physics />}
      {tab === 'legend' && <Legend />}
    </Modal>
  );
}
