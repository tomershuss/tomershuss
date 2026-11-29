/** Physical constants (SI) and unit conversions. CODATA 2018 / IAU 2012–2015 values. */

export const G_SI = 6.6743e-11;            // m^3 kg^-1 s^-2
export const C_LIGHT = 299_792_458;        // m/s (exact)
export const AU = 149_597_870_700;         // m (exact, IAU 2012)
export const DAY = 86_400;                 // s
export const YEAR = 365.25 * DAY;          // Julian year, s
export const SIDEREAL_YEAR = 365.256363004 * DAY;
export const STEFAN_BOLTZMANN = 5.670374419e-8; // W m^-2 K^-4
export const J2000_JD = 2451545.0;
/** Milliseconds since the Unix epoch at J2000.0 (2000-01-01 12:00 TT, treated as UTC here). */
export const J2000_UNIX_MS = Date.UTC(2000, 0, 1, 12, 0, 0);

// Gravitational parameters GM (m^3/s^2). GM is known far more precisely than G or M separately,
// so masses are derived as GM / G_SI and the simulation reproduces the measured GM exactly.
export const GM_SUN = 1.32712440018e20;
export const GM_EARTH = 3.986004418e14;
export const GM_JUPITER = 1.26686534e17;

export const M_SUN = GM_SUN / G_SI;        // 1.98841e30 kg
export const M_EARTH = GM_EARTH / G_SI;    // 5.9722e24 kg
export const M_JUPITER = GM_JUPITER / G_SI;
export const M_MOON = 4.9048695e12 / G_SI;

export const R_SUN = 6.957e8;              // m (IAU nominal)
export const R_EARTH = 6.371e6;            // m (mean)
export const R_JUPITER = 6.9911e7;         // m (mean)
export const L_SUN = 3.828e26;             // W (IAU nominal)

export const DEG = Math.PI / 180;
export const ARCSEC = DEG / 3600;
export const TWO_PI = 2 * Math.PI;

/** Obliquity of the ecliptic at J2000, used to convert IAU pole directions (equatorial) to ecliptic. */
export const OBLIQUITY_J2000 = 23.439281 * DEG;
