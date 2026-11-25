import { SitemapEntries, type SitemapKind } from '@tatva/contracts';
import { publicRead } from './public-api';

/** The three lists the index names (SEO-007), in this order. */
// G-04: plus the editorial pages and the help guides (`SITE_PAGES` in contracts).
export const SITEMAP_KINDS: readonly SitemapKind[] = [
  'listings',
  'professionals',
  'projects',
  'pages',
  'guides',
  // G-07
  'collections',
  'designs',
];

const escapeXml = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export function sitemapIndexXml(origin: string): string {
  const items = SITEMAP_KINDS.map(
    (k) => `  <sitemap><loc>${escapeXml(`${origin}/sitemap-${k}.xml`)}</loc></sitemap>`,
  );
  return `<?xml version="1.0" encoding="UTF-8"?>\n<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${items.join('\n')}\n</sitemapindex>\n`;
}

/** No `priority` or `changefreq` is invented (SEO-007 rule 2). */
export function urlsetXml(origin: string, entries: SitemapEntries['entries']): string {
  const items = entries.map(
    (e) =>
      `  <url><loc>${escapeXml(`${origin}${e.path}`)}</loc><lastmod>${e.lastmod}</lastmod></url>`,
  );
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${items.join(items.length ? '\n' : '')}${items.length ? '\n' : ''}</urlset>\n`;
}

export const xmlResponse = (body: string) =>
  new Response(body, {
    headers: {
      'Content-Type': 'application/xml; charset=utf-8',
      'Cache-Control': 'public, max-age=3600',
    },
  });

/** The API is down: 503 with Retry-After, never an empty sitemap (SEO-007 error states). */
export const sitemapUnavailable = () =>
  new Response('Sitemap temporarily unavailable', {
    status: 503,
    headers: { 'Retry-After': '300', 'Cache-Control': 'no-store' },
  });

export async function readSitemap(kind: SitemapKind) {
  return publicRead(`/seo/sitemap/${kind}`, SitemapEntries);
}
