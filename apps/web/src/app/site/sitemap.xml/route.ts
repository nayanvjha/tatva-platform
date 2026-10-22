import { publicOrigin } from '@/lib/public-api';
import { sitemapIndexXml, xmlResponse } from '@/lib/sitemap';

/** The origin is read per request, not frozen at build time. */
export const dynamic = 'force-dynamic';

/** Sitemap index of the listings, professionals and projects lists (SEO-007). */
export function GET(): Response {
  return xmlResponse(sitemapIndexXml(publicOrigin()));
}
