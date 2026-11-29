# Physics and numerical methods

This document describes what Astrolabe actually computes, where each piece comes from, and where
the model stops.

## 1. Equations of motion

Every massive body *i* feels every other body *j*:

    a_i = Σ_j  G m_j (x_j − x_i) / |x_j − x_i|³

evaluated by direct summation in double precision, in SI units, in an inertial frame whose axes
are the ecliptic of J2000 (+z = ecliptic north). There is no tree code or particle mesh: for the
body counts a browser can animate (up to a few hundred), O(N²) is both the fastest and the only
exact option.

Selectable alternatives (`src/physics/forces.ts`), each with its own consistent potential so that
energy conservation can still be checked:

| Law | Force between two bodies | Potential |
|---|---|---|
| Power law | G m₁m₂ r₀ⁿ⁻² / rⁿ | −G m₁m₂ r₀ⁿ⁻² / ((n−1) rⁿ⁻¹); logarithmic for n = 1 |
| Yukawa | G m₁m₂ e^{−r/λ} (1/r² + 1/λr) | −G m₁m₂ e^{−r/λ} / r |
| Plummer softening | r² → r² + ε² in any of the above | same substitution |

## 2. Integrators

All four live in `src/physics/integrators/` and are independent implementations written from the
published algorithms.

### IAS15 (default up to 96 bodies)

A 15th-order Gauss–Radau scheme (Everhart 1985; Rein & Spiegel 2015). Over each step the
acceleration of every coordinate is a 7th-degree polynomial fitted at seven Gauss–Radau nodes by a
predictor–corrector iteration (typically three passes). The step is chosen from the acceleration
and its first two derivatives (Pham, Rein & Spiegel 2024): dt = (5040 ε)^{1/7} · min_i
√(2a² / (ȧ² + a·ä)), ε = 10⁻⁹. For a circular orbit this gives about 36 steps per period.

Why not the original step criterion based on the highest coefficient: with moons, positions are
~10¹² m from the origin while separations are ~10⁸ m, and round-off in that coefficient is amplified
several thousand times, which collapses the step. The derivative-based criterion does not have that
failure. (This was found by testing; see the regression notes in `tests/integrators.test.ts`.)

Two safeguards were added for interactive pacing, where the caller frequently truncates a step to
the end of an animation frame: the predictor is discarded rather than rescaled when the step
changes by more than 8× or less than 1/64×, and a truncated step may shrink but never enlarge the
next step estimate.

Energy error in practice: 10⁻¹⁵ to 10⁻¹⁴ over centuries for the full Solar System.

### Leapfrog and Yoshida (symplectic, for many bodies)

Kick–drift–kick leapfrog (2nd order) and Yoshida's three-stage composition (4th order). They are
symplectic and time-reversible at constant step, so energy oscillates without drifting.

The step is shared by all bodies and restricted to 2ᵏ seconds. It shrinks immediately when
η · min over pairs of the dynamical time τ demands it, where

    τ_pair = min( √(r / a_rel),  max( r / v_rel,  0.03 √(r / a_rel) ) )

but grows back only after 200/η consecutive steps for which a larger step would have been safe.
A periodic system therefore settles on one fixed step set by its closest approach and stays
symplectic; the step breathes only for one-off encounters. Highly eccentric orbits (e > 0.9) defeat
this and show a slow drift: use IAS15 for those.

### Wisdom–Holman (long-term planetary systems)

The mapping of Wisdom & Holman (1991) in democratic-heliocentric coordinates (Duncan, Levison & Lee
1998). Each step advances every planet along its exact Kepler orbit around the star (a
universal-variable solver handles ellipses and hyperbolae) and applies planet–planet attraction as
kicks. The energy error is bounded and proportional to (planet/star mass ratio) × dt².

It is only valid while one body dominates and planets stay apart. The engine checks every step and
hands over to IAS15 while any pair is within 3 mutual Hill radii, or while a periapsis passage would
get fewer than 12 steps; it returns to the mapping when the encounter ends (4 Hill radii).
Systems with moons spend their whole life in that fallback, which is the correct outcome.

## 3. General relativity

Optional first post-Newtonian correction between every body above 10²⁸ kg and each lighter body,
applied to the relative motion and shared so that momentum is conserved. With μ = G(m₁+m₂):

- IAS15 uses the velocity-dependent form  a = μ/(c²r³) [(4μ/r − v²) r + 4 (r·v) v].
- Symplectic integrators use the potential −3μ²/(c²r²), which is position-only (keeping them
  symplectic) and yields the same perihelion advance, 6πμ / (c² a (1−e²)) per orbit.

This is not general relativity: no frame dragging, no gravitational radiation, no light bending, and
it fails near a horizon. The "speed of light" slider scales c in this term so the effect can be
exaggerated for demonstration.

## 4. Collisions

Detected by sphere overlap after each step plus a swept closest-approach test (straight relative
motion across the step), so fast small bodies cannot tunnel through targets.

- **Merge**: one body with the summed mass, momentum and volume. Relative kinetic energy ½ μ v²
  is recorded as heat.
- **Fragment**: specific impact energy Q_R is compared with the catastrophic-disruption threshold
  Q*_RD of Leinhardt & Stewart (2012) (gravity regime, c* = 1.9, with their mass-ratio correction).
  The largest remnant keeps M_tot (1 − Q_R / 2Q*_RD), or the super-catastrophic power law beyond
  1.8 Q*_RD; the remainder leaves as 3–14 fragments near the escape speed, with total momentum and
  centre of mass preserved exactly and ejecta kinetic energy capped at 60 % of the impact energy.
  Impact angle only biases ejecta directions. This is a scaling law, not hydrodynamics.
- **Bounce**: hard-sphere impulse with a coefficient of restitution.

### The ledger

Mergers and break-ups move energy and angular momentum out of the orbital degrees of freedom
(into heat, internal binding, spin). The engine measures the orbital totals before and after each
event and accumulates the differences, so that

    E_orbital + E_events        and        L_orbital + L_events

stay constant. The charts plot those sums. User edits (changing a mass, G, adding a body) reset the
baseline instead, because they change the totals legitimately.

## 5. Tides and the Roche limit

Point masses cannot deform, so tides appear only through their consequence: disruption. A
self-gravitating body (radius ≥ 200 km, not a black hole or spacecraft) that stays closer to a
heavier body than

    d = C · R_body · (M_primary / m_body)^{1/3},   C = 2.44 (fluid) or 1.26 (rigid)

for longer than two of its own free-fall times, 2√(R³/Gm), is replaced by 18 (configurable)
fragments plus massless debris. The dwell-time rule keeps fast plunges and hyperbolic fly-throughs
intact, as they should be.

The fragments start as a prolate ellipsoid of the original volume, stretched 3.2 : 0.56 : 0.56
toward the primary and rotating synchronously — a body already drawn out past the critical Roche
figure, whose self-gravity along the long axis (about 0.14 of the sphere's) is below the tidal
stretching everywhere inside the limit. From then on the motion is ordinary N-body dynamics: the
arc and ring that form are produced by differential rotation, not scripted.

Fragments inside the same Roche zone do not merge with each other; outside it they can re-accrete
into moonlets, and a re-accreted clump that wanders back inside is pulled apart again. Fragments
attract one another with a Plummer-softened force (ε = half the sum of their radii), which stays
finite and smooth while they overlap; their attraction to every other body is the exact point-mass
force.

The inspector also reports the tidal acceleration 2GMr/d³ across a body and its Hill radius.
Not modelled: tidal dissipation, orbital migration, spin, heating.

## 6. Test particles

Asteroid belts, Trojans, disc dust and debris are massless: they feel the massive bodies and exert
nothing. Each is advanced by kick–drift–kick with as many sub-steps as its own local dynamical time
requires (at most 48 per flush), while massive bodies are moved linearly across the interval. With
more than 48 massive bodies, particles feel only those above 10⁻⁶ of the heaviest mass. Particles
are removed when they hit a body or pass 2000 AU. They are an approximation by construction.

## 7. Derived quantities

- **Primary**: among heavier bodies, the one with the largest m/r³, preferring those to which the
  body is bound. If that primary is in a tight binary seen from outside, the pair's barycentre and
  combined mass are used (circumbinary planets).
- **Osculating elements**: the Kepler orbit that matches the current position and velocity about
  the primary. They are exact functions of the state, and they wobble because other bodies perturb
  the motion — that wobble is physics, not noise.
- **Equilibrium temperature**: T = [(1−A) Σ L/(16πσd²)]^{1/4}. No greenhouse effect or internal heat.
- **Stars created in the sandbox**: piecewise mass–luminosity and mass–radius relations for the
  main sequence; colour from a black-body fit. Rough by nature.

The interface marks every number as *simulated* (integrated state), *derived* (exact function of
the state), *model* (estimate beyond point-mass gravity) or *input*.

## 8. Initial conditions

- Planets: JPL "Approximate Positions of the Planets" Keplerian elements at J2000, interpreted as
  the orbit of each planet system's barycentre, with μ = G(M☉ + m_system).
- Masses: from measured GM values (JPL DE440 and satellite ephemerides) divided by CODATA G.
- Moons: mean elements in the planet's equatorial frame (IAU 2015 poles), the Moon in the ecliptic
  frame. Galilean moons use Lieske's mean longitudes so the Laplace resonance has the right phase.
  The Moon's initial semi-major axis (381,831 km osculating) is calibrated so the simulated
  sidereal month averages 27.32 days; other moons' phases are arbitrary.
- Dwarf planets and comets: published elements, epoch phase approximate.
- The asteroid belt is a statistical population (with the Kirkwood gaps pre-carved), not a
  catalogue.

Omitted on purpose: Phobos and Deimos (7.7- and 30-hour orbits would cut the achievable speed
several-fold), planetary oblateness, rings as dynamical bodies.

## 9. Known limits, in one place

1. Newtonian point masses, optionally with a first-order relativistic term.
2. Gravity acts instantaneously.
3. No gas, radiation pressure, outgassing, drag or thrust.
4. Collision and tidal outcomes are scaling-law models.
5. Test particles are passive and approximately integrated.
6. With all moons present the achievable speed is about one simulated year per real second; the
   engine reports the shortfall rather than lowering accuracy.
7. Chaotic systems (three-body encounters, the inner Solar System over millions of years) amplify
   round-off: individual outcomes are samples, not predictions.

## References

- Everhart, E. (1985). An efficient integrator that uses Gauss–Radau spacings. *IAU Colloq. 83*.
- Rein, H. & Spiegel, D. S. (2015). IAS15: a fast, adaptive, high-order integrator for gravitational dynamics. *MNRAS* 446, 1424.
- Pham, D., Rein, H. & Spiegel, D. S. (2024). A new timestep criterion for N-body simulations. *OJAp* 7.
- Wisdom, J. & Holman, M. (1991). Symplectic maps for the N-body problem. *AJ* 102, 1528.
- Duncan, M. J., Levison, H. F. & Lee, M. H. (1998). A multiple time step symplectic algorithm for integrating close encounters. *AJ* 116, 2067.
- Yoshida, H. (1990). Construction of higher order symplectic integrators. *Phys. Lett. A* 150, 262.
- Leinhardt, Z. M. & Stewart, S. T. (2012). Collisions between gravity-dominated bodies. I. *ApJ* 745, 79.
- Nobili, A. M. & Roxburgh, I. W. (1986). Simulation of general relativistic corrections in long term numerical integrations of planetary orbits. *IAU Symp. 114*.
- Tamayo, D. et al. (2020). REBOUNDx: a library for adding conservative and dissipative forces to otherwise symplectic N-body integrations. *MNRAS* 491, 2885.
- Murray, C. D. & Dermott, S. F. (1999). *Solar System Dynamics*. Cambridge University Press.
- Standish, E. M. Keplerian elements for approximate positions of the major planets. JPL Solar System Dynamics.
- Chenciner, A. & Montgomery, R. (2000). A remarkable periodic solution of the three-body problem. *Ann. Math.* 152, 881.
- Szebehely, V. & Peters, C. F. (1967). Complete solution of a general problem of three bodies. *AJ* 72, 876.
- Doyle, L. R. et al. (2011). Kepler-16: a transiting circumbinary planet. *Science* 333, 1602.
