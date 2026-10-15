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
