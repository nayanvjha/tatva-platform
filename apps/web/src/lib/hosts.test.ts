import { describe, expect, it } from 'vitest';
import { buildCsp } from './csp';
import { hostConfigFrom, internalPath, surfaceFor } from './hosts';

const config = hostConfigFrom({
  PUBLIC_HOST: 'tatva.test, www.tatva.test',
  ADMIN_HOST: 'admin.tatva.test',
});

describe('host routing', () => {
  it('maps each configured host to its surface and rejects unknown hosts', () => {
    expect(surfaceFor('admin.tatva.test', config)).toBe('admin');
    expect(surfaceFor('WWW.Tatva.Test', config)).toBe('public');
    expect(surfaceFor('evil.example', config)).toBeNull();
    expect(surfaceFor(null, config)).toBeNull();
  });

  it('prefixes every path with the surface segment, so cross-host paths cannot match', () => {
    expect(internalPath('public', '/')).toBe('/site');
    expect(internalPath('public', '/professionals/asha')).toBe('/site/professionals/asha');
    expect(internalPath('admin', '/verifications')).toBe('/console/verifications');
    // A console path requested on the public host lands under /site and is a 404.
    expect(internalPath('public', '/console/verifications')).toBe('/site/console/verifications');
    expect(internalPath('admin', '/site')).toBe('/console/site');
  });

  it('refuses a missing or overlapping host configuration', () => {
    expect(() => hostConfigFrom({ PUBLIC_HOST: 'a.test' })).toThrow();
    expect(() => hostConfigFrom({ PUBLIC_HOST: 'a.test', ADMIN_HOST: 'a.test' })).toThrow();
  });
});

describe('content security policy', () => {
  it('allows only self and the request nonce in production', () => {
    const csp = buildCsp('abc', { dev: false, https: true });
    expect(csp).toContain("script-src 'self' 'nonce-abc' 'strict-dynamic'");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).not.toContain('unsafe-eval');
    expect(csp).not.toMatch(/(script|style)-src [^;]*unsafe-inline/);
    expect(csp).toContain("style-src-attr 'unsafe-inline'");
    expect(csp).toContain('upgrade-insecure-requests');
    expect(buildCsp('abc', { dev: false, https: false })).not.toContain(
      'upgrade-insecure-requests',
    );
  });
});
