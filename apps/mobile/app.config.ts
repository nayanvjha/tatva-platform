import { tokens } from '@tatva/tokens';
import type { ConfigContext, ExpoConfig } from 'expo/config';

/**
 * Expo app config. Every environment-specific value comes from EAS environment variables
 * or the local shell (MVP-D-116): nothing secret or project-specific is committed.
 * Bundle identifiers are [PROPOSED] until the store accounts exist (P0).
 */
const APP_ENV = process.env.APP_ENV ?? 'development';
const suffix = APP_ENV === 'production' ? '' : `.${APP_ENV}`;
const projectId = process.env.EAS_PROJECT_ID;

export default ({ config }: ConfigContext): ExpoConfig => ({
  ...config,
  name: APP_ENV === 'production' ? 'Tatva' : `Tatva (${APP_ENV})`,
  slug: 'tatva',
  owner: process.env.EAS_OWNER,
  version: '0.1.0',
  scheme: 'tatva',
  orientation: 'portrait',
  userInterfaceStyle: 'light',
  icon: './assets/icon.png',
  backgroundColor: tokens.semantic.bg.page,
  runtimeVersion: { policy: 'appVersion' },
  ...(projectId
    ? { updates: { url: `https://u.expo.dev/${projectId}`, fallbackToCacheTimeout: 0 } }
    : {}),
  ios: {
    bundleIdentifier: `in.tatva.app${suffix}`,
    supportsTablet: true,
    infoPlist: { ITSAppUsesNonExemptEncryption: false },
  },
  android: {
    adaptiveIcon: {
      foregroundImage: './assets/adaptive-foreground.png',
      backgroundColor: tokens.semantic.bg.page,
    },
    package: `in.tatva.app${suffix}`,
    // Only what P1 needs; camera and photo permissions are requested at use (P5).
    permissions: ['INTERNET', 'ACCESS_NETWORK_STATE'],
    blockedPermissions: [
      'android.permission.READ_EXTERNAL_STORAGE',
      'android.permission.WRITE_EXTERNAL_STORAGE',
    ],
  },
  plugins: [
    // Routes live in src/app; Metro otherwise looks for ./app and bundles an empty route tree.
    ['expo-router', { root: './src/app' }],
    'expo-secure-store',
    [
      'expo-splash-screen',
      {
        backgroundColor: tokens.semantic.bg.page,
        image: './assets/splash-symbol.png',
        imageWidth: 96,
      },
    ],
    ...(process.env.SENTRY_ORG && process.env.SENTRY_PROJECT
      ? [
          [
            '@sentry/react-native/expo',
            { organization: process.env.SENTRY_ORG, project: process.env.SENTRY_PROJECT },
          ] as [string, object],
        ]
      : []),
  ],
  experiments: { typedRoutes: true },
  extra: {
    appEnv: APP_ENV,
    ...(projectId ? { eas: { projectId } } : {}),
  },
});
