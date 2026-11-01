import { join } from 'node:path';
import type { ExpoConfig } from 'expo/config';

/**
 * The native config for push on both platforms (P11 6.6, D-P11-18): read the resolved config the
 * way EAS does (no app runs). `npx expo config --type introspect` also shows the plugin adding
 * android.permission.POST_NOTIFICATIONS; this test checks the inputs that produce it.
 */
const projectRoot = join(__dirname, '../..');

function resolve(env: Record<string, string | undefined>): ExpoConfig {
  const saved = { ...process.env };
  Object.assign(process.env, env);
  for (const [k, v] of Object.entries(env)) if (v === undefined) delete process.env[k];
  jest.resetModules();
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const build = (require('../../app.config') as { default: (c: object) => ExpoConfig }).default;
    return build({ config: {}, projectRoot });
  } finally {
    process.env = saved;
  }
}

const plugin = (c: ExpoConfig, name: string) =>
  c.plugins?.find((p) => (Array.isArray(p) ? p[0] : p) === name);

describe('app.config for push (staging)', () => {
  it('carries the notifications plugin, version 0.3.0 and the scheme on both platforms', () => {
    const c = resolve({ APP_ENV: 'staging', GOOGLE_SERVICES_JSON: undefined });
    expect(c.version).toBe('0.3.0');
    // A4 (D-A4-07): sharing a PDF out needs no plugin; the share-into extension is never added.
    expect(plugin(c, 'expo-sharing')).toBeUndefined();
    expect(c.runtimeVersion).toEqual({ policy: 'appVersion' });
    expect(c.scheme).toBe('tatva');
    expect(plugin(c, 'expo-notifications')).toEqual([
      'expo-notifications',
      expect.objectContaining({
        icon: './assets/notification-icon.png',
        defaultChannel: 'general',
        color: expect.stringMatching(/^#[0-9A-F]{6}$/i),
      }),
    ]);
    expect(c.ios?.bundleIdentifier).toBe('in.tatva.app.staging');
    expect(c.android?.package).toBe('in.tatva.app.staging');
    // Without the Firebase file the build still works; it registers devices with no token.
    expect(c.android?.googleServicesFile).toBeUndefined();
  });

  it('wires the Firebase file from the EAS file variable when it is set', () => {
    const c = resolve({
      APP_ENV: 'staging',
      GOOGLE_SERVICES_JSON: '/tmp/eas/google-services.json',
    });
    expect(c.android?.googleServicesFile).toBe('/tmp/eas/google-services.json');
  });
});
