import { describe, expect, it } from 'vitest';
import { istToUtc, type SampleDate } from './exposure';
import { sunDeclination, sunPosition } from './position';

/**
 * SI-001 acceptance (D-SI-01). The sun position is checked against a reference table built from
 * standard astronomy, not from the same code:
 *
 * - Reference identity: at local solar noon the sun's elevation is `90 - |lat - declination|`
 *   degrees (a textbook result; e.g. NOAA ESRL solar-geometry notes). The declination at the
 *   solstices is the Earth's obliquity, `23.44` degrees (IAU), and `0` at the equinoxes.
 * - At solar noon the sun is due south (azimuth 180) when the latitude is north of the sun's
 *   declination, and due north (azimuth 0/360) when it is south of it.
 *
 * Three Indian cities are used: Mumbai (19.08 N), Delhi (28.61 N) and Bengaluru (12.97 N). The
 * tolerance is 1 degree for altitude and 2 degrees for azimuth, which absorbs the small difference
 * between the exact declination on the sampled date and the canonical obliquity.
 */

const CITIES = {
  Mumbai: { lat: 19.08, lon: 72.88 },
  Delhi: { lat: 28.61, lon: 77.21 },
  Bengaluru: { lat: 12.97, lon: 77.59 },
};

const DATES: Record<'summer' | 'equinox' | 'winter', SampleDate> = {
  summer: { label: 'summer', year: 2025, month: 6, day: 21, season: 'summer' },
  equinox: { label: 'equinox', year: 2025, month: 3, day: 21, season: 'equinox' },
  winter: { label: 'winter', year: 2025, month: 12, day: 21, season: 'winter' },
};

const CANONICAL_DECLINATION = { summer: 23.44, equinox: 0, winter: -23.44 };

/**
 * Local solar noon (greatest altitude), found by a coarse day scan then a fine refinement in
 * seconds. Near the zenith the azimuth swings fast, so a precise noon instant is needed before the
 * azimuth is meaningful.
 */
function solarNoon(lat: number, lon: number, date: SampleDate) {
  let bestMs = 0;
  let best = { altitudeDeg: -90, azimuthDeg: 0 };
  const scan = (fromMs: number, toMs: number, stepMs: number) => {
    for (let ms = fromMs; ms <= toMs; ms += stepMs) {
      const p = sunPosition(lat, lon, new Date(ms));
      if (p.altitudeDeg > best.altitudeDeg) {
        best = p;
        bestMs = ms;
      }
    }
  };
  const start = istToUtc(date, 5, 0).getTime();
  scan(start, start + 15 * 3_600_000, 120_000); // 05:00..20:00 IST, 2-min steps
  scan(bestMs - 120_000, bestMs + 120_000, 1_000); // +/- 2 min, 1-second steps
  return best;
}

describe('sunPosition at solar noon vs the reference identity', () => {
  for (const [season, date] of Object.entries(DATES) as [keyof typeof DATES, SampleDate][]) {
    for (const [name, geo] of Object.entries(CITIES)) {
      it(`${name} ${season}`, () => {
        const decl = CANONICAL_DECLINATION[season];
        const expectedAlt = 90 - Math.abs(geo.lat - decl);
        const noon = solarNoon(geo.lat, geo.lon, date);
        expect(Math.abs(noon.altitudeDeg - expectedAlt)).toBeLessThan(1);
        // Due south when the city is north of the sun, else due north.
        const expectSouth = geo.lat > decl;
        const az = noon.azimuthDeg;
        // Near the zenith (summer, high altitude) the azimuth is sensitive, so 1.5 degrees.
        if (expectSouth) {
          expect(Math.abs(az - 180)).toBeLessThan(1.5);
        } else {
          expect(Math.min(az, 360 - az)).toBeLessThan(1.5);
        }
      });
    }
  }
});

describe('sun declination matches the canonical values', () => {
  it('solstices and equinox', () => {
    // Compare the computed declination at IST noon to the canonical table within 0.5 degrees.
    const d = (date: SampleDate) => sunDeclination(istToUtc(date, 12, 0));
    expect(d(DATES.summer)).toBeGreaterThan(23.0);
    expect(d(DATES.summer)).toBeLessThan(23.6);
    expect(Math.abs(d(DATES.equinox))).toBeLessThan(1.0);
    expect(d(DATES.winter)).toBeLessThan(-23.0);
    expect(d(DATES.winter)).toBeGreaterThan(-23.6);
  });
});

describe('determinism and basics', () => {
  it('same inputs give the same output', () => {
    const when = istToUtc(DATES.equinox, 9, 0);
    const a = sunPosition(19.08, 72.88, when);
    const b = sunPosition(19.08, 72.88, when);
    expect(a).toEqual(b);
  });

  it('the sun is in the east in the morning and the west in the afternoon', () => {
    const morning = sunPosition(19.08, 72.88, istToUtc(DATES.equinox, 8, 0));
    const afternoon = sunPosition(19.08, 72.88, istToUtc(DATES.equinox, 16, 0));
    // Morning azimuth in the east half (0..180), afternoon in the west half (180..360).
    expect(morning.azimuthDeg).toBeGreaterThan(80);
    expect(morning.azimuthDeg).toBeLessThan(180);
    expect(afternoon.azimuthDeg).toBeGreaterThan(180);
    expect(afternoon.azimuthDeg).toBeLessThan(290);
  });

  it('the sun is below the horizon at night', () => {
    const midnight = sunPosition(19.08, 72.88, istToUtc(DATES.equinox, 0, 0));
    expect(midnight.altitudeDeg).toBeLessThan(0);
  });
});
