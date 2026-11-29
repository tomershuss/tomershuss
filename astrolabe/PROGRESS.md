# Progress

Status legend: `[ ]` not started · `[~]` in progress · `[x]` done · `[!]` blocked / descoped (with reason)

## 1. Foundation
- [x] Project scaffold (Vite, TypeScript, React, Three.js, Vitest)
- [x] PLAN.md with architecture and acceptance criteria
- [~] Constants, types, vector helpers

## 2. Physics core
- [ ] Forces (Newton, power law, Yukawa, softening, GR)
- [ ] Leapfrog / Yoshida with power-of-two adaptive step
- [ ] IAS15
- [ ] Wisdom–Holman + universal Kepler solver
- [ ] Collisions (merge / fragment / bounce)
- [ ] Roche disruption
- [ ] Test particles
- [ ] Diagnostics
- [ ] Simulation orchestration, events, serialisation

## 3. Validation suite
- [ ] P1–P15 tests

## 4. Worker + client
- [ ] Protocol, worker loop, pacing
- [ ] Keyframes / rewind / reset
- [ ] Predictions

## 5. Data
- [ ] Solar system
- [ ] Scenario library (13 experiments + extras)

## 6. Renderer
- [ ] Core scene, floating origin, camera
- [ ] Bodies, sun, atmospheres, rings, shadows
- [ ] Belts, comet tails, trails, orbits, predictions
- [ ] Picking, drag, launch

## 7. UI
- [ ] Layout, browser, inspector/editor
- [ ] Timeline and time controls
- [ ] Scenario library, physics settings, view settings
- [ ] Charts, units, save/load, tutorial

## 8–10. Refinement cycles
- [ ] A — scientific accuracy and numerical stability
- [ ] B — visual quality and user experience
- [ ] C — performance, reliability, edge cases

## 11. Docs and delivery
- [ ] README, docs/PHYSICS.md, docs/VALIDATION.md
- [ ] Static build verified

## Log
- Scaffolded project; network allows npm and raw.githubusercontent only, so all visuals are procedural
  and Earth's coastlines come from the public-domain Natural Earth data in the `world-atlas` package.
