import { MAX_UPLOAD_BYTES } from './files';
import { LibraryAssetStatus } from './library';
import { z } from './zod';

/**
 * Scenario 2 W0.06 (AD-S2-07, migration 0094): one record per design asset and one rights answer
 * (`asset_rights_v`). Nothing is assumed permitted: a right a licence or permission does not record
 * reads false. Staff register assets under a content licence or a catalogue permission; supplier
 * members upload a variant's 3D model under one of their catalogue permissions.
 */

const isoInstant = z.iso.datetime({ offset: false });

export const DesignAssetKind = z.enum(['model', 'material', 'environment', 'plan_reference']);
export type DesignAssetKind = z.infer<typeof DesignAssetKind>;

/** Design assets use the library lifecycle states (`library_asset_status`). */
export const DesignAssetStatus = LibraryAssetStatus;
export type DesignAssetStatus = z.infer<typeof DesignAssetStatus>;

/** The worker's check of a 3D file; pictures need none. */
export const DesignAssetValidation = z.enum(['not_required', 'pending', 'passed', 'rejected']);
export type DesignAssetValidation = z.infer<typeof DesignAssetValidation>;

export const DesignAssetOwnerKind = z.enum(['tatva', 'supplier', 'designer']);
export type DesignAssetOwnerKind = z.infer<typeof DesignAssetOwnerKind>;

/**
 * The variant slots a supplier may fill. Only `model_glb` has a validator today; `model_usdz` and
 * `plan_symbol` stay in `catalogue_variant_assets` for later and are refused on upload.
 */
export const VariantAssetSlot = z.enum(['model_glb']);
export type VariantAssetSlot = z.infer<typeof VariantAssetSlot>;

export const GLB_MIME = 'model/gltf-binary';
export const DESIGN_ASSET_IMAGE_MIME = ['image/jpeg', 'image/png', 'image/webp'] as const;
/** The file types each kind accepts. */
export const DESIGN_ASSET_MIME: Record<DesignAssetKind, readonly string[]> = {
  model: [GLB_MIME],
  material: DESIGN_ASSET_IMAGE_MIME,
  environment: DESIGN_ASSET_IMAGE_MIME,
  plan_reference: DESIGN_ASSET_IMAGE_MIME,
};

/**
 * Caps the validator applies to a 3D model, before and while parsing. ESTIMATES to protect the
 * low-end Android 3D view; the real budgets are recorded later on the phone. The size cap is the
 * files table's own limit (`files_size_ck`).
 */
export const DESIGN_ASSET_LIMITS = {
  max_bytes: MAX_UPLOAD_BYTES,
  max_triangles: 100_000,
  max_textures: 8,
  max_texture_px: 2048,
} as const;

/** Why a 3D file was refused, with what was measured and the cap it broke. */
export const DesignAssetRejectCode = z.enum([
  'too_large',
  'not_glb',
  'unreadable',
  'no_geometry',
  'too_many_triangles',
  'too_many_textures',
  'texture_too_large',
  'not_y_up',
  'wrong_units',
]);
export type DesignAssetRejectCode = z.infer<typeof DesignAssetRejectCode>;

export const DesignAssetRejectReason = z
  .object({
    code: DesignAssetRejectCode,
    /** Plain words for the person who uploaded it. */
    message: z.string().min(1).max(300),
    measured: z.number().nullable(),
    limit: z.number().nullable(),
  })
  .strict();
export type DesignAssetRejectReason = z.infer<typeof DesignAssetRejectReason>;

/** Width (x), depth (z) and height (y) of a model in whole millimetres, Y up. */
export const BBoxMm = z
  .object({
    width_mm: z.number().int().min(0),
    depth_mm: z.number().int().min(0),
    height_mm: z.number().int().min(0),
  })
  .strict();
export type BBoxMm = z.infer<typeof BBoxMm>;

/** One row of `asset_rights_v`: every right in words, false where the source records none. */
export const AssetRights = z
  .object({
    display: z.boolean(),
    download: z.boolean(),
    commercial: z.boolean(),
    edit_or_transform: z.boolean(),
    redistribution: z.boolean(),
    ai_use: z.boolean(),
    ai_training: z.boolean(),
    /** The right is in force: started, not ended, not revoked. */
    current: z.boolean(),
    attribution_text: z.string().nullable(),
    /** `licence:<id>` or `permission:<id>`; null when no right is recorded. */
    rights_ref: z.string().nullable(),
  })
  .strict();
export type AssetRights = z.infer<typeof AssetRights>;

/** The staff view of a design asset, with the one rights panel. */
export const AdminDesignAsset = z
  .object({
    id: z.uuid(),
    kind: DesignAssetKind,
    status: DesignAssetStatus,
    title: z.string(),
    file_id: z.uuid(),
    mime: z.string(),
    source_id: z.uuid().nullable(),
    licence_id: z.uuid().nullable(),
    permission_id: z.uuid().nullable(),
    owner_kind: DesignAssetOwnerKind,
    variant_id: z.uuid().nullable(),
    variant_slot: z.string().nullable(),
    attribution_text: z.string().nullable(),
    validation: DesignAssetValidation,
    validation_reasons: z.array(DesignAssetRejectReason).nullable(),
    polygon_count: z.number().int().nullable(),
    texture_count: z.number().int().nullable(),
    bbox_mm: BBoxMm.nullable(),
    published_at: isoInstant.nullable(),
    created_at: isoInstant,
    updated_at: isoInstant,
    rights: AssetRights,
  })
  .strict();
export type AdminDesignAsset = z.infer<typeof AdminDesignAsset>;

export const AdminDesignAssetList = z.object({ data: z.array(AdminDesignAsset).max(200) }).strict();
export type AdminDesignAssetList = z.infer<typeof AdminDesignAssetList>;

export const AdminDesignAssetsQuery = z
  .object({ kind: DesignAssetKind.optional(), status: DesignAssetStatus.optional() })
  .strict();
export type AdminDesignAssetsQuery = z.infer<typeof AdminDesignAssetsQuery>;

const sha256 = z.string().regex(/^[0-9a-f]{64}$/, 'sha256_hex');

/** Step 1 of a staff upload: a private file for the asset (`design_asset` purpose). */
export const CreateDesignAssetFile = z
  .object({
    kind: DesignAssetKind,
    mime: z.string().min(1).max(100),
    size_bytes: z.number().int().min(1),
    sha256,
  })
  .strict();
export type CreateDesignAssetFile = z.infer<typeof CreateDesignAssetFile>;

/**
 * Step 2: register the uploaded file as an asset under a licence (with its content source) or a
 * catalogue permission. With neither it is recorded as `awaiting_permission` and never shown.
 */
export const CreateDesignAsset = z
  .object({
    kind: DesignAssetKind,
    file_id: z.uuid(),
    title: z.string().trim().min(3).max(120),
    source_id: z.uuid().optional(),
    licence_id: z.uuid().optional(),
    permission_id: z.uuid().optional(),
    attribution_text: z.string().trim().min(1).max(500).optional(),
  })
  .strict()
  .refine((b) => !(b.licence_id && b.permission_id), {
    message: 'Name a licence or a permission, not both.',
    path: ['permission_id'],
  })
  .refine((b) => !b.licence_id || b.source_id, {
    message: 'A licence needs its content source.',
    path: ['source_id'],
  });
export type CreateDesignAsset = z.infer<typeof CreateDesignAsset>;

/** Staff review: move the status, or attach a licence (a new licence row, never an edit). */
export const UpdateDesignAsset = z
  .object({
    status: z.enum(['under_review', 'approved', 'published', 'rejected', 'removed']).optional(),
    licence_id: z.uuid().optional(),
    source_id: z.uuid().optional(),
  })
  .strict()
  .refine((b) => b.status !== undefined || b.licence_id !== undefined, {
    message: 'Change the status or attach a licence.',
  })
  .refine((b) => !b.licence_id || b.source_id, {
    message: 'A licence needs its content source.',
    path: ['source_id'],
  });
export type UpdateDesignAsset = z.infer<typeof UpdateDesignAsset>;

/** What a member sees: published assets whose right allows display and is in force. */
export const DesignAssetCard = z
  .object({
    id: z.uuid(),
    kind: DesignAssetKind,
    title: z.string(),
    attribution_text: z.string().nullable(),
    bbox_mm: BBoxMm.nullable(),
    /** Whether the right allows a download; nothing is offered for download otherwise. */
    download: z.boolean(),
  })
  .strict();
export type DesignAssetCard = z.infer<typeof DesignAssetCard>;

export const DesignAssetList = z.object({ data: z.array(DesignAssetCard).max(200) }).strict();
export type DesignAssetList = z.infer<typeof DesignAssetList>;

/** `GET /design-assets?kind=`: an unknown kind answers 400. */
export const DesignAssetsQuery = z.object({ kind: DesignAssetKind }).strict();
export type DesignAssetsQuery = z.infer<typeof DesignAssetsQuery>;

/** A short signed link to an asset's file, only while the right allows display and is in force. */
export const DesignAssetLink = z.object({ url: z.string().url(), expires_at: isoInstant }).strict();
export type DesignAssetLink = z.infer<typeof DesignAssetLink>;

// Scenario 2 W2.09: real 3D models of catalogue variants in the plan --------------------------------

/** At most this many variants are asked about at once (a plan's catalogue pieces, deduplicated). */
export const VARIANT_MODELS_MAX_IDS = 50;

/** `GET /catalogue/variants/models?ids=a,b,c`: comma-separated variant ids. */
export const VariantModelsQuery = z
  .object({
    ids: z
      .string()
      .max(VARIANT_MODELS_MAX_IDS * 37)
      .transform((s) => [
        ...new Set(
          s
            .split(',')
            .map((x) => x.trim())
            .filter(Boolean),
        ),
      ])
      .pipe(z.array(z.uuid()).min(1).max(VARIANT_MODELS_MAX_IDS)),
  })
  .strict();
export type VariantModelsQuery = z.infer<typeof VariantModelsQuery>;

/** One usable model: published, validated, its right allows display and is in force. */
export const VariantModel = z
  .object({
    variant_id: z.uuid(),
    asset_id: z.uuid(),
    url: z.string().url(),
    url_expires_at: isoInstant,
    bbox_mm: BBoxMm,
    /** The right behind the model in words (`licence:<id>` or `permission:<id>`). */
    licence: z.string().max(80),
    attribution: z.string().max(500).nullable(),
    /** True only when the right allows the model to be written into an exported file. */
    redistribution: z.boolean(),
  })
  .strict();
export type VariantModel = z.infer<typeof VariantModel>;

/** Why a variant with a model file still shows as a box. */
export const VariantModelRefusal = z.enum(['size_mismatch']);
export type VariantModelRefusal = z.infer<typeof VariantModelRefusal>;

export const VariantModelList = z
  .object({
    data: z.array(VariantModel).max(VARIANT_MODELS_MAX_IDS),
    refused: z
      .array(
        z
          .object({
            variant_id: z.uuid(),
            reason: VariantModelRefusal,
            message: z.string().max(200),
          })
          .strict(),
      )
      .max(VARIANT_MODELS_MAX_IDS),
  })
  .strict();
export type VariantModelList = z.infer<typeof VariantModelList>;

/** `GET /plans/{id}/exports/glb?version=`: the stored version to export (default the latest). */
export const PlanGlbQuery = z
  .object({ version: z.coerce.number().int().min(1).optional() })
  .strict();
export type PlanGlbQuery = z.infer<typeof PlanGlbQuery>;

// Supplier 3D uploads ------------------------------------------------------------------------------

/** The supplier's words for a slot upload, in the order they happen. */
export const SupplierAssetState = z.enum(['uploading', 'checking', 'ready', 'rejected']);
export type SupplierAssetState = z.infer<typeof SupplierAssetState>;

export const SupplierVariantAsset = z
  .object({
    id: z.uuid(),
    variant_id: z.uuid(),
    slot: VariantAssetSlot,
    state: SupplierAssetState,
    reasons: z.array(DesignAssetRejectReason),
    bbox_mm: BBoxMm.nullable(),
    polygon_count: z.number().int().nullable(),
    updated_at: isoInstant,
  })
  .strict();
export type SupplierVariantAsset = z.infer<typeof SupplierVariantAsset>;

/** A permission of the organisation in force today that allows display, for the upload form. */
export const SupplierAssetPermission = z
  .object({
    id: z.uuid(),
    source_name: z.string(),
    granted_on: z.iso.date(),
    expires_on: z.iso.date().nullable(),
  })
  .strict();
export type SupplierAssetPermission = z.infer<typeof SupplierAssetPermission>;

/** A product's variants with their 3D slot, and the permissions an upload may name. */
export const SupplierProductAssets = z
  .object({
    product_id: z.uuid(),
    variants: z
      .array(
        z
          .object({
            id: z.uuid(),
            code: z.string(),
            label: z.string(),
            model_glb: SupplierVariantAsset.nullable(),
          })
          .strict(),
      )
      .max(100),
    permissions: z.array(SupplierAssetPermission).max(50),
    limits: z
      .object({
        max_bytes: z.number().int(),
        max_triangles: z.number().int(),
        max_textures: z.number().int(),
        max_texture_px: z.number().int(),
      })
      .strict(),
  })
  .strict();
export type SupplierProductAssets = z.infer<typeof SupplierProductAssets>;

export const CreateSupplierVariantAsset = z
  .object({
    slot: VariantAssetSlot,
    permission_id: z.uuid(),
    mime: z.literal(GLB_MIME),
    size_bytes: z.number().int().min(1),
    sha256,
  })
  .strict();
export type CreateSupplierVariantAsset = z.infer<typeof CreateSupplierVariantAsset>;

export const SupplierVariantAssetUpload = z
  .object({
    asset: SupplierVariantAsset,
    upload: z
      .object({
        url: z.string().url(),
        fields: z.record(z.string(), z.string()),
        expires_at: isoInstant,
      })
      .strict(),
  })
  .strict();
export type SupplierVariantAssetUpload = z.infer<typeof SupplierVariantAssetUpload>;
