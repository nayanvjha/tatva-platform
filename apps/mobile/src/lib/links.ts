/**
 * Build-time links. The support address waits for the founder (MVP-D-046, D-P3-27) and the
 * website base for the public site; until set, the screens show the designed placeholder and the
 * rows that need them are off.
 */
export const SUPPORT_EMAIL = process.env.EXPO_PUBLIC_SUPPORT_EMAIL || null;
const WEBSITE = (process.env.EXPO_PUBLIC_WEBSITE_URL || '').replace(/\/+$/, '') || null;

/** A page on the Tatva website (Help and support, Terms, Privacy notice). */
export function websiteUrl(path: string): string | null {
  return WEBSITE ? `${WEBSITE}${path}` : null;
}

/** mailto link with a subject, or null while no support address is set. */
export function supportMailto(subject: string): string | null {
  return SUPPORT_EMAIL ? `mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent(subject)}` : null;
}
