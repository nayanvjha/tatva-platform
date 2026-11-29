import type { PortfolioProjectPublic, ProfessionalProfile } from '@tatva/contracts';
import { ROOM_LABEL } from '@tatva/core';
import { imagePath } from './public-paths';

/**
 * Titles, descriptions and structured data for the public pages (SEO-003 to SEO-006). Only
 * facts Tatva holds and the page shows: never a bio, a project description, a phone number, a
 * price, a rating or a superlative.
 */
export const TITLE_MAX = 60;
export const DESCRIPTION_MAX = 155;
const SUFFIX = ' | Tatva';

const IST_OFFSET_MS = (5 * 60 + 30) * 60 * 1000;
const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

/** "March 2026" in India time (SEO-003 acceptance example). */
export function monthYear(iso: string): string {
  const d = new Date(Date.parse(iso) + IST_OFFSET_MS);
  return `${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}

/** Cut at a word boundary with an ellipsis. */
export function cutAtWord(text: string, max: number): string {
  if (text.length <= max) return text;
  const room = text.slice(0, max - 1);
  const at = room.lastIndexOf(' ');
  return `${(at > max / 2 ? room.slice(0, at) : room).replace(/[\s,;:.]+$/, '')}…`;
}

/** Over 60 characters the " | Tatva" suffix goes first, then the title is cut (SEO-003). */
export function pageTitle(base: string): string {
  const full = `${base}${SUFFIX}`;
  return full.length <= TITLE_MAX ? full : cutAtWord(base, TITLE_MAX);
}

export function profileTitle(
  p: Pick<ProfessionalProfile, 'business_name' | 'display_name' | 'primary_category'>,
): string {
  return pageTitle(`${p.business_name ?? p.display_name}: ${p.primary_category.name} in Gurugram`);
}

export function profileDescription(
  p: Pick<ProfessionalProfile, 'verification' | 'projects' | 'localities' | 'years_experience'>,
): string {
  const n = p.projects.length;
  const areas = p.localities.map((l) => l.name);
  const parts = [
    `Verified by Tatva in ${monthYear(p.verification.verified_at)}.`,
    n > 0 ? `${n} published ${n === 1 ? 'project' : 'projects'}.` : null,
    areas.length > 0
      ? `Serves ${areas.slice(0, 3).join(', ')}${areas.length > 3 ? ', and more' : ''}.`
      : null,
    p.years_experience !== null
      ? `${p.years_experience} ${p.years_experience === 1 ? 'year' : 'years'} of experience.`
      : null,
  ];
  return cutAtWord(parts.filter(Boolean).join(' '), DESCRIPTION_MAX);
}

export function projectTitle(p: Pick<PortfolioProjectPublic, 'title' | 'professional'>): string {
  return pageTitle(`${p.title} by ${p.professional.display_name}`);
}

export function projectDescription(
  p: Pick<PortfolioProjectPublic, 'room_type' | 'locality' | 'year' | 'professional'>,
): string {
  const lead = p.room_type ? `${ROOM_LABEL[p.room_type]} project` : 'Project';
  const where = p.locality ? ` in ${p.locality.name}` : '';
  const when = p.year ? `, ${p.year}` : '';
  return cutAtWord(
    `${lead}${where}${when}, by ${p.professional.display_name}, a professional verified by Tatva.`,
    DESCRIPTION_MAX,
  );
}

export const NOT_AVAILABLE_TITLE = 'Not available | Tatva';

export const profilePath = (slug: string) => `/professionals/${slug}`;
export const projectPath = (slug: string, id: string) => `/professionals/${slug}/work/${id}`;

/** The fixed brand image for shares without a public photo (SEO-004). */
export const SHARE_FALLBACK = {
  path: '/brand/tatva-share.png',
  width: 1200,
  height: 630,
  alt: 'Tatva',
} as const;

export interface ShareImage {
  url: string;
  width: number;
  height: number;
  alt: string;
}

/** `og:image` from a public image with known size, else the brand image. */
export function shareImage(
  origin: string,
  img: { file_id: string; width: number | null; height: number | null; alt: string } | null,
): ShareImage {
  if (img?.width && img.height)
    return {
      url: `${origin}${imagePath(img.file_id)}`,
      width: img.width,
      height: img.height,
      alt: img.alt,
    };
  const { path, width, height, alt } = SHARE_FALLBACK;
  return { url: `${origin}${path}`, width, height, alt };
}

// ---------------------------------------------------------------------------------------------
// Structured data (SEO-006)

type Json = string | number | boolean | null | Json[] | { [k: string]: Json };
export type Graph = { '@context': 'https://schema.org'; '@graph': { [k: string]: Json }[] };

/**
 * The only types and properties emitted (SEO-006 rule 4, D-P8-43). Anything else, including the
 * forbidden `aggregateRating`, `review`, `priceRange`, `offers`, `telephone`, `email`,
 * `address`, `geo`, `openingHours`, `founder`, `employee`, `sameAs` and `award`, fails.
 */
export const JSONLD_ALLOW: Record<string, readonly string[]> = {
  ProfessionalService: ['@type', '@id', 'name', 'url', 'image', 'areaServed', 'knowsAbout'],
  CreativeWork: [
    '@type',
    '@id',
    'name',
    'url',
    'image',
    'creator',
    'dateCreated',
    'locationCreated',
  ],
  BreadcrumbList: ['@type', 'itemListElement'],
  ListItem: ['@type', 'position', 'name', 'item', 'url'],
  Place: ['@type', 'name'],
  // G-04 (05_WEBSITE 9.2): the homepage's two types, only fields Tatva holds.
  Organization: ['@type', '@id', 'name', 'url', 'logo', 'areaServed'],
  WebSite: ['@type', '@id', 'name', 'url', 'publisher', 'potentialAction'],
  SearchAction: ['@type', 'target', 'query-input'],
  EntryPoint: ['@type', 'urlTemplate'],
  // G-07 (07 section 13): collection listings and design pages, only fields Tatva holds.
  CollectionPage: ['@type', '@id', 'name', 'url', 'mainEntity', 'breadcrumb'],
  ItemList: ['@type', 'itemListElement', 'numberOfItems'],
  ImageObject: ['@type', 'contentUrl', 'creditText', 'caption'],
};

/** Problems in a graph against the allow-list; empty when it passes. */
export function jsonLdProblems(graph: Graph): string[] {
  const problems: string[] = [];
  const visit = (node: Json, path: string) => {
    if (Array.isArray(node)) return node.forEach((n, i) => visit(n, `${path}[${i}]`));
    if (!node || typeof node !== 'object') return;
    const type = node['@type'];
    if (typeof type === 'string') {
      const allowed = JSONLD_ALLOW[type];
      if (!allowed) problems.push(`${path}: type ${type}`);
      else
        for (const k of Object.keys(node)) if (!allowed.includes(k)) problems.push(`${path}.${k}`);
    } else if (!('@id' in node && Object.keys(node).length === 1)) {
      problems.push(`${path}: node without a type`);
    }
    for (const [k, v] of Object.entries(node)) if (k !== '@type') visit(v, `${path}.${k}`);
  };
  graph['@graph'].forEach((n, i) => visit(n, `@graph[${i}]`));
  return problems;
}

/** JSON for a script tag: `<` escaped so the text can never close the tag (SEO-006 security). */
export function serializeJsonLd(graph: Graph): string {
  return JSON.stringify(graph).replace(/</g, '\\u003c');
}

const place = (name: string) => ({ '@type': 'Place', name: `${name}, Gurugram` });

/**
 * H-32: one `ProfessionalService`. No `BreadcrumbList`: its Discover and category listing pages
 * do not exist on the public host (SEO-002 is cut), and structured data mirrors the page
 * (D-P8-117).
 */
export function profileGraph(origin: string, p: ProfessionalProfile): Graph {
  const url = `${origin}${profilePath(p.slug)}`;
  const node: { [k: string]: Json } = {
    '@type': 'ProfessionalService',
    '@id': `${url}#business`,
    name: p.business_name ?? p.display_name,
    url,
    areaServed: p.localities.map((l) => place(l.name)),
    knowsAbout: p.categories.map((c) => c.name),
  };
  if (p.cover) node.image = `${origin}${imagePath(p.cover.file_id)}`;
  return { '@context': 'https://schema.org', '@graph': [node] };
}

/** H-34: a `CreativeWork` by the profile's business, with a breadcrumb back to the profile. */
export function projectGraph(origin: string, p: PortfolioProjectPublic): Graph {
  const profileUrl = `${origin}${profilePath(p.professional.slug)}`;
  const url = `${origin}${projectPath(p.professional.slug, p.id)}`;
  const work: { [k: string]: Json } = {
    '@type': 'CreativeWork',
    name: p.title,
    url,
    image: p.images.map((i) => `${origin}${imagePath(i.file_id)}`),
    creator: { '@id': `${profileUrl}#business` },
  };
  if (p.year) work.dateCreated = String(p.year);
  if (p.locality) work.locationCreated = place(p.locality.name);
  return {
    '@context': 'https://schema.org',
    '@graph': [
      work,
      {
        '@type': 'BreadcrumbList',
        itemListElement: [
          { '@type': 'ListItem', position: 1, name: p.professional.display_name, item: profileUrl },
          { '@type': 'ListItem', position: 2, name: p.title, item: url },
        ],
      },
    ],
  };
}

// ---------------------------------------------------------------------------------------------
// G-04 editorial pages

/**
 * 05_WEBSITE 9.2: the homepage's `Organization` and `WebSite` with a `SearchAction` to `/search`.
 * No ratings, reviews or offers anywhere.
 */
export function homeGraph(origin: string): Graph {
  return {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'Organization',
        '@id': `${origin}/#organization`,
        name: 'Tatva',
        url: `${origin}/`,
        logo: `${origin}${SHARE_FALLBACK.path}`,
        areaServed: { '@type': 'Place', name: 'Gurugram' },
      },
      {
        '@type': 'WebSite',
        '@id': `${origin}/#website`,
        name: 'Tatva',
        url: `${origin}/`,
        publisher: { '@id': `${origin}/#organization` },
        potentialAction: {
          '@type': 'SearchAction',
          target: { '@type': 'EntryPoint', urlTemplate: `${origin}/search?q={search_term_string}` },
          'query-input': 'required name=search_term_string',
        },
      },
    ],
  };
}

/** G-07: breadcrumb items from (name, url) pairs. */
export function breadcrumb(items: { name: string; url: string }[]): { [k: string]: Json } {
  return {
    '@type': 'BreadcrumbList',
    itemListElement: items.map((x, i) => ({
      '@type': 'ListItem',
      position: i + 1,
      name: x.name,
      item: x.url,
    })),
  };
}

/** G-07: a collection or node listing: `CollectionPage` with an `ItemList` and the breadcrumb. */
export function collectionGraph(
  origin: string,
  path: string,
  name: string,
  items: { name: string; path: string }[],
  crumbs: { name: string; path: string }[],
): Graph {
  const url = `${origin}${path}`;
  return {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'CollectionPage',
        '@id': `${url}#page`,
        name,
        url,
        mainEntity: {
          '@type': 'ItemList',
          numberOfItems: items.length,
          itemListElement: items.map((x, i) => ({
            '@type': 'ListItem',
            position: i + 1,
            name: x.name,
            url: `${origin}${x.path}`,
          })),
        },
        breadcrumb: breadcrumb(crumbs.map((c) => ({ name: c.name, url: `${origin}${c.path}` }))),
      },
    ],
  };
}

/** G-07: a design page: `CreativeWork` with an `ImageObject` carrying the credit text Tatva holds. */
export function designGraph(
  origin: string,
  path: string,
  name: string,
  image: { fileId: string; credit: string | null },
  crumbs: { name: string; path: string }[],
): Graph {
  const url = `${origin}${path}`;
  const img: { [k: string]: Json } = {
    '@type': 'ImageObject',
    contentUrl: `${origin}${imagePath(image.fileId)}`,
  };
  if (image.credit) img.creditText = image.credit;
  return {
    '@context': 'https://schema.org',
    '@graph': [
      { '@type': 'CreativeWork', '@id': `${url}#work`, name, url, image: img },
      breadcrumb(crumbs.map((c) => ({ name: c.name, url: `${origin}${c.path}` }))),
    ],
  };
}
