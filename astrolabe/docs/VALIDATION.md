# Validation

Every claim of accuracy in Astrolabe is backed by an automated test with an explicit tolerance.
Run them with:

```bash
npm test              # everything: 110 tests in 9 files, about 3–4 minutes
npm run test:fast     # skips the three long-term runs
npx tsx scripts/validation-report.ts   # prints the table of measured values below
```

The tests drive the same `Simulation` class that runs in the browser's worker. Nothing is mocked.

## Measured values

Produced by `scripts/validation-report.ts` (Node 22, one core).

| Quantity | Measured | Reference | Note |
|---|---|---|---|
| Two-body, 1000 orbits (IAS15): energy error | 1.7e-14 | 0 | relative |
| Two-body, 1000 orbits (IAS15): position error | 7.2e-11 AU | 0 | |
| Earth's sidereal year (mean of 5) | 365.2591 d | 365.2564 d | +0.0007 % |
| Sidereal month (mean of 24) | 27.3247 d | 27.3217 d | +0.011 % (initial lunar orbit is calibrated to this) |
| Solar system (33 bodies), 100 yr, IAS15: energy error | 3.2e-15 | 0 | 0.95 simulated years per second |
| Same run: angular momentum error | 4.9e-18 | 0 | |
| Same run: centre-of-mass drift | 3.3e-6 m | 0 | |
| Solar system, 20 yr, leapfrog: max energy error | 1.8e-10 | 0 | 1.4 yr/s |
| Solar system, 20 yr, Yoshida 4: max energy error | 2.1e-12 | 0 | 1.7 yr/s |
| Eight planets, 10,000 yr, Wisdom–Holman: max energy error | 1.1e-8 | 0 | 2000 yr/s |
| Mercury's perihelion advance, 1PN on | 42.981″/century | 42.98″/century | two-body, 200-year fit |
| Mercury's perihelion advance, Newtonian | 1e-9″/century | 0 | two-body |
| Free fall from 1 AU to the solar surface | 64.5604 d | 64.5600 d | analytic; to the centre 64.57 d |

## Tests and tolerances

Tolerances are relative unless a unit is given. Each is a named constant at the top of its test file.

### `tests/kepler.test.ts` — the two-body problem

| Test | Tolerance | Criterion |
|---|---|---|
| Elements → state → elements round trip (elliptic, retrograde, hyperbolic) | 1e-12 in a, 1e-9 rad in angles | |
| Universal-variable Kepler propagator vs closed form (elliptic, e = 0.95, circular, hyperbolic, backwards) | 1e-11 | |
| Circular orbit, 1000 periods, IAS15: energy | 1e-12 | P1 |
| … orbit radius constant | 1e-10 | P1 |
| … position after 1000 periods | 1e-8 of the radius | P1 |
| e = 0.9 orbit returns to its start after 100 periods | 1e-7 AU, energy 1e-12 | P1 |
| Kepler's third law: measured period vs 2π√(a³/GM) for five orbits (a 0.4–30 AU, e 0–0.9) | 1e-6 | P3 |
| Kepler's second law: areal velocity along an e = 0.6 orbit | 1e-9 | P4 |
| Escape: 0.999 v_esc returns to its launch radius | 1e-6 | P8 |
| Escape: 1.001 v_esc recedes monotonically; speed matches vis-viva | 1e-6 | P8 |

### `tests/integrators.test.ts` — numerical methods

| Test | Tolerance | Criterion |
|---|---|---|
| IAS15 nodes are the Gauss–Radau points (roots of P₇ + P₈) | 1e-13 | |
| Leapfrog convergence order | 1.9 – 2.1 | |
| Yoshida convergence order | 3.8 – 4.3 | |
| Leapfrog energy error over 2000 orbits does not grow | last 100 orbits ≤ 1.2 × first 100 | |
| Wisdom–Holman error falls with planet mass (Jupiter vs Earth) | ratio > 30; Earth-mass < 2e-8 | |
| Reversibility: 50 orbits forward, 50 back (leapfrog, Yoshida, IAS15) | 1e-9 AU | P13 |
| IAS15: same result in 1 call, 37 calls or 30,000 calls | 1e-9 AU | P12 |
| Leapfrog: frame-paced vs single call, both vs IAS15 reference | 1.5e-2 AU at η = 0.03; 2e-4 AU at η = 0.003 (5 yr) | P12 |
| Centre-of-mass drift over 100 yr, all four integrators | 1 m | P6 |
| Figure-eight three-body orbit closes after 10 periods | 1e-6 of system size; energy 1e-13 | P15 |
| Regression: IAS15 with frame-sized slivers (coarse browser timers) | energy 1e-13 | |

The leapfrog row is deliberately candid: at its default step parameter the second-order method
accumulates a phase error of a few thousandths of an AU over five years. It is offered for speed
with hundreds of bodies; IAS15 is the default whenever there are 96 bodies or fewer.

### `tests/solar.test.ts` — astronomical reference values

| Test | Tolerance | Criterion |
|---|---|---|
| Earth–Moon barycentre: 5 revolutions in 5 sidereal years | 1e-4 (53 min per year) | P2 |
| Earth's perihelion and aphelion distances | 0.9830–0.9837, 1.0163–1.0170 AU | |
| Periods of Mercury, Venus, Mars | 5e-4 | |
| Period of Jupiter (single revolution; perturbed by Saturn) | 1.5e-3 | |
| Sidereal month | 5e-4 | |
| Moon's distance: mean, perigee, apogee | 385,000 ± 1,500 km; 355–363 Mm; 403–408 Mm | |
| Galilean moons: mean motions 4 : 2 : 1, Laplace combination | 2 %; 3e-3 | |
| Full system, 100 yr, IAS15: energy / angular momentum | 1e-10 / 1e-11 | P5 |
| Full system, 100 yr, leapfrog: energy, no growth | 1e-6 | P5 |

### `tests/collisions.test.ts` — collisions, free fall, tides

| Test | Tolerance | Criterion |
|---|---|---|
| Merger: mass, momentum, volume | 1e-14, 1e-13, 1e-12 | P9 |
| Merger: heat equals ½ μ v² at contact | −1e-6 / +2 % (contact is detected at a step boundary) | P9 |
| Merger: energy ledger closes | 1e-9 of the kinetic energy | P9 |
| A 10 m body at 50 km/s cannot tunnel through a 1 km target | must merge | P9 |
| Elastic bounce: energy ledger, momentum | 1e-9, 1e-13 | P9 |
| Fragmenting impact: mass, momentum, ledger | 1e-12, 1e-10, 1e-11 | P9 |
| Free fall from 1 AU: time to contact vs analytic | 1e-3 | P10 |
| Fluid Roche limit of the Moon | 18,300 – 18,500 km | P14 |
| Moon 10 % outside the limit survives 20 orbits; 10 % inside is destroyed within one | exact | P14 |
| Break-up: mass, momentum, energy ledger, angular-momentum ledger | 1e-12, 1e-9, 1e-12, 1e-9 | P14 |
| Break-up takes about two free-fall times | between 1.5 and 3 | P14 |
| Debris deep inside the limit shears into an arc and does not re-accrete | resultant length < 0.8; 16 fragments remain | P14 |
| A fast plunge through the Roche zone does not disrupt | no event | P14 |

### `tests/relativity.test.ts` — general relativity

| Test | Tolerance | Criterion |
|---|---|---|
| Analytic rate is 42.98″/century | 0.02″ | |
| IAS15 + 1PN, two-body | 1 % | P11 |
| Newtonian two-body | 0.02″/century | P11 |
| Potential form with Wisdom–Holman and Yoshida | 1 % | P11 |
| Rate scales as 1/c² | 2 % | |
| All eight planets: Newtonian 520–545″/century; relativistic excess | 3 % of 42.98″ | |

### `tests/forcelaws.test.ts` — other gravities

| Test | Tolerance |
|---|---|
| Energy conservation with the matching potential, F ∝ r⁻ⁿ for n = 1, 1.5, 2.5, 2.8, and Yukawa | 1e-11 |
| Bertrand: apsidal angle 2π/√(3−n) for n = 1.8, 2, 2.2, 2.5 | 2e-3 |
| Period ∝ 1/√G | 1e-6 |
| Doubling G under a circular orbit: new perihelion at r/3 | 1e-4 |
| Plummer softening | 1e-12 |

### `tests/scenarios.test.ts` — the experiment library

Every scenario must build, reference only bodies that exist, run with finite values and keep its
energy ledger closed to 1e-8 (1e-3 for the deliberately coarse planet-formation run). Behavioural
checks: straight-line motion after the Sun is removed; the 64.6-day fall; the slingshot turning a
bound orbit into a hyperbolic one; L4/L5 holding station to 0.05 AU for 20 orbits while L1/L2 depart;
Kepler-16 b surviving at 0.70 AU; the Pythagorean problem ending in a binary plus an escaper;
tidal disruption of the braked Moon; mergers in the protoplanetary disc conserving mass and total
angular momentum; equal periods for equal semi-major axes.

### `tests/host.test.ts` — the worker-side host

Pacing at the requested rate (15 %), honest reporting when the rate cannot be reached, pause /
step / reverse, timeline restore (including bodies removed since), reset, live edits of mass and G,
adding and removing bodies, N-body prediction against the path actually followed (2e-3 AU),
impact prediction, ejection events, and save / load round trip (bit-identical state).

### `tests/longterm.test.ts` — long integrations (Wisdom–Holman)

| Test | Tolerance | Criterion |
|---|---|---|
| Eight planets, 100,000 yr: energy, no secular trend, eccentricities in range | 1e-7 | P7 |
| Outer planets, 1 Myr, automatic step (25 per Jupiter orbit) | 5e-6, no trend | P7 |
| Outer planets, 1 Myr, 20-day step | 1e-7, no trend | P7 |

"No secular trend" means the drift implied by a least-squares line through the whole run is smaller
than the oscillation amplitude.

## What is not validated

- Runs longer than those above. The engine will happily integrate for 100 million years; nothing
  here checks the result, and the inner Solar System is chaotic on a 5-million-year timescale anyway.
- Absolute ephemeris accuracy. Initial conditions are good to arcminutes at J2000; no comparison
  with JPL Horizons is made (the build environment had no access to it).
- Collision outcomes against hydrodynamic simulations. The fragmentation model follows a published
  scaling law but its ejecta geometry is schematic.
- Test particles. They are integrated approximately by design (see `docs/PHYSICS.md`).
- Rendering. Visual correctness was reviewed by eye from headless screenshots, not by tests.
- Frame rate on real GPUs. Development used a software renderer.
