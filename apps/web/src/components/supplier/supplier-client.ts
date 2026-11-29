import {
  AdminCatalogueIngestJob,
  AdminCatalogueIngestJobList,
  AdminCatalogueIngestReport,
  CatalogueSheetPreview,
  SupplierEnquiryList,
  SupplierEnquiryThread,
  SupplierHome,
  SupplierMe,
  SupplierProductAssets,
  SupplierProductList,
  SupplierVariantAsset,
  SupplierVariantAssetUpload,
  type CreateSupplierVariantAsset,
  SupplierProfile,
  SupplierSourceList,
  SupplierTeam,
  type AskSupplier,
  type ProposeSupplierProfile,
  type StartSupplierImport,
} from '@tatva/contracts';
import { memberFetch, type MemberResult } from '@/lib/member-api';

/**
 * EC-017 (D-EC-14): the browser side of the supplier area at `/supplier` and of "Ask the supplier"
 * on the product pages. Same-origin `/api/v1` with the web session cookie (DS-008); writes send the
 * CSRF value. Every answer is a typed result, never a throw.
 */
type Fetcher = typeof fetch;

export type SupplierState =
  | { kind: 'loading' }
  /** The supplier area is switched off here (404), or the server could not be reached. */
  | { kind: 'off' }
  | { kind: 'signed_out' }
  /** Signed in, but the account is not a member of a supplier on Tatva. */
  | { kind: 'not_member' }
  /** Offline, rate limited or a server error: try again. */
  | { kind: 'failed'; message: string }
  | { kind: 'ready'; me: SupplierMe };

export async function readSupplier(fetcher?: Fetcher): Promise<SupplierState> {
  const r = await memberFetch('/supplier/me', SupplierMe, {}, fetcher);
  if (r.ok) return { kind: 'ready', me: r.data };
  if (r.status === 401) return { kind: 'signed_out' };
  if (r.status === 403 && r.code === 'SUPPLIER_NOT_MEMBER') return { kind: 'not_member' };
  if (r.status === 404) return { kind: 'off' };
  return { kind: 'failed', message: supplierError(r) };
}

export const supplierHome = (f?: Fetcher) => memberFetch('/supplier/home', SupplierHome, {}, f);
export const supplierProfile = (f?: Fetcher) =>
  memberFetch('/supplier/profile', SupplierProfile, {}, f);
export const proposeProfile = (body: ProposeSupplierProfile, f?: Fetcher) =>
  memberFetch('/supplier/profile', SupplierProfile, { method: 'PUT', body }, f);
export const supplierProducts = (f?: Fetcher) =>
  memberFetch('/supplier/products', SupplierProductList, {}, f);
/** Scenario 2 W0.06: a product's variants with their 3D slot, and the upload steps. */
export const supplierProductAssets = (productId: string, f?: Fetcher) =>
  memberFetch(`/supplier/products/${productId}/assets`, SupplierProductAssets, {}, f);
const slotPath = (productId: string, variantId: string) =>
  `/supplier/products/${productId}/variants/${variantId}/assets`;
export const openVariantModel = (
  productId: string,
  variantId: string,
  body: CreateSupplierVariantAsset,
  f?: Fetcher,
) =>
  memberFetch(
    slotPath(productId, variantId),
    SupplierVariantAssetUpload,
    { method: 'POST', body },
    f,
  );
export const completeVariantModel = (productId: string, variantId: string, f?: Fetcher) =>
  memberFetch(
    `${slotPath(productId, variantId)}/model_glb/complete`,
    SupplierVariantAsset,
    { method: 'POST' },
    f,
  );
export const variantModelStatus = (productId: string, variantId: string, f?: Fetcher) =>
  memberFetch(`${slotPath(productId, variantId)}/model_glb`, SupplierVariantAsset, {}, f);
export const supplierSources = (f?: Fetcher) =>
  memberFetch('/supplier/sources', SupplierSourceList, {}, f);
export const supplierTeam = (f?: Fetcher) => memberFetch('/supplier/team', SupplierTeam, {}, f);
export const supplierImports = (f?: Fetcher) =>
  memberFetch('/supplier/imports', AdminCatalogueIngestJobList, {}, f);
export const supplierImport = (id: string, f?: Fetcher) =>
  memberFetch(`/supplier/imports/${id}`, AdminCatalogueIngestReport, {}, f);
export const previewSheet = (body: { file_name: string; content_base64: string }, f?: Fetcher) =>
  memberFetch('/supplier/imports/preview', CatalogueSheetPreview, { method: 'POST', body }, f);
export const startImport = (body: StartSupplierImport, f?: Fetcher) =>
  memberFetch('/supplier/imports', AdminCatalogueIngestJob, { method: 'POST', body }, f);
export const runImport = (id: string, f?: Fetcher) =>
  memberFetch(`/supplier/imports/${id}/run`, AdminCatalogueIngestJob, { method: 'POST' }, f);
export const supplierEnquiries = (f?: Fetcher) =>
  memberFetch('/supplier/enquiries', SupplierEnquiryList, {}, f);
export const supplierEnquiry = (id: string, f?: Fetcher) =>
  memberFetch(`/supplier/enquiries/${id}`, SupplierEnquiryThread, {}, f);
export const supplierReply = (id: string, body: string, f?: Fetcher) =>
  memberFetch(
    `/supplier/enquiries/${id}/replies`,
    SupplierEnquiryThread,
    { method: 'POST', body: { body, client_msg_id: crypto.randomUUID() } },
    f,
  );
export const supplierClose = (id: string, f?: Fetcher) =>
  memberFetch(`/supplier/enquiries/${id}/close`, SupplierEnquiryThread, { method: 'POST' }, f);

// The member's side ------------------------------------------------------------------------------

export const askSupplier = (productId: string, body: AskSupplier, f?: Fetcher) =>
  memberFetch(
    `/catalogue/items/${productId}/enquiries`,
    SupplierEnquiryThread,
    { method: 'POST', body },
    f,
  );
export const myEnquiries = (f?: Fetcher) =>
  memberFetch('/me/supplier-enquiries', SupplierEnquiryList, {}, f);
export const myEnquiry = (id: string, f?: Fetcher) =>
  memberFetch(`/me/supplier-enquiries/${id}`, SupplierEnquiryThread, {}, f);
export const myReply = (id: string, body: string, f?: Fetcher) =>
  memberFetch(
    `/me/supplier-enquiries/${id}/replies`,
    SupplierEnquiryThread,
    { method: 'POST', body: { body, client_msg_id: crypto.randomUUID() } },
    f,
  );

/** Plain words for an error answer (spec section 7 states). */
export function supplierError(r: Extract<MemberResult<unknown>, { ok: false }>): string {
  switch (r.code) {
    case 'NETWORK':
      return 'You seem to be offline. Check your connection and try again.';
    case 'RATE_LIMITED':
      return 'That was a lot of requests in a short time. Wait a minute and try again.';
    case 'FILE_TOO_LARGE':
      return 'The file is too large. Split the sheet and upload it in parts.';
    case 'SLOT_TAKEN':
      return 'This size already has a 3D model, or one is being checked. Ask your Tatva contact to replace it.';
    case 'RIGHTS_REQUIRED':
      return 'That permission does not cover this upload or is no longer in force. Choose another or ask your Tatva contact.';
    case 'ASSET_REJECTED':
      return 'The model did not pass the check. See the reasons below.';
    case 'FORBIDDEN':
      return 'This product belongs to another supplier.';
    case 'CATALOGUE_INGEST_FILE':
      return 'We could not read that file. Use the CSV or Excel template.';
    case 'CATALOGUE_INGEST_NOT_PERMITTED':
      return 'Tatva does not have your written permission on file for this source yet. Ask your Tatva contact.';
    case 'CATALOGUE_INGEST_STATE':
      return 'This upload cannot be run now. Refresh the page to see where it is.';
    case 'SUPPLIER_ENQUIRY_CLOSED':
      return 'This enquiry is closed.';
    case 'SUPPLIER_NOT_ENQUIRABLE':
      return 'This supplier cannot take questions on Tatva right now.';
    case 'SUPPLIER_NOT_MEMBER':
      return 'This account is not part of a supplier on Tatva.';
    case 'VALIDATION_FAILED':
      return 'Some details need fixing. Check the fields and try again.';
    default:
      return 'Something went wrong. Try again in a moment.';
  }
}

/** A file as base64 for the JSON upload (the API reads CSV and Excel, 08 §1.1 JSON only). */
export async function fileBase64(file: File): Promise<string> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk)
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  return btoa(binary);
}
