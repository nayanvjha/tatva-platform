import { describe, expect, it } from 'vitest';
import { IdempotencyKeys, uuidV4 } from './index';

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
