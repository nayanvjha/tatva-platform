import { describe, expect, it } from 'vitest';
import { keyboardInset } from './keyboard-inset';

describe('keyboardInset (BF-150)', () => {
  it('is 0 with no visual viewport (an old browser)', () => {
    expect(keyboardInset(null, 800)).toBe(0);
    expect(keyboardInset(undefined, 800)).toBe(0);
  });

  it('is 0 when the visual viewport fills the window (no keyboard, or resizes-content)', () => {
    expect(keyboardInset({ height: 800, offsetTop: 0 }, 800)).toBe(0);
  });

  it('is the keyboard height when only the visual viewport shrinks (iOS Safari)', () => {
    expect(keyboardInset({ height: 500, offsetTop: 0 }, 800)).toBe(300);
  });

  it('takes away the visual viewport offset when the page has scrolled under the keyboard', () => {
    expect(keyboardInset({ height: 500, offsetTop: 100 }, 800)).toBe(200);
  });

  it('ignores a negative offset and sub-pixel rounding', () => {
    expect(keyboardInset({ height: 500, offsetTop: -20 }, 800)).toBe(300);
    expect(keyboardInset({ height: 799.6, offsetTop: 0 }, 800)).toBe(0);
  });

  it('rounds, and never lifts by more than the window or by nonsense readings', () => {
    expect(keyboardInset({ height: 499.4, offsetTop: 0 }, 800)).toBe(301);
    expect(keyboardInset({ height: -100, offsetTop: 0 }, 800)).toBe(800);
    expect(keyboardInset({ height: Number.NaN, offsetTop: 0 }, 800)).toBe(0);
    expect(keyboardInset({ height: 900, offsetTop: 0 }, 800)).toBe(0);
  });
});
