import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { buildCsp } from './csp';
import {
  canonicalPath,
  hostConfigFrom,
  internalPath,
  shareKindOf,
  surfaceFor,
  TOKEN_PATH_PREFIXES,
} from './hosts';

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

  it('serves the console on every listed admin host, such as a custom domain beside the generated one', () => {
    const two = hostConfigFrom({
      PUBLIC_HOST: 'edge-production.up.railway.app',
      ADMIN_HOST: 'edge-admin-production.up.railway.app,admin.tatvaenvironment.com',
    });
    expect(surfaceFor('admin.tatvaenvironment.com', two)).toBe('admin');
    expect(surfaceFor('Admin.TatvaEnvironment.com', two)).toBe('admin');
    expect(surfaceFor('edge-admin-production.up.railway.app', two)).toBe('admin');
    expect(surfaceFor('edge-production.up.railway.app', two)).toBe('public');
    expect(surfaceFor('app.tatvaenvironment.com', two)).toBeNull();
    expect(internalPath('admin', '/')).toBe('/console');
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

describe('share token paths keep their case (ARD 04A, debt 13)', () => {
  // A real token as the API makes it (redesign-shares.service.ts: 32 random bytes, base64url).
  const realToken = () => {
    for (;;) {
      const token = randomBytes(32).toString('base64url');
      if (/[A-Z]/.test(token)) return token;
    }
  };

  it('a mixed-case room or plan token is already canonical', () => {
    const token = realToken();
    expect(canonicalPath(`/shared/room/${token}`)).toBeNull();
    expect(canonicalPath(`/studio/plan/shared/${token}`)).toBeNull();
  });

  it('only the prefix is lower-cased; the trailing slash still goes', () => {
    const token = realToken();
    expect(canonicalPath(`/Shared/Room/${token}`)).toBe(`/shared/room/${token}`);
    expect(canonicalPath(`/Studio/Plan/Shared/${token}`)).toBe(`/studio/plan/shared/${token}`);
    expect(canonicalPath(`/shared/room/${token}/`)).toBe(`/shared/room/${token}`);
    expect(canonicalPath(`/shared/room/${token}/Extra`)).toBe(`/shared/room/${token}/extra`);
  });

  it('a token-shaped segment elsewhere is still lower-cased', () => {
    const token = realToken();
    expect(canonicalPath('/Professionals/X')).toBe('/professionals/x');
    expect(canonicalPath(`/professionals/${token}`)).toBe(`/professionals/${token.toLowerCase()}`);
    expect(canonicalPath(`/shared/${token}`)).toBe(`/shared/${token.toLowerCase()}`);
  });
});

describe('G-03: every share prefix keeps its token (plan, room, design)', () => {
  const tokenWith = (re: RegExp) => {
    for (;;) {
      const t = randomBytes(32).toString('base64url');
      if (re.test(t)) return t;
    }
  };

  it.each(TOKEN_PATH_PREFIXES)('%s keeps a mixed-case token with - and _ exactly', (prefix) => {
    const token = tokenWith(/[A-Z].*[-_]|[-_].*[A-Z]/);
    expect(canonicalPath(`${prefix}${token}`)).toBeNull();
    const upperPrefix = prefix.toUpperCase();
    expect(canonicalPath(`${upperPrefix}${token}`)).toBe(`${prefix}${token}`);
  });

  it('lists the design share prefix and names each kind', () => {
    expect(TOKEN_PATH_PREFIXES).toContain('/shared/design/');
    expect(shareKindOf('/studio/plan/shared/x')).toBe('plan');
    expect(shareKindOf('/shared/room/x')).toBe('room');
    expect(shareKindOf('/Shared/Design/x')).toBe('design');
    expect(shareKindOf('/shared/other/x')).toBeNull();
  });

  it('an upper-case path that is not a share still answers 301 to lower case', () => {
    expect(canonicalPath('/Help')).toBe('/help');
    expect(canonicalPath('/Products/Bed')).toBe('/products/bed');
  });
});

describe('G-03: connect-src gains the error-reporting host only when a DSN is set', () => {
  it('adds the Sentry origin to connect-src and nowhere else', () => {
    const csp = buildCsp('n', {
      dev: false,
      https: true,
      reportOrigin: 'https://o1.ingest.sentry.io',
    });
    const parts = csp.split('; ');
    expect(parts.find((p) => p.startsWith('connect-src'))).toBe(
      "connect-src 'self' https://o1.ingest.sentry.io",
    );
    expect(parts.filter((p) => p.includes('sentry'))).toHaveLength(1);
    expect(buildCsp('n', { dev: false, https: true })).not.toContain('sentry');
  });
});
