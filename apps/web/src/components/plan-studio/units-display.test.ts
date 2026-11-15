import { describe, expect, it } from 'vitest';
import { feetInches, metres, roomSize, simpleUnits } from './units-display';

describe('Simple mode sizes (BF-011, D-BF-0113)', () => {
  it('follows the plan: imperial and both read as feet, metric as metres', () => {
    expect(simpleUnits('imperial')).toBe('imperial');
    expect(simpleUnits('both')).toBe('imperial');
    expect(simpleUnits('metric')).toBe('metric');
  });

  it('writes feet and inches without "0 in"', () => {
    expect(feetInches(0)).toBe('0 ft');
    expect(feetInches(304.8)).toBe('1 ft');
    expect(feetInches(4_419.6)).toBe('14 ft 6 in');
    expect(feetInches(4_267.2)).toBe('14 ft');
  });

  it('rounds to the nearest inch, carrying 12 inches into a foot', () => {
    expect(feetInches(4_419.6 + 10)).toBe('14 ft 6 in');
    expect(feetInches(4_419.6 + 15)).toBe('14 ft 7 in');
    // 11.8 inches rounds to 12, which is 1 ft, not "0 ft 12 in".
    expect(feetInches(299.72)).toBe('1 ft');
  });

  it('writes metres with one decimal, never millimetres', () => {
    expect(metres(4_419.6)).toBe('4.4 m');
    expect(metres(4_000)).toBe('4.0 m');
    expect(metres(4_960)).toBe('5.0 m');
    expect(metres(0)).toBe('0.0 m');
    expect(metres(4_419.6)).not.toMatch(/mm/);
  });

  it('writes a room size in both units', () => {
    expect(roomSize(4_267.2, 4_876.8, 'imperial')).toBe('14 ft x 16 ft');
    expect(roomSize(4_300, 4_900, 'metric')).toBe('4.3 m x 4.9 m');
    expect(roomSize(4_419.6, 4_876.8, 'imperial')).toBe('14 ft 6 in x 16 ft');
  });
});
