import { SitemapKind } from '@tatva/contracts';
import { publicOrigin } from '@/lib/public-api';
import { readSitemap, sitemapUnavailable, urlsetXml, xmlResponse } from '@/lib/sitemap';

/** `/sitemap-{kind}.xml` (rewritten here by proxy.ts) from `GET /seo/sitemap/{kind}` (SEO-007). */
export async function GET(
  _req: Request,
  { params }: { params: Promise<{ kind: string }> },
): Promise<Response> {
  const kind = SitemapKind.safeParse((await params).kind);
  if (!kind.success) return new Response('Not found', { status: 404 });
  const read = await readSitemap(kind.data);
  if (read.kind !== 'ok') return sitemapUnavailable();
  return xmlResponse(urlsetXml(publicOrigin(), read.data.entries));
}
