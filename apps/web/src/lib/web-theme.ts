import { AppFeatures } from '@tatva/contracts';
import { publicRead } from './public-api';

/**
 * G-01 (D-G-09): the dark token set is built and shipped off. The root layout asks the one flags
 * route, `GET /app/features`, and only when `dark_theme` is on does it leave `<html>` without
 * `data-theme="light"` (so the reader's system setting can apply css/tatva-dark.css). Any failure
 * reads as off: the page stays light.
 */
export async function darkThemeOn(): Promise<boolean> {
  if (!process.env.API_INTERNAL_URL) return false;
  const res = await publicRead('/app/features', AppFeatures);
  return res.kind === 'ok' && (res.data.flags.dark_theme?.state ?? 'off') === 'on';
}

/** The `data-theme` attribute for `<html>`: "light" while the dark theme is off. */
export function htmlTheme(darkOn: boolean): 'light' | undefined {
  return darkOn ? undefined : 'light';
}
