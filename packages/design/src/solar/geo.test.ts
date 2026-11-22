import { describe, expect, it } from 'vitest';
import { cityGeo, INDIAN_CITIES } from './geo';

describe('cityGeo', () => {
  it('matches canonical names', () => {
    expect(cityGeo('Mumbai')?.city).toBe('Mumbai');
    expect(cityGeo('Delhi')?.city).toBe('Delhi');
    expect(cityGeo('Bengaluru')?.city).toBe('Bengaluru');
  });

  it('is case- and punctuation-insensitive', () => {
    expect(cityGeo('  mumbai ')?.city).toBe('Mumbai');
    expect(cityGeo('BENGALURU')?.city).toBe('Bengaluru');
  });

  it('understands old names and common spellings', () => {
    expect(cityGeo('Bombay')?.city).toBe('Mumbai');
    expect(cityGeo('Bangalore')?.city).toBe('Bengaluru');
    expect(cityGeo('Calcutta')?.city).toBe('Kolkata');
    expect(cityGeo('New Delhi')?.city).toBe('Delhi');
    expect(cityGeo('Vizag')?.city).toBe('Visakhapatnam');
  });

  it('matches a city named inside a longer string', () => {
    expect(cityGeo('Andheri, Mumbai')?.city).toBe('Mumbai');
    expect(cityGeo('Whitefield, Bengaluru 560066')?.city).toBe('Bengaluru');
  });

  it('returns null for an unknown or empty city', () => {
    expect(cityGeo('Atlantis')).toBeNull();
    expect(cityGeo('')).toBeNull();
    expect(cityGeo(null)).toBeNull();
    expect(cityGeo(undefined)).toBeNull();
  });

  it('every city has plausible Indian coordinates', () => {
    for (const c of INDIAN_CITIES) {
      expect(c.lat).toBeGreaterThan(6);
      expect(c.lat).toBeLessThan(36);
      expect(c.lon).toBeGreaterThan(68);
      expect(c.lon).toBeLessThan(98);
    }
  });
});
