import { Share } from 'react-native';

/**
 * Share links (D-P8-35): the public web origin comes from EXPO_PUBLIC_PUBLIC_WEB_URL. The API
 * sends an absolute `share_url` in staging and production and a path locally (D-P8-64); a path is
 * joined to the origin, and with no origin there is nothing worth sharing, so Share is not drawn.
 */
const ORIGIN = (process.env.EXPO_PUBLIC_PUBLIC_WEB_URL || '').replace(/\/+$/, '') || null;

export function publicUrl(pathOrUrl: string): string | null {
  if (/^https?:\/\//.test(pathOrUrl)) return pathOrUrl;
  return ORIGIN ? `${ORIGIN}${pathOrUrl.startsWith('/') ? pathOrUrl : `/${pathOrUrl}`}` : null;
}

/** The system share sheet with "{name} on Tatva" and the canonical link; nothing about the viewer. */
export async function shareLink(title: string, url: string): Promise<void> {
  await Share.share({ message: `${title} on Tatva ${url}`, url, title: `${title} on Tatva` });
}
