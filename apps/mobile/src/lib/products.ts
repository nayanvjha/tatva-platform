import {
  CatalogueBrowseResult,
  CatalogueCategoryList,
  CatalogueItemPage,
  SUPPLIER_ENQUIRY_CONSENT_VERSION,
  SupplierEnquiryList,
  SupplierEnquiryThread,
  type CatalogueBrowseQuery,
  type CatalogueSizeRange,
} from '@tatva/contracts';
import { feetInches } from '@tatva/design';
import { api } from './api';

/**
 * EC-019 (TATVA-DOCS/36 Prompt 019): the phone's product screens read the same routes as the web
 * (EC-006 browse and search, EC-017 "Ask the supplier", D-EC-1902 products on boards). No route
 * here carries a price (D-EC-0601), and nothing is bought: enquiries only (D-EC-12).
 */

const enc = encodeURIComponent;

/** The browse filters the phone offers (a subset of `CatalogueBrowseQuery`). */
export type ProductQuery = Pick<
  CatalogueBrowseQuery,
  'q' | 'category' | 'brand' | 'material' | 'colour' | 'sort' | 'page' | 'verified_only' | 'in_city'
>;

/** `?a=1&b=2` from the set filters only, in a fixed order so the same filters read the same. */
export function browsePath(q: ProductQuery): string {
  const keys = [
    'q',
    'category',
    'brand',
    'material',
    'colour',
    'in_city',
    'verified_only',
    'sort',
    'page',
  ] as const;
  const parts: string[] = [];
  for (const k of keys) {
    const v = q[k];
    if (v === undefined || v === null || v === '' || v === false) continue;
    parts.push(`${k}=${enc(String(v))}`);
  }
  return parts.length ? `/catalogue/browse?${parts.join('&')}` : '/catalogue/browse';
}

export const productsApi = {
  categories: () =>
    api.request('/catalogue/categories', { schema: CatalogueCategoryList, screenId: 'EC-P-01' }),
  browse: (q: ProductQuery) =>
    api.request(browsePath(q), { schema: CatalogueBrowseResult, screenId: 'EC-P-02' }),
  item: (id: string) =>
    api.request(`/catalogue/items/${enc(id)}`, { schema: CatalogueItemPage, screenId: 'EC-P-04' }),
  /** EC-P-06: one question, with the consent ticked this time (D-EC-1707). */
  ask: (productId: string, body: string, clientMsgId: string) =>
    api.request(`/catalogue/items/${enc(productId)}/enquiries`, {
      method: 'POST',
      body: {
        body,
        client_msg_id: clientMsgId,
        consent: true,
        consent_version: SUPPLIER_ENQUIRY_CONSENT_VERSION,
      },
      schema: SupplierEnquiryThread,
      screenId: 'EC-P-06',
    }),
  enquiries: () =>
    api.request('/me/supplier-enquiries', { schema: SupplierEnquiryList, screenId: 'EC-P-06' }),
  enquiry: (id: string) =>
    api.request(`/me/supplier-enquiries/${enc(id)}`, {
      schema: SupplierEnquiryThread,
      screenId: 'EC-P-06',
    }),
  reply: (id: string, body: string, clientMsgId: string) =>
    api.request(`/me/supplier-enquiries/${enc(id)}/replies`, {
      method: 'POST',
      body: { body, client_msg_id: clientMsgId },
      schema: SupplierEnquiryThread,
      screenId: 'EC-P-06',
    }),
};

/** "1,620 mm" with Indian digit grouping (the web's DimensionLine rule). */
const mm = (n: number) => `${n.toLocaleString('en-IN')} mm`;

/** "W 1,620 mm × D 2,100 mm × H 900 mm (5 ft 4 in × ...)", one size or a range (the web's words). */
export function dimensionText(s: CatalogueSizeRange): string {
  const one = (a: number, b: number) => (a === b ? mm(a) : `${mm(a)} to ${mm(b)}`);
  const ft = (a: number, b: number) =>
    a === b ? feetInches(a) : `${feetInches(a)} to ${feetInches(b)}`;
  return (
    `W ${one(s.min_width_mm, s.max_width_mm)} × D ${one(s.min_depth_mm, s.max_depth_mm)} × ` +
    `H ${one(s.min_height_mm, s.max_height_mm)} (${ft(s.min_width_mm, s.max_width_mm)} × ` +
    `${ft(s.min_depth_mm, s.max_depth_mm)} × ${ft(s.min_height_mm, s.max_height_mm)})`
  );
}

/** "Gurugram" from the city slug "gurugram"; "New Delhi" from "new-delhi". */
export const cityName = (slug: string) =>
  slug
    .split('-')
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ');
