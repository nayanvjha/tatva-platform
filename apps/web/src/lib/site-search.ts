import {
  CatalogueBrowseResult,
  ProfessionalList,
  StudioChipList,
  StudioSearchResult,
} from '@tatva/contracts';
import { itemPath } from '@/components/products/paths';
import { publicPost, publicRead } from './public-api';
import { profilePath } from './seo';
import type { SiteFeatures } from './site-features';
import { browsePath } from './web-products';

/**
 * G-04 task 6 (05_WEBSITE 4.5): one box over designs, products and professionals, on the existing
 * search routes only. Six per group with "See all" where a fuller page exists. No photo search.
 */
export const PER_GROUP = 6;
export const QUERY_MAX = 100;

export interface SearchHit {
  id: string;
  title: string;
  meta: string;
  href: string;
}
export interface SearchGroup {
  kind: 'designs' | 'products' | 'professionals';
  hits: SearchHit[];
  seeAll: string | null;
}
export type SearchOutcome =
  | { kind: 'empty_query' }
  | { kind: 'results'; groups: SearchGroup[]; failed: boolean };

/** The query from the address: trimmed, one line, at most 100 characters; empty means none. */
export function queryFrom(raw: string | string[] | undefined): string {
  const q = typeof raw === 'string' ? raw : '';
  return q.replace(/\s+/g, ' ').trim().slice(0, QUERY_MAX);
}

export async function siteSearch(q: string, f: SiteFeatures): Promise<SearchOutcome> {
  if (!q) return { kind: 'empty_query' };
  const [designs, products, pros] = await Promise.all([
    f.ideas
      ? publicPost('/studio/search', { q, limit: PER_GROUP }, StudioSearchResult)
      : Promise.resolve(null),
    f.productSearch ? publicRead(browsePath({ q }), CatalogueBrowseResult) : Promise.resolve(null),
    publicPost('/professionals/search', { q, limit: PER_GROUP }, ProfessionalList),
  ]);
  let failed = false;
  const groups: SearchGroup[] = [];
  if (designs?.kind === 'ok')
    groups.push({
      kind: 'designs',
      hits: designs.data.data.slice(0, PER_GROUP).map((d) => ({
        id: d.id,
        title: d.title,
        meta: d.category.name,
        href: `/ideas/${d.idea.id}`,
      })),
      seeAll: null,
    });
  else if (designs && designs.kind === 'failed') failed = true;
  if (products?.kind === 'ok')
    groups.push({
      kind: 'products',
      hits: products.data.data.slice(0, PER_GROUP).map((p) => ({
        id: p.id,
        title: p.name,
        meta: p.brand,
        href: itemPath(p.id),
      })),
      seeAll: `/products/search?q=${encodeURIComponent(q)}`,
    });
  else if (products && products.kind === 'failed') failed = true;
  if (pros.kind === 'ok')
    groups.push({
      kind: 'professionals',
      hits: pros.data.data
        .filter((p) => !p.is_sample)
        .slice(0, PER_GROUP)
        .map((p) => ({
          id: p.id,
          title: p.business_name ?? p.display_name,
          meta: p.primary_category.name,
          href: profilePath(p.slug),
        })),
      seeAll: null,
    });
  else if (pros.kind === 'failed') failed = true;
  return { kind: 'results', groups, failed };
}

/** J-37 popular searches as suggestions (labels only, never counts); none when unreadable. */
export async function popularSearches(f: SiteFeatures): Promise<string[]> {
  if (!f.ideas) return [];
  const res = await publicRead('/studio/search/popular', StudioChipList);
  return res.kind === 'ok' ? res.data.data.slice(0, 3).map((c) => c.label) : [];
}
