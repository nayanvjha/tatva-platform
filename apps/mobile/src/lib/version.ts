import type { AppStatus } from '@tatva/contracts';

/** Compares two x.y.z versions; non-numeric parts count as 0. */
export function compareVersions(a: string, b: string): number {
  const pa = a.split('.').map((n) => Number.parseInt(n, 10) || 0);
  const pb = b.split('.').map((n) => Number.parseInt(n, 10) || 0);
  for (let i = 0; i < 3; i += 1) {
    const diff = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (diff !== 0) return diff < 0 ? -1 : 1;
  }
  return 0;
}

/**
 * A-16 (MVP-D-118): true when the installed version is below the server's minimum for this
 * platform. No minimum, or an unknown installed version, never blocks the app.
 */
export function needsUpdate(
  status: Pick<AppStatus, 'min_supported_version'>,
  platform: 'android' | 'ios',
  installed: string | undefined,
): boolean {
  const minimum = status.min_supported_version[platform];
  if (!minimum || !installed) return false;
  return compareVersions(installed, minimum) < 0;
}

/**
 * Where "Update Tatva" goes. Android opens the Play listing for the package; iOS needs the App
 * Store id, which exists only after store enrolment (EXPO_PUBLIC_IOS_APP_STORE_ID, D-P1-21).
 */
export function storeUrl(
  platform: 'android' | 'ios',
  androidPackage: string | undefined,
  iosAppStoreId: string | undefined,
): string | null {
  if (platform === 'android')
    return androidPackage ? `market://details?id=${androidPackage}` : null;
  return iosAppStoreId ? `itms-apps://apps.apple.com/app/id${iosAppStoreId}` : null;
}
