import { describe, expect, it } from 'vitest';
import { containsLink, screenText } from './text-screen';

describe('screenText (TC-6a, D-TC-92)', () => {
  it('holds phone numbers in the shapes people type', () => {
    for (const t of ['Call 98765 43210', 'ring +91 98765-43210 please', '09876543210']) {
      expect(screenText(t), t).toBe('phone');
    }
  });

  it('holds links: schemes, www addresses and short links', () => {
    for (const t of [
      'see https://example.com/board',
      'HTTP://EXAMPLE.COM',
      'www.example.in has more',
      'my shop bit.ly/abc',
      'message me wa.me/919876543210',
      '(tinyurl.com/xyz)',
    ]) {
      expect(screenText(t), t).not.toBeNull();
    }
    expect(screenText('www.example.in')).toBe('link');
  });

  it('lets ordinary descriptions through', () => {
    for (const t of [
      'Warm oak, lime plaster and brass for the 2BHK in Sector 57',
      'Budget 4.5 lakh, 12 x 14 ft room, done by March 2027',
      'Terracotta and teal. Not too busy.',
      'Ideas from habit.lyrics and robot.co', // words that only look like hosts, no slash
      '',
    ]) {
      expect(screenText(t), t).toBeNull();
    }
  });

  it('is quick on long text', () => {
    const long = 'a.'.repeat(5000) + 'www';
    const start = performance.now();
    expect(containsLink(long)).toBe(false);
    expect(performance.now() - start).toBeLessThan(200);
  });
});
