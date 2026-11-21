/** EC-017 supplier area addresses on the public host (D-EC-14, spec section 5.11). */
export const SUPPLIER_PATH = '/supplier';
export const SUPPLIER_SIGN_IN_PATH = '/supplier/sign-in';
export const SUPPLIER_PROFILE_PATH = '/supplier/profile';
export const SUPPLIER_PRODUCTS_PATH = '/supplier/products';
export const SUPPLIER_IMPORTS_PATH = '/supplier/imports';
export const SUPPLIER_NEW_IMPORT_PATH = '/supplier/imports/new';
export const SUPPLIER_ENQUIRIES_PATH = '/supplier/enquiries';
export const SUPPLIER_TEAM_PATH = '/supplier/team';
export const supplierImportPath = (id: string) =>
  `${SUPPLIER_IMPORTS_PATH}/${encodeURIComponent(id)}`;
export const supplierEnquiryPath = (id: string) =>
  `${SUPPLIER_ENQUIRIES_PATH}/${encodeURIComponent(id)}`;
/** The public supplier page (EC-P-07) and the member's own enquiries (EC-P-06). */
export const supplierPagePath = (slug: string) => `/suppliers/${encodeURIComponent(slug)}`;
export const MY_ENQUIRIES_PATH = '/products/enquiries';
export const myEnquiryPath = (id: string) => `${MY_ENQUIRIES_PATH}/${encodeURIComponent(id)}`;

/** After sign-in, only a page inside the supplier area or the member's enquiries or products. */
export function supplierNext(next: string | string[] | undefined): string {
  const v = Array.isArray(next) ? next[0] : next;
  if (!v || v.startsWith('//') || /[\\\s]/.test(v)) return SUPPLIER_PATH;
  if (v === SUPPLIER_PATH || v.startsWith(`${SUPPLIER_PATH}/`) || v.startsWith('/products/'))
    return v;
  return SUPPLIER_PATH;
}
