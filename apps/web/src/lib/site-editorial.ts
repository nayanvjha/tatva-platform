import { AppLimits } from '@tatva/contracts';
import { notFound } from 'next/navigation';
import { publicRead } from './public-api';
import { readAppFeatures, siteFeatures, type SiteFeatures } from './site-features';

/**
 * G-04: the editorial pages exist only while `site_editorial` is on; off, they answer 404 (the
 * G-03 interim home stays). Reads the flags once per request.
 */
export async function requireEditorial(): Promise<SiteFeatures> {
  const f = await siteFeatures();
  if (!f.editorial) notFound();
  return f;
}

/** One registry flag's state for the status column (`on`, `off`, `not_set_up`), or null unread. */
export async function flagState(id: string): Promise<'on' | 'off' | 'not_set_up' | null> {
  const flags = await readAppFeatures();
  if (!flags) return null;
  const st = (flags.flags as Record<string, { state: 'on' | 'off' | 'not_set_up' } | undefined>)[
    id
  ];
  return st?.state ?? 'off';
}

/** `GET /app/limits`, or null when it cannot be read (the page then shows no number). */
export async function readLimits(): Promise<AppLimits | null> {
  if (!process.env.API_INTERNAL_URL) return null;
  const res = await publicRead('/app/limits', AppLimits);
  return res.kind === 'ok' ? res.data : null;
}
