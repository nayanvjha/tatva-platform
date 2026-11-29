import type {
  AssetRights,
  DesignAssetKind,
  DesignAssetStatus,
  DesignAssetValidation,
  SupplierAssetState,
} from '@tatva/contracts';
import { CATALOGUE_PATH } from './catalogue-model';

/** Scenario 2 W0.06: the console's design assets list (catalogue section). */
export const DESIGN_ASSETS_PATH = `${CATALOGUE_PATH}/assets`;

export const DESIGN_ASSET_KIND_LABEL: Record<DesignAssetKind, string> = {
  model: '3D model',
  material: 'Material or texture',
  environment: 'Environment',
  plan_reference: 'Plan reference',
};

/** The library lifecycle states, in the words the content library uses. */
export const DESIGN_ASSET_STATUS_LABEL: Record<DesignAssetStatus, string> = {
  research_reference: 'Research reference',
  awaiting_permission: 'Awaiting permission',
  permission_granted: 'Permission granted',
  licensed: 'Licensed',
  uploaded: 'Uploaded',
  metadata_pending: 'Details missing',
  under_review: 'Under review',
  approved: 'Approved',
  published: 'Published',
  rejected: 'Rejected',
  expired: 'Expired',
  takedown_requested: 'Takedown requested',
  removed: 'Retired',
};

export const VALIDATION_LABEL: Record<DesignAssetValidation, string> = {
  not_required: 'No check needed',
  pending: 'Checking the model',
  passed: 'Ready',
  rejected: 'Rejected',
};

/** The supplier's words for an upload (spec G: Uploading, Checking the model, Ready, Rejected). */
export const SUPPLIER_ASSET_STATE_LABEL: Record<SupplierAssetState, string> = {
  uploading: 'Uploading',
  checking: 'Checking the model',
  ready: 'Ready',
  rejected: 'Rejected',
};

/** The one rights panel, in the order staff read it; each right answers yes or no in words. */
export const RIGHTS_ROWS: readonly [keyof AssetRights, string][] = [
  ['display', 'Display'],
  ['download', 'Download'],
  ['commercial', 'Commercial use'],
  ['edit_or_transform', 'Edit or transform'],
  ['redistribution', 'Redistribution'],
  ['ai_use', 'Tatva AI use'],
  ['ai_training', 'Tatva AI training'],
  ['current', 'In force today'],
];

export function rightsWords(r: AssetRights): { label: string; value: 'Yes' | 'No' }[] {
  return RIGHTS_ROWS.map(([key, label]) => ({ label, value: r[key] === true ? 'Yes' : 'No' }));
}

/** The staff upload form's rule, in words (spec risk: purchased assets look usable). */
export const RIGHTS_START_NO =
  'Every right starts as No. Only a recorded licence or permission can turn one to Yes. A bought or downloaded file is not cleared for commercial use, changes, redistribution or Tatva AI training until its licence says so.';

/** File types per kind, for the upload form's file picker. */
export const ACCEPT_BY_KIND: Record<DesignAssetKind, string> = {
  model: '.glb,model/gltf-binary',
  material: 'image/jpeg,image/png,image/webp',
  environment: 'image/jpeg,image/png,image/webp',
  plan_reference: 'image/jpeg,image/png,image/webp',
};
