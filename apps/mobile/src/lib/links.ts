import { LegalNoticeList } from '@tatva/contracts';
import { Linking } from 'react-native';
import { api } from './api';
import { API_BASE_URL } from './config';

/**
 * The public website the Terms, Privacy and help links open (D-DA-S-07): EXPO_PUBLIC_SITE_URL, or
 * the API's origin when it is not set. Notice `body_url` values are relative paths on that site.
 */
export function siteUrl(path: string): string {
  if (/^https?:\/\//.test(path)) return path;
  const base = process.env.EXPO_PUBLIC_SITE_URL ?? new URL(API_BASE_URL).origin;
  return `${base.replace(/\/+$/, '')}${path.startsWith('/') ? path : `/${path}`}`;
}

/** Opens the current notice of one kind; falls back to the site path when the list fails. */
export async function openNotice(kind: 'privacy' | 'terms'): Promise<void> {
  let path = `/legal/${kind}`;
  try {
    const list = await api.request('/legal/notices/current', { schema: LegalNoticeList });
    path = list.data.find((n) => n.kind === kind)?.body_url ?? path;
  } catch {
    // The site path still shows the notice.
  }
  await Linking.openURL(siteUrl(path));
}

/** "Need help?" and "Didn't get a code?" open the help page for sign-in. */
export function openSignInHelp(): void {
  void Linking.openURL(siteUrl('/help/sign-in'));
}
