# Progress

Status legend: `[ ]` not started · `[~]` in progress · `[x]` done · `[!]` descoped or changed (with reason)

## 1. Foundation
- [x] Project scaffold (Vite, TypeScript, React, Three.js, Vitest)
- [x] PLAN.md with architecture and acceptance criteria
- [x] Constants, types, builders

## 2. Physics core
- [x] Forces (Newton, power law, Yukawa, softening, 1PN relativity, contact softening)
- [x] Leapfrog / Yoshida with power-of-two step and sluggish growth
- [x] IAS15 (Gauss–Radau, derivative-based step control)
- [x] Wisdom–Holman + universal Kepler solver, automatic IAS15 fallback in encounters
- [x] Collisions (merge / fragment / bounce), swept detection
- [x] Roche disruption with dwell time, re-accretion and re-disruption of clumps
- [x] Test particles
- [x] Diagnostics and energy / angular-momentum ledgers
- [x] Simulation orchestration, events, serialisation

## 3. Validation suite
- [x] P1–P15 covered; 136 tests in 9 files; tolerances listed in docs/VALIDATION.md
- [!] P7 revised: outer planets at the automatic Wisdom–Holman step reach 3e-6, not 1e-7 (1e-7 needs a
      20-day step). The plan and the test now state what is actually achieved.

## 4. Worker + client
- [x] Protocol, host, worker, main-thread fallback
- [x] Pacing with honest "limited" reporting
- [x] Keyframes, timeline restore, reset
- [x] N-body predictions (existing and hypothetical bodies)
- [x] Ejection / capture detection

## 5. Data
- [x] Solar system (33 bodies + belt + Trojans), Moon's orbit calibrated to the sidereal month
- [x] 19 scenarios with science notes, limitations and one-click actions

## 6. Renderer
- [x] Core: floating origin, log-zoom camera, enhanced/true scale, rotating frame, picking
- [x] Visuals: surfaces, stars, atmospheres, rings, shadows, sky, bloom
- [x] Overlays: trails, orbits, prediction, labels, particles, comet tails, vectors, grid,
      Lagrange points, Hill/Roche spheres, event flashes, move and launch tools

## 7. UI
- [x] Shell: top bar, search, left panel (objects / experiments / add), time bar, timeline,
      experiment card, toasts and event log, save/load, help, tutorial, shortcuts
- [x] Instruments: inspector with provenance markers, editor, charts, physics and view settings

## 8–10. Refinement cycles
- [x] A — scientific accuracy and numerical stability (see log)
- [~] B — visual quality and user experience (reviewed from headless screenshots; see open items)
- [~] C — performance, reliability, edge cases (engine hardened and tested; GPU frame rate unmeasured)

## 11. Docs and delivery
- [x] README, docs/PHYSICS.md, docs/VALIDATION.md
- [x] Static build verified (`npm run build`)
- [x] Single-file build verified (worker inlined, runs from a plain static server)

## Log

### Foundation and physics
- Network allows npm and raw.githubusercontent only, so all visuals are procedural and Earth's
  coastlines come from the public-domain Natural Earth data in the `world-atlas` package.
- First full-system run exposed that IAS15's classic step criterion (size of the last polynomial
  coefficient) collapses the step when moons are present: round-off in separations that are 10⁴
  times smaller than barycentric coordinates is amplified ~3000×. Replaced by the derivative-based
  criterion of Pham, Rein & Spiegel.
- Adaptive leapfrog drifted for eccentric orbits because the step flipped between two powers of two
  every orbit. Step growth now requires 200/η consecutive safe steps.

### Refinement cycle A — accuracy and stability
- Moon's month was 1 % long (mean elements used as osculating). Calibrated the initial semi-major
  axis to 381,831 km; month now 27.325 d, mean distance 384,900 km.
- Tidal disruption: (1) fragments re-merged instantly because a heavier fragment overwrote the
  "inside Earth's Roche zone" flag; (2) point-mass fragments packed in a sphere drove the step to
  0.1 s — added contact softening; (3) the debris stayed gravitationally bound — it is now laid out
  as an elongated, synchronously rotating figure that is unbound inside the limit; (4) added a dwell
  time so fast plunges are not disrupted; (5) re-accreted clumps can be pulled apart again.
- IAS15 under frame pacing: energy jumped by up to 1e-10 when a frame left a sliver thousands of
  times shorter than the natural step (found independently by two work streams in the browser).
  Cause: predictor coefficients rescaled by up to q⁷. Fixed by discarding the predictor across
  drastic step changes and by not trusting step estimates from slivers. Regression test added.
- IAS15 early-exit after two corrector passes cost accuracy when the predictor was poor; restored
  the full convergence rule (three passes typical). Costs ~25 % speed.
- Energy ledger was evaluated with the point-mass potential right after a break-up while the forces
  were already contact-softened. Fixed.
- Ejection events were silently dropped when the former primary no longer existed (e.g. the Sun
  removed). Fixed.
- Angular momentum now has a ledger like energy: mergers move orbital angular momentum into spin.
- `updateBody` no longer rebuilds the structure for position-only edits (drag tool).
- Planet-formation scenario tuned (softening, fixed 1.5-day leapfrog step, particles ignore small
  embryos) from 1 to ~8 simulated years per second; about 1.5 mergers per second on screen.
- Worker now paces to display frames when it keeps up, instead of chopping motion into ~460 steps/s.

### Refinement cycles B and C — what was done
- Camera: surface view (gaze lifts to the horizon below 2.5 radii, approach to 1.03 radii); scene is
  centred in the area not covered by panels; focus follows the survivor when the focused body merges
  or breaks up.
- Capture / escape events no longer fire for bodies swapping between members of a bound binary.
- Engine: non-finite edits rejected, coincident bodies separated, NaN guard removes bodies that hit a
  point-mass singularity instead of poisoning the run; empty, single-body and G = 0 universes tested.
- Worker-host test suite added (pacing, rewind, reset, edits, prediction, save/load).

### Open items (not done)
- Frame rate on a real GPU is unmeasured: all rendering checks used a software renderer at ~10 fps.
- Not visually re-checked after the last camera changes: atmosphere seen from inside on Titan,
  black-hole glow at small sizes, lava fragments at close range, eclipse shadows on planets,
  Jupiter-as-star and Sun-vanishes after the action.
- Saturn's rings are somewhat dim on the lit side; default night-side fill light is low.
- The launch and move tools were exercised by script in the overlay harness, not in the full app.
- File export, import and screenshot download need a normal browser context; hosts that sandbox
  downloads will ignore them.
- Phone-width layout is not designed (desktop first).
