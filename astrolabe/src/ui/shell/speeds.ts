import { DAY, YEAR } from '../../physics/constants';

export const MIN_RATE = 1;
export const MAX_RATE = 1e4 * YEAR;

/** Speed presets in simulated seconds per real second. */
export const SPEED_PRESETS: { rate: number; label: string }[] = [
  { rate: 1, label: 'Real time' },
  { rate: 60, label: '1 min/s' },
  { rate: 600, label: '10 min/s' },
  { rate: 3600, label: '1 hour/s' },
  { rate: 6 * 3600, label: '6 hours/s' },
  { rate: DAY, label: '1 day/s' },
  { rate: 5 * DAY, label: '5 days/s' },
  { rate: 30 * DAY, label: '30 days/s' },
  { rate: 0.25 * YEAR, label: '3 months/s' },
  { rate: YEAR, label: '1 year/s' },
  { rate: 10 * YEAR, label: '10 years/s' },
  { rate: 100 * YEAR, label: '100 years/s' },
  { rate: 1e3 * YEAR, label: '1 kyr/s' },
  { rate: 1e4 * YEAR, label: '10 kyr/s' },
];

/** Next preset above (dir = 1) or below (dir = −1) the current rate. */
export function neighbourRate(rate: number, dir: 1 | -1): number {
  if (dir > 0) {
    for (const p of SPEED_PRESETS) if (p.rate > rate * 1.02) return p.rate;
    return MAX_RATE;
  }
  for (let k = SPEED_PRESETS.length - 1; k >= 0; k--) if (SPEED_PRESETS[k].rate < rate * 0.98) return SPEED_PRESETS[k].rate;
  return MIN_RATE;
}
