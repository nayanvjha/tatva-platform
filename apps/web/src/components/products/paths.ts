import type { CatalogueCategory } from '@tatva/contracts';

/** EC-006 web product addresses (safe for client components: no server imports). */
export const PRODUCTS_PATH = '/products';
export const PRODUCTS_SEARCH_PATH = '/products/search';
export const categoryPath = (c: CatalogueCategory) => `/products/${c}`;
export const itemPath = (id: string) => `/products/item/${id}`;
