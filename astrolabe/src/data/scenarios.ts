/**
 * Scenario library. Each scenario builds a complete universe and carries the science notes shown
 * in the interface: what is being demonstrated, what to look for, and where the simulation's
 * model stops being trustworthy.
 */
import type { UniverseState } from '../physics/types';
import { AU, DAY, YEAR } from '../physics/constants';
import { buildSolarSystem } from './solarSystem';

export type ScenarioCategory = 'Solar system' | 'What if' | 'Orbital mechanics' | 'Stars and chaos' | 'Formation and collisions';

export interface Scenario {
  id: string;
  title: string;
  category: ScenarioCategory;
  /** One line for the library card. */
  summary: string;
  /** Short paragraphs explaining the physics. */
  science: string[];
  /** Things to try or watch for. */
  watch: string[];
  /** Honest limits of the model for this experiment. */
  limitations: string[];
  build: () => UniverseState;
}

export const SCENARIOS: Scenario[] = [
  {
    id: 'solar-system',
    title: 'The Solar System',
    category: 'Solar system',
    summary: 'Sun, eight planets, major moons, dwarf planets, three comets and the asteroid belt at J2000.',
    science: [
      'Every body here attracts every other body. Nothing follows a stored orbit: the ellipses you see are what Newtonian gravity produces from the positions and velocities on 1 January 2000.',
      'Initial conditions come from the JPL approximate planetary elements and published satellite mean elements, with masses taken from measured GM values.',
    ],
    watch: [
      'Speed up to a few months per second and watch the inner planets lap the outer ones.',
      'Select the Moon and open the charts: its distance from Earth oscillates because the Sun perturbs its orbit.',
      'Follow comet Encke through perihelion and watch its tail swing away from the Sun.',
    ],
    limitations: [
      'Positions agree with the real sky to roughly arcminutes near the year 2000 and drift over centuries; this is not an ephemeris.',
      'Bodies are point masses: no planetary oblateness, no tidal dissipation, no radiation forces.',
      'The asteroid belt and Trojans are massless test particles: they feel gravity but exert none.',
    ],
    build: () => buildSolarSystem().build('The Solar System', {}, {
      scenarioId: 'solar-system',
      view: { focus: 'Sun', distance: 7.5 * AU, elevation: 0.65, azimuth: -1.2, rate: 5 * DAY, scaleMode: 'enhanced', trails: true },
    }),
  },
];

export function scenarioById(id: string): Scenario | undefined { return SCENARIOS.find((s) => s.id === id); }
void YEAR;
