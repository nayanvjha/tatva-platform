import type { Metadata } from 'next';
import { publicOrigin } from './public-api';
import { cutAtWord, DESCRIPTION_MAX, pageTitle, SHARE_FALLBACK } from './seo';

/**
 * G-04 task 11 (05_WEBSITE 9.1): metadata for an indexable editorial page: title under 60
 * characters, description under 160, canonical from `PUBLIC_WEB_URL`, OpenGraph and Twitter cards
 * with the brand share image. Whether the page may be indexed is the proxy's `X-Robots-Tag`
 * (`PUBLIC_INDEXING`, the single switch).
 */
export function siteMetadata(path: string, title: string, description: string): Metadata {
  const origin = publicOrigin();
  const url = `${origin}${path}`;
  const t = pageTitle(title);
  const d = cutAtWord(description, DESCRIPTION_MAX);
  const image = {
    url: `${origin}${SHARE_FALLBACK.path}`,
    width: SHARE_FALLBACK.width,
    height: SHARE_FALLBACK.height,
    alt: SHARE_FALLBACK.alt,
  };
  return {
    title: { absolute: t },
    description: d,
    alternates: { canonical: url },
    openGraph: {
      type: 'website',
      siteName: 'Tatva',
      url,
      title: t,
      description: d,
      images: [image],
    },
    twitter: { card: 'summary_large_image', title: t, description: d, images: [image.url] },
  };
}
