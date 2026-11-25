import { describe, expect, it } from 'vitest';
import { buildCsp, imageOriginsFrom } from './csp';

describe('image origins in the CSP (D-RW-03)', () => {
  it('adds only bare https origins when deployed', () => {
    const origins = imageOriginsFrom(
      'https://t3.storageapi.dev, https://*.storageapi.dev,http://127.0.0.1:9002,https://x.dev/path,javascript:alert(1),',
      false,
    );
    expect(origins).toEqual(['https://t3.storageapi.dev', 'https://*.storageapi.dev']);
    expect(buildCsp('n', { dev: false, https: true, imageOrigins: origins })).toContain(
      "img-src 'self' blob: data: https://t3.storageapi.dev https://*.storageapi.dev;",
    );
  });

  it('allows the local http stand-in only outside deployed environments', () => {
    expect(imageOriginsFrom('http://127.0.0.1:9002', true)).toEqual(['http://127.0.0.1:9002']);
    expect(buildCsp('n', { dev: true, https: false })).toContain("img-src 'self' blob: data:;");
  });
});

describe('G-16 realtime origin', async () => {
  const { buildCsp, realtimeOriginFrom } = await import('./csp');
  it('adds a wss origin to connect-src only; plain ws only locally; anything else is dropped', () => {
    expect(realtimeOriginFrom('wss://live.example.com/realtime', false)).toBe(
      'wss://live.example.com',
    );
    expect(realtimeOriginFrom('ws://127.0.0.1:4101', false)).toBeNull();
    expect(realtimeOriginFrom('ws://127.0.0.1:4101', true)).toBe('ws://127.0.0.1:4101');
    expect(realtimeOriginFrom('https://x.example.com', true)).toBeNull();
    const csp = buildCsp('n', {
      dev: false,
      https: true,
      realtimeOrigin: 'wss://live.example.com',
    });
    expect(csp).toMatch(/connect-src 'self' wss:\/\/live\.example\.com/);
    expect(csp).not.toMatch(/img-src[^;]*wss/);
  });
});
