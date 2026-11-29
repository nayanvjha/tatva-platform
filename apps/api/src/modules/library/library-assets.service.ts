import { Inject, Injectable } from '@nestjs/common';
import {
  LibraryAssetStatus,
  RightsRecord,
  type CreateFileResult,
  type CreateLibraryAsset,
  type LibraryAsset,
  type LibraryAssetDetail,
  type LibraryAssetFile,
  type LibraryAssetList,
  type LibraryAssetsQuery,
  type LibraryChecklist,
  type LibraryUploadRequest,
  type UpdateLibraryAsset,
} from '@tatva/contracts';
import {
  libraryTransition,
  rightsCompleteness,
  type LibraryActorKind,
  type LibraryFacts,
  type RightsFields,
  type RightsSourceKind,
} from '@tatva/core';
import type { DbHandle } from '@tatva/db';
import { sql, type SQL } from 'drizzle-orm';
import type { StaffActor } from '../../common/access/current-user.decorator';
import { ServerEventsService } from '../../common/analytics/server-events.service';
import { AuditService } from '../../common/audit/audit.service';
import type { Tx } from '../../common/database/transaction';
import { ApiError } from '../../common/errors/api-error';
import { DB } from '../../infra/infra.module';
import { FilesService } from '../files/files.service';
import { LibraryRecordsService } from './library-records.service';
import {
  ASSET_COLUMNS,
  labelFor,
  TATVA_LICENCE_TYPES,
  UNIQUE_VIOLATION,
  pgCode,
  toAsset,
  toEvent,
  toLicence,
  toSource,
  type AssetRow,
  type EventRow,
  type LicenceRow,
} from './library-shared';

const PAGE = 50;
/** Statuses where staff still choose the source and licence; afterwards new terms are a re-link. */
const TERMS_OPEN: ReadonlySet<LibraryAssetStatus> = new Set([
  'research_reference',
  'awaiting_permission',
  'permission_granted',
]);
const FINAL: ReadonlySet<LibraryAssetStatus> = new Set(['removed', 'rejected']);

/** Who moves an asset: a staff member, or the system (upload complete, J-12, J-35, the pilot). */
export type LibraryMover =
  { kind: 'staff'; staff: StaffActor } | { kind: 'system'; staff?: StaffActor | null };

export interface MoveOptions {
  checklist?: LibraryChecklist;
  relinked?: boolean;
  removalRejected?: boolean;
  /** Audit action; every move writes exactly one audit row. */
  action?: string;
}

interface FactsRow {
  licence_id: string | null;
  hotlink_only: boolean | null;
  allowed_display: boolean | null;
  allowed_commercial: boolean | null;
  l_started: boolean | null;
  l_expired: boolean | null;
  l_evidence: boolean | null;
  attribution_text: string | null;
  l_review_due: boolean | null;
  creator_name: string | null;
  rights_holder: string | null;
  original_source_url: string | null;
  evidence_file_id: string | null;
  agreement_ref: string | null;
  channel: string | null;
  file_id: string | null;
  scan_status: string | null;
  moderation_status: string | null;
  f_deleted: boolean | null;
  width: number | null;
  height: number | null;
  rights: RightsFields | null;
  file_source_kind: RightsSourceKind | null;
  category_status: string | null;
  licensed_content: boolean | null;
  min_edge: { feed: number; editorial: number } | null;
  two_person: boolean | null;
}

/** The licence snapshot written to `files.rights` (TC3-PLAN.md section 4.4, D-TC-40). */
export function rightsSnapshot(
  licence: LicenceRow,
  asset: Pick<AssetRow, 'provider_asset_id'>,
  modelRelease: { present: boolean } = { present: false },
): RightsRecord {
  const iso = (d: string | Date) => new Date(d).toISOString();
  const record: Record<string, unknown> = {
    licence_id: licence.licence_type,
    licence_record_id: licence.id,
    source_url: licence.original_source_url ?? undefined,
    source_id: asset.provider_asset_id ?? undefined,
    author: licence.creator_name ?? licence.rights_holder,
    attribution_text: licence.attribution_text ?? undefined,
    pulled_at: iso(licence.created_at),
    expires_at: licence.expires_at === null ? undefined : iso(licence.expires_at),
    review_due_at: iso(licence.review_due_at),
    allowed_ai_features: licence.allowed_ai_features,
    allowed_ai_training: licence.allowed_ai_training,
    hotlink_only: licence.hotlink_only,
    model_release: modelRelease,
  };
  for (const k of Object.keys(record)) if (record[k] === undefined) delete record[k];
  return RightsRecord.parse(record);
}

/**
 * Library assets and the thirteen-status graph (TC3.2; D-TC-42 to D-TC-45, D-TC-57, D-TC-58).
 * One transaction per move: lock the asset, read the facts, ask `libraryTransition`, then write
 * the asset, its event, one audit row, the `library_asset_transitioned` event and the Studio
 * design. A refusal answers 409 `LIBRARY_TRANSITION_REFUSED` with `details.missing`.
 */
@Injectable()
export class LibraryAssetsService {
  constructor(
    @Inject(DB) private readonly db: DbHandle,
    private readonly audit: AuditService,
    private readonly events: ServerEventsService,
    private readonly files: FilesService,
    private readonly records: LibraryRecordsService,
  ) {}

  private async row(run: Pick<Tx, 'execute'>, id: string, lock = false): Promise<AssetRow> {
    const [row] = (await run.execute(sql`
      SELECT ${ASSET_COLUMNS} FROM library_assets a WHERE a.id = ${id}
      ${lock ? sql`FOR UPDATE` : sql``}`)) as unknown as AssetRow[];
    if (!row) throw new ApiError('LIBRARY_ASSET_NOT_FOUND');
    return row;
  }

  /** The asset row locked in the caller's transaction (bulk moves, removal hooks). */
  lockedRow(tx: Tx, id: string): Promise<AssetRow> {
    return this.row(tx, id, true);
  }

  /** The asset over a file, locked; null when the file is not a library file. */
  async lockedByFile(tx: Tx, fileId: string): Promise<AssetRow | null> {
    const [row] = (await tx.execute(sql`
      SELECT ${ASSET_COLUMNS} FROM library_assets a WHERE a.file_id = ${fileId}
         FOR UPDATE`)) as unknown as AssetRow[];
    return row ?? null;
  }

  private async event(
    tx: Tx,
    assetId: string,
    from: LibraryAssetStatus | null,
    to: LibraryAssetStatus,
    mover: LibraryMover,
    reason: string,
    details: Record<string, unknown> | null = null,
  ) {
    await tx.execute(sql`
      INSERT INTO library_asset_events (asset_id, from_status, to_status, actor_type, staff_id,
                                        reason, details)
      VALUES (${assetId}, ${from}::library_asset_status, ${to}::library_asset_status, ${mover.kind},
              ${mover.staff?.staffId ?? null}, ${reason},
              ${details === null ? null : JSON.stringify(details)}::jsonb)`);
  }

  // ------------------------------------------------------------------------------------------
  // Reads
  // ------------------------------------------------------------------------------------------

  async list(query: LibraryAssetsQuery): Promise<LibraryAssetList> {
    // Every filter but the status one, so the tab counts (ADM-30) agree with the other filters.
    const filters = sql`
      (${query.channel ?? null}::content_channel IS NULL OR s.channel = ${query.channel ?? null}::content_channel)
      AND (${query.source_id ?? null}::uuid IS NULL OR a.source_id = ${query.source_id ?? null})
      AND (${query.category ?? null}::citext IS NULL OR c.slug = ${query.category ?? null}::citext)
      AND (${query.expiring_days ?? null}::int IS NULL OR (a.status = 'published' AND (
            a.expires_at <= now() + make_interval(days => ${query.expiring_days ?? 0})
         OR l.expires_at <= now() + make_interval(days => ${query.expiring_days ?? 0}))))`;
    const where = sql`
      (${query.status ?? null}::library_asset_status IS NULL OR a.status = ${query.status ?? null}::library_asset_status)
      AND ${filters}`;
    const from = sql`library_assets a
      LEFT JOIN content_sources s ON s.id = a.source_id
      LEFT JOIN content_licences l ON l.id = a.licence_id
      LEFT JOIN studio_categories c ON c.id = a.category_id`;
    const grouped = (await this.db.db.execute(sql`
      SELECT a.status::text AS status, count(*)::int AS n FROM ${from} WHERE ${filters}
       GROUP BY a.status`)) as unknown as { status: LibraryAssetStatus; n: number }[];
    const counts = Object.fromEntries(
      LibraryAssetStatus.options.map((s) => [s, 0]),
    ) as LibraryAssetList['counts'];
    for (const g of grouped) counts[g.status] = Number(g.n);
    const total =
      query.status === undefined
        ? Object.values(counts).reduce((a, b) => a + b, 0)
        : counts[query.status];
    const rows = (await this.db.db.execute(sql`
      SELECT ${ASSET_COLUMNS} FROM ${from} WHERE ${where}
       ORDER BY a.updated_at DESC, a.id DESC
       LIMIT ${PAGE} OFFSET ${(query.page - 1) * PAGE}`)) as unknown as AssetRow[];
    return { data: rows.map(toAsset), total, page: query.page, counts };
  }

  async detail(id: string): Promise<LibraryAssetDetail> {
    const run = this.db.db;
    const asset = await this.row(run, id);
    const source = asset.source_id
      ? toSource(await this.records.sourceRow(run, asset.source_id))
      : null;
    const licence = asset.licence_id
      ? toLicence(await this.records.licenceRow(run, asset.licence_id))
      : null;
    let file: LibraryAssetFile | null = null;
    if (asset.file_id) {
      const [f] = (await run.execute(sql`
        SELECT id, source_kind, scan_status::text AS scan_status,
               moderation_status::text AS moderation_status, width, height, rights
          FROM files WHERE id = ${asset.file_id}`)) as unknown as {
        id: string;
        source_kind: LibraryAssetFile['source_kind'];
        scan_status: LibraryAssetFile['scan_status'];
        moderation_status: LibraryAssetFile['moderation_status'];
        width: number | null;
        height: number | null;
        rights: RightsRecord | null;
      }[];
      if (f) {
        const verdict = rightsCompleteness(f.source_kind, f.rights);
        file = {
          ...f,
          rights_complete: verdict.complete,
          rights_missing: verdict.missing,
        };
      }
    }
    const events = (await run.execute(sql`
      SELECT id, asset_id, from_status::text AS from_status, to_status::text AS to_status,
             actor_type, staff_id, reason, details, created_at
        FROM library_asset_events WHERE asset_id = ${id} ORDER BY id`)) as unknown as EventRow[];
    return { asset: toAsset(asset), source, licence, file, events: events.map(toEvent) };
  }

  // ------------------------------------------------------------------------------------------
  // Create and edit
  // ------------------------------------------------------------------------------------------

  async create(staff: StaffActor, body: CreateLibraryAsset, reason: string): Promise<LibraryAsset> {
    const mover: LibraryMover = { kind: 'staff', staff };
    try {
      return await this.db.db.transaction(async (tx) => {
        let id: string;
        if (body.status === 'research_reference') {
          if (body.source_id) await this.records.sourceRow(tx, body.source_id);
          // D-TC-57: the reference URL is stored as text. Nothing here or anywhere fetches it.
          const [created] = (await tx.execute(sql`
            INSERT INTO library_assets (status, source_id, reference_url, original_creator,
                                        research_notes, trend_label, room_type, created_by_staff)
            VALUES ('research_reference', ${body.source_id ?? null}, ${body.reference_url ?? null},
                    ${body.original_creator ?? null}, ${body.research_notes ?? null},
                    ${body.trend_label ?? null}, ${body.room_type ?? null}::room_type, ${staff.staffId})
            RETURNING id`)) as unknown as { id: string }[];
          id = created!.id;
        } else {
          await this.records.sourceRow(tx, body.source_id);
          const licence = await this.records.licenceRow(tx, body.licence_id);
          if (licence.source_id !== body.source_id) throw new ApiError('LIBRARY_LICENCE_NOT_FOUND');
          // D-AIC-01 (narrows D-TC-58): an AI concept only under a Tatva licence, so the file is Tatva-owned.
          if (
            body.content_kind === 'ai_concept' &&
            !TATVA_LICENCE_TYPES.has(licence.licence_type)
          ) {
            throw new ApiError('LIBRARY_CHANNEL_REFUSED', { reason: 'ai_concept' });
          }
          const facts = this.baseFacts();
          facts.source = true;
          facts.licence = this.licenceFacts(licence);
          const verdict = libraryTransition(null, 'licensed', facts, 'staff');
          if (!verdict.ok) {
            throw new ApiError('LIBRARY_TRANSITION_REFUSED', {
              from_status: null,
              to_status: 'licensed',
              missing: verdict.missing,
            });
          }
          const [created] = (await tx.execute(sql`
            INSERT INTO library_assets (status, source_id, licence_id, content_kind, provider_asset_id,
                                        original_creator, title, summary, room_type, created_by_staff)
            VALUES ('licensed', ${body.source_id}, ${body.licence_id}, ${body.content_kind},
                    ${body.provider_asset_id ?? null}, ${body.original_creator ?? null},
                    ${body.title ?? null}, ${body.summary ?? null}, ${body.room_type ?? null}::room_type,
                    ${staff.staffId})
            RETURNING id`)) as unknown as { id: string }[];
          id = created!.id;
        }
        await this.event(tx, id, null, body.status, mover, reason);
        await this.audit.write(tx, {
          actor: { actorType: 'staff', actorId: staff.staffId, reason },
          action: 'library.asset_create',
          entityType: 'library_asset',
          entityId: id,
          after: { status: body.status },
        });
        return toAsset(await this.row(tx, id));
      });
    } catch (err) {
      if (pgCode(err) === UNIQUE_VIOLATION) {
        throw new ApiError('INVALID_STATE', { reason: 'provider_asset_exists' });
      }
      throw err;
    }
  }

  async update(
    staff: StaffActor,
    id: string,
    body: UpdateLibraryAsset,
    reason: string,
  ): Promise<LibraryAsset> {
    if (body.content_kind === 'ai_concept') {
      throw new ApiError('LIBRARY_CHANNEL_REFUSED', { reason: 'ai_concept' });
    }
    return this.db.db.transaction(async (tx) => {
      const before = await this.row(tx, id, true);
      if (FINAL.has(before.status)) throw new ApiError('INVALID_STATE', { status: before.status });
      if (
        (body.source_id !== undefined || body.licence_id !== undefined) &&
        !TERMS_OPEN.has(before.status)
      ) {
        throw new ApiError('INVALID_STATE', { status: before.status, use: 'relink' });
      }
      const sourceId = body.source_id ?? before.source_id;
      if (body.source_id !== undefined) await this.records.sourceRow(tx, body.source_id);
      const licenceId =
        body.licence_id ?? (body.source_id !== undefined ? null : before.licence_id);
      if (licenceId !== null && (body.licence_id !== undefined || body.source_id !== undefined)) {
        const licence = await this.records.licenceRow(tx, licenceId);
        if (licence.source_id !== sourceId) throw new ApiError('LIBRARY_LICENCE_NOT_FOUND');
      }
      let categoryId = before.category_id;
      let categoryActive = true;
      if (body.category_slug !== undefined) {
        const [category] = (await tx.execute(sql`
          SELECT id, status::text AS status FROM studio_categories
           WHERE slug = ${body.category_slug}::citext FOR SHARE`)) as unknown as {
          id: string;
          status: string;
        }[];
        if (!category) throw new ApiError('STUDIO_CATEGORY_NOT_FOUND');
        categoryId = category.id;
        categoryActive = category.status === 'active';
      }
      const published = before.status === 'published';
      if (published && body.category_slug !== undefined && !categoryActive) {
        throw new ApiError('STUDIO_CATEGORY_NOT_ACTIVE');
      }
      if (published && body.expires_at !== undefined) {
        const earlier =
          body.expires_at !== null &&
          (before.expires_at === null || new Date(body.expires_at) <= new Date(before.expires_at));
        if (!earlier)
          throw new ApiError('INVALID_STATE', { field: 'expires_at', rule: 'earlier_only' });
      }
      const keep = <K extends keyof UpdateLibraryAsset>(k: K, current: unknown): unknown =>
        body[k] === undefined ? current : body[k];
      const json = (v: unknown) => (v === null || v === undefined ? null : JSON.stringify(v));
      await tx.execute(sql`
        UPDATE library_assets SET
          title = ${keep('title', before.title) as string | null},
          summary = ${keep('summary', before.summary) as string | null},
          room_type = ${keep('room_type', before.room_type) as string | null}::room_type,
          category_id = ${categoryId},
          content_kind = ${keep('content_kind', before.content_kind) as string},
          product = ${json(keep('product', before.product))}::jsonb,
          research_notes = ${keep('research_notes', before.research_notes) as string | null},
          trend_label = ${keep('trend_label', before.trend_label) as string | null},
          original_creator = ${keep('original_creator', before.original_creator) as string | null},
          expires_at = ${keep('expires_at', before.expires_at) as string | null}::timestamptz,
          source_id = ${sourceId},
          licence_id = ${licenceId},
          home_type_band = ${keep('home_type_band', before.home_type_band) as string | null}::inspiration_home_type,
          budget_band = ${keep('budget_band', before.budget_band) as string | null}::inspiration_budget_band,
          room_size_band = ${keep('room_size_band', before.room_size_band) as string | null}::inspiration_room_size
        WHERE id = ${id}`);
      const after = await this.row(tx, id);
      if (published && after.studio_design_id) {
        // The live design follows its asset's words and category.
        await tx.execute(sql`
          UPDATE studio_designs SET title = ${after.title}, summary = ${after.summary},
                 category_id = ${after.category_id}
           WHERE id = ${after.studio_design_id}`);
        await tx.execute(sql`
          UPDATE studio_designs SET search_text = studio_search_text(id)
           WHERE id = ${after.studio_design_id}`);
      }
      await this.audit.write(tx, {
        actor: { actorType: 'staff', actorId: staff.staffId, reason },
        action: 'library.asset_update',
        entityType: 'library_asset',
        entityId: id,
        before: { status: before.status },
        after: { fields: Object.keys(body).sort() },
      });
      return toAsset(after);
    });
  }

  // ------------------------------------------------------------------------------------------
  // Upload (D-TC-52): a holder-owned `library_asset` file, rights from the licence
  // ------------------------------------------------------------------------------------------

  async upload(
    staff: StaffActor,
    id: string,
    body: LibraryUploadRequest,
    reason: string,
  ): Promise<CreateFileResult> {
    const asset = await this.row(this.db.db, id);
    if (asset.status !== 'licensed' || !asset.licence_id) {
      throw new ApiError('INVALID_STATE', { status: asset.status });
    }
    const licence = await this.records.licenceRow(this.db.db, asset.licence_id);
    const sourceKind = TATVA_LICENCE_TYPES.has(licence.licence_type) ? 'tatva_owned' : 'licensed';
    const created = await this.files.createLibraryFile(
      body,
      sourceKind,
      rightsSnapshot(licence, asset),
    );
    return this.db.db.transaction(async (tx) => {
      const locked = await this.row(tx, id, true);
      if (locked.status !== 'licensed' || locked.licence_id !== licence.id) {
        await tx.execute(sql`UPDATE files SET deleted_at = now() WHERE id = ${created.file_id}`);
        throw new ApiError('INVALID_STATE', { status: locked.status });
      }
      // A second upload before completion replaces the first; the unused file goes to J-15.
      if (locked.file_id) {
        await tx.execute(sql`
          UPDATE files SET deleted_at = coalesce(deleted_at, now())
           WHERE id = ${locked.file_id} AND upload_completed_at IS NULL`);
      }
      await tx.execute(
        sql`UPDATE library_assets SET file_id = ${created.file_id} WHERE id = ${id}`,
      );
      await this.audit.write(tx, {
        actor: { actorType: 'staff', actorId: staff.staffId, reason },
        action: 'library.upload',
        entityType: 'library_asset',
        entityId: id,
        after: { file_id: created.file_id, source_kind: sourceKind },
      });
      return created;
    });
  }

  /** Upload complete: J-12 is queued and the asset moves `licensed` to `uploaded` (a system edge). */
  async completeUpload(staff: StaffActor, id: string, reason: string): Promise<LibraryAsset> {
    const asset = await this.row(this.db.db, id);
    if (!asset.file_id || (asset.status !== 'licensed' && asset.status !== 'uploaded')) {
      throw new ApiError('INVALID_STATE', { status: asset.status });
    }
    await this.files.completeLibraryFile(asset.file_id);
    return this.db.db.transaction(async (tx) => {
      const locked = await this.row(tx, id, true);
      if (locked.status === 'uploaded') return toAsset(locked);
      return toAsset(await this.move(tx, locked, 'uploaded', { kind: 'system', staff }, reason));
    });
  }

  // ------------------------------------------------------------------------------------------
  // Transitions
  // ------------------------------------------------------------------------------------------

  /** The staff route: one move, with the approve checklist when there is one. */
  async transition(
    staff: StaffActor,
    id: string,
    to: LibraryAssetStatus,
    checklist: LibraryChecklist | undefined,
    reason: string,
  ): Promise<LibraryAsset> {
    return this.db.db.transaction(async (tx) => {
      const asset = await this.row(tx, id, true);
      return toAsset(
        await this.move(tx, asset, to, { kind: 'staff', staff }, reason, { checklist }),
      );
    });
  }

  /** A system move (J-12 completion, the expiry sweep, removal hooks, the pilot) in its own transaction. */
  async systemTransition(
    id: string,
    to: LibraryAssetStatus,
    reason: string,
    options: MoveOptions = {},
  ): Promise<LibraryAsset> {
    return this.db.db.transaction(async (tx) => {
      const asset = await this.row(tx, id, true);
      return toAsset(await this.move(tx, asset, to, { kind: 'system' }, reason, options));
    });
  }

  /** D-TC-41: new terms are a new licence; the asset goes back to review and its design is hidden. */
  async relink(
    staff: StaffActor,
    id: string,
    licenceId: string,
    reason: string,
  ): Promise<LibraryAsset> {
    return this.db.db.transaction(async (tx) => {
      const asset = await this.row(tx, id, true);
      const licence = await this.records.licenceRow(tx, licenceId);
      if (licence.expires_at !== null && new Date(licence.expires_at) <= new Date()) {
        throw new ApiError('LICENCE_EXPIRED');
      }
      const refuse = (missing: string[]) =>
        new ApiError('LIBRARY_TRANSITION_REFUSED', {
          from_status: asset.status,
          to_status: 'under_review',
          missing,
        });
      if (licence.source_id !== asset.source_id) throw refuse(['licence_source_mismatch']);
      // Probe the edge first so a refused re-link changes nothing.
      const probe = libraryTransition(
        asset.status,
        'under_review',
        { ...this.baseFacts(), relinked_or_review_due: true },
        'staff',
      );
      if (!probe.ok) throw refuse(probe.missing);
      if (asset.file_id) {
        const [file] = (await tx.execute(sql`
          SELECT source_kind, rights FROM files WHERE id = ${asset.file_id} FOR UPDATE`)) as unknown as {
          source_kind: string;
          rights: RightsFields | null;
        }[];
        const kind = TATVA_LICENCE_TYPES.has(licence.licence_type) ? 'tatva_owned' : 'licensed';
        if (file && file.source_kind !== kind) throw refuse(['licence_kind_mismatch']);
        const release = file?.rights?.model_release ?? { present: false };
        await tx.execute(sql`
          UPDATE files SET rights = ${JSON.stringify(rightsSnapshot(licence, asset, release))}::jsonb
           WHERE id = ${asset.file_id}`);
      }
      await tx.execute(sql`UPDATE library_assets SET licence_id = ${licenceId} WHERE id = ${id}`);
      const relinked = await this.row(tx, id);
      return toAsset(
        await this.move(tx, relinked, 'under_review', { kind: 'staff', staff }, reason, {
          relinked: true,
          action: 'library.asset_relink',
        }),
      );
    });
  }

  private baseFacts(): LibraryFacts {
    return {
      source: false,
      licence: null,
      file: null,
      title: false,
      category: null,
      content_kind_refused: false,
      licensed_content: false,
    };
  }

  private licenceFacts(l: LicenceRow) {
    const now = new Date();
    return {
      hotlink_only: l.hotlink_only,
      allowed_display: l.allowed_display,
      allowed_commercial: l.allowed_commercial,
      started: new Date(l.starts_at) <= now,
      expired: l.expires_at !== null && new Date(l.expires_at) <= now,
      evidence: l.evidence_file_id !== null,
      attribution_text: l.attribution_text !== null,
    };
  }

  /** Every fact the graph needs, read in the caller's transaction. */
  private async facts(
    tx: Tx,
    asset: AssetRow,
    mover: LibraryMover,
    options: MoveOptions,
  ): Promise<{ facts: LibraryFacts; row: FactsRow }> {
    const [row] = (await tx.execute(sql`
      SELECT l.id AS licence_id, l.hotlink_only, l.allowed_display, l.allowed_commercial,
             l.starts_at <= now() AS l_started,
             (l.expires_at IS NOT NULL AND l.expires_at <= now()) AS l_expired,
             (l.evidence_file_id IS NOT NULL OR s.agreement_ref IS NOT NULL) AS l_evidence,
             l.attribution_text, l.review_due_at <= now() AS l_review_due,
             l.creator_name, l.rights_holder, l.original_source_url, l.evidence_file_id,
             s.agreement_ref, s.channel::text AS channel,
             f.id AS file_id, f.scan_status::text AS scan_status,
             f.moderation_status::text AS moderation_status, f.deleted_at IS NOT NULL AS f_deleted,
             f.width, f.height, f.rights, f.source_kind AS file_source_kind,
             c.status::text AS category_status,
             (SELECT (value ->> 'enabled')::boolean FROM settings
               WHERE key = 'features.licensed_content') AS licensed_content,
             (SELECT value FROM settings WHERE key = 'library.min_long_edge') AS min_edge,
             (SELECT (value ->> 'enabled')::boolean FROM settings
               WHERE key = 'library.two_person') AS two_person
        FROM library_assets a
        LEFT JOIN content_licences l ON l.id = a.licence_id
        LEFT JOIN content_sources s ON s.id = a.source_id
        LEFT JOIN files f ON f.id = a.file_id
        LEFT JOIN studio_categories c ON c.id = a.category_id
       WHERE a.id = ${asset.id}`)) as unknown as FactsRow[];
    const r = row!;
    const minEdge = r.min_edge ?? { feed: 1200, editorial: 1600 };
    const need = asset.content_kind === 'editorial' ? minEdge.editorial : minEdge.feed;
    const long = r.width !== null && r.height !== null ? Math.max(r.width, r.height) : null;
    const staff = mover.staff ?? null;
    const facts: LibraryFacts = {
      source: asset.source_id !== null,
      licence:
        r.licence_id === null
          ? null
          : {
              hotlink_only: Boolean(r.hotlink_only),
              allowed_display: Boolean(r.allowed_display),
              allowed_commercial: Boolean(r.allowed_commercial),
              started: Boolean(r.l_started),
              expired: Boolean(r.l_expired),
              evidence: Boolean(r.l_evidence),
              attribution_text: r.attribution_text !== null,
            },
      file:
        r.file_id === null
          ? null
          : {
              clean: r.scan_status === 'clean',
              approved: r.moderation_status === 'approved',
              removed: Boolean(r.f_deleted) || r.moderation_status === 'removed',
              too_small: long === null || long < need,
              rights_snapshot:
                r.rights !== null &&
                (r.rights as Record<string, unknown>).licence_record_id === asset.licence_id,
              rights_missing: rightsCompleteness(r.file_source_kind ?? 'licensed', r.rights)
                .missing,
              external: r.file_source_kind === 'licensed',
            },
      title: asset.title !== null,
      category: r.category_status === null ? null : { active: r.category_status === 'active' },
      content_kind_refused:
        asset.content_kind === 'ai_concept' && r.file_source_kind !== 'tatva_owned',
      tatva_ai_concept: asset.content_kind === 'ai_concept' && r.file_source_kind === 'tatva_owned',
      checklist: options.checklist ?? null,
      duplicate: Boolean(asset.quality && asset.quality.duplicate_of),
      licensed_content: Boolean(r.licensed_content),
      two_person_blocked:
        Boolean(r.two_person) &&
        staff !== null &&
        staff.role !== 'super_admin' &&
        asset.approved_by_staff === staff.staffId,
      removal_rejected: options.removalRejected ?? false,
      relinked_or_review_due: options.relinked === true || Boolean(r.l_review_due),
    };
    return { facts, row: r };
  }

  /**
   * One move inside the caller's transaction (the asset must already be locked). Writes the asset,
   * the design, the event, one audit row and the server event; throws on a refusal.
   */
  async move(
    tx: Tx,
    asset: AssetRow,
    to: LibraryAssetStatus,
    mover: LibraryMover,
    reason: string,
    options: MoveOptions = {},
  ): Promise<AssetRow> {
    const from = asset.status;
    const actor: LibraryActorKind = mover.kind;
    const { facts, row } = await this.facts(tx, asset, mover, options);
    const verdict = libraryTransition(from, to, facts, actor);
    if (!verdict.ok) {
      throw new ApiError('LIBRARY_TRANSITION_REFUSED', {
        from_status: from,
        to_status: to,
        missing: verdict.missing,
      });
    }
    const staffId = mover.staff?.staffId ?? null;
    const set: SQL[] = [sql`status = ${to}::library_asset_status`];

    if (to === 'approved') {
      const checklist = options.checklist!;
      set.push(sql`checklist = ${JSON.stringify(checklist)}::jsonb`);
      set.push(sql`approved_by_staff = ${staffId}`);
      // Staff approval approves the file; the release answer goes into the rights record.
      await tx.execute(sql`
        UPDATE files SET moderation_status = 'approved',
               rights = jsonb_set(rights, '{model_release}',
                                  ${JSON.stringify({ present: checklist.model_release })}::jsonb)
         WHERE id = ${asset.file_id}`);
    }
    if (to === 'published') {
      const attribution = {
        creator: asset.original_creator ?? row.creator_name ?? row.rights_holder,
        licence_id: asset.licence_id,
        source_ref: asset.provider_asset_id ?? row.original_source_url,
        consent_ref: row.evidence_file_id ?? row.agreement_ref,
        label: labelFor(row.channel, asset.content_kind, row.file_source_kind),
      };
      let designId = asset.studio_design_id;
      if (designId === null) {
        const [created] = (await tx.execute(sql`
          INSERT INTO studio_designs (source_kind, file_id, category_id, title, summary, attribution,
                                      is_seed, status, published_at, created_by_staff)
          VALUES ('licensed', ${asset.file_id}, ${asset.category_id}, ${asset.title}, ${asset.summary},
                  ${JSON.stringify(attribution)}::jsonb, false, 'published', now(), ${staffId})
          RETURNING id`)) as unknown as { id: string }[];
        designId = created!.id;
      } else {
        await tx.execute(sql`
          UPDATE studio_designs SET status = 'published', published_at = now(),
                 title = ${asset.title}, summary = ${asset.summary}, category_id = ${asset.category_id},
                 file_id = ${asset.file_id}, attribution = ${JSON.stringify(attribution)}::jsonb
           WHERE id = ${designId}`);
      }
      await tx.execute(
        sql`UPDATE studio_designs SET search_text = studio_search_text(id) WHERE id = ${designId}`,
      );
      set.push(sql`studio_design_id = ${designId}`, sql`published_at = now()`);
    }
    if (from === 'published' && asset.studio_design_id) {
      // Any move away from published hides the design in the same transaction (D-TC-50, D-TC-53).
      await tx.execute(
        sql`UPDATE studio_designs SET status = 'hidden' WHERE id = ${asset.studio_design_id}`,
      );
    }
    if (to === 'removed') set.push(sql`removed_at = now()`);

    await tx.execute(
      sql`UPDATE library_assets SET ${sql.join(set, sql`, `)} WHERE id = ${asset.id}`,
    );
    await this.event(
      tx,
      asset.id,
      from,
      to,
      mover,
      reason,
      to === 'approved' ? { checklist: options.checklist } : null,
    );
    if (staffId !== null) {
      await this.audit.write(tx, {
        actor: { actorType: 'staff', actorId: staffId, reason },
        action: options.action ?? 'library.transition',
        entityType: 'library_asset',
        entityId: asset.id,
        before: { status: from },
        after: { status: to },
      });
    } else {
      await this.audit.write(tx, {
        actor: { actorType: 'system', reason },
        action: options.action ?? 'library.transition',
        entityType: 'library_asset',
        entityId: asset.id,
        before: { status: from },
        after: { status: to },
      });
    }
    await this.events.write(
      tx,
      staffId !== null ? { staffId } : { system: true },
      'library_asset_transitioned',
      { asset_id: asset.id, from_status: from, to_status: to },
    );
    return this.row(tx, asset.id);
  }
}
