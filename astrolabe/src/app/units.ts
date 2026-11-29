/** Unit conversion and number formatting for the interface. */
import { AU, DAY, J2000_JD, J2000_UNIX_MS, M_EARTH, M_JUPITER, M_SUN, R_EARTH, R_SUN, YEAR } from '../physics/constants';
import type { MassUnit, Units } from './store';

export interface UnitOption { id: string; label: string; factor: number }

export const MASS_UNITS: UnitOption[] = [
  { id: 'kg', label: 'kg', factor: 1 },
  { id: 'earth', label: 'M⊕', factor: M_EARTH },
  { id: 'jupiter', label: 'M♃', factor: M_JUPITER },
  { id: 'solar', label: 'M☉', factor: M_SUN },
];
export const LENGTH_UNITS: UnitOption[] = [
  { id: 'm', label: 'm', factor: 1 },
  { id: 'km', label: 'km', factor: 1e3 },
  { id: 'rearth', label: 'R⊕', factor: R_EARTH },
  { id: 'rsun', label: 'R☉', factor: R_SUN },
  { id: 'au', label: 'AU', factor: AU },
];
export const SPEED_UNITS: UnitOption[] = [
  { id: 'm/s', label: 'm/s', factor: 1 },
  { id: 'km/s', label: 'km/s', factor: 1e3 },
  { id: 'au/yr', label: 'AU/yr', factor: AU / YEAR },
];
export const TIME_UNITS: UnitOption[] = [
  { id: 's', label: 's', factor: 1 },
  { id: 'min', label: 'min', factor: 60 },
  { id: 'h', label: 'h', factor: 3600 },
  { id: 'd', label: 'd', factor: DAY },
  { id: 'yr', label: 'yr', factor: YEAR },
];

const SUP: Record<string, string> = { '-': '⁻', '0': '⁰', '1': '¹', '2': '²', '3': '³', '4': '⁴', '5': '⁵', '6': '⁶', '7': '⁷', '8': '⁸', '9': '⁹' };
const sup = (n: number): string => String(n).split('').map((c) => SUP[c] ?? c).join('');

/** Format a number with `sig` significant digits; switches to ×10ⁿ notation outside 1e-3..1e6. */
export function fmtNum(v: number, sig = 4): string {
  if (v === 0) return '0';
  if (!Number.isFinite(v)) return Number.isNaN(v) ? '—' : v > 0 ? '∞' : '−∞';
  const a = Math.abs(v);
  if (a >= 1e6 || a < 1e-3) {
    const e = Math.floor(Math.log10(a));
    let m = v / Math.pow(10, e);
    let ms = m.toFixed(Math.max(0, sig - 1));
    if (Math.abs(Number(ms)) >= 10) { m /= 10; ms = m.toFixed(Math.max(0, sig - 1)); return `${ms.replace('-', '−')} × 10${sup(e + 1)}`; }
    return `${ms.replace('-', '−')} × 10${sup(e)}`;
  }
  const digits = Math.max(0, sig - 1 - Math.floor(Math.log10(a)));
  const s = v.toLocaleString('en-US', { maximumFractionDigits: Math.min(digits, 12), minimumFractionDigits: 0 });
  return s.replace('-', '−');
}

/** Pick the option whose value is nearest to "a few" units. */
function auto(v: number, opts: [number, string][]): [number, string] {
  const a = Math.abs(v);
  let best = opts[0];
  for (const o of opts) if (a >= o[0] * 0.9995) best = o;
  return best;
}

export function fmtMass(kg: number, u: Units, sig = 4): string {
  const unit: MassUnit = u.mass;
  if (unit === 'kg' || u.system === 'si') return `${fmtNum(kg, sig)} kg`;
  const o = MASS_UNITS.find((m) => m.id === unit)!;
  return `${fmtNum(kg / o.factor, sig)} ${o.label}`;
}

export function fmtLength(m: number, u: Units, sig = 4): string {
  if (!Number.isFinite(m)) return m > 0 ? '∞' : '—';
  if (u.system === 'si') {
    const [f, l] = auto(m, [[1, 'm'], [1e3, 'km']]);
    return `${fmtNum(m / f, sig)} ${l}`;
  }
  // AU is used from 0.01 AU upwards (the switch-over threshold is not the unit size).
  const a = Math.abs(m);
  if (a >= 63241.077 * AU) return `${fmtNum(m / (63241.077 * AU), sig)} ly`;
  if (a >= 0.01 * AU) return `${fmtNum(m / AU, sig)} AU`;
  const [f, l] = auto(m, [[1, 'm'], [1e3, 'km']]);
  return `${fmtNum(m / f, sig)} ${l}`;
}

export function fmtSpeed(ms: number, u: Units, sig = 4): string {
  if (u.system === 'si') return `${fmtNum(ms, sig)} m/s`;
  const [f, l] = auto(ms, [[1, 'm/s'], [1e3, 'km/s']]);
  return `${fmtNum(ms / f, sig)} ${l}`;
}

export function fmtAccel(a: number, _u: Units, sig = 4): string { return `${fmtNum(a, sig)} m/s²`; }
export function fmtForce(n: number, _u: Units, sig = 4): string { return `${fmtNum(n, sig)} N`; }
export function fmtEnergy(j: number, _u: Units, sig = 4): string { return `${fmtNum(j, sig)} J`; }
export function fmtDensity(d: number, _u: Units, sig = 4): string { return `${fmtNum(d, sig)} kg/m³`; }
export function fmtAngleDeg(rad: number, sig = 5): string { return `${fmtNum(rad * 180 / Math.PI, sig)}°`; }
export function fmtTemperature(k: number, sig = 4): string { return `${fmtNum(k, sig)} K`; }

/** A duration, in the most natural unit. */
export function fmtDuration(s: number, u: Units, sig = 4): string {
  if (!Number.isFinite(s)) return s > 0 ? '∞' : '—';
  if (u.system === 'si') return `${fmtNum(s, sig)} s`;
  const [f, l] = auto(s, [[1, 's'], [60, 'min'], [3600, 'h'], [DAY, 'd'], [YEAR, 'yr'], [1e3 * YEAR, 'kyr'], [1e6 * YEAR, 'Myr'], [1e9 * YEAR, 'Gyr']]);
  return `${fmtNum(s / f, sig)} ${l}`;
}

/** Simulation speed, e.g. "5.00 days / s". */
export function fmtRate(simSecondsPerSecond: number): string {
  const a = Math.abs(simSecondsPerSecond);
  const [f, l] = auto(a, [[1, 's'], [60, 'min'], [3600, 'hours'], [DAY, 'days'], [YEAR, 'years'], [1e3 * YEAR, 'kyr'], [1e6 * YEAR, 'Myr']]);
  const v = a / f;
  return `${v >= 100 ? v.toFixed(0) : v >= 10 ? v.toFixed(1) : v.toFixed(2)} ${l}/s`;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/**
 * Calendar date for a simulation time. Within ±200,000 years of the epoch a proleptic Gregorian
 * date is shown; beyond that, the elapsed time in years.
 */
export function fmtDate(simSeconds: number, epochJD = J2000_JD, withTime = true): string {
  const yearsFromEpoch = simSeconds / YEAR;
  if (Math.abs(yearsFromEpoch) > 2e5) {
    const [f, l] = auto(Math.abs(yearsFromEpoch), [[1, 'yr'], [1e3, 'kyr'], [1e6, 'Myr'], [1e9, 'Gyr']]);
    return `T ${yearsFromEpoch < 0 ? '−' : '+'} ${(Math.abs(yearsFromEpoch) / f).toFixed(3)} ${l}`;
  }
  const ms = J2000_UNIX_MS + (epochJD - J2000_JD) * DAY * 1000 + simSeconds * 1000;
  const d = new Date(ms);
  if (Number.isNaN(d.getTime())) return `T + ${yearsFromEpoch.toFixed(1)} yr`;
  const y = d.getUTCFullYear();
  const date = `${String(d.getUTCDate()).padStart(2, '0')} ${MONTHS[d.getUTCMonth()]} ${y < 0 ? `${-y + 1} BCE` : y}`;
  if (!withTime) return date;
  return `${date}  ${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}:${String(d.getUTCSeconds()).padStart(2, '0')}`;
}

/** Elapsed time since the start, signed, compact: "+ 3.25 yr". */
export function fmtElapsed(simSeconds: number): string {
  const a = Math.abs(simSeconds);
  const [f, l] = auto(a, [[1, 's'], [60, 'min'], [3600, 'h'], [DAY, 'd'], [YEAR, 'yr'], [1e3 * YEAR, 'kyr'], [1e6 * YEAR, 'Myr']]);
  return `${simSeconds < 0 ? '−' : '+'} ${(a / f).toFixed(a / f >= 100 ? 1 : 2)} ${l}`;
}

/** Best default unit option for editing a value. */
export function pickUnit(value: number, options: UnitOption[]): UnitOption {
  const a = Math.abs(value);
  let best = options[0];
  for (const o of options) if (a >= o.factor * 0.1) best = o;
  return best;
}
