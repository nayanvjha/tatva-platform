import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { ApiError } from '../errors/api-error';
import { CURSOR_TTL_MS, decodeCursor, encodeCursor, inputHash } from './cursor';

const key = randomBytes(32);
const position = {
  k: [0, 3, '2026-10-20T10:00:00.000Z', null],
  id: '6f1b7a52-0f7b-4d1e-9a5e-1c2d3e4f5a6b',
};
const NOW = Date.parse('2026-10-21T08:00:00.000Z');

function code(fn: () => unknown): string | undefined {
  try {
    fn();
  } catch (err) {
    return err instanceof ApiError ? err.code : 'other';
  }
  return undefined;
}

describe('signed cursors (D-P8-08)', () => {
  it('round-trips the position for the same input', () => {
    const h = inputHash({ q: 'wardrobe', locality: ['sector-56'] });
    const token = encodeCursor(key, position, h, NOW);
    expect(decodeCursor(key, token, h, NOW + 1000)).toEqual(position);
    expect(decodeCursor(key, encodeCursor(key, position, null, NOW), null, NOW)).toEqual(position);
  });

  it('hashes input independent of key order and undefined fields', () => {
    expect(inputHash({ a: 1, b: [1, { y: 2, x: 1 }], c: undefined })).toBe(
      inputHash({ b: [1, { x: 1, y: 2 }], a: 1 }),
    );
    expect(inputHash({ q: 'wardrobe' })).not.toBe(inputHash({ q: 'kitchen' }));
  });

  it('refuses a cursor reused with different input', () => {
    const token = encodeCursor(key, position, inputHash({ q: 'wardrobe' }), NOW);
    expect(code(() => decodeCursor(key, token, inputHash({ q: 'kitchen' }), NOW))).toBe(
      'INVALID_CURSOR',
    );
    expect(code(() => decodeCursor(key, token, null, NOW))).toBe('INVALID_CURSOR');
  });

  it('refuses a tampered, truncated or foreign-key cursor', () => {
    const token = encodeCursor(key, position, null, NOW);
    const [body, tag] = token.split('.');
    const forged = Buffer.from(
      JSON.stringify({ v: 1, k: [0], id: position.id, exp: NOW + CURSOR_TTL_MS, h: null }),
    ).toString('base64url');
    for (const bad of [
      `${forged}.${tag}`,
      `${body}.`,
      body!,
      `${body}.${tag}.x`,
      'not-a-cursor',
      encodeCursor(randomBytes(32), position, null, NOW),
    ]) {
      expect(code(() => decodeCursor(key, bad, null, NOW))).toBe('INVALID_CURSOR');
    }
  });

  it('expires after 24 hours', () => {
    const token = encodeCursor(key, position, null, NOW);
    expect(decodeCursor(key, token, null, NOW + CURSOR_TTL_MS - 1)).toEqual(position);
    expect(code(() => decodeCursor(key, token, null, NOW + CURSOR_TTL_MS))).toBe('INVALID_CURSOR');
  });
});
