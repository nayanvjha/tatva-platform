import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { uuidV4 } from '@tatva/core';

jest.mock('expo-crypto', () => ({
  getRandomValues: (a: Uint8Array) => {
    for (let i = 0; i < a.length; i += 1) a[i] = (i * 37 + 11) % 256;
    return a;
  },
  randomUUID: () => '3f8e8a4e-2b1c-4d8e-9a57-0f6c2d1b7e10',
}));

describe('crypto polyfill', () => {
  it('gives uuidV4 a secure source when the runtime has no Web Crypto (Hermes)', () => {
    const g = globalThis as { crypto?: unknown };
    const original = g.crypto;
    Object.defineProperty(globalThis, 'crypto', {
      value: undefined,
      configurable: true,
      writable: true,
    });
    expect(() => uuidV4()).toThrow('No cryptographic random source');
    jest.isolateModules(() => {
      // eslint-disable-next-line @typescript-eslint/no-require-imports -- isolateModules needs a synchronous load
      require('./crypto-polyfill');
    });
    expect(uuidV4()).toBe('3f8e8a4e-2b1c-4d8e-9a57-0f6c2d1b7e10');
    Object.defineProperty(globalThis, 'crypto', {
      value: original,
      configurable: true,
      writable: true,
    });
  });

  it('is installed by the app entry before Expo Router loads any layout (build 13 launch crash)', () => {
    const entry = readFileSync(join(__dirname, '../../index.ts'), 'utf8');
    const imports = [...entry.matchAll(/^import '([^']+)';$/gm)].map((m) => m[1]);
    expect(imports).toEqual(['./src/lib/crypto-polyfill', 'expo-router/entry']);
    const pkg = JSON.parse(readFileSync(join(__dirname, '../../package.json'), 'utf8')) as {
      main: string;
    };
    expect(pkg.main).toBe('index.ts');
  });

  it('lets analytics load with no Web Crypto: the session id is made on first use', () => {
    const g = globalThis as { crypto?: unknown };
    const original = g.crypto;
    Object.defineProperty(globalThis, 'crypto', {
      value: undefined,
      configurable: true,
      writable: true,
    });
    try {
      expect(() =>
        jest.isolateModules(() => {
          // eslint-disable-next-line @typescript-eslint/no-require-imports -- isolateModules needs a synchronous load
          require('./analytics');
        }),
      ).not.toThrow();
    } finally {
      Object.defineProperty(globalThis, 'crypto', {
        value: original,
        configurable: true,
        writable: true,
      });
    }
  });
});
