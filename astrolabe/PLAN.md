# Astrolabe — Implementation Plan

An interactive N-body solar-system and astrophysics sandbox that runs entirely in the browser.
Bodies move **only** as a consequence of the physics engine; nothing follows a pre-computed path.

## 1. Research summary (physics and numerics)

| Topic | Decision | Reference |
|---|---|---|
| Gravity | Direct-summation pairwise Newtonian gravity, O(N²), float64, SI units. Kahan-compensated diagnostics. | Newton; Aarseth, *Gravitational N-Body Simulations* (2003) |
| High-accuracy integrator | **IAS15**: 15th-order Gauss–Radau predictor–corrector with adaptive step. Machine-precision energy error, handles close encounters and velocity-dependent forces. Default for ≤ 96 massive bodies. | Everhart (1985); Rein & Spiegel, MNRAS 446 (2015) |
| Symplectic integrators | **Leapfrog (KDK velocity Verlet)**, 2nd order, and **Yoshida 4th-order** composition. Shared step restricted to powers of two so a quiet system runs at a *fixed* step (keeps symplectic behaviour); the step halves only when a pair's dynamical time demands it. | Verlet (1967); Yoshida, Phys. Lett. A 150 (1990) |
| Long-term planetary integrator | **Wisdom–Holman** mapping in democratic-heliocentric coordinates with a universal-variable Kepler solver. Energy error ∝ (planet/star mass ratio)·dt². Falls back to IAS15 automatically while any pair is inside 3 mutual Hill radii. | Wisdom & Holman, AJ 102 (1991); Duncan, Levison & Lee, AJ 116 (1998) |
| Time step criterion (symplectic) | dt = η·min over pairs of min(√(r/a_rel), max(r/v_rel, 0.03·√(r/a_rel))), quantised to 2^k seconds. | Aarseth (2003) |
| General relativity | First-order post-Newtonian (Schwarzschild) correction from every body above 10²⁸ kg. Velocity-dependent form for IAS15; equivalent potential form (−3(GM)²/c²r²) for symplectic integrators so they stay symplectic. | Einstein (1915); Nobili & Roxburgh (1986); Tamayo et al. (REBOUNDx) |
| Alternative force laws | F = G m₁m₂ r₀ⁿ⁻² / rⁿ (any n), Yukawa screening, Plummer softening. Potential energy consistent with each law. | Bertrand's theorem (1873) |
| Collisions | Sphere overlap + swept closest-approach test. Outcomes: perfect merger, fragmentation (simplified catastrophic-disruption scaling), elastic bounce. Lost kinetic energy is booked as dissipated heat so the ledger still balances. | Leinhardt & Stewart, ApJ 745 (2012) |
| Roche disruption | Fluid Roche limit d = 2.44 R_p (ρ_p/ρ_s)^{1/3}. A self-gravitating body inside it is replaced by massive fragments + massless debris; differential gravity (the real tidal field) then shears them into an arc/ring. | Roche (1849); Chandrasekhar (1969) |
| Test particles | Massless particles (belts, debris, Trojans) feel all massive bodies, kick-drift-kick on their own step. | — |
| Orbital elements | Osculating elements from state vectors relative to the dominant body (largest m/r³ among heavier bound bodies). | Murray & Dermott, *Solar System Dynamics* (1999) |
| Initial conditions | JPL "Approximate Positions of the Planets" Keplerian elements at J2000 → state vectors; IAU pole orientations; moons from mean elements in their planet's equatorial frame. | Standish (JPL), IAU WGCCRE 2015 |

Limits that are stated in the UI and in `docs/PHYSICS.md`: point-mass gravity (no J2, no spin, no tidal
dissipation), no gas drag or radiation pressure in the dynamics, collision outcomes are scaling-law
approximations, test particles do not attract anything, initial conditions are accurate to arcminutes,
not ephemeris grade.

## 2. Architecture

```
src/
  physics/        Pure TypeScript, no DOM, no Three.js. Runs in Node (tests) and in the worker.
    constants.ts    Physical constants and unit conversions
    types.ts        BodyState, UniverseState, PhysicsConfig, SimEvent, Diagnostics
    forces.ts       Accelerations for all force laws, GR terms, potential energy, step criterion
    kepler.ts       Universal-variable Kepler propagator, elements <-> state vectors
    integrators/    leapfrog.ts (order 2 and 4), ias15.ts, wh.ts
    collisions.ts   Detection, merge / fragment / bounce, Roche disruption
    particles.ts    Massless test particles
    diagnostics.ts  Energy, momentum, angular momentum, centre of mass
    simulation.ts   Simulation class: owns state, picks integrator, steps, emits events
    analysis.ts     Dominant body, Hill/Roche radii, equilibrium temperature, derived quantities
    builders.ts     Helpers to build systems (orbit a body, add belts, ...)
  data/
    solarSystem.ts  Masses, radii, elements, poles, visual specs
    scenarios.ts    Scenario library: builders + science text + limitations
  sim/
    protocol.ts     Messages between the main thread and the physics worker
    sim.worker.ts   Worker: simulation loop, pacing, keyframes, predictions
    SimClient.ts    Main-thread facade over the worker
  render/         Three.js. Reads frames from SimClient, never touches physics state.
  ui/             React + zustand. Panels, inspector, charts, timeline, tutorials.
  app/            Store (zustand), units/formatting, persistence, glue
tests/            Vitest validation suite (analytic and reference comparisons)
```

Data flow: UI → store → `SimClient` → worker (`Simulation`) → frames (transferable Float64Arrays) →
`SimClient` → renderer (every animation frame) and store (10 Hz for panels and charts).

Rendering precision: all positions stay in float64 on the CPU; every frame they are re-based to the
camera's focus point before being handed to the GPU as float32, and the depth buffer is logarithmic.
This removes jitter from 1 km above a surface out to thousands of AU.

## 3. Roadmap

1. **Foundation** — project scaffold, constants, types, vector helpers.
2. **Physics core** — forces, three integrators, collisions, Roche, particles, diagnostics.
3. **Validation suite** — analytic and reference tests with explicit tolerances.
4. **Worker + client** — protocol, pacing, keyframes/rewind, predictions.
5. **Data** — solar system, scenario library with science notes.
6. **Renderer** — floating origin, bodies, sun, atmospheres, rings, shadows, belts, comet tails, trails,
   predictions, camera, picking, drag and launch tools.
7. **UI** — browser, inspector/editor, timeline, time controls, scenario library, physics settings,
   view settings, charts, units, save/load, tutorials.
8. **Refinement cycle A** — scientific accuracy and numerical stability.
9. **Refinement cycle B** — visual quality and user experience.
10. **Refinement cycle C** — performance, reliability, edge cases.
11. **Docs and delivery** — README, PHYSICS.md, VALIDATION.md, static build.

## 4. Acceptance criteria

### Physics engine
- P1 Two-body circular orbit, IAS15: relative energy error < 1e-12 after 1000 orbits.
- P2 Earth's sidereal period in the full solar system within 0.01 % of 365.256 d.
- P3 Kepler's third law: T²/a³ constant to < 1e-6 across five test orbits (e from 0 to 0.9).
- P4 Kepler's second law: areal velocity constant to < 1e-9 (IAS15) over an e = 0.6 orbit.
- P5 Full solar system (planets + major moons), 100 yr: |ΔE/E| < 1e-10 (IAS15), < 1e-6 (leapfrog);
  angular momentum relative error < 1e-11.
- P6 Linear momentum conserved to round-off in every integrator (centre of mass drift < 1 m over 100 yr).
- P7 Wisdom–Holman, no secular energy trend larger than the oscillation: all eight planets over 100 kyr
  |ΔE/E| < 1e-7; outer planets over 1 Myr < 5e-6 at the automatic step and < 1e-7 with a 20-day step.
  (Revised after measurement: the first draft asked 1e-7 at the automatic step for the outer planets,
  which a 25-steps-per-Jupiter-orbit mapping cannot deliver.)
- P8 Escape velocity: a body launched at 0.999 v_esc returns, at 1.001 v_esc it does not; v∞ matches
  the vis-viva prediction to 1e-6.
- P9 Collisions: merger conserves mass and momentum to round-off; kinetic energy loss matches the
  analytic inelastic value; elastic bounce conserves kinetic energy to 1e-9.
- P10 Free fall: "Earth stops" reaches the Sun in P/(4√2) = 64.57 d within 0.1 %.
- P11 Mercury perihelion advance from GR: 42.98″/century within 1 %; 0 without GR in the two-body problem.
- P12 Results agree across requested simulation speeds (same end state to < 1e-9 relative, IAS15).
- P13 Time reversibility: integrate forward and back, return to start within 1e-9 relative (leapfrog).
- P14 Roche disruption happens inside, and not outside, the Roche limit.
- P15 Figure-eight three-body choreography stays periodic for 10 periods (position error < 1e-6).

### Worker and simulation control
- W1 UI thread never blocks on physics; worker posts ≥ 30 frames/s under load.
- W2 Requested speed is honoured when affordable; otherwise the achieved speed is reported, accuracy
  is never silently reduced.
- W3 Pause, single-step, reverse, reset, timeline scrub (keyframes) all work.
- W4 Every edit (add/remove/modify body, G, force law) takes effect on the next step.

### Rendering
- R1 No visible jitter at any zoom level from planetary surface to 1000 AU.
- R2 Sun with animated surface and glow; planets with distinct procedural surfaces, Earth with real
  coastlines, clouds, atmosphere limb; Saturn's rings with planet shadow; eclipse shadows.
- R3 Asteroid belt, comet tails, orbital trails, osculating orbits, N-body predicted trajectory.
- R4 True-scale and enhanced-scale modes; smooth focus transitions.
- R5 ≥ 30 fps on a mid-range desktop GPU with the default scene.

### UI
- U1 Searchable object browser; inspector with every quantity listed in the brief, each tagged as
  simulated / derived / model.
- U2 Editor changes mass, radius, density, position, velocity live. Add, remove, duplicate bodies.
- U3 Launch tool with live trajectory preview; drag tool.
- U4 Physics settings: G, force law, integrator, accuracy, GR, collisions, Roche.
- U5 Charts: energy, angular momentum, orbital elements, pair distance.
- U6 Unit switching: SI, astronomical, Earth masses, solar masses.
- U7 Scenario library with all 13 requested experiments, each with explanation and limitations.
- U8 Save/load to browser storage and JSON files.
- U9 Guided tutorial.

### Validation and delivery
- V1 `npm test` passes; every tolerance is explicit in the test source and listed in `docs/VALIDATION.md`.
- V2 `npm run build` produces a static site with no backend dependencies.
- V3 All assets are generated procedurally or come from public-domain data (Natural Earth).
