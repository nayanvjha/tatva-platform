import { Inject, Injectable } from '@nestjs/common';
import {
  DESIGN_ASSET_LIMITS,
  DESIGN_ASSET_MIME,
  GLB_MIME,
  type AdminDesignAsset,
  type AdminDesignAssetList,
  type AdminDesignAssetsQuery,
  type AssetRights,
  type CreateDesignAsset,
  type CreateDesignAssetFile,
  type CreateFileResult,
  type CreateSupplierVariantAsset,
  type DesignAssetLink,
  type DesignAssetList,
  type DesignAssetRejectReason,
  type DesignAssetsQuery,
  type SupplierAssetState,
  type SupplierProductAssets,
  type SupplierVariantAsset,
  type SupplierVariantAssetUpload,
  type UpdateDesignAsset,
  type VariantModelList,
} from '@tatva/contracts';
import { modelSizeMismatch } from '@tatva/design';
import { type DbHandle, LIBRARY_HOLDER_USER_ID } from '@tatva/db';
import {
  DESIGN_ASSET_VALIDATE_JOB,
  PROCESS_FILE_JOB,
  designAssetValidateJobId,
  type Storage,
} from '@tatva/storage';
import type { Queue } from 'bullmq';
import { sql } from 'drizzle-orm';
import type { StaffActor } from '../../common/access/current-user.decorator';
import { AuditService } from '../../common/audit/audit.service';
import type { Tx } from '../../common/database/transaction';
import { ApiError } from '../../common/errors/api-error';
import { DB, MEDIA_JOBS, STORAGE } from '../../infra/infra.module';
import { FilesService } from '../files/files.service';
import { CatalogueService } from './catalogue.service';
import { permissionCurrent } from './catalogue-rules';
import { pgArray } from './sql-array';

/** A member's signed link to a design asset file lives this long. */
const LINK_TTL_S = 300;

interface AssetRow {
  id: string;
  kind: AdminDesignAsset['kind'];
  status: AdminDesignAsset['status'];
  title: string;
  file_id: string;
  mime: string;
  storage_key: string;
  variants: Record<string, string>;
  scan_status: string;
  source_id: string | null;
  licence_id: string | null;
  permission_id: string | null;
  owner_kind: AdminDesignAsset['owner_kind'];
  owner_id: string;
  variant_id: string | null;
  variant_slot: string | null;
  attribution_text: string | null;
  validation: AdminDesignAsset['validation'];
  validation_reasons: DesignAssetRejectReason[] | null;
  polygon_count: number | null;
  texture_count: number | null;
  bbox_width_mm: number | null;
  bbox_depth_mm: number | null;
  bbox_height_mm: number | null;
  published_at: string | null;
  created_at: string;
  updated_at: string;
  r_display: boolean | null;
  r_download: boolean | null;
  r_commercial: boolean | null;
  r_edit: boolean | null;
  r_redistribution: boolean | null;
  r_ai_use: boolean | null;
  r_ai_training: boolean | null;
  r_current: boolean | null;
  r_attribution: string | null;
  r_ref: string | null;
}

/** Every design asset read joins its one rights row; a missing row reads all false. */
const ASSET_SELECT = sql`
  SELECT da.id, da.kind, da.status::text AS status, da.title, da.file_id, f.mime, f.storage_key,
         f.variants, f.scan_status::text AS scan_status, da.source_id, da.licence_id,
         da.permission_id, da.owner_kind, da.owner_id, da.variant_id, da.variant_slot,
         da.attribution_text, da.validation, da.validation_reasons, da.polygon_count,
         da.texture_count, da.bbox_width_mm, da.bbox_depth_mm, da.bbox_height_mm,
         da.published_at, da.created_at, da.updated_at,
         r.display AS r_display, r.download AS r_download, r.commercial AS r_commercial,
         r.edit_or_transform AS r_edit, r.redistribution AS r_redistribution, r.ai_use AS r_ai_use,
         r.ai_training AS r_ai_training, r.current AS r_current, r.attribution_text AS r_attribution,
         r.rights_ref AS r_ref
    FROM design_assets da
    JOIN files f ON f.id = da.file_id
    LEFT JOIN asset_rights_v r ON r.store = 'design_assets' AND r.asset_id = da.id`;

/** What a member may see: published, its right allows display and is in force, file clean. */
const MEMBER_VISIBLE = sql`(da.status = 'published' AND r.display AND r.current
                            AND f.deleted_at IS NULL AND f.scan_status = 'clean')`;

const iso = (d: string | Date | null) => (d === null ? null : new Date(d).toISOString());
const pgError = (err: unknown) => {
  const e = err as { code?: string; constraint_name?: string; cause?: unknown };
  const c = (e?.cause ?? e) as { code?: string; constraint_name?: string };
  return { code: c?.code ?? e?.code, constraint: c?.constraint_name ?? e?.constraint_name };
};

function rightsOf(r: AssetRow): AssetRights {
  return {
    display: r.r_display === true,
    download: r.r_download === true,
    commercial: r.r_commercial === true,
    edit_or_transform: r.r_edit === true,
    redistribution: r.r_redistribution === true,
    ai_use: r.r_ai_use === true,
    ai_training: r.r_ai_training === true,
    current: r.r_current === true,
    attribution_text: r.r_attribution,
    rights_ref: r.r_ref,
  };
}

function bbox(r: Pick<AssetRow, 'bbox_width_mm' | 'bbox_depth_mm' | 'bbox_height_mm'>) {
  return r.bbox_width_mm === null || r.bbox_depth_mm === null || r.bbox_height_mm === null
    ? null
    : { width_mm: r.bbox_width_mm, depth_mm: r.bbox_depth_mm, height_mm: r.bbox_height_mm };
}

function toAdmin(r: AssetRow): AdminDesignAsset {
  return {
    id: r.id,
    kind: r.kind,
    status: r.status,
    title: r.title,
    file_id: r.file_id,
    mime: r.mime,
    source_id: r.source_id,
    licence_id: r.licence_id,
    permission_id: r.permission_id,
    owner_kind: r.owner_kind,
    variant_id: r.variant_id,
    variant_slot: r.variant_slot,
    attribution_text: r.attribution_text ?? r.r_attribution,
    validation: r.validation,
    validation_reasons: r.validation_reasons,
    polygon_count: r.polygon_count,
    texture_count: r.texture_count,
    bbox_mm: bbox(r),
    published_at: iso(r.published_at),
    created_at: iso(r.created_at)!,
    updated_at: iso(r.updated_at)!,
    rights: rightsOf(r),
  };
}

/** The supplier's words for where an upload is (Uploading, Checking the model, Ready, Rejected). */
function supplierState(r: Pick<AssetRow, 'status' | 'validation'>, uploaded: boolean) {
  const state: SupplierAssetState =
    r.validation === 'rejected' || r.status === 'rejected'
      ? 'rejected'
      : r.validation === 'passed'
        ? 'ready'
        : uploaded
          ? 'checking'
          : 'uploading';
  return state;
}

/**
 * Scenario 2 W0.06 (AD-S2-07): design assets and the one rights check. Staff register a file under
 * a licence or a catalogue permission and move it through the library lifecycle; the database
 * refuses a publish without a display right in force (RIGHTS_REQUIRED). Members list and open only
 * published assets whose `asset_rights_v` row allows display and is current. Supplier members upload
 * a variant's GLB under one of their organisation's permissions; the worker validates it and fills
 * the slot. GLB files are never parsed here.
 */
@Injectable()
export class DesignAssetsService {
  constructor(
    @Inject(DB) private readonly handle: DbHandle,
    @Inject(STORAGE) private readonly storage: Storage,
    @Inject(MEDIA_JOBS) private readonly media: Queue,
    private readonly files: FilesService,
    private readonly audit: AuditService,
    private readonly catalogue: CatalogueService,
  ) {}

  private get db() {
    return this.handle.db;
  }

  // Staff ----------------------------------------------------------------------------------------

  /** Step 1: a private file owned by the library holder (staff never own files). */
  createFile(body: CreateDesignAssetFile): Promise<CreateFileResult> {
    return this.files.createDesignAssetFile(LIBRARY_HOLDER_USER_ID, body.kind, body);
  }

  /** Step 2: the uploaded file becomes an asset, under review when a right is named. */
  async register(
    staff: StaffActor,
    body: CreateDesignAsset,
    reason: string,
  ): Promise<AdminDesignAsset> {
    const file = await this.uploadedFile(body.file_id, LIBRARY_HOLDER_USER_ID);
    if (!DESIGN_ASSET_MIME[body.kind].includes(file.mime)) {
      throw new ApiError('FILE_TYPE_NOT_ALLOWED', { allowed: [...DESIGN_ASSET_MIME[body.kind]] });
    }
    const id = await this.db.transaction(async (tx) => {
      if (body.licence_id) await this.assertLicence(tx, body.licence_id, body.source_id!);
      if (body.permission_id) await this.assertPermission(tx, body.permission_id);
      const used = (await tx.execute(
        sql`SELECT 1 FROM design_assets WHERE file_id = ${file.id}`,
      )) as unknown as unknown[];
      if (used.length) throw new ApiError('FILE_IN_USE', { used_as: 'design_asset' });
      const hasRight = Boolean(body.licence_id || body.permission_id);
      const [row] = (await tx.execute(sql`
        INSERT INTO design_assets (kind, status, title, file_id, source_id, licence_id,
                                   permission_id, owner_kind, owner_id, attribution_text,
                                   validation, created_by_staff)
        VALUES (${body.kind}, ${hasRight ? 'under_review' : 'awaiting_permission'},
                ${body.title}, ${file.id}, ${body.source_id ?? null}, ${body.licence_id ?? null},
                ${body.permission_id ?? null}, 'tatva', ${LIBRARY_HOLDER_USER_ID},
                ${body.attribution_text ?? null},
                ${body.kind === 'model' ? 'pending' : 'not_required'}, ${staff.staffId})
        RETURNING id`)) as unknown as { id: string }[];
      const assetId = row!.id;
      await this.audit.write(tx, {
        actor: { actorType: 'staff', actorId: staff.staffId, reason },
        action: 'design_asset.upload',
        entityType: 'design_asset',
        entityId: assetId,
        after: { kind: body.kind, file_id: file.id, has_right: hasRight },
      });
      if (hasRight) {
        await this.audit.write(tx, {
          actor: { actorType: 'staff', actorId: staff.staffId, reason },
          action: 'design_asset.licence_attach',
          entityType: 'design_asset',
          entityId: assetId,
          after: { licence_id: body.licence_id ?? null, permission_id: body.permission_id ?? null },
        });
      }
      return assetId;
    });
    await this.queueCheck(id, file.id, body.kind === 'model');
    return this.adminGet(id);
  }

  /** Review, publish, reject or retire; or attach a licence (a new licence row is the change). */
  async update(
    staff: StaffActor,
    id: string,
    body: UpdateDesignAsset,
    reason: string,
  ): Promise<AdminDesignAsset> {
    try {
      await this.db.transaction(async (tx) => {
        const [row] = (await tx.execute(sql`
          SELECT id, status::text AS status, licence_id, permission_id, validation, file_id,
                 variant_id, variant_slot
            FROM design_assets WHERE id = ${id} FOR UPDATE`)) as unknown as {
          id: string;
          status: string;
          licence_id: string | null;
          permission_id: string | null;
          validation: string;
          file_id: string;
          variant_id: string | null;
          variant_slot: string | null;
        }[];
        if (!row) throw new ApiError('NOT_FOUND');
        const actor = { actorType: 'staff' as const, actorId: staff.staffId, reason };
        if (body.licence_id) {
          if (row.permission_id) throw new ApiError('VALIDATION_FAILED', { field: 'licence_id' });
          await this.assertLicence(tx, body.licence_id, body.source_id!);
          await tx.execute(sql`
            UPDATE design_assets SET licence_id = ${body.licence_id}, source_id = ${body.source_id!},
                   status = CASE WHEN status = 'awaiting_permission' THEN 'under_review' ELSE status END
             WHERE id = ${id}`);
          await this.audit.write(tx, {
            actor,
            action: 'design_asset.licence_attach',
            entityType: 'design_asset',
            entityId: id,
            before: { licence_id: row.licence_id },
            after: { licence_id: body.licence_id },
          });
        }
        if (body.status && body.status !== row.status) {
          if (
            (body.status === 'approved' || body.status === 'published') &&
            row.validation !== 'passed' &&
            row.validation !== 'not_required'
          ) {
            throw new ApiError('ASSET_REJECTED', { validation: row.validation });
          }
          await tx.execute(sql`
            UPDATE design_assets
               SET status = ${body.status}::library_asset_status,
                   published_at = CASE WHEN ${body.status} = 'published' THEN coalesce(published_at, now())
                                       ELSE published_at END,
                   removed_at = CASE WHEN ${body.status} = 'removed' THEN now() ELSE removed_at END
             WHERE id = ${id}`);
          // A retired or rejected supplier model leaves its variant slot in the same step, so the
          // catalogue stops showing it and the supplier (or staff) can upload a replacement.
          if ((body.status === 'removed' || body.status === 'rejected') && row.variant_id) {
            await tx.execute(sql`
              DELETE FROM catalogue_variant_assets
               WHERE variant_id = ${row.variant_id} AND kind = ${row.variant_slot}
                 AND file_id = ${row.file_id}`);
          }
          await this.audit.write(tx, {
            actor,
            action:
              body.status === 'published' || body.status === 'approved'
                ? 'design_asset.publish'
                : body.status === 'removed'
                  ? 'design_asset.retire'
                  : 'design_asset.review',
            entityType: 'design_asset',
            entityId: id,
            before: { status: row.status },
            after: { status: body.status },
          });
        }
      });
    } catch (err) {
      const e = pgError(err);
      if (e.code === '23514' && e.constraint === 'design_assets_rights_required') {
        throw new ApiError('RIGHTS_REQUIRED');
      }
      if (e.code === '23514' && e.constraint === 'design_assets_rights_ck') {
        throw new ApiError('RIGHTS_REQUIRED');
      }
      throw err;
    }
    return this.adminGet(id);
  }

  async adminList(q: AdminDesignAssetsQuery): Promise<AdminDesignAssetList> {
    const rows = (await this.db.execute(sql`
      ${ASSET_SELECT}
       WHERE (${q.kind ?? null}::text IS NULL OR da.kind = ${q.kind ?? null})
         AND (${q.status ?? null}::text IS NULL OR da.status::text = ${q.status ?? null})
       ORDER BY da.updated_at DESC, da.id LIMIT 200`)) as unknown as AssetRow[];
    return { data: rows.map(toAdmin) };
  }

  async adminGet(id: string): Promise<AdminDesignAsset> {
    const [row] = (await this.db.execute(sql`
      ${ASSET_SELECT} WHERE da.id = ${id}`)) as unknown as AssetRow[];
    if (!row) throw new ApiError('NOT_FOUND');
    return toAdmin(row);
  }

  // Members --------------------------------------------------------------------------------------

  /** `GET /design-assets?kind=`: published assets the rights view allows, with attribution. */
  async memberList(q: DesignAssetsQuery): Promise<DesignAssetList> {
    await this.catalogue.assertOn();
    const rows = (await this.db.execute(sql`
      ${ASSET_SELECT}
       WHERE da.kind = ${q.kind} AND ${MEMBER_VISIBLE}
       ORDER BY da.published_at DESC, da.id LIMIT 200`)) as unknown as AssetRow[];
    return {
      data: rows.map((r) => ({
        id: r.id,
        kind: r.kind,
        title: r.title,
        attribution_text: r.attribution_text ?? r.r_attribution,
        bbox_mm: bbox(r),
        download: r.r_download === true,
      })),
    };
  }

  /**
   * A member's signed link: only while the asset is published and its right allows display and is
   * in force. A revoked or expired right, an unpublished asset or a stranger's guess answers 404.
   * Licence evidence files are never design assets, so they are never served here.
   */
  async memberLink(id: string): Promise<DesignAssetLink> {
    await this.catalogue.assertOn();
    const [row] = (await this.db.execute(sql`
      ${ASSET_SELECT} WHERE da.id = ${id} AND ${MEMBER_VISIBLE}`)) as unknown as AssetRow[];
    if (!row) throw new ApiError('NOT_FOUND');
    const isModel = row.mime === GLB_MIME;
    const key = isModel ? row.storage_key : row.variants?.display;
    if (!key) throw new ApiError('NOT_FOUND');
    // A model link is for the 3D view; storage serves a non-image type as an attachment.
    const signed = await this.storage.signedRead(
      key,
      isModel ? GLB_MIME : 'image/jpeg',
      LINK_TTL_S,
    );
    return { url: signed.url, expires_at: signed.expiresAt.toISOString() };
  }

  /**
   * Scenario 2 W2.09: the variants' usable 3D models for the plan's 3D view. A model is usable only
   * when the member read would show it (published, right allows display and is in force, file
   * clean) and the W0.06 check passed with a measured box. A model whose box is more than
   * `MODEL_SIZE_TOLERANCE` off the variant's listed size is refused with the reason (the piece stays
   * a box). A revoked or expired right stops new links at once (AC-03).
   */
  async memberVariantModels(ids: readonly string[]): Promise<VariantModelList> {
    await this.catalogue.assertOn();
    const rows = await this.variantModelRows(ids);
    const data: VariantModelList['data'] = [];
    const refused: VariantModelList['refused'] = [];
    for (const r of rows) {
      const box = bbox(r)!;
      const off = modelSizeMismatch(box, {
        width_mm: r.v_width_mm,
        depth_mm: r.v_depth_mm,
        height_mm: r.v_height_mm,
      });
      if (off) {
        refused.push({ variant_id: r.variant_id, reason: 'size_mismatch', message: off });
        continue;
      }
      const signed = await this.storage.signedRead(r.storage_key, GLB_MIME, LINK_TTL_S);
      data.push({
        variant_id: r.variant_id,
        asset_id: r.id,
        url: signed.url,
        url_expires_at: signed.expiresAt.toISOString(),
        bbox_mm: box,
        licence: r.r_ref ?? 'unrecorded',
        attribution: r.attribution_text ?? r.r_attribution,
        redistribution: r.r_redistribution === true,
      });
    }
    return { data, refused };
  }

  /**
   * Scenario 2 W2.09: the models a plan GLB export may embed, read server side from storage. Only
   * models whose right allows redistribution are read; the rest come back without bytes and with
   * the reason, and the exporter draws a box (AC-08). Stops reading at `maxBytes` in total.
   */
  async exportVariantModels(
    ids: readonly string[],
    maxBytes: number,
  ): Promise<
    Map<
      string,
      {
        asset_id: string;
        licence: string;
        attribution: string | null;
        bytes: Uint8Array | null;
        reason: string | null;
      }
    >
  > {
    const out = new Map<
      string,
      {
        asset_id: string;
        licence: string;
        attribution: string | null;
        bytes: Uint8Array | null;
        reason: string | null;
      }
    >();
    if (!(await this.catalogue.enabled()) || ids.length === 0) return out;
    let total = 0;
    for (const r of await this.variantModelRows(ids)) {
      const box = bbox(r)!;
      const off = modelSizeMismatch(box, {
        width_mm: r.v_width_mm,
        depth_mm: r.v_depth_mm,
        height_mm: r.v_height_mm,
      });
      const base = {
        asset_id: r.id,
        licence: r.r_ref ?? 'unrecorded',
        attribution: r.attribution_text ?? r.r_attribution,
      };
      if (off) {
        out.set(r.variant_id, { ...base, bytes: null, reason: off });
        continue;
      }
      if (r.r_redistribution !== true) {
        out.set(r.variant_id, {
          ...base,
          bytes: null,
          reason: 'The right behind this model does not allow it to be written into a file.',
        });
        continue;
      }
      const left = maxBytes - total;
      if (left <= 0) throw new ApiError('PAYLOAD_TOO_LARGE');
      const bytes = await this.storage.read(
        r.storage_key,
        Math.min(left, DESIGN_ASSET_LIMITS.max_bytes),
      );
      total += bytes.byteLength;
      out.set(r.variant_id, { ...base, bytes: new Uint8Array(bytes), reason: null });
    }
    return out;
  }

  private async variantModelRows(ids: readonly string[]) {
    if (ids.length === 0) return [];
    return (await this.db.execute(sql`
      SELECT * FROM (
        ${ASSET_SELECT}
         WHERE da.variant_id = ANY(${pgArray(ids, 'uuid')}) AND da.variant_slot = 'model_glb'
           AND da.validation = 'passed' AND da.bbox_width_mm IS NOT NULL AND ${MEMBER_VISIBLE}
      ) a
      JOIN LATERAL (SELECT cv.width_mm AS v_width_mm, cv.depth_mm AS v_depth_mm,
                           cv.height_mm AS v_height_mm
                      FROM catalogue_variants cv WHERE cv.id = a.variant_id) v ON true
      ORDER BY a.variant_id`)) as unknown as (AssetRow & {
      variant_id: string;
      attribution_text: string | null;
      r_redistribution: boolean | null;
      bbox_width_mm: number | null;
      bbox_depth_mm: number | null;
      bbox_height_mm: number | null;
      v_width_mm: number;
      v_depth_mm: number;
      v_height_mm: number;
    })[];
  }

  // Suppliers ------------------------------------------------------------------------------------

  /** The supplier's product must name this supplier; another organisation's answers 403. */
  private async supplierProduct(supplierId: string, productId: string): Promise<void> {
    const [p] = (await this.db.execute(sql`
      SELECT supplier_id FROM catalogue_products WHERE id = ${productId}`)) as unknown as {
      supplier_id: string | null;
    }[];
    if (!p) throw new ApiError('NOT_FOUND');
    if (p.supplier_id !== supplierId) throw new ApiError('FORBIDDEN');
  }

  /** The variants of the product with their 3D slot, and the permissions an upload may name. */
  async supplierProductAssets(
    supplierId: string,
    productId: string,
  ): Promise<SupplierProductAssets> {
    await this.supplierProduct(supplierId, productId);
    const variants = (await this.db.execute(sql`
      SELECT id, code, label FROM catalogue_variants WHERE product_id = ${productId}
       ORDER BY code, id LIMIT 100`)) as unknown as { id: string; code: string; label: string }[];
    const assets = await this.slotAssets(variants.map((v) => v.id));
    const permissions = (await this.db.execute(sql`
      SELECT cp.id, s.name AS source_name, cp.granted_on::text AS granted_on,
             cp.expires_on::text AS expires_on
        FROM catalogue_source_permissions cp JOIN catalogue_sources s ON s.id = cp.source_id
       WHERE s.supplier_id = ${supplierId} AND s.status = 'active' AND ${permissionCurrent('cp')}
       ORDER BY cp.granted_on DESC, cp.id LIMIT 50`)) as unknown as {
      id: string;
      source_name: string;
      granted_on: string;
      expires_on: string | null;
    }[];
    return {
      product_id: productId,
      variants: variants.map((v) => ({
        id: v.id,
        code: v.code,
        label: v.label,
        model_glb: assets.get(v.id) ?? null,
      })),
      permissions,
      limits: { ...DESIGN_ASSET_LIMITS },
    };
  }

  /** Opens a slot upload: one live upload per slot (409 SLOT_TAKEN), under the supplier's permission. */
  async supplierCreate(
    member: { supplierId: string; userId: string },
    productId: string,
    variantId: string,
    body: CreateSupplierVariantAsset,
  ): Promise<SupplierVariantAssetUpload> {
    await this.supplierProduct(member.supplierId, productId);
    const [variant] = (await this.db.execute(sql`
      SELECT id FROM catalogue_variants WHERE id = ${variantId} AND product_id = ${productId}`)) as unknown as {
      id: string;
    }[];
    if (!variant) throw new ApiError('NOT_FOUND');
    const [perm] = (await this.db.execute(sql`
      SELECT cp.id FROM catalogue_source_permissions cp JOIN catalogue_sources s ON s.id = cp.source_id
       WHERE cp.id = ${body.permission_id} AND s.supplier_id = ${member.supplierId}
         AND s.status = 'active' AND ${permissionCurrent('cp')}`)) as unknown as { id: string }[];
    if (!perm) throw new ApiError('RIGHTS_REQUIRED');
    if (await this.slotTaken(variantId, body.slot)) throw new ApiError('SLOT_TAKEN');
    // The file is held by the library holder, as staff uploads: the asset belongs to the supplier
    // (owner_kind, owner_id), so erasing the member who uploaded it never removes the model.
    const upload = await this.files.createDesignAssetFile(LIBRARY_HOLDER_USER_ID, 'model', body);
    let id: string;
    try {
      const [row] = (await this.db.execute(sql`
        INSERT INTO design_assets (kind, status, title, file_id, permission_id, owner_kind,
                                   owner_id, variant_id, variant_slot, validation, created_by_user)
        VALUES ('model', 'uploaded', ${`3D model for variant ${variantId.slice(0, 8)}`},
                ${upload.file_id}, ${perm.id}, 'supplier', ${member.supplierId}, ${variantId},
                ${body.slot}, 'pending', ${member.userId})
        RETURNING id`)) as unknown as { id: string }[];
      id = row!.id;
    } catch (err) {
      if (pgError(err).code === '23505') throw new ApiError('SLOT_TAKEN');
      throw err;
    }
    return { asset: await this.supplierAsset(member.supplierId, id), upload: upload.upload };
  }

  /** The upload has arrived: the worker checks the model (Checking the model). */
  async supplierComplete(
    member: { supplierId: string; userId: string },
    productId: string,
    variantId: string,
    slot: string,
  ): Promise<SupplierVariantAsset> {
    await this.supplierProduct(member.supplierId, productId);
    const asset = await this.liveSlotAsset(member.supplierId, variantId, slot);
    const file = await this.uploadedFile(asset.file_id, LIBRARY_HOLDER_USER_ID);
    if (asset.validation === 'pending') await this.queueCheck(asset.id, file.id, true);
    return this.supplierAsset(member.supplierId, asset.id);
  }

  /** Where the upload is; a model the worker refused answers 422 ASSET_REJECTED with the reasons. */
  async supplierStatus(
    supplierId: string,
    productId: string,
    variantId: string,
    slot: string,
  ): Promise<SupplierVariantAsset> {
    await this.supplierProduct(supplierId, productId);
    const [row] = (await this.db.execute(sql`
      SELECT id FROM design_assets
       WHERE variant_id = ${variantId} AND variant_slot = ${slot} AND owner_id = ${supplierId}
       ORDER BY created_at DESC LIMIT 1`)) as unknown as { id: string }[];
    if (!row) throw new ApiError('NOT_FOUND');
    const out = await this.supplierAsset(supplierId, row.id);
    if (out.state === 'rejected') throw new ApiError('ASSET_REJECTED', { reasons: out.reasons });
    return out;
  }

  // Helpers --------------------------------------------------------------------------------------

  private async slotTaken(variantId: string, slot: string): Promise<boolean> {
    const rows = (await this.db.execute(sql`
      SELECT 1 FROM catalogue_variant_assets WHERE variant_id = ${variantId} AND kind = ${slot}
      UNION ALL
      SELECT 1 FROM design_assets
       WHERE variant_id = ${variantId} AND variant_slot = ${slot}
         AND status NOT IN ('rejected', 'removed', 'expired')`)) as unknown as unknown[];
    return rows.length > 0;
  }

  private async liveSlotAsset(supplierId: string, variantId: string, slot: string) {
    const [row] = (await this.db.execute(sql`
      SELECT id, file_id, validation FROM design_assets
       WHERE variant_id = ${variantId} AND variant_slot = ${slot} AND owner_id = ${supplierId}
         AND status NOT IN ('rejected', 'removed', 'expired')`)) as unknown as {
      id: string;
      file_id: string;
      validation: string;
    }[];
    if (!row) throw new ApiError('NOT_FOUND');
    return row;
  }

  private async slotAssets(variantIds: string[]): Promise<Map<string, SupplierVariantAsset>> {
    const out = new Map<string, SupplierVariantAsset>();
    if (variantIds.length === 0) return out;
    const rows = (await this.db.execute(sql`
      SELECT DISTINCT ON (da.variant_id) da.id, da.variant_id, da.status::text AS status,
             da.validation, da.validation_reasons, da.bbox_width_mm, da.bbox_depth_mm,
             da.bbox_height_mm, da.polygon_count, da.updated_at,
             (f.upload_completed_at IS NOT NULL) AS uploaded
        FROM design_assets da JOIN files f ON f.id = da.file_id
       WHERE da.variant_id = ANY(${pgArray(variantIds, 'uuid')})
         AND da.variant_slot = 'model_glb'
       ORDER BY da.variant_id, da.created_at DESC`)) as unknown as SlotRow[];
    for (const r of rows) out.set(r.variant_id, slotOut(r));
    return out;
  }

  private async supplierAsset(supplierId: string, id: string): Promise<SupplierVariantAsset> {
    const [row] = (await this.db.execute(sql`
      SELECT da.id, da.variant_id, da.status::text AS status, da.validation, da.validation_reasons,
             da.bbox_width_mm, da.bbox_depth_mm, da.bbox_height_mm, da.polygon_count,
             da.updated_at, (f.upload_completed_at IS NOT NULL) AS uploaded
        FROM design_assets da JOIN files f ON f.id = da.file_id
       WHERE da.id = ${id} AND da.owner_kind = 'supplier'
         AND da.owner_id = ${supplierId}`)) as unknown as SlotRow[];
    if (!row) throw new ApiError('NOT_FOUND');
    return slotOut(row);
  }

  /** The caller's own design asset file, with its upload confirmed in storage. */
  private async uploadedFile(fileId: string, ownerUserId: string) {
    const [file] = (await this.db.execute(sql`
      SELECT id, mime, storage_key, upload_completed_at FROM files
       WHERE id = ${fileId} AND owner_user_id = ${ownerUserId} AND purpose::text = 'design_asset'
         AND deleted_at IS NULL`)) as unknown as {
      id: string;
      mime: string;
      storage_key: string;
      upload_completed_at: string | null;
    }[];
    if (!file) throw new ApiError('NOT_FOUND');
    if (!file.upload_completed_at) {
      if (!(await this.storage.head(file.storage_key))) throw new ApiError('UPLOAD_MISSING');
      await this.db.execute(sql`
        UPDATE files SET upload_completed_at = now()
         WHERE id = ${file.id} AND upload_completed_at IS NULL`);
    }
    return file;
  }

  /** A model goes to the validator (worker); a picture to J-12 (scan, derivatives). */
  private async queueCheck(assetId: string, fileId: string, model: boolean): Promise<void> {
    if (model) {
      await this.media.add(
        DESIGN_ASSET_VALIDATE_JOB,
        { assetId },
        { jobId: designAssetValidateJobId(assetId) },
      );
    } else {
      await this.media.add(PROCESS_FILE_JOB, { fileId }, { jobId: `j12-${fileId}` });
    }
  }

  private async assertLicence(tx: Tx, licenceId: string, sourceId: string): Promise<void> {
    const rows = (await tx.execute(sql`
      SELECT 1 FROM content_licences WHERE id = ${licenceId} AND source_id = ${sourceId}`)) as unknown as unknown[];
    if (!rows.length) throw new ApiError('VALIDATION_FAILED', { field: 'licence_id' });
  }

  private async assertPermission(tx: Tx, permissionId: string): Promise<void> {
    const rows = (await tx.execute(sql`
      SELECT 1 FROM catalogue_source_permissions WHERE id = ${permissionId}`)) as unknown as unknown[];
    if (!rows.length) throw new ApiError('VALIDATION_FAILED', { field: 'permission_id' });
  }
}

interface SlotRow {
  id: string;
  variant_id: string;
  status: string;
  validation: string;
  validation_reasons: DesignAssetRejectReason[] | null;
  bbox_width_mm: number | null;
  bbox_depth_mm: number | null;
  bbox_height_mm: number | null;
  polygon_count: number | null;
  updated_at: string;
  uploaded: boolean;
}

function slotOut(r: SlotRow): SupplierVariantAsset {
  return {
    id: r.id,
    variant_id: r.variant_id,
    slot: 'model_glb',
    state: supplierState(
      {
        status: r.status as AssetRow['status'],
        validation: r.validation as AssetRow['validation'],
      },
      r.uploaded,
    ),
    reasons: r.validation_reasons ?? [],
    bbox_mm: bbox(r),
    polygon_count: r.polygon_count,
    updated_at: iso(r.updated_at)!,
  };
}
