import {
  CollectionDetailResponse,
  CollectionItemDetail,
  CollectionItemsResponse,
  CollectionListResponse,
  CollectionsHome,
  TaxonomyNodeTree,
} from '@tatva/contracts';
import { publicRead } from './public-api';

export {
  designPath,
  FAMILY_TITLES,
  filterQuery,
  filtersFromSearch,
  isFiltered,
  pageFrom,
  type Search,
} from './collections-query';

/**
 * G-07: the public collections pages read G-05's routes as a guest (the API applies the one rights
 * rule). Filters live in the query string; anything unknown is dropped, never passed on.
 */
export const readHome = () => publicRead('/collections/home', CollectionsHome);
export const readTree = () => publicRead('/taxonomy/nodes', TaxonomyNodeTree);
export const readCollection = (slug: string, q: string) =>
  publicRead(
    `/collections/${encodeURIComponent(slug)}${q ? `?${q}` : ''}`,
    CollectionDetailResponse,
  );
export const readItems = (slug: string, q: string) =>
  publicRead(
    `/collections/${encodeURIComponent(slug)}/items${q ? `?${q}` : ''}`,
    CollectionItemsResponse,
  );
export const readItem = (id: string) =>
  publicRead(`/collections/items/${encodeURIComponent(id)}`, CollectionItemDetail);

/** The taxonomy collection whose primary node is this path (a node page lists its items). */
export async function collectionForNode(path: string) {
  const res = await publicRead(
    `/collections?node=${encodeURIComponent(path)}&kind=taxonomy&limit=1`,
    CollectionListResponse,
  );
  return res.kind === 'ok' ? (res.data.data[0] ?? null) : null;
}
