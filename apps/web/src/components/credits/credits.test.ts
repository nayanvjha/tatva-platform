import { creditPriceLine, PAYMENTS_NOT_SET_UP } from '@tatva/contracts';
import { describe, expect, it } from 'vitest';
import { priceLineFor } from './credits-client';

/** G-24: the price line comes from the API's numbers, and says nothing while credits are off. */
const balance = (o: Partial<Parameters<typeof priceLineFor>[0] & object> = {}) => ({
  balance: 5,
  held: 2,
  available: 3,
  enabled: true,
  prices: { room_redesign: 2 },
  ...o,
});

describe('credit price line', () => {
  it('names the price and what is available, and a free capability as free', () => {
    expect(priceLineFor(balance(), 'room_redesign')).toBe('Uses 2 credits. You have 3.');
    expect(priceLineFor(balance(), 'design_brief')).toBe('This does not use credits.');
    expect(creditPriceLine(1, 1)).toBe('Uses 1 credit. You have 1.');
  });
  it('is hidden while credits are off or unknown, and never offers a payment', () => {
    expect(priceLineFor(balance({ enabled: false }), 'room_redesign')).toBeNull();
    expect(priceLineFor(null, 'room_redesign')).toBeNull();
    expect(PAYMENTS_NOT_SET_UP).toBe('Payments are not set up yet.');
  });
});
