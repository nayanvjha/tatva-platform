import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import type { ConfigContext, ExpoConfig } from 'expo/config';

/**
 * The page background from the source tokens. Read from the JSON (not the built @tatva/tokens
 * package) because EAS evaluates this file right after install, before any workspace builds.
 */
function token(projectRoot: string, path: string): string {
  type Node = { $value?: string; [key: string]: unknown };
  const source = JSON.parse(
    readFileSync(join(projectRoot, '../../packages/tokens/src/tatva-tokens.json'), 'utf8'),
  ) as Node;
  const at = (p: string): Node =>
    p.split('.').reduce<Node>((node, key) => node[key] as Node, source);
  let value = at(path).$value ?? '';
  while (value.startsWith('{')) value = at(value.slice(1, -1)).$value ?? '';
  if (!/^#[0-9A-Fa-f]{6}$/.test(value)) throw new Error(`${path} did not resolve`);
  return value;
}
const pageBackground = (projectRoot: string) => token(projectRoot, 'semantic.bg.page');

/**
 * The three font files the app uses, from the @expo-google-fonts packages already installed,
 * embedded at build time by the expo-font config plugin (D-P2-07) so the first frame has them.
 */
function fontFiles(projectRoot: string): string[] {
  const require = createRequire(join(projectRoot, 'package.json'));
  return [
    '@expo-google-fonts/spectral/500Medium/Spectral_500Medium.ttf',
    '@expo-google-fonts/ibm-plex-sans/400Regular/IBMPlexSans_400Regular.ttf',
    '@expo-google-fonts/ibm-plex-sans/500Medium/IBMPlexSans_500Medium.ttf',
  ].map((file) => require.resolve(file));
}

/**
 * Expo app config. Every environment-specific value comes from EAS environment variables
 * or the local shell (MVP-D-116): nothing secret or project-specific is committed.
 * Bundle identifiers are [PROPOSED] until the store accounts exist (P0).
 */
const APP_ENV = process.env.APP_ENV ?? 'development';
const suffix = APP_ENV === 'production' ? '' : `.${APP_ENV}`;
const projectId = process.env.EAS_PROJECT_ID;
/**
 * Firebase config for FCM on Android (C-22, D-P11-19): an EAS file variable whose value is the
 * path EAS writes the file to. Never committed; without it the app builds and runs, registers its
 * device with no token, and Android pushes start once the founder adds the file and rebuilds.
 */
const googleServicesFile = process.env.GOOGLE_SERVICES_JSON;

export default ({ config, projectRoot }: ConfigContext): ExpoConfig => {
  const background = pageBackground(projectRoot);
  return {
    ...config,
    name: APP_ENV === 'production' ? 'Tatva' : `Tatva (${APP_ENV})`,
    slug: 'tatva',
    owner: process.env.EAS_OWNER,
    // 0.2.0 carried the push native module (C-26). 0.3.0 carries the A4 board editor's native
    // modules (gesture handler, haptics, sharing; D-A4-07): runtimeVersion follows this, so an
    // over-the-air update for 0.3.0 never reaches a 0.2.0 binary that lacks them.
    version: '0.3.0',
    scheme: 'tatva',
    orientation: 'portrait',
    userInterfaceStyle: 'light',
    icon: './assets/icon.png',
    backgroundColor: background,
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
        backgroundColor: background,
      },
      package: `in.tatva.app${suffix}`,
      ...(googleServicesFile ? { googleServicesFile } : {}),
      // Only what P1 needs; camera and photo permissions are requested at use (P5).
      // POST_NOTIFICATIONS (Android 13 and later) is added by the expo-notifications plugin.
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
        // Push on Android and iPhone from the first build (D-P11-18): FCM through
        // googleServicesFile, APNs through the entitlement EAS signs with.
        'expo-notifications',
        {
          icon: './assets/notification-icon.png',
          color: token(projectRoot, 'semantic.action.primary.bg'),
          defaultChannel: 'general',
        },
      ],
      ['expo-font', { fonts: fontFiles(projectRoot) }],
      [
        // Photos for the profile image and portfolio (P5). No microphone: the app never records video.
        'expo-image-picker',
        {
          photosPermission:
            'Tatva opens your photos when you choose one for your profile or your portfolio.',
          cameraPermission:
            'Tatva uses the camera when you take a photo for your profile or your portfolio.',
          microphonePermission: false,
        },
      ],
      [
        'expo-splash-screen',
        {
          backgroundColor: background,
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
  };
};
