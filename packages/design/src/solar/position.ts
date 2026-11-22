/**
 * SI-001 (D-SI-01): the sun's position computed inline from the standard NOAA solar-position
 * algorithm. Given a latitude, a longitude and a UTC instant, it returns the sun's azimuth and
 * altitude. Pure astronomy: no network, no paid API, no randomness, no clock read. The same inputs
 * always give the same output.
 *
 * The maths follows the NOAA General Solar Position Calculations (the equations behind the public
 * NOAA Solar Calculator). Kept inline, not pulled from a library, so every step is auditable and
 * testable (D-SI-01); `suncalc` is named in the prompt only as an optional test cross-check and is
 * not added as a runtime dependency here.
 *
 * Conventions:
 * - `azimuthDeg` is measured clockwise from true north: 0 = north, 90 = east, 180 = south,
 *   270 = west.
 * - `altitudeDeg` is the angle above the horizon: positive above, negative below (night). It is the
 *   true geometric altitude; atmospheric refraction is not applied (it matters only within about a
 *   degree of the horizon and does not change a per-room sun estimate).
 */

export interface SunPosition {
  /** Clockwise from true north, degrees, 0 to under 360. */
  azimuthDeg: number;
  /** Above the horizon, degrees; negative below the horizon. */
  altitudeDeg: number;
}

const rad = (d: number) => (d * Math.PI) / 180;
const deg = (r: number) => (r * 180) / Math.PI;

/** Julian Day for a UTC instant (NOAA; valid for the Gregorian calendar). */
export function julianDay(dateUtc: Date): number {
  // Days since the Unix epoch (1970-01-01T00:00:00Z) plus the Julian Day of that epoch.
  return dateUtc.getTime() / 86_400_000 + 2_440_587.5;
}

/**
 * The sun's azimuth and altitude for a latitude, longitude and UTC instant (NOAA algorithm).
 * `lat`/`lon` are in degrees (north and east positive); `dateUtc` is a UTC instant.
 */
export function sunPosition(lat: number, lon: number, dateUtc: Date): SunPosition {
  const jd = julianDay(dateUtc);
  // Julian century from J2000.0.
  const t = (jd - 2_451_545) / 36_525;

  // Geometric mean longitude of the sun (degrees), reduced to 0..360.
  const l0 = mod360(280.46646 + t * (36_000.76983 + t * 0.0003032));
  // Geometric mean anomaly of the sun (degrees).
  const m = 357.52911 + t * (35_999.05029 - 0.0001537 * t);
  // Eccentricity of earth's orbit.
  const e = 0.016708634 - t * (0.000042037 + 0.0000001267 * t);
  // Sun's equation of the centre (degrees).
  const c =
    Math.sin(rad(m)) * (1.914602 - t * (0.004817 + 0.000014 * t)) +
    Math.sin(rad(2 * m)) * (0.019993 - 0.000101 * t) +
    Math.sin(rad(3 * m)) * 0.000289;
  // Sun's true longitude (degrees).
  const trueLong = l0 + c;
  // Apparent longitude of the sun (degrees), correcting for nutation and aberration.
  const omega = 125.04 - 1934.136 * t;
  const lambda = trueLong - 0.00569 - 0.00478 * Math.sin(rad(omega));

  // Mean obliquity of the ecliptic (degrees) and its correction.
  const seconds = 21.448 - t * (46.815 + t * (0.00059 - t * 0.001813));
  const epsilon0 = 23 + (26 + seconds / 60) / 60;
  const epsilon = epsilon0 + 0.00256 * Math.cos(rad(omega));

  // Sun's declination (degrees).
  const declination = deg(Math.asin(Math.sin(rad(epsilon)) * Math.sin(rad(lambda))));

  // Equation of time (minutes).
  const y = Math.tan(rad(epsilon / 2)) ** 2;
  const eqTime =
    4 *
    deg(
      y * Math.sin(2 * rad(l0)) -
        2 * e * Math.sin(rad(m)) +
        4 * e * y * Math.sin(rad(m)) * Math.cos(2 * rad(l0)) -
        0.5 * y * y * Math.sin(4 * rad(l0)) -
        1.25 * e * e * Math.sin(2 * rad(m)),
    );

  // Minutes past UTC midnight.
  const minutes =
    dateUtc.getUTCHours() * 60 +
    dateUtc.getUTCMinutes() +
    dateUtc.getUTCSeconds() / 60 +
    dateUtc.getUTCMilliseconds() / 60_000;

  // True solar time (minutes), then the hour angle (degrees), -180..180.
  const trueSolarTime = mod(minutes + eqTime + 4 * lon, 1_440);
  let hourAngle = trueSolarTime / 4 - 180;
  if (hourAngle < -180) hourAngle += 360;

  // Solar zenith angle (degrees).
  const cosZenith =
    Math.sin(rad(lat)) * Math.sin(rad(declination)) +
    Math.cos(rad(lat)) * Math.cos(rad(declination)) * Math.cos(rad(hourAngle));
  const zenith = deg(Math.acos(clampUnit(cosZenith)));
  const altitude = 90 - zenith;

  // Solar azimuth (degrees clockwise from north).
  let azimuth: number;
  const denom = Math.cos(rad(90 - zenith)) * Math.cos(rad(lat));
  if (Math.abs(denom) < 1e-9) {
    azimuth = altitude > 0 ? 180 : 0;
  } else {
    const cosAz = (Math.sin(rad(lat)) * Math.cos(rad(zenith)) - Math.sin(rad(declination))) / denom;
    const a = deg(Math.acos(clampUnit(cosAz)));
    // NOAA azimuth (clockwise from north): after solar noon (hour angle positive) the sun is in the
    // west, `a + 180`; before noon in the east, `540 - a`.
    azimuth = hourAngle > 0 ? mod360(a + 180) : mod360(540 - a);
  }

  return { azimuthDeg: azimuth, altitudeDeg: altitude };
}

/** The sun's declination (degrees) for a UTC instant: the latitude where the sun is overhead. */
export function sunDeclination(dateUtc: Date): number {
  const jd = julianDay(dateUtc);
  const t = (jd - 2_451_545) / 36_525;
  const l0 = mod360(280.46646 + t * (36_000.76983 + t * 0.0003032));
  const m = 357.52911 + t * (35_999.05029 - 0.0001537 * t);
  const c =
    Math.sin(rad(m)) * (1.914602 - t * (0.004817 + 0.000014 * t)) +
    Math.sin(rad(2 * m)) * (0.019993 - 0.000101 * t) +
    Math.sin(rad(3 * m)) * 0.000289;
  const omega = 125.04 - 1934.136 * t;
  const lambda = l0 + c - 0.00569 - 0.00478 * Math.sin(rad(omega));
  const seconds = 21.448 - t * (46.815 + t * (0.00059 - t * 0.001813));
  const epsilon0 = 23 + (26 + seconds / 60) / 60;
  const epsilon = epsilon0 + 0.00256 * Math.cos(rad(omega));
  return deg(Math.asin(Math.sin(rad(epsilon)) * Math.sin(rad(lambda))));
}

const mod = (v: number, n: number) => ((v % n) + n) % n;
const mod360 = (v: number) => mod(v, 360);
const clampUnit = (v: number) => Math.max(-1, Math.min(1, v));
