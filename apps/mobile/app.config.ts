import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import type { ConfigContext, ExpoConfig } from 'expo/config';

/**
 * The page background from the source tokens. Read from the JSON (not the built @tatva/tokens
 * package) because EAS evaluates this file right after install, before any workspace builds.
 */
function pageBackground(projectRoot: string): string {
  type Node = { $value?: string; [key: string]: unknown };
  const source = JSON.parse(
    readFileSync(join(projectRoot, '../../packages/tokens/src/tatva-tokens.json'), 'utf8'),
  ) as Node;
  const at = (path: string): Node =>
    path.split('.').reduce<Node>((node, key) => node[key] as Node, source);
  let value = at('semantic.bg.page').$value ?? '';
  while (value.startsWith('{')) value = at(value.slice(1, -1)).$value ?? '';
  if (!/^#[0-9A-Fa-f]{6}$/.test(value)) throw new Error('semantic.bg.page did not resolve');
  return value;
}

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

export default ({ config, projectRoot }: ConfigContext): ExpoConfig => {
  const background = pageBackground(projectRoot);
  return {
    ...config,
    name: APP_ENV === 'production' ? 'Tatva' : `Tatva (${APP_ENV})`,
    slug: 'tatva',
    owner: process.env.EAS_OWNER,
    version: '0.1.0',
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
