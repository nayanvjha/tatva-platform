import { randomBytes } from 'node:crypto';
import type { Request } from 'express';
import { describe, expect, it } from 'vitest';
import { clientIp, forwardSignature, minuteOf } from './client-ip';

const secret = randomBytes(32);
const NOW = Date.parse('2026-10-21T08:00:30.000Z');

function req(headers: Record<string, string>, ip = '10.0.0.5'): Request {
  return { ip, get: (name: string) => headers[name.toLowerCase()] } as unknown as Request;
}

describe('clientIp (D-P8-24)', () => {
  it('uses the forwarded visitor IP when the web app signed it this minute or the last', () => {
    for (const m of [minuteOf(NOW), minuteOf(NOW) - 1]) {
      const r = req({
        'x-tatva-client-ip': '203.0.113.7',
        'x-tatva-forward-sig': forwardSignature(secret, '203.0.113.7', m),
      });
      expect(clientIp(r, secret, NOW)).toBe('203.0.113.7');
    }
  });

  it('ignores a forged, stale or unsigned header and an unset secret', () => {
    const sig = forwardSignature(secret, '203.0.113.7', minuteOf(NOW));
    expect(clientIp(req({ 'x-tatva-client-ip': '203.0.113.7' }), secret, NOW)).toBe('10.0.0.5');
    expect(
      clientIp(
        req({ 'x-tatva-client-ip': '203.0.113.8', 'x-tatva-forward-sig': sig }),
        secret,
        NOW,
      ),
    ).toBe('10.0.0.5');
    expect(
      clientIp(
        req({
          'x-tatva-client-ip': '203.0.113.7',
          'x-tatva-forward-sig': forwardSignature(secret, '203.0.113.7', minuteOf(NOW) - 2),
        }),
        secret,
        NOW,
      ),
    ).toBe('10.0.0.5');
    expect(
      clientIp(
        req({
          'x-tatva-client-ip': '203.0.113.7',
          'x-tatva-forward-sig': forwardSignature(randomBytes(32), '203.0.113.7', minuteOf(NOW)),
        }),
        secret,
        NOW,
      ),
    ).toBe('10.0.0.5');
    expect(
      clientIp(req({ 'x-tatva-client-ip': '203.0.113.7', 'x-tatva-forward-sig': sig }), null, NOW),
    ).toBe('10.0.0.5');
    expect(
      clientIp(req({ 'x-tatva-client-ip': 'not an ip!', 'x-tatva-forward-sig': sig }), secret, NOW),
    ).toBe('10.0.0.5');
  });
});
