import { Inject, Injectable } from '@nestjs/common';
import {
  ProjectProvenance,
  type LibraryQuery,
  type ProjectAsset,
  type ProjectAssetCreate,
  type ProjectAssetKind,
  type ProjectAssetList,
  type ProjectAssetListQuery,
  type ProjectAssetPatch,
  type ProjectAssetSource,
  type ProjectCoverResult,
  type ProjectImageQuery,
  type ProjectRole,
  type SaveToProjectResult,
  type SpineProjectList,
} from '@tatva/contracts';
import type { DbHandle } from '@tatva/db';
import { sql, type SQL } from 'drizzle-orm';
import { z } from 'zod';
import { ServerEventsService } from '../../common/analytics/server-events.service';
import type { UserActor } from '../../common/access/current-user.decorator';
import { AuditService } from '../../common/audit/audit.service';
import type { Tx } from '../../common/database/transaction';
import { ApiError } from '../../common/errors/api-error';
import { IdempotencyService } from '../../common/idempotency/idempotency.service';
import { DB } from '../../infra/infra.module';
import type { Runner } from '../conversations/conversation-views';
import { FilesService } from '../files/files.service';
import { FeatureFlagsService } from '../settings/feature-flags.service';
import { planReachable } from '../plans/plan-access';
import { projectAccess, viewableProjects } from './project-access';
import { snapshotRights } from './project-rights';

/** Kinds whose asset is a picture (may be the cover); the private ones are drawn through the signed read. */
const PICTURE_KINDS: ReadonlySet<ProjectAssetKind> = new Set([
  'file',
  'studio_design',
  'library_asset',
  'redesign_version',
  'ai_output',
]);
const PRIVATE_PICTURE_KINDS: ReadonlySet<ProjectAssetKind> = new Set([
  'file',
  'redesign_version',
  'ai_output',
]);
/** The signed picture link lives two minutes (the page asks again on the next load). */
export const PROJECT_IMAGE_TTL_S = 120;

const iso = (v: string | Date) => new Date(v).toISOString().replace(/\.\d{3}Z$/, '.000Z');
const firstName = (name: string | null | undefined) => name?.trim().split(/\s+/)[0] || null;

/** The list cursor: the last row's `created_at` and id. Unsigned: it only pages rows the caller may view. */
const Cursor = z.object({ c: z.iso.datetime(), id: z.uuid() }).strict();
const encode = (c: string, id: string) =>
  Buffer.from(JSON.stringify({ c, id })).toString('base64url');
function decode(token: string): z.infer<typeof Cursor> {
  try {
    return Cursor.parse(JSON.parse(Buffer.from(token, 'base64url').toString('utf8')));
  } catch {
    throw new ApiError('INVALID_CURSOR');
  }
}

interface AssetRow {
  id: string;
  project_id: string;
  kind: ProjectAssetKind;
  ref_id: string | null;
  plan_version: number | null;
  title: string | null;
  shown_file_id: string | null;
  source_kind: ProjectAssetSource;
  made_with_ai: boolean;
  credit: string | null;
  available: boolean;
  provenance: unknown;
  added_by_name: string | null;
  created_at: string | Date;
}

/** What a new asset points at, once the caller has been shown to be able to read it. */
interface Target {
  kind: ProjectAssetKind;
  column: SQL;
  value: string;
  planVersion?: number | null;
  planRoomId?: string | null;
  /** W0.03: a studio design's version for kind `design_version`. */
  designVersion?: number | null;
  /** W0.03: a pinned link names its version (CHECK project_assets_pinned_ck). */
  pinned?: boolean;
  title: string;
  source: ProjectAssetSource;
  madeWithAi: boolean;
  provenance: ProjectProvenance;
}

/**
 * The one read of an asset with what it points at: the title, the picture, the credit, and whether
 * it is still available (the row is there and, for licensed work, may be shown now). Joins only;
 * the caller adds the WHERE.
 */
const SELECT_ASSETS = sql`
  SELECT a.id, a.project_id, a.kind, a.plan_version, a.source_kind, a.made_with_ai, a.provenance,
         a.created_at, u.name AS added_by_name,
         coalesce(a.file_id, a.studio_design_id, a.library_asset_id, a.redesign_version_id,
                  a.ai_run_output_id, a.plan_id, a.canvas_document_id, a.video_job_id, a.board_id,
                  a.catalogue_product_id, a.design_project_id) AS ref_id,
         coalesce(a.title, d.title, la.title, dp.title, p.title, b.name, cp.name, sdp.title) AS title,
         CASE a.kind
           WHEN 'file' THEN a.file_id
           WHEN 'studio_design' THEN d.file_id
           WHEN 'library_asset' THEN la.file_id
           WHEN 'redesign_version' THEN rv.file_id
           WHEN 'ai_output' THEN o.file_id
           WHEN 'board' THEN b.cover_file_id
         END AS shown_file_id,
         coalesce(lde.attribution_text, lda.attribution_text) AS credit,
         CASE a.kind
           WHEN 'file' THEN f.id IS NOT NULL AND f.deleted_at IS NULL
           WHEN 'studio_design' THEN d.id IS NOT NULL AND d.status = 'published'
                                     AND (d.source_kind::text <> 'licensed' OR lde.design_id IS NOT NULL)
           WHEN 'library_asset' THEN la.id IS NOT NULL AND la.status = 'published' AND lda.design_id IS NOT NULL
           WHEN 'redesign_version' THEN rv.id IS NOT NULL AND dp.deleted_at IS NULL
           WHEN 'ai_output' THEN o.id IS NOT NULL AND o.file_id IS NOT NULL
           WHEN 'plan_version' THEN p.id IS NOT NULL AND p.deleted_at IS NULL
           WHEN 'board' THEN b.id IS NOT NULL AND b.deleted_at IS NULL
           WHEN 'product' THEN cp.id IS NOT NULL AND cp.status = 'active'
           WHEN 'design_version' THEN sdp.id IS NOT NULL AND sdp.deleted_at IS NULL
           ELSE false
         END AS available
    FROM project_assets a
    LEFT JOIN users u ON u.id = a.added_by
    LEFT JOIN files f ON f.id = a.file_id
    LEFT JOIN studio_designs d ON d.id = a.studio_design_id
    LEFT JOIN library_designs_eligible lde ON lde.design_id = a.studio_design_id
    LEFT JOIN library_assets la ON la.id = a.library_asset_id
    LEFT JOIN library_designs_eligible lda ON lda.asset_id = a.library_asset_id
    LEFT JOIN redesign_versions rv ON rv.id = a.redesign_version_id
    LEFT JOIN design_projects dp ON dp.id = rv.project_id
    LEFT JOIN ai_run_outputs o ON o.id = a.ai_run_output_id
    LEFT JOIN home_plans p ON p.id = a.plan_id
    LEFT JOIN boards b ON b.id = a.board_id
    LEFT JOIN catalogue_products cp ON cp.id = a.catalogue_product_id
    LEFT JOIN design_projects sdp ON sdp.id = a.design_project_id`;

/**
 * G-10: project assets and the shared library. Every read and write goes through `projectAccess`
 * (a stranger gets 404); viewers and commenters cannot add or remove assets. An asset points at an
 * existing row the caller can read; provenance is written here only (ADR 0008), never from the
 * body. The same thing saved twice to one project returns the existing asset.
 */
@Injectable()
export class ProjectAssetsService {
  constructor(
    @Inject(DB) private readonly handle: DbHandle,
    private readonly features: FeatureFlagsService,
    private readonly idempotency: IdempotencyService,
    private readonly audit: AuditService,
    private readonly events: ServerEventsService,
    private readonly files: FilesService,
  ) {}

  private get db() {
    return this.handle.db;
  }

  /** The plain runner, for the controller's attach-on-read before the list. */
  get runner(): Runner {
    return this.handle.db;
  }

  async assertOn(): Promise<void> {
    if (!(await this.features.isOn('project_spine'))) throw new ApiError('FEATURE_OFF');
  }

  private toAsset(r: AssetRow): ProjectAsset {
    const prov = ProjectProvenance.safeParse(r.provenance);
    return {
      id: r.id,
      project_id: r.project_id,
      kind: r.kind,
      ref_id: r.ref_id,
      plan_version: r.plan_version ?? null,
      title: (r.title ?? '').trim() || 'Untitled',
      file_id: r.available ? r.shown_file_id : null,
      source_kind: r.source_kind,
      made_with_ai: r.made_with_ai,
      credit: r.available ? r.credit : null,
      available: r.available,
      provenance: prov.success ? prov.data : { origin: r.source_kind },
      added_by_first_name: firstName(r.added_by_name),
      created_at: iso(r.created_at),
    };
  }

  private async page(
    runner: Runner,
    scope: SQL,
    q: ProjectAssetListQuery,
    viewerRole: ProjectRole | null,
  ): Promise<ProjectAssetList> {
    const limit = q.limit ?? 24;
    const after = q.cursor ? decode(q.cursor) : null;
    const filters = sql`
      ${q.source ? sql`AND a.source_kind = ${q.source}` : sql``}
      ${q.made_with_ai ? sql`AND a.made_with_ai = ${q.made_with_ai === 'true'}` : sql``}`;
    const rows = (await runner.execute(sql`
      ${SELECT_ASSETS}
       WHERE a.deleted_at IS NULL AND ${scope} ${filters}
         ${q.kind ? sql`AND a.kind = ${q.kind}` : sql``}
         ${after ? sql`AND (a.created_at, a.id) < (${after.c}::timestamptz, ${after.id}::uuid)` : sql``}
       ORDER BY a.created_at DESC, a.id DESC
       LIMIT ${limit + 1}`)) as unknown as AssetRow[];
    const counts = (await runner.execute(sql`
      SELECT a.kind, count(*)::int AS n FROM project_assets a
       WHERE a.deleted_at IS NULL AND ${scope} ${filters}
       GROUP BY a.kind`)) as unknown as { kind: ProjectAssetKind; n: number }[];
    const data = rows.slice(0, limit);
    const last = data.at(-1);
    return {
      data: data.map((r) => this.toAsset(r)),
      next_cursor: rows.length > limit && last ? encode(iso(last.created_at), last.id) : null,
      counts: Object.fromEntries(counts.map((c) => [c.kind, Number(c.n)])),
      viewer_role: viewerRole,
    };
  }

  async list(
    actor: UserActor,
    projectId: string,
    q: ProjectAssetListQuery,
  ): Promise<ProjectAssetList> {
    await this.assertOn();
    const head = await projectAccess(this.db, actor.userId, projectId, 'view');
    return this.page(this.db, sql`a.project_id = ${projectId}`, q, head.role);
  }

  /** `GET /me/library`: every live asset across the projects the member can view. */
  async library(actor: UserActor, q: LibraryQuery): Promise<ProjectAssetList> {
    await this.assertOn();
    const { project_id, ...rest } = q;
    if (project_id) await projectAccess(this.db, actor.userId, project_id, 'view');
    const scope = project_id
      ? sql`a.project_id = ${project_id}`
      : sql`a.project_id IN (${viewableProjects(actor.userId)})`;
    return this.page(this.db, scope, rest, null);
  }

  /** `GET /me/projects`: the member's own projects, the ones they are on, and open invitations. */
  async projects(actor: UserActor): Promise<SpineProjectList> {
    await this.assertOn();
    const me = actor.userId;
    const rows = (await this.db.execute(sql`
      SELECT hp.id, hp.name, hp.cover_file_id, hp.last_activity_at, ou.name AS owner_name,
             CASE WHEN hp.owner_user_id = ${me} THEN 'owner' ELSE m.role END AS role,
             CASE WHEN m.status = 'invited' THEN m.id END AS invite_id,
             (SELECT count(*)::int FROM project_assets a WHERE a.project_id = hp.id AND a.deleted_at IS NULL) AS asset_count
        FROM home_projects hp
        JOIN users ou ON ou.id = hp.owner_user_id
        LEFT JOIN project_members m
          ON m.project_id = hp.id AND m.user_id = ${me} AND m.status IN ('invited', 'active')
       WHERE hp.deleted_at IS NULL AND hp.archived_at IS NULL
         AND (hp.owner_user_id = ${me} OR m.id IS NOT NULL)
       ORDER BY hp.last_activity_at DESC, hp.id DESC
       LIMIT 100`)) as unknown as {
      id: string;
      name: string;
      cover_file_id: string | null;
      last_activity_at: string | Date;
      owner_name: string | null;
      role: ProjectRole;
      invite_id: string | null;
      asset_count: number;
    }[];
    return {
      data: rows.map((r) => ({
        id: r.id,
        // An open invitation shows no project name until it is accepted (privacy, as plan invites).
        name: r.invite_id ? 'Home project' : r.name,
        role: r.role,
        invite_id: r.invite_id,
        cover_file_id: r.invite_id ? null : r.cover_file_id,
        asset_count: r.invite_id ? 0 : Number(r.asset_count),
        last_activity_at: iso(r.last_activity_at),
        owner_first_name: firstName(r.owner_name),
      })),
    };
  }

  private async readOne(runner: Runner, assetId: string): Promise<ProjectAsset> {
    const [row] = (await runner.execute(
      sql`${SELECT_ASSETS} WHERE a.id = ${assetId}`,
    )) as unknown as AssetRow[];
    if (!row) throw new ApiError('PROJECT_NOT_FOUND');
    return this.toAsset(row);
  }

  /**
   * Works out what `body` points at and refuses (404 ASSET_KIND_MISMATCH's sibling: PROJECT_NOT_FOUND
   * for "you cannot read that row") anything the caller cannot read. Canvas documents and videos
   * are not creatable until G-13 and G-18: ASSET_KIND_MISMATCH.
   */
  private async target(tx: Tx, me: string, body: ProjectAssetCreate): Promise<Target> {
    const one = async <T>(q: SQL): Promise<T> => {
      const [r] = (await tx.execute(q)) as unknown as T[];
      if (!r) throw new ApiError('PROJECT_NOT_FOUND');
      return r;
    };
    switch (body.kind) {
      case 'file': {
        const f = await one<{ id: string; source_kind: string }>(sql`
          SELECT id, source_kind::text AS source_kind FROM files
           WHERE id = ${body.file_id} AND owner_user_id = ${me} AND deleted_at IS NULL
             AND upload_completed_at IS NOT NULL`);
        return {
          kind: 'file',
          column: sql`file_id`,
          value: f.id,
          title: body.title ?? 'Upload',
          source: 'upload',
          madeWithAi: f.source_kind === 'ai_output',
          provenance: { origin: 'upload', linked_by: 'member' },
        };
      }
      case 'studio_design':
        return this.designTarget(tx, body.studio_design_id, body.title, {
          origin: 'studio',
          linked_by: 'member',
        });
      case 'library_asset': {
        const la = await one<{ id: string; studio_design_id: string | null; title: string }>(sql`
          SELECT la.id, la.studio_design_id, la.title FROM library_assets la
            JOIN library_designs_eligible e ON e.asset_id = la.id
           WHERE la.id = ${body.library_asset_id}`);
        const rights = la.studio_design_id ? await snapshotRights(tx, la.studio_design_id) : null;
        return {
          kind: 'library_asset',
          column: sql`library_asset_id`,
          value: la.id,
          title: body.title ?? la.title,
          source: 'collection',
          madeWithAi: false,
          provenance: {
            origin: 'collection',
            linked_by: 'member',
            ...(rights?.licence_id ? { licence_id: rights.licence_id } : {}),
            ...(rights?.rights ? { rights: rights.rights } : {}),
          },
        };
      }
      case 'redesign_version': {
        const v = await one<{
          id: string;
          title: string;
          made_with_ai: boolean;
          number: number;
          model_id: string | null;
          run_id: string | null;
        }>(sql`
          SELECT rv.id, dp.title, rv.made_with_ai, rv.number, r.model_id, rv.run_id
            FROM redesign_versions rv
            JOIN design_projects dp ON dp.id = rv.project_id AND dp.deleted_at IS NULL
            LEFT JOIN ai_runs r ON r.id = rv.run_id
           WHERE rv.id = ${body.redesign_version_id} AND rv.user_id = ${me}`);
        return {
          kind: 'redesign_version',
          column: sql`redesign_version_id`,
          value: v.id,
          title: body.title ?? `${v.title}, version ${v.number}`,
          source: 'studio',
          madeWithAi: v.made_with_ai,
          provenance: {
            origin: 'studio',
            linked_by: 'member',
            ...(v.run_id ? { ai_run_id: v.run_id } : {}),
            ...(v.model_id ? { model: v.model_id.slice(0, 120) } : {}),
          },
        };
      }
      case 'ai_output': {
        const o = await one<{ id: string; run_id: string; model_id: string | null }>(sql`
          SELECT o.id, o.run_id, r.model_id FROM ai_run_outputs o
            JOIN ai_runs r ON r.id = o.run_id
           WHERE o.id = ${body.ai_run_output_id} AND r.user_id = ${me} AND o.file_id IS NOT NULL`);
        return {
          kind: 'ai_output',
          column: sql`ai_run_output_id`,
          value: o.id,
          title: body.title ?? 'Tatva AI image',
          source: 'studio',
          madeWithAi: true,
          provenance: {
            origin: 'studio',
            linked_by: 'member',
            ai_run_id: o.run_id,
            ...(o.model_id ? { model: o.model_id.slice(0, 120) } : {}),
          },
        };
      }
      case 'plan_version': {
        const p = await one<{ id: string; title: string; current_version: number }>(sql`
          SELECT p.id, p.title, p.current_version FROM home_plans p
           WHERE p.id = ${body.plan_id} AND p.deleted_at IS NULL AND p.current_version >= 1
             AND ${planReachable('p', me)}`);
        if (body.plan_version && body.plan_version > p.current_version)
          throw new ApiError('ASSET_KIND_MISMATCH');
        return {
          kind: 'plan_version',
          column: sql`plan_id`,
          value: p.id,
          planVersion: body.plan_version ?? null,
          planRoomId: body.plan_room_id ?? null,
          pinned: body.pinned === true,
          title: body.title ?? p.title,
          source: 'plan',
          madeWithAi: false,
          provenance: { origin: 'plan', linked_by: 'member', measurement_state: 'estimated' },
        };
      }
      case 'design_version': {
        // W0.03: the caller's own studio design, or one filed under a project they can view.
        const d = await one<{ id: string; title: string; current_version: number }>(sql`
          SELECT dp.id, dp.title, dp.current_version FROM design_projects dp
           WHERE dp.id = ${body.design_project_id} AND dp.deleted_at IS NULL AND dp.current_version >= 1
             AND (dp.owner_user_id = ${me} OR dp.home_project_id IN (${viewableProjects(me)}))`);
        if (body.design_version && body.design_version > d.current_version)
          throw new ApiError('ASSET_KIND_MISMATCH');
        return {
          kind: 'design_version',
          column: sql`design_project_id`,
          value: d.id,
          designVersion: body.design_version ?? null,
          pinned: body.pinned === true,
          title: body.title ?? d.title,
          source: 'studio',
          madeWithAi: false,
          provenance: { origin: 'studio', linked_by: 'member' },
        };
      }
      case 'board': {
        const b = await one<{ id: string; name: string; made_with_ai: boolean }>(sql`
          SELECT id, name, made_with_ai FROM boards
           WHERE id = ${body.board_id} AND owner_user_id = ${me} AND deleted_at IS NULL`);
        return {
          kind: 'board',
          column: sql`board_id`,
          value: b.id,
          title: body.title ?? b.name,
          source: 'board',
          madeWithAi: b.made_with_ai,
          provenance: { origin: 'board', linked_by: 'member' },
        };
      }
      case 'product': {
        const c = await one<{ id: string; name: string }>(sql`
          SELECT id, name FROM catalogue_products WHERE id = ${body.catalogue_product_id} AND status = 'active'`);
        return {
          kind: 'product',
          column: sql`catalogue_product_id`,
          value: c.id,
          title: body.title ?? c.name,
          source: 'catalogue',
          madeWithAi: false,
          provenance: { origin: 'catalogue', linked_by: 'member' },
        };
      }
      default:
        throw new ApiError('ASSET_KIND_MISMATCH', { kind: body.kind });
    }
  }

  /** A published design (not a member post). Licensed work must be shown now; its rights are copied. */
  private async designTarget(
    tx: Tx,
    designId: string,
    title: string | undefined,
    base: ProjectProvenance,
    madeWithAi?: boolean,
  ): Promise<Target> {
    const [d] = (await tx.execute(sql`
      SELECT d.id, d.title, d.source_kind::text AS source_kind FROM studio_designs d
       WHERE d.id = ${designId} AND d.status = 'published' AND d.source_kind::text <> 'member_post'`)) as unknown as {
      id: string;
      title: string;
      source_kind: string;
    }[];
    if (!d) throw new ApiError('PROJECT_NOT_FOUND');
    const rights = await snapshotRights(tx, d.id);
    if (!rights) throw new ApiError('PROJECT_NOT_FOUND');
    return {
      kind: 'studio_design',
      column: sql`studio_design_id`,
      value: d.id,
      title: title ?? d.title,
      source: base.origin,
      madeWithAi: madeWithAi ?? d.source_kind === 'ai_concept',
      provenance: {
        ...base,
        ...(rights.licence_id ? { licence_id: rights.licence_id } : {}),
        ...(rights.rights ? { rights: rights.rights } : {}),
      },
    };
  }

  /**
   * Inserts the asset, or returns the live one already pointing at the same thing in this project
   * (`already_present`). Bumps the project's last activity. The event and the audit row are written
   * only for a new asset.
   */
  async insertAsset(
    tx: Tx,
    actor: UserActor,
    projectId: string,
    t: Target,
  ): Promise<{ id: string; already_present: boolean }> {
    const prov = ProjectProvenance.parse(t.provenance);
    const inserted = (await tx.execute(sql`
      INSERT INTO project_assets (project_id, kind, ${t.column}, plan_version, plan_room_id,
                                  design_version, pinned, title, source_kind, made_with_ai, provenance,
                                  added_by)
      VALUES (${projectId}, ${t.kind}, ${t.value}, ${t.planVersion ?? null}, ${t.planRoomId ?? null},
              ${t.designVersion ?? null}, ${t.pinned === true},
              ${t.title.slice(0, 120)}, ${t.source}, ${t.madeWithAi}, ${JSON.stringify(prov)}::jsonb, ${actor.userId})
      ON CONFLICT DO NOTHING
      RETURNING id`)) as unknown as { id: string }[];
    if (inserted[0]) {
      await tx.execute(
        sql`UPDATE home_projects SET last_activity_at = now(), updated_at = updated_at WHERE id = ${projectId}`,
      );
      // W0.03: a room design version filed under a project files its room design there too (only
      // when the design has no project yet and the project is its owner's; a link never moves).
      if (t.kind === 'redesign_version')
        await tx.execute(sql`
          UPDATE design_projects dp SET home_project_id = ${projectId}
            FROM redesign_versions rv, home_projects hp
           WHERE rv.id = ${t.value} AND dp.id = rv.project_id AND dp.home_project_id IS NULL
             AND hp.id = ${projectId} AND hp.owner_user_id = dp.owner_user_id`);
      await this.audit.write(tx, {
        actor: { actorType: 'user', actorId: actor.userId },
        action: 'project_asset.add',
        entityType: 'home_project',
        entityId: projectId,
        after: { asset_id: inserted[0].id, kind: t.kind, source: t.source },
      });
      await this.events.write(
        tx,
        { userId: actor.userId, role: actor.activeRole },
        'project_asset_added',
        {
          project_id: projectId,
          kind: t.kind,
          source: t.source,
        },
      );
      return { id: inserted[0].id, already_present: false };
    }
    const [existing] = (await tx.execute(sql`
      SELECT id FROM project_assets
       WHERE project_id = ${projectId} AND ${t.column} = ${t.value} AND deleted_at IS NULL
         ${t.kind === 'plan_version' ? sql`AND coalesce(plan_version, 0) = ${t.planVersion ?? 0} AND coalesce(plan_room_id, '') = ${t.planRoomId ?? ''}` : sql``}
         ${t.kind === 'design_version' ? sql`AND coalesce(design_version, 0) = ${t.designVersion ?? 0}` : sql``}
       LIMIT 1`)) as unknown as { id: string }[];
    if (!existing) throw new ApiError('IDEMPOTENCY_IN_PROGRESS');
    return { id: existing.id, already_present: true };
  }

  async create(
    actor: UserActor,
    projectId: string,
    body: ProjectAssetCreate,
    key: string | undefined,
  ): Promise<{ status: number; body: ProjectAsset; replayed: boolean }> {
    await this.assertOn();
    // W0.03: a pinned plan or design link must name its version; nothing is written otherwise.
    if (body.kind === 'plan_version' && body.pinned && !body.plan_version)
      throw new ApiError('VALIDATION_FAILED', {
        fields: [{ field: 'plan_version', rule: 'required_when_pinned' }],
      });
    if (body.kind === 'design_version' && body.pinned && !body.design_version)
      throw new ApiError('VALIDATION_FAILED', {
        fields: [{ field: 'design_version', rule: 'required_when_pinned' }],
      });
    return this.db.transaction(async (tx) => {
      const head = await projectAccess(tx, actor.userId, projectId, 'edit', { lock: true });
      if (head.archived) throw new ApiError('PROJECT_ARCHIVED');
      return this.idempotency.run(
        tx,
        {
          userId: actor.userId,
          scope: 'POST /home-projects/:id/assets',
          key,
          body: { projectId, body },
        },
        async () => {
          const t = await this.target(tx, actor.userId, body);
          const r = await this.insertAsset(tx, actor, projectId, t);
          return {
            status: r.already_present ? 200 : 201,
            resourceType: 'project_asset',
            resourceId: r.id,
            body: await this.readOne(tx, r.id),
          };
        },
        (_t, id) => this.readOne(tx, id),
      );
    });
  }

  /** G-10 task 10: a collection item saved into a project the caller can edit (boards are unchanged). */
  async saveCollectionItem(
    actor: UserActor,
    itemId: string,
    projectId: string,
    key: string | undefined,
  ): Promise<{ status: number; body: SaveToProjectResult; replayed: boolean }> {
    await this.assertOn();
    return this.db.transaction(async (tx) => {
      const head = await projectAccess(tx, actor.userId, projectId, 'edit', { lock: true });
      if (head.archived) throw new ApiError('PROJECT_ARCHIVED');
      const result = await this.idempotency.run(
        tx,
        {
          userId: actor.userId,
          scope: 'POST /collections/items/:id/save-to-project',
          key,
          body: { itemId, projectId },
        },
        async () => {
          const [item] = (await tx.execute(sql`
            SELECT design_id, made_with_ai FROM collection_items_visible WHERE item_id = ${itemId}`)) as unknown as {
            design_id: string;
            made_with_ai: boolean;
          }[];
          if (!item) throw new ApiError('COLLECTION_ITEM_NOT_FOUND');
          const t = await this.designTarget(
            tx,
            item.design_id,
            undefined,
            { origin: 'collection', collection_item_id: itemId, linked_by: 'member' },
            item.made_with_ai || undefined,
          );
          const r = await this.insertAsset(tx, actor, projectId, t);
          return {
            status: 200,
            resourceType: 'project_asset',
            resourceId: r.id,
            body: { project_id: projectId, asset_id: r.id, already_present: r.already_present },
          };
        },
        (_t, id) => Promise.resolve({ project_id: projectId, asset_id: id, already_present: true }),
      );
      return result;
    });
  }

  /** A signed link, or PROJECT_NOT_FOUND for any refusal (the file's own reasons are not revealed). */
  private async sign(
    readerUserId: string | null,
    fileId: string,
    variant: ProjectImageQuery['variant'],
  ): Promise<string> {
    try {
      return await this.files.signedUrlForReader(
        readerUserId,
        fileId,
        variant,
        PROJECT_IMAGE_TTL_S,
      );
    } catch (err) {
      if (err instanceof ApiError) throw new ApiError('PROJECT_NOT_FOUND');
      throw err;
    }
  }

  /**
   * G-10 gap: the picture of an upload, room version or AI image in this project, as a short
   * signed link, for someone on the project (checked on every read). Anything else, including an
   * asset of another project, a removed asset or a file that may not be served, is 404.
   */
  async assetImage(
    actor: UserActor,
    projectId: string,
    assetId: string,
    variant: ProjectImageQuery['variant'],
  ): Promise<string> {
    await this.assertOn();
    await projectAccess(this.db, actor.userId, projectId, 'view');
    const [row] = (await this.db.execute(sql`
      ${SELECT_ASSETS} WHERE a.id = ${assetId} AND a.project_id = ${projectId} AND a.deleted_at IS NULL`)) as unknown as AssetRow[];
    if (!row || !row.available || !row.shown_file_id || !PRIVATE_PICTURE_KINDS.has(row.kind))
      throw new ApiError('PROJECT_NOT_FOUND');
    return this.sign(actor.userId, row.shown_file_id, variant);
  }

  /** The project's cover, read the same way: only while a live picture of the project shows it. */
  async coverImage(
    actor: UserActor,
    projectId: string,
    variant: ProjectImageQuery['variant'],
  ): Promise<string> {
    await this.assertOn();
    await projectAccess(this.db, actor.userId, projectId, 'view');
    const [row] = (await this.db.execute(sql`
      SELECT x.shown_file_id
        FROM (${SELECT_ASSETS} WHERE a.project_id = ${projectId} AND a.deleted_at IS NULL) x
        JOIN home_projects hp ON hp.id = ${projectId} AND hp.cover_file_id = x.shown_file_id
       WHERE x.available AND x.kind IN ('file', 'studio_design', 'library_asset', 'redesign_version', 'ai_output')
       LIMIT 1`)) as unknown as { shown_file_id: string }[];
    if (!row) throw new ApiError('PROJECT_NOT_FOUND');
    return this.sign(null, row.shown_file_id, variant);
  }

  /**
   * G-10 gap: "Make cover" (owner or editor). The asset must be a live picture everyone on the
   * project may see (an AI image still being checked or held is refused), else
   * ASSET_KIND_MISMATCH. One audit row.
   */
  async setCover(
    actor: UserActor,
    projectId: string,
    assetId: string,
  ): Promise<ProjectCoverResult> {
    await this.assertOn();
    return this.db.transaction(async (tx) => {
      const head = await projectAccess(tx, actor.userId, projectId, 'edit', { lock: true });
      if (head.archived) throw new ApiError('PROJECT_ARCHIVED');
      const [row] = (await tx.execute(sql`
        ${SELECT_ASSETS} WHERE a.id = ${assetId} AND a.project_id = ${projectId} AND a.deleted_at IS NULL`)) as unknown as AssetRow[];
      if (!row) throw new ApiError('PROJECT_NOT_FOUND');
      if (!PICTURE_KINDS.has(row.kind) || !row.available || !row.shown_file_id)
        throw new ApiError('ASSET_KIND_MISMATCH');
      const fileId = row.shown_file_id;
      try {
        await this.files.signedUrlForReader(null, fileId, 'thumb', PROJECT_IMAGE_TTL_S);
      } catch (err) {
        if (err instanceof ApiError) throw new ApiError('ASSET_KIND_MISMATCH');
        throw err;
      }
      await tx.execute(
        sql`UPDATE home_projects SET cover_file_id = ${fileId}, updated_at = updated_at WHERE id = ${projectId}`,
      );
      await this.audit.write(tx, {
        actor: { actorType: 'user', actorId: actor.userId },
        action: 'project.cover_set',
        entityType: 'home_project',
        entityId: projectId,
        after: { asset_id: assetId, kind: row.kind },
      });
      return { project_id: projectId, cover_file_id: fileId, cover_asset_id: assetId };
    });
  }

  async update(
    actor: UserActor,
    projectId: string,
    assetId: string,
    body: ProjectAssetPatch,
  ): Promise<ProjectAsset> {
    await this.assertOn();
    return this.db.transaction(async (tx) => {
      const head = await projectAccess(tx, actor.userId, projectId, 'edit', { lock: true });
      if (head.archived) throw new ApiError('PROJECT_ARCHIVED');
      const rows = (await tx.execute(sql`
        UPDATE project_assets SET title = ${body.title}
         WHERE id = ${assetId} AND project_id = ${projectId} AND deleted_at IS NULL
        RETURNING id`)) as unknown as unknown[];
      if (!rows.length) throw new ApiError('PROJECT_NOT_FOUND');
      return this.readOne(tx, assetId);
    });
  }

  /** Removes the asset from the project only; the row it pointed at and its files are untouched. */
  async remove(actor: UserActor, projectId: string, assetId: string): Promise<void> {
    await this.assertOn();
    await this.db.transaction(async (tx) => {
      const head = await projectAccess(tx, actor.userId, projectId, 'edit', { lock: true });
      if (head.archived) throw new ApiError('PROJECT_ARCHIVED');
      const rows = (await tx.execute(sql`
        UPDATE project_assets SET deleted_at = now()
         WHERE id = ${assetId} AND project_id = ${projectId} AND deleted_at IS NULL
        RETURNING kind`)) as unknown as { kind: string }[];
      if (!rows.length) throw new ApiError('PROJECT_NOT_FOUND');
      // A cover no live picture in the project shows any more is cleared with it.
      await tx.execute(sql`
        UPDATE home_projects hp SET cover_file_id = NULL, updated_at = updated_at
         WHERE hp.id = ${projectId} AND hp.cover_file_id IS NOT NULL
           AND NOT EXISTS (SELECT 1 FROM (${SELECT_ASSETS} WHERE a.project_id = ${projectId} AND a.deleted_at IS NULL) x
                            WHERE x.available AND x.shown_file_id = hp.cover_file_id)`);
      await this.audit.write(tx, {
        actor: { actorType: 'user', actorId: actor.userId },
        action: 'project_asset.remove',
        entityType: 'home_project',
        entityId: projectId,
        after: { asset_id: assetId, kind: rows[0]!.kind },
      });
    });
  }
}
