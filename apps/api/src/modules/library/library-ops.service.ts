import { Inject, Injectable } from '@nestjs/common';
import type {
  LibraryAsset,
  LibraryAssetStatus,
  LibraryBulkItem,
  LibraryBulkRequest,
  LibraryBulkResult,
  LibraryDuplicate,
  LibraryDuplicateList,
  LibraryDuplicatesQuery,
  RemovalResolution,
} from '@tatva/contracts';
import type { DbHandle } from '@tatva/db';
import { sql } from 'drizzle-orm';
import type { StaffActor } from '../../common/access/current-user.decorator';
import { AuditService } from '../../common/audit/audit.service';
import type { Tx } from '../../common/database/transaction';
import { ApiError } from '../../common/errors/api-error';
import { DB } from '../../infra/infra.module';
import { LibraryAssetsService } from './library-assets.service';
import { toAsset } from './library-shared';

const PAGE = 50;
const FINAL: ReadonlySet<LibraryAssetStatus> = new Set(['removed', 'rejected']);
/** Where a removal resolved as `removed` takes an asset that was never public. */
const NOT_YET_PUBLIC: ReadonlySet<LibraryAssetStatus> = new Set(['under_review', 'approved']);
const REMOVABLE: ReadonlySet<LibraryAssetStatus> = new Set([
  'published',
  'takedown_requested',
  'expired',
]);

/** What a removal hook did to the library asset over the file, for the removal audit row. */
export interface LibraryRemovalEffect {
  library_asset_id: string;
  library_from: LibraryAssetStatus;
  library_to: LibraryAssetStatus;
  /** Set when a rejected request could not put the asset back: the publish items it lacks. */
  library_restore_missing?: string[];
}

/**
 * Staff tools around the library graph (TC3.5; D-TC-53 to D-TC-55): bulk category and status
 * moves, the duplicates list and clearing a duplicate mark, and the removal-request hooks the
 * content operations service calls inside its own transactions. Every status change goes through
 * `LibraryAssetsService.move`, so the graph, the event, the audit row and the server event are the
 * same as for one move.
 */
@Injectable()
export class LibraryOpsService {
  constructor(
    @Inject(DB) private readonly db: DbHandle,
    private readonly audit: AuditService,
    private readonly assets: LibraryAssetsService,
  ) {}

  // ------------------------------------------------------------------------------------------
  // Bulk (D-TC-55): category and status moves needing no licence change, at most 200 ids
  // ------------------------------------------------------------------------------------------

  async bulk(
    staff: StaffActor,
    body: LibraryBulkRequest,
    reason: string,
  ): Promise<LibraryBulkResult> {
    let category: { id: string; active: boolean } | null = null;
    if (body.category_slug !== undefined) {
      const [row] = (await this.db.db.execute(sql`
        SELECT id, status::text AS status FROM studio_categories
         WHERE slug = ${body.category_slug}::citext`)) as unknown as {
        id: string;
        status: string;
      }[];
      if (!row) throw new ApiError('STUDIO_CATEGORY_NOT_FOUND');
      category = { id: row.id, active: row.status === 'active' };
    }
    const data: LibraryBulkItem[] = [];
    // One transaction per id: a refusal for one id never undoes another's move.
    for (const id of body.ids) {
      try {
        const asset = await this.db.db.transaction(async (tx) =>
          this.bulkOne(tx, staff, id, category, body.to_status, reason),
        );
        data.push({ id, ok: true, status: asset.status, code: null, missing: [] });
      } catch (err) {
        if (!(err instanceof ApiError)) throw err;
        const missing = Array.isArray(err.details.missing)
          ? (err.details.missing as string[])
          : typeof err.details.reason === 'string'
            ? [err.details.reason]
            : [];
        data.push({ id, ok: false, status: null, code: err.code, missing });
      }
    }
    const done = data.filter((d) => d.ok).length;
    return { data, done, refused: data.length - done };
  }

  private async bulkOne(
    tx: Tx,
    staff: StaffActor,
    id: string,
    category: { id: string; active: boolean } | null,
    to: LibraryAssetStatus | undefined,
    reason: string,
  ): Promise<LibraryAsset> {
    let asset = await this.assets.lockedRow(tx, id);
    if (FINAL.has(asset.status)) {
      throw new ApiError('INVALID_STATE', { reason: 'final', status: asset.status });
    }
    // A re-link is the only move that changes terms; it is never a bulk move.
    if (to === 'under_review' && asset.status !== 'metadata_pending') {
      throw new ApiError('LIBRARY_TRANSITION_REFUSED', {
        from_status: asset.status,
        to_status: to,
        missing: ['licence_change'],
      });
    }
    if (category !== null && category.id !== asset.category_id) {
      if (asset.status === 'published' && !category.active) {
        throw new ApiError('STUDIO_CATEGORY_NOT_ACTIVE');
      }
      await tx.execute(
        sql`UPDATE library_assets SET category_id = ${category.id} WHERE id = ${id}`,
      );
      if (asset.status === 'published' && asset.studio_design_id) {
        await tx.execute(sql`
          UPDATE studio_designs SET category_id = ${category.id} WHERE id = ${asset.studio_design_id}`);
        await tx.execute(sql`
          UPDATE studio_designs SET search_text = studio_search_text(id)
           WHERE id = ${asset.studio_design_id}`);
      }
      await this.audit.write(tx, {
        actor: { actorType: 'staff', actorId: staff.staffId, reason },
        action: 'library.bulk',
        entityType: 'library_asset',
        entityId: id,
        before: { category_id: asset.category_id },
        after: { category_id: category.id },
      });
      asset = await this.assets.lockedRow(tx, id);
    }
    if (to !== undefined && to !== asset.status) {
      asset = await this.assets.move(tx, asset, to, { kind: 'staff', staff }, reason, {
        action: 'library.bulk',
      });
    }
    return toAsset(asset);
  }

  // ------------------------------------------------------------------------------------------
  // Duplicates (D-TC-54, X-12): library files against library files, portfolio files and removed
  // fingerprints. `exact` is the same sha256; `near` is a pHash within the MB-2 threshold.
  // ------------------------------------------------------------------------------------------

  async duplicates(query: LibraryDuplicatesQuery): Promise<LibraryDuplicateList> {
    const rows = (await this.db.db.execute(sql`
      WITH t AS (
        SELECT coalesce((SELECT (value #>> '{}')::int FROM settings
                          WHERE key = 'media.phash_hamming_max'), 8) AS max
      ),
      lib AS (
        SELECT a.id AS asset_id, a.status::text AS asset_status, a.title AS asset_title,
               a.updated_at, coalesce(a.quality ? 'duplicate_of', false) AS marked,
               f.id AS file_id, f.sha256, f.phash
          FROM library_assets a JOIN files f ON f.id = a.file_id
         WHERE f.deleted_at IS NULL AND a.status NOT IN ('removed', 'rejected')
      ),
      pairs AS (
        SELECT lib.*, CASE WHEN o.purpose = 'library_asset' THEN 'library' ELSE 'portfolio' END AS other_kind,
               o.id AS other_id, oa.id AS other_asset_id,
               CASE WHEN o.sha256 = lib.sha256 THEN 'exact' ELSE 'near' END AS match,
               CASE WHEN o.sha256 = lib.sha256 THEN 0
                    ELSE bit_count((o.phash # lib.phash)::bit(64))::int END AS distance
          FROM lib
          JOIN files o ON o.id <> lib.file_id AND o.deleted_at IS NULL
                      AND o.purpose IN ('library_asset', 'portfolio')
                      AND ((lib.sha256 IS NOT NULL AND o.sha256 = lib.sha256)
                           OR (lib.phash IS NOT NULL AND o.phash IS NOT NULL
                               AND bit_count((o.phash # lib.phash)::bit(64)) <= (SELECT max FROM t)))
          LEFT JOIN library_assets oa ON oa.file_id = o.id
        UNION ALL
        SELECT lib.*, 'removed', rf.id, NULL::uuid,
               CASE WHEN rf.sha256 = lib.sha256 THEN 'exact' ELSE 'near' END,
               CASE WHEN rf.sha256 = lib.sha256 THEN 0
                    ELSE bit_count((rf.phash # lib.phash)::bit(64))::int END
          FROM lib
          JOIN removed_fingerprints rf
            ON ((lib.sha256 IS NOT NULL AND rf.sha256 = lib.sha256)
                OR (lib.phash IS NOT NULL AND rf.phash IS NOT NULL
                    AND bit_count((rf.phash # lib.phash)::bit(64)) <= (SELECT max FROM t)))
          JOIN removal_requests rr ON rr.id = rf.removal_request_id
         -- A file's own takedown is not a duplicate of itself.
         WHERE NOT (rr.target_kind = 'file' AND rr.target_id = lib.file_id)
      )
      SELECT asset_id, asset_status, asset_title, file_id, other_kind, other_id, other_asset_id,
             match, distance, marked, count(*) OVER ()::int AS total
        FROM pairs
       ORDER BY updated_at DESC, asset_id, (match = 'exact') DESC, distance, other_id
       LIMIT ${PAGE} OFFSET ${(query.page - 1) * PAGE}`)) as unknown as (LibraryDuplicate & {
      total: number;
    })[];
    return {
      data: rows.map(({ total: _total, ...r }) => ({ ...r, distance: Number(r.distance) })),
      total: Number(rows[0]?.total ?? 0),
      page: query.page,
    };
  }

  /**
   * Staff decide a suspected duplicate is a different photo (or the copy to keep): the mark is
   * cleared so the approve move may go on, and what it pointed at is kept on the asset.
   */
  async clearDuplicate(staff: StaffActor, id: string, reason: string): Promise<LibraryAsset> {
    return this.db.db.transaction(async (tx) => {
      const asset = await this.assets.lockedRow(tx, id);
      if (FINAL.has(asset.status)) throw new ApiError('INVALID_STATE', { status: asset.status });
      const of = asset.quality?.duplicate_of;
      if (of === undefined || of === null) {
        throw new ApiError('INVALID_STATE', { reason: 'not_marked' });
      }
      const cleared = { of, staff_id: staff.staffId, at: new Date().toISOString() };
      await tx.execute(sql`
        UPDATE library_assets
           SET quality = (coalesce(quality, '{}'::jsonb) - 'duplicate_of')
                         || ${JSON.stringify({ duplicate_cleared: cleared })}::jsonb
         WHERE id = ${id}`);
      await this.audit.write(tx, {
        actor: { actorType: 'staff', actorId: staff.staffId, reason },
        action: 'library.duplicate_clear',
        entityType: 'library_asset',
        entityId: id,
        before: { duplicate_of: of },
        after: { duplicate_of: null },
      });
      return toAsset(await this.assets.lockedRow(tx, id));
    });
  }

  // ------------------------------------------------------------------------------------------
  // Removal-request hooks (D-TC-53), called by ContentOpsService inside its transaction.
  // ------------------------------------------------------------------------------------------

  /**
   * A removal request opened on a library file: a published asset moves to `takedown_requested`
   * (a system move) and its design is hidden in the same transaction. Any other status is left.
   */
  async onRemovalOpened(
    tx: Tx,
    fileId: string,
    staff: StaffActor,
    reason: string,
  ): Promise<LibraryRemovalEffect | null> {
    const asset = await this.assets.lockedByFile(tx, fileId);
    if (!asset || asset.status !== 'published') return null;
    const moved = await this.assets.move(
      tx,
      asset,
      'takedown_requested',
      { kind: 'system', staff },
      reason,
    );
    return { library_asset_id: asset.id, library_from: asset.status, library_to: moved.status };
  }

  /**
   * A removal request on a library file resolved. `removed`: a public or expired asset moves to
   * `removed` (with `removed_at`; the design stays hidden), one under review or approved to
   * `rejected`; the caller then kills the file (fingerprint and purge). A rejection or withdrawal
   * puts a `takedown_requested` asset back to `published` when every publish rule still holds;
   * otherwise it stays where it is and the missing items are returned.
   */
  async onRemovalResolved(
    tx: Tx,
    fileId: string,
    resolution: RemovalResolution,
    staff: StaffActor,
    reason: string,
  ): Promise<LibraryRemovalEffect | null> {
    const asset = await this.assets.lockedByFile(tx, fileId);
    if (!asset || FINAL.has(asset.status)) return null;
    if (resolution === 'removed') {
      const to: LibraryAssetStatus | null = REMOVABLE.has(asset.status)
        ? 'removed'
        : NOT_YET_PUBLIC.has(asset.status)
          ? 'rejected'
          : null;
      if (to === null) return null;
      const moved = await this.assets.move(tx, asset, to, { kind: 'staff', staff }, reason);
      return { library_asset_id: asset.id, library_from: asset.status, library_to: moved.status };
    }
    if (asset.status !== 'takedown_requested') return null;
    try {
      const moved = await this.assets.move(
        tx,
        asset,
        'published',
        { kind: 'system', staff },
        reason,
        { removalRejected: true },
      );
      return { library_asset_id: asset.id, library_from: asset.status, library_to: moved.status };
    } catch (err) {
      // The refusal is decided before anything is written, so the transaction carries on.
      if (!(err instanceof ApiError) || err.code !== 'LIBRARY_TRANSITION_REFUSED') throw err;
      return {
        library_asset_id: asset.id,
        library_from: asset.status,
        library_to: asset.status,
        library_restore_missing: (err.details.missing as string[] | undefined) ?? [],
      };
    }
  }
}
