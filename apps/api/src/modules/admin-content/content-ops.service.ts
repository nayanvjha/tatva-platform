import { Inject, Injectable } from '@nestjs/common';
import type {
  AdminIdeaList,
  AdminIdeaRow,
  AdminIdeasQuery,
  AdminRemovalQuery,
  CreateRemovalRequest,
  FileRightsResult,
  FileTagRemoveResult,
  IdeasExclusionResult,
  RemovalRequest,
  RemovalRequestList,
  ResolveRemovalRequest,
  RightsRecord,
} from '@tatva/contracts';
import {
  ntf71DedupeKey,
  ntf71IdeasExcluded,
  ntf71IdeasIncluded,
  ntf72DedupeKey,
  ntf72TagRemoved,
  ntf73ContentRemoved,
  ntf73DedupeKey,
  removalDueAt,
  removalOverdue,
  rightsCompleteness,
  type RightsSourceKind,
} from '@tatva/core';
import { type DbHandle, withholdPortfolioImage } from '@tatva/db';
import { REMOVAL_PURGE_JOB, removalPurgeJobId, type RemovalPurgeData } from '@tatva/storage';
import type { Queue } from 'bullmq';
import { sql } from 'drizzle-orm';
import type { StaffActor } from '../../common/access/current-user.decorator';
import { AuditService } from '../../common/audit/audit.service';
import { runnerOf, type Tx } from '../../common/database/transaction';
import { ApiError } from '../../common/errors/api-error';
import { DB, MEDIA_JOBS } from '../../infra/infra.module';
import { LibraryOpsService } from '../library/library-ops.service';
import { NotificationService } from '../notifications/notification.service';
import { ProfessionalsService } from '../professionals/professionals.service';
import { SETTING } from '../settings/keys';
import { SettingsService } from '../settings/settings.service';

const iso = (d: string | Date | null) => (d === null ? null : new Date(d).toISOString());
const UNIQUE_VIOLATION = '23505';
const pgCode = (err: unknown) => {
  const e = err as { code?: string; cause?: { code?: string } };
  return e?.code ?? e?.cause?.code;
};
const PAGE = 50;

interface RemovalRow {
  id: string;
  target_kind: RemovalRequest['target_kind'];
  target_id: string;
  kind: RemovalRequest['kind'];
  reference: string | null;
  received_at: string;
  due_at: string;
  acknowledge_due_at: string | null;
  acknowledged_at: string | null;
  resolved_at: string | null;
  resolution: RemovalRequest['resolution'];
  resolution_note: string | null;
  status: RemovalRequest['status'];
  staff_id: string | null;
  created_at: string;
}

function toRemoval(r: RemovalRow, now: Date): RemovalRequest {
  return {
    id: r.id,
    target_kind: r.target_kind,
    target_id: r.target_id,
    kind: r.kind,
    reference: r.reference,
    received_at: iso(r.received_at)!,
    due_at: iso(r.due_at)!,
    acknowledge_due_at: iso(r.acknowledge_due_at),
    acknowledged_at: iso(r.acknowledged_at),
    resolved_at: iso(r.resolved_at),
    resolution: r.resolution,
    resolution_note: r.resolution_note,
    status: r.status,
    overdue: removalOverdue(new Date(r.due_at), r.status, now),
    staff_id: r.staff_id,
    created_at: iso(r.created_at)!,
  };
}

/**
 * MB-6 content operations other than styles (prompt 07 sections 5.2, 5.4, 5.5, 5.7): Ideas
 * exclusion and the staff Ideas list, the rights record, removal requests with their effects, and
 * staff tag removal. Every write carries the staff reason into `audit_log`; member notices never
 * carry it.
 */
@Injectable()
export class ContentOpsService {
  constructor(
    @Inject(DB) private readonly db: DbHandle,
    @Inject(MEDIA_JOBS) private readonly media: Queue<RemovalPurgeData>,
    private readonly audit: AuditService,
    private readonly notifications: NotificationService,
    private readonly professionals: ProfessionalsService,
    private readonly settings: SettingsService,
    private readonly library: LibraryOpsService,
  ) {}

  // ------------------------------------------------------------------------------------------
  // Ideas exclusion (section 5.2): only `portfolio_images.ideas_excluded_at` changes; the `ideas`
  // view already reads it, so every Ideas endpoint drops the photo at once.
  // ------------------------------------------------------------------------------------------

  async setExclusion(
    staff: StaffActor,
    imageId: string,
    excluded: boolean,
    reason: string,
  ): Promise<IdeasExclusionResult> {
    return this.db.db.transaction(async (tx) => {
      const [img] = (await tx.execute(sql`
        SELECT pi.id, pi.project_id, pi.ideas_excluded_at, pr.user_id AS owner
          FROM portfolio_images pi
          JOIN portfolio_projects pp ON pp.id = pi.project_id
          JOIN professionals pr ON pr.id = pp.professional_id
         WHERE pi.id = ${imageId} AND pp.deleted_at IS NULL
         FOR UPDATE OF pi`)) as unknown as {
        id: string;
        project_id: string;
        ideas_excluded_at: string | null;
        owner: string;
      }[];
      if (!img) throw new ApiError('NOT_FOUND');
      const was = img.ideas_excluded_at !== null;
      if (was === excluded) {
        // Idempotent repeat: the state is already what was asked; nothing is written again.
        return { portfolio_image_id: imageId, excluded, excluded_at: iso(img.ideas_excluded_at) };
      }
      const [row] = (await tx.execute(sql`
        UPDATE portfolio_images
           SET ideas_excluded_at = ${excluded ? sql`now()` : sql`NULL`},
               ideas_excluded_by = ${excluded ? staff.staffId : null}
         WHERE id = ${imageId}
         RETURNING ideas_excluded_at`)) as unknown as { ideas_excluded_at: string | null }[];
      const at = iso(row!.ideas_excluded_at);
      await this.audit.write(tx, {
        actor: { actorType: 'staff', actorId: staff.staffId, reason },
        action: excluded ? 'ideas.exclude' : 'ideas.include',
        entityType: 'portfolio_image',
        entityId: imageId,
        before: { excluded: was },
        after: { excluded },
      });
      await this.notifications.emit(tx, {
        userId: img.owner,
        copy: excluded ? ntf71IdeasExcluded(img.project_id) : ntf71IdeasIncluded(img.project_id),
        entity: { type: 'portfolio_project', id: img.project_id },
        dedupeKey: ntf71DedupeKey(imageId, excluded, at ?? new Date().toISOString()),
      });
      return { portfolio_image_id: imageId, excluded, excluded_at: at };
    });
  }

  async listIdeas(query: AdminIdeasQuery): Promise<AdminIdeaList> {
    const offset = (query.page - 1) * PAGE;
    // Eligible: the `ideas` view (the single eligibility rule). Excluded: photos staff took out,
    // on live projects, whatever else holds them.
    const base =
      query.state === 'eligible'
        ? sql`SELECT i.idea_id AS image_id, i.file_id, i.project_id, i.professional_id,
                     i.room_type::text AS room_type, NULL::timestamptz AS excluded_at, i.published_at AS at
                FROM ideas i`
        : sql`SELECT pi.id AS image_id, pi.file_id, pi.project_id, pp.professional_id,
                     coalesce(pi.room_type, pp.room_type)::text AS room_type, pi.ideas_excluded_at AS excluded_at,
                     pi.ideas_excluded_at AS at
                FROM portfolio_images pi JOIN portfolio_projects pp ON pp.id = pi.project_id
               WHERE pi.ideas_excluded_at IS NOT NULL AND pp.deleted_at IS NULL`;
    const rows = (await this.db.db.execute(sql`
      WITH b AS (${base})
      SELECT b.image_id, b.file_id, b.project_id, b.professional_id, b.room_type, b.excluded_at,
             pp.title AS project_title, coalesce(pr.business_name, pr.display_name) AS professional_name,
             coalesce((SELECT array_agg(s.name ORDER BY s.sort_order, s.name)
                         FROM portfolio_project_styles ps JOIN styles s ON s.id = ps.style_id
                        WHERE ps.project_id = b.project_id), '{}') AS styles,
             coalesce((SELECT json_agg(json_build_object('tag_id', t.id, 'name', t.name,
                                                         'kind', t.kind::text, 'source', ft.source::text)
                                       ORDER BY t.kind, t.name)
                         FROM file_tags ft JOIN tags t ON t.id = ft.tag_id
                        WHERE ft.file_id = b.file_id AND ft.source IN ('professional', 'confirmed')),
                      '[]'::json) AS tags,
             count(*) OVER ()::int AS total
        FROM b
        JOIN portfolio_projects pp ON pp.id = b.project_id
        JOIN professionals pr ON pr.id = b.professional_id
       ORDER BY b.at DESC NULLS LAST, b.image_id
       LIMIT ${PAGE} OFFSET ${offset}`)) as unknown as (Omit<
      AdminIdeaRow,
      'portfolio_image_id' | 'excluded_at'
    > & { image_id: string; excluded_at: string | null; total: number })[];
    return {
      data: rows.map((r) => ({
        portfolio_image_id: r.image_id,
        file_id: r.file_id,
        project_id: r.project_id,
        project_title: r.project_title,
        professional_id: r.professional_id,
        professional_name: r.professional_name,
        room_type: r.room_type,
        styles: r.styles,
        tags: r.tags,
        excluded_at: iso(r.excluded_at),
      })),
      total: rows[0]?.total ?? 0,
      page: query.page,
    };
  }

  // ------------------------------------------------------------------------------------------
  // Rights record (section 5.4)
  // ------------------------------------------------------------------------------------------

  /**
   * Replaces the rights record of a licensed or Tatva-owned file. An incomplete record holds the
   * file (`flagged`) so it can never become public; a complete one changes no status (staff then
   * approve it in Image review). A user upload or an AI output has no rights record (409).
   */
  async updateRights(
    staff: StaffActor,
    fileId: string,
    rights: RightsRecord,
    reason: string,
  ): Promise<FileRightsResult> {
    return this.db.db.transaction(async (tx) => {
      const [file] = (await tx.execute(sql`
        SELECT id, source_kind, moderation_status::text AS moderation_status
          FROM files WHERE id = ${fileId} AND deleted_at IS NULL FOR UPDATE`)) as unknown as {
        id: string;
        source_kind: RightsSourceKind;
        moderation_status: FileRightsResult['moderation_status'];
      }[];
      if (!file) throw new ApiError('NOT_FOUND');
      if (file.source_kind !== 'licensed' && file.source_kind !== 'tatva_owned') {
        throw new ApiError('INVALID_STATE', { source_kind: file.source_kind });
      }
      const { complete, missing } = rightsCompleteness(file.source_kind, rights);
      const hold = !complete && file.moderation_status !== 'removed';
      const [row] = (await tx.execute(sql`
        UPDATE files
           SET rights = ${JSON.stringify(rights)}::jsonb,
               moderation_status = ${hold ? sql`'flagged'::moderation_status` : sql`moderation_status`}
         WHERE id = ${fileId}
         RETURNING moderation_status::text AS moderation_status`)) as unknown as {
        moderation_status: FileRightsResult['moderation_status'];
      }[];
      await this.audit.write(tx, {
        actor: { actorType: 'staff', actorId: staff.staffId, reason },
        action: 'file.rights_update',
        entityType: 'file',
        entityId: fileId,
        before: { moderation_status: file.moderation_status },
        after: { complete, missing, moderation_status: row!.moderation_status },
      });
      return {
        file_id: fileId,
        source_kind: file.source_kind,
        rights,
        complete,
        missing,
        moderation_status: row!.moderation_status,
      };
    });
  }

  // ------------------------------------------------------------------------------------------
  // Removal requests (section 5.5)
  // ------------------------------------------------------------------------------------------

  private async clocks() {
    const [ack, resolve] = await Promise.all([
      this.settings.get(SETTING.rightsAckHours.key, SETTING.rightsAckHours.schema),
      this.settings.get(SETTING.rightsResolveHours.key, SETTING.rightsResolveHours.schema),
    ]);
    return { rightsAckHours: ack, rightsResolveHours: resolve };
  }

  private async targetExists(tx: Tx, kind: RemovalRequest['target_kind'], id: string) {
    const query =
      kind === 'file'
        ? sql`SELECT 1 FROM files WHERE id = ${id} AND deleted_at IS NULL`
        : kind === 'portfolio_project'
          ? sql`SELECT 1 FROM portfolio_projects WHERE id = ${id} AND deleted_at IS NULL`
          : sql`SELECT 1 FROM boards WHERE id = ${id} AND deleted_at IS NULL`;
    return ((await tx.execute(query)) as unknown as unknown[]).length > 0;
  }

  async createRemoval(
    staff: StaffActor,
    body: CreateRemovalRequest,
    reason: string,
    now = new Date(),
  ): Promise<RemovalRequest> {
    const receivedAt = body.received_at ? new Date(body.received_at) : now;
    if (receivedAt.getTime() > now.getTime() + 60_000) throw new ApiError('VALIDATION_FAILED');
    const { dueAt, acknowledgeDueAt } = removalDueAt(body.kind, receivedAt, await this.clocks());
    try {
      return await this.db.db.transaction(async (tx) => {
        if (!(await this.targetExists(tx, body.target_kind, body.target_id))) {
          throw new ApiError('NOT_FOUND');
        }
        const [row] = (await tx.execute(sql`
          INSERT INTO removal_requests (target_kind, target_id, kind, reference, received_at, due_at,
                                        acknowledge_due_at, staff_id)
          VALUES (${body.target_kind}::removal_target_kind, ${body.target_id},
                  ${body.kind}::removal_kind, ${body.reference ?? null}, ${receivedAt.toISOString()},
                  ${dueAt.toISOString()}, ${acknowledgeDueAt?.toISOString() ?? null}, ${staff.staffId})
          RETURNING *`)) as unknown as RemovalRow[];
        // D-TC-53: a published library file leaves every member surface at once (its design is
        // hidden in this transaction); the asset waits in takedown_requested for the decision.
        const library =
          body.target_kind === 'file'
            ? await this.library.onRemovalOpened(tx, body.target_id, staff, reason)
            : null;
        await this.audit.write(tx, {
          actor: { actorType: 'staff', actorId: staff.staffId, reason },
          action: 'removal.create',
          entityType: 'removal_request',
          entityId: row!.id,
          after: {
            target_kind: body.target_kind,
            target_id: body.target_id,
            kind: body.kind,
            reference: body.reference ?? null,
            due_at: dueAt.toISOString(),
            ...(library ?? {}),
          },
        });
        return toRemoval(row!, now);
      });
    } catch (err) {
      if (pgCode(err) === UNIQUE_VIOLATION) throw new ApiError('REMOVAL_REQUEST_EXISTS');
      throw err;
    }
  }

  async listRemovals(query: AdminRemovalQuery, now = new Date()): Promise<RemovalRequestList> {
    const where =
      query.status === 'resolved'
        ? sql`status = 'resolved'`
        : query.status === 'overdue'
          ? sql`status <> 'resolved' AND due_at < ${now.toISOString()}`
          : query.status === 'open'
            ? sql`status <> 'resolved'`
            : sql`TRUE`;
    const rows = (await this.db.db.execute(sql`
      SELECT * FROM removal_requests WHERE ${where}
       ORDER BY (status = 'resolved'), due_at, id LIMIT 200`)) as unknown as RemovalRow[];
    const [count] = (await this.db.db.execute(sql`
      SELECT count(*)::int AS n FROM removal_requests
       WHERE status <> 'resolved' AND due_at < ${now.toISOString()}`)) as unknown as {
      n: number;
    }[];
    return { data: rows.map((r) => toRemoval(r, now)), overdue_count: count?.n ?? 0 };
  }

  private async lockRemoval(tx: Tx, id: string): Promise<RemovalRow> {
    const [row] = (await tx.execute(
      sql`SELECT * FROM removal_requests WHERE id = ${id} FOR UPDATE`,
    )) as unknown as RemovalRow[];
    if (!row) throw new ApiError('NOT_FOUND');
    return row;
  }

  async acknowledgeRemoval(
    staff: StaffActor,
    id: string,
    reason: string,
    now = new Date(),
  ): Promise<RemovalRequest> {
    return this.db.db.transaction(async (tx) => {
      const current = await this.lockRemoval(tx, id);
      if (current.status === 'resolved') throw new ApiError('INVALID_STATE');
      if (current.status === 'acknowledged') return toRemoval(current, now);
      const [row] = (await tx.execute(sql`
        UPDATE removal_requests SET status = 'acknowledged', acknowledged_at = now()
         WHERE id = ${id} RETURNING *`)) as unknown as RemovalRow[];
      await this.audit.write(tx, {
        actor: { actorType: 'staff', actorId: staff.staffId, reason },
        action: 'removal.acknowledge',
        entityType: 'removal_request',
        entityId: id,
        before: { status: current.status },
        after: { status: 'acknowledged' },
      });
      return toRemoval(row!, now);
    });
  }

  /**
   * Resolves a request. `removed` performs the staff kill for the target (section 5.5): a file is
   * marked removed (its portfolio photos withheld, the project held when nothing ready is left), a
   * project is hidden and every one of its photos killed, a board loses every live share. The
   * fingerprints of killed files are kept to hold re-uploads, and their public derivatives are
   * purged by the worker after commit. The owner is told (NTF-73) except on their own withdrawal.
   */
  async resolveRemoval(
    staff: StaffActor,
    id: string,
    body: ResolveRemovalRequest,
    reason: string,
    now = new Date(),
  ): Promise<RemovalRequest> {
    const purges: RemovalPurgeData[] = [];
    const result = await this.db.db.transaction(async (tx) => {
      const current = await this.lockRemoval(tx, id);
      if (current.status === 'resolved') throw new ApiError('INVALID_STATE');
      let effects: Record<string, unknown> = {};
      // D-TC-53: the library asset over a file moves first (asset lock before file lock): to
      // removed, or back to published when the request is rejected or withdrawn.
      const library =
        current.target_kind === 'file'
          ? await this.library.onRemovalResolved(
              tx,
              current.target_id,
              body.resolution,
              staff,
              reason,
            )
          : null;
      if (body.resolution === 'removed') {
        effects = await this.applyRemoval(tx, current, purges);
      }
      if (library) effects = { ...effects, ...library };
      const [row] = (await tx.execute(sql`
        UPDATE removal_requests
           SET status = 'resolved', resolved_at = now(), resolution = ${body.resolution}::removal_resolution,
               resolution_note = ${body.note ?? null},
               acknowledged_at = coalesce(acknowledged_at, now())
         WHERE id = ${id} RETURNING *`)) as unknown as RemovalRow[];
      await this.audit.write(tx, {
        actor: { actorType: 'staff', actorId: staff.staffId, reason },
        action: 'removal.resolve',
        entityType: 'removal_request',
        entityId: id,
        before: { status: current.status },
        after: {
          status: 'resolved',
          resolution: body.resolution,
          reference: current.reference,
          target_kind: current.target_kind,
          target_id: current.target_id,
          ...effects,
        },
      });
      return toRemoval(row!, now);
    });
    for (const p of purges) {
      await this.media.add(REMOVAL_PURGE_JOB, p, {
        jobId: removalPurgeJobId(p.removalRequestId, p.fileId),
      });
    }
    return result;
  }

  private async applyRemoval(
    tx: Tx,
    req: RemovalRow,
    purges: RemovalPurgeData[],
  ): Promise<Record<string, unknown>> {
    const notify = req.kind !== 'owner_withdrawal';
    if (req.target_kind === 'board') {
      const revoked = (await tx.execute(sql`
        UPDATE board_shares SET revoked_at = now()
         WHERE board_id = ${req.target_id} AND revoked_at IS NULL
         RETURNING id`)) as unknown as { id: string }[];
      return { shares_revoked: revoked.length };
    }
    let fileIds: string[];
    let projectForNotice: string | null = null;
    let ownerForNotice: string | null = null;
    if (req.target_kind === 'portfolio_project') {
      const [project] = (await tx.execute(sql`
        SELECT pp.id, pr.user_id AS owner FROM portfolio_projects pp
          JOIN professionals pr ON pr.id = pp.professional_id
         WHERE pp.id = ${req.target_id} FOR UPDATE OF pp`)) as unknown as {
        id: string;
        owner: string;
      }[];
      if (!project) throw new ApiError('NOT_FOUND');
      fileIds = (
        (await tx.execute(sql`
          SELECT file_id FROM portfolio_images WHERE project_id = ${req.target_id}
           ORDER BY sort_order, id`)) as unknown as { file_id: string }[]
      ).map((r) => r.file_id);
      projectForNotice = project.id;
      ownerForNotice = project.owner;
    } else {
      fileIds = [req.target_id];
    }
    let killed = 0;
    for (const fileId of fileIds) {
      const outcome = await this.killFile(tx, req, fileId);
      if (!outcome) continue;
      killed += 1;
      purges.push({ removalRequestId: req.id, fileId });
      projectForNotice ??= outcome.projectId;
      ownerForNotice ??= outcome.ownerUserId;
    }
    if (req.target_kind === 'portfolio_project') {
      await tx.execute(sql`
        UPDATE portfolio_projects
           SET moderation_hidden_at = coalesce(moderation_hidden_at, now()),
               status = CASE WHEN status = 'published' THEN 'hidden'::portfolio_status ELSE status END
         WHERE id = ${req.target_id}`);
    }
    if (notify && projectForNotice && ownerForNotice) {
      await this.notifications.emit(tx, {
        userId: ownerForNotice,
        copy: ntf73ContentRemoved(projectForNotice),
        entity: { type: 'portfolio_project', id: projectForNotice },
        dedupeKey: ntf73DedupeKey(req.id, projectForNotice),
      });
    }
    return { files_removed: killed };
  }

  /** Marks one file removed, withholds its portfolio photos and records its fingerprints. */
  private async killFile(
    tx: Tx,
    req: RemovalRow,
    fileId: string,
  ): Promise<{ projectId: string | null; ownerUserId: string } | null> {
    // Lock order as everywhere else: project rows first, then the file row.
    const uses = (await tx.execute(sql`
      SELECT pi.id, pi.project_id FROM portfolio_images pi WHERE pi.file_id = ${fileId}
       ORDER BY pi.project_id`)) as unknown as { id: string; project_id: string }[];
    for (const u of uses) {
      await tx.execute(
        sql`SELECT id FROM portfolio_projects WHERE id = ${u.project_id} FOR UPDATE`,
      );
    }
    const [file] = (await tx.execute(sql`
      SELECT id, owner_user_id, sha256, phash::text AS phash, moderation_status::text AS moderation_status
        FROM files WHERE id = ${fileId} AND deleted_at IS NULL FOR UPDATE`)) as unknown as {
      id: string;
      owner_user_id: string;
      sha256: string | null;
      phash: string | null;
      moderation_status: string;
    }[];
    if (!file) return null;
    if (file.moderation_status !== 'not_applicable') {
      await tx.execute(
        sql`UPDATE files SET moderation_status = 'removed' WHERE id = ${fileId} AND moderation_status <> 'removed'`,
      );
    }
    if (file.sha256) {
      await tx.execute(sql`
        INSERT INTO removed_fingerprints (sha256, phash, removal_request_id)
        VALUES (${file.sha256}, ${file.phash}::bigint, ${req.id})
        ON CONFLICT (removal_request_id, sha256) DO NOTHING`);
    }
    const professionals = new Set<string>();
    let projectId: string | null = null;
    for (const u of uses) {
      const held = await withholdPortfolioImage(runnerOf(tx), u.id, { moveCover: true });
      if (held) {
        professionals.add(held.professionalId);
        projectId ??= held.projectId;
      }
    }
    for (const p of professionals) await this.professionals.refreshMissing(p, tx);
    return { projectId, ownerUserId: file.owner_user_id };
  }

  // ------------------------------------------------------------------------------------------
  // Staff tag removal (section 5.7, OD-11 default): remove, never add.
  // ------------------------------------------------------------------------------------------

  async removeTag(
    staff: StaffActor,
    fileId: string,
    tagId: string,
    reason: string,
  ): Promise<FileTagRemoveResult> {
    return this.db.db.transaction(async (tx) => {
      const [row] = (await tx.execute(sql`
        DELETE FROM file_tags ft
         USING tags t
         WHERE ft.file_id = ${fileId} AND ft.tag_id = ${tagId} AND t.id = ft.tag_id
           AND ft.source IN ('professional', 'confirmed')
         RETURNING ft.source::text AS source, t.name`)) as unknown as {
        source: string;
        name: string;
      }[];
      if (!row) throw new ApiError('TAG_NOT_FOUND');
      await this.audit.write(tx, {
        actor: { actorType: 'staff', actorId: staff.staffId, reason },
        action: 'tag.remove',
        entityType: 'file',
        entityId: fileId,
        before: { tag_id: tagId, tag_name: row.name, source: row.source },
        after: { tag_id: tagId, removed: true },
      });
      const [owner] = (await tx.execute(sql`
        SELECT f.owner_user_id, pi.project_id FROM files f
          LEFT JOIN portfolio_images pi ON pi.file_id = f.id
         WHERE f.id = ${fileId} LIMIT 1`)) as unknown as {
        owner_user_id: string;
        project_id: string | null;
      }[];
      if (owner?.project_id) {
        await this.notifications.emit(tx, {
          userId: owner.owner_user_id,
          copy: ntf72TagRemoved(row.name, owner.project_id),
          entity: { type: 'portfolio_project', id: owner.project_id },
          dedupeKey: ntf72DedupeKey(fileId, tagId),
        });
      }
      return { file_id: fileId, tag_id: tagId, removed: true as const };
    });
  }
}
