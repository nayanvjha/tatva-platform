import { describe, expect, it } from 'vitest';
import { IdempotencyKeys, normalisePhone, phoneLast2, uuidV4 } from './index';

const V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

describe('uuidV4', () => {
  it('produces distinct version 4 UUIDs', () => {
    const a = uuidV4();
    expect(a).toMatch(V4);
    expect(uuidV4()).not.toBe(a);
  });
});

describe('IdempotencyKeys', () => {
  it('reuses the key for retries of one action and renews it after release', () => {
    const keys = new IdempotencyKeys();
    const first = keys.keyFor('send-enquiry:pro-1');
    expect(keys.keyFor('send-enquiry:pro-1')).toBe(first);
    expect(keys.keyFor('send-enquiry:pro-2')).not.toBe(first);
    keys.release('send-enquiry:pro-1');
    expect(keys.keyFor('send-enquiry:pro-1')).not.toBe(first);
  });

  it('rejects an empty action id', () => {
    expect(() => new IdempotencyKeys().keyFor('  ')).toThrow();
  });
});

describe('normalisePhone', () => {
  it('accepts Indian mobiles in common forms and rejects the rest', () => {
    for (const raw of [
      '9812345670',
      '+91 98123 45670',
      '919812345670',
      '09812345670',
      '98123-45670',
    ]) {
      expect(normalisePhone(raw)).toBe('+919812345670');
    }
    for (const raw of ['5812345670', '981234567', '+1 415 555 0100', '', 'abcdefghij']) {
      expect(normalisePhone(raw)).toBeNull();
    }
    expect(phoneLast2('+919812345670')).toBe('70');
  });
});
