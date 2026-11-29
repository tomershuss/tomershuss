# Astrolabe

An interactive N-body solar-system and astrophysics sandbox that runs entirely in the browser.

Every body moves because gravity from every other body is integrated numerically. Nothing follows
a stored orbit. Change a mass, remove the Sun, switch gravity to an inverse-cube law, or fire a
probe past Jupiter, and the consequences are computed, not animated.

## Run it

```bash
npm install
npm run dev        # http://127.0.0.1:5173
```

```bash
npm run build          # static site in dist/ — copy it to any web host, no server needed
npm run build:single   # one self-contained HTML file in dist-single/
npm test               # scientific validation suite (about 4 minutes)
npm run test:fast      # the same without the million-year runs
```

Requirements: Node 20 or newer to build; a desktop browser with WebGL 2 to run. There is no backend,
no account, no external API and no downloaded asset: surfaces, skies and rings are generated
procedurally, and Earth's coastlines come from the public-domain Natural Earth dataset.

## Hosting on GitHub Pages

The repository includes `.github/workflows/deploy-astrolabe.yml`, which builds this folder and
publishes `dist/` to GitHub Pages on every push to `main`.

1. In the repository on GitHub: **Settings → Pages → Build and deployment → Source: GitHub Actions**.
2. Merge this work into `main` (or run the workflow by hand from the **Actions** tab).

The site then lives at `https://<user>.github.io/<repository>/`. The build uses relative asset
paths, so no base-path configuration is needed. A Pages site is public, including for a private
repository on a paid plan.

## What is in it

**Physics** (`src/physics`, plain TypeScript, also runs in Node)

- Direct-summation Newtonian gravity between all bodies, double precision, SI units.
- Four integrators: IAS15 (15th order, adaptive, energy error near 10⁻¹⁵), leapfrog and Yoshida
  (symplectic), and a Wisdom–Holman map for long-term planetary runs with automatic hand-over to
  IAS15 during close encounters.
- Collisions with three outcome models, tidal (Roche) disruption, massless test particles.
- Optional first-order general relativity; alternative force laws; adjustable G.
- Energy and angular-momentum ledgers that stay closed through mergers and break-ups.

**Experiments** (`src/data/scenarios.ts`) — 19 scenarios, each with the science, things to try and
the limits of the model: the Solar System, a long-term run, Jupiter's Laplace resonance, the Sun
vanishing, Jupiter as a star, two moons, Earth stopping, a rogue star, the Sun as a black hole, the
Moon inside the Roche limit, colliding planets, planet formation, a circumbinary planet, two
three-body problems, a gravitational slingshot, the Lagrange points, Mercury's precession and
Kepler's laws under other gravities.

**Instruments** — an inspector that labels every number as simulated, derived, model or input;
live editing of mass, radius, density, position and velocity; charts of conservation errors, orbital
elements and distances; SI or astronomical units with masses in kg, M⊕, M♃ or M☉.

**Sandbox** — add stars, planets, moons, comets, black holes; place them in orbit or launch them
with the mouse and a live N-body trajectory preview; drag bodies; pause, step, reverse, rewind along
a timeline; save and load universes.

## Controls

| | |
|---|---|
| Drag / wheel | Orbit the camera / zoom (logarithmic, from a few kilometres to thousands of AU) |
| Click / double-click | Select / fly to a body |
| Space | Play or pause |
| `,` `.` | Slower / faster |
| R | Reverse time |
| F | Focus the selected body |
| 1 2 3 | Select, Move, Launch tools |
| T O L G | Trails, orbits, labels, grid |
| C I | Charts, inspector |
| `/` or Ctrl-K | Search |
| Delete | Remove the selected body (with undo) |
| ? | Help and the guided tour |

## Architecture

```
src/physics   Engine: forces, integrators, collisions, tides, particles, diagnostics
src/data      Solar-system data and the scenario library
src/sim       Worker host, message protocol, main-thread client
src/render    Three.js renderer: core (camera, floating origin), visuals/, overlays/
src/ui        React interface: shell, inspector, charts, settings, tutorial
src/app       Store, runtime glue, units, persistence, telemetry
tests         Validation suite (Vitest)
docs          PHYSICS.md, VALIDATION.md
```

Physics runs in a Web Worker and posts typed-array frames to the main thread; the renderer reads
them every animation frame and the panels refresh about ten times a second. If workers are
unavailable the same host runs on the main thread.

Astronomical scale is handled by keeping positions in float64, re-basing them to the camera's focus
before they reach the GPU, and using a logarithmic depth buffer.

## How accurate is it?

See [`docs/VALIDATION.md`](docs/VALIDATION.md) for every test and tolerance, and
[`docs/PHYSICS.md`](docs/PHYSICS.md) for the methods and their limits. Headlines, all measured by
the test suite:

- Earth's sidereal year: 365.2591 days simulated, 365.2564 real.
- Full Solar System with moons over a century: relative energy error 3 × 10⁻¹⁵.
- Mercury's relativistic perihelion advance: 42.98″ per century.
- Free fall from 1 AU into the Sun: 64.56 days, matching the analytic value to 10⁻⁵.
- Eight planets over 100,000 years, outer planets over a million: bounded energy error, no drift.

And the main caveats: bodies are point masses, gravity is instantaneous, collisions and tidal
break-up follow scaling laws rather than hydrodynamics, initial positions are good to arcminutes
rather than ephemeris grade, and with every moon present the engine manages about one simulated
year per second — it reports the shortfall rather than quietly lowering accuracy.

## Licence

MIT for the code. Coastline data: Natural Earth (public domain) via the `world-atlas` package (ISC).
Three.js (MIT), React (MIT), zustand (MIT).
