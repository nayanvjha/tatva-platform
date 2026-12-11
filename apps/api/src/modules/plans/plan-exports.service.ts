import { Inject, Injectable } from '@nestjs/common';
import {
  InspectionReport,
  PART_EXPORT_FILES,
  PART_EXPORT_LABELS,
  partExportFileName,
  PartExportKind,
  PlanSceneAny,
  type CreateA3Set,
  type CreateCabinetScheduleExport,
  type CreatePartExport,
  type CreatePlanSheets,
  type CreateSpatialSnapshot,
  type GeometryCapabilities,
  type GeometryJobInput,
  type PlanExport,
  type PlanRole,
} from '@tatva/contracts';
import {
  COMPILER_VERSION,
  compilePart,
  layer2Findings,
  MANIFOLD_CAPABILITIES,
  MANIFOLD_EXECUTOR_VERSION,
  specHash,
  upgradePlan,
} from '@tatva/design';
import type { DbHandle } from '@tatva/db';
import {
  A3_SET_JOB,
  GEOM_EXPORT_JOB,
  geomExportJobId,
  type GeomExportData,
  CABINET_SCHEDULE_JOB,
  type CabinetScheduleData,
  type A3SetData,
  PLAN_SHEETS_JOB,
  type PlanSheetsData,
  SPATIAL_SNAPSHOT_JOB,
  type SpatialSnapshotData,
  type Storage,
} from '@tatva/storage';
import type { Queue } from 'bullmq';
import { sql } from 'drizzle-orm';
import type { UserActor } from '../../common/access/current-user.decorator';
import { ServerEventsService } from '../../common/analytics/server-events.service';
import { ApiError } from '../../common/errors/api-error';
import { DB, EXPORT_JOBS, STORAGE } from '../../infra/infra.module';
import { FeatureFlagsService } from '../settings/feature-flags.service';
import { SETTING } from '../settings/keys';
import { SettingsService } from '../settings/settings.service';
import { planAccess, roleCan } from './plan-access';
import { PlanGeometryService, PREVIEW_EXECUTOR } from './plan-geometry.service';
import { PlansService } from './plans.service';

interface ExportRow {
  id: string;
  plan_id: string;
  version: number;
  kind: PlanExport['kind'];
  status: PlanExport['status'];
  stage: PlanExport['stage'];
  progress_done: number;
  progress_total: number;
  page_count: number | null;
  byte_size: number | null;
  failure_reason: PlanExport['failure_reason'];
  created_at: string;
  storage_key: string | null;
  file_id: string | null;
  title: string;
  paper: string | null;
  issue_id: string | null;
  revision: string | null;
  object_id: string | null;
}

/** AHS-P03.5: a piece's link lives 5 minutes, as every private file link (doc 25 section 4). */
export const PART_EXPORT_LINK_TTL_S = 300;

const isPartKind = (k: PlanExport['kind']): k is PartExportKind =>
  PartExportKind.safeParse(k).success;

/**
 * AHS-P03.5: who may make, read and remove a piece export. `part_glb` needs read (anyone the plan
 * is shared with); `step_draft` needs comment (commenter, editor or owner; doc 25 section 4
 * proposal, recorded against `ROLE_CAN`): 403 below that. A `step_draft` is refused with
 * `INVALID_STATE` (`step_not_offered`) while STEP is off (D-AHS-02, "STEP is not offered").
 */
export function partExportAllowed(
  kind: PartExportKind,
  role: PlanRole,
  caps: Pick<GeometryCapabilities, 'step'>,
): void {
  // D-AHS-02 ("STEP is not offered"): while `step` is off nobody can ask for one, whatever the role.
  if (kind === 'step_draft' && !caps.step)
    throw new ApiError(
      'INVALID_STATE',
      { reason: 'step_not_offered' },
      'A STEP draft is not offered yet. The part GLB is available.',
    );
  if (!roleCan(role, kind === 'step_draft' ? 'comment' : 'read')) throw new ApiError('FORBIDDEN');
}

/** The newest preview build of a spec for one plan, as the export request reads it. */
export interface PartBuildRow {
  status: 'queued' | 'running' | 'done' | 'failed' | 'cancelled';
  inspection: unknown;
  has_file: boolean;
}

/**
 * AHS-P03.5: a piece is exported only from a finished preview whose inspection passes layer 2
 * (`layer2Findings`). None yet, still building, cancelled or a file since erased answers
 * `EXPORT_NOT_READY` (build the preview first); a failed build or a failing inspection answers
 * `GEOMETRY_FAILED`.
 */
export function partBuildReady(
  build: PartBuildRow | undefined,
  expected: GeometryJobInput['expected'],
): void {
  if (build?.status === 'failed') throw new ApiError('GEOMETRY_FAILED');
  if (build?.status !== 'done' || !build.has_file)
    throw new ApiError('EXPORT_NOT_READY', { reason: 'preview_not_built' });
  const inspection = InspectionReport.safeParse(build.inspection);
  if (!inspection.success || layer2Findings(inspection.data, expected).length)
    throw new ApiError('GEOMETRY_FAILED');
}

/** "Our house, drawing sheets v3 A3.pdf", safe for a phone's or a laptop's file system. */
export function planSheetsFileName(title: string, version: number, paper: string | null): string {
  const safe = [...title]
    .map((ch) => (ch.charCodeAt(0) < 32 || '\\/:*?"<>|'.includes(ch) ? ' ' : ch))
    .join('')
    .replace(/\s+/g, ' ')
    .trim();
  return `${safe || 'Plan'}, drawing sheets v${version}${paper ? ` ${paper}` : ''}.pdf`;
}

/** W3.03: "Our house, cabinet schedule v3.pdf". */
export function cabinetScheduleFileName(title: string, version: number): string {
  return planSheetsFileName(title, version, 'A4').replace(
    /, drawing sheets v(\d+) A4\.pdf$/,
    ', cabinet schedule v$1.pdf',
  );
}

/** W2.10: "Our house, drawing set v3 rev B A3.pdf". */
export function a3SetFileName(title: string, version: number, revision: string | null): string {
  return planSheetsFileName(title, version, null).replace(
    /, drawing sheets v(\d+)\.pdf$/,
    `, drawing set v$1${revision ? ` rev ${revision}` : ''} A3.pdf`,
  );
}

/** SI-006: "Our house, spatial snapshot v3.pdf". */
export function spatialSnapshotFileName(title: string, version: number): string {
  return planSheetsFileName(title, version, null).replace(
    /, drawing sheets v(\d+)\.pdf$/,
    ', spatial snapshot v$1.pdf',
  );
}

/**
 * DS-063 drawing sheets (D-DS-250 to D-DS-256), modelled on the board PDF export
 * (`boards/exports.service.ts`). Owner only, while `features.plan_studio` and
 * `features.plan_sheets` are both on (404 otherwise, as every switched-off plan route; not-owner
 * and not-found are the same 404). One active export per plan: a second request returns the
 * active one with 200. The worker (J-39) reads only the asked version; the ready file is handed out
 * as a short-lived signed URL with the setting's life (at most 3,600 s); storage keys are never
 * returned. `DELETE` cancels a running export (the job stops at its next sheet and keeps nothing)
 * or removes a ready file at once; J-39's sweep removes anything left after the sweep age.
 */
@Injectable()
export class PlanExportsService {
  constructor(
    @Inject(DB) private readonly handle: DbHandle,
    private readonly plans: PlansService,
    private readonly settings: SettingsService,
    private readonly events: ServerEventsService,
    @Inject(STORAGE) private readonly storage: Storage,
    @Inject(EXPORT_JOBS) private readonly jobs: Queue,
    private readonly flags: FeatureFlagsService,
  ) {}

  private get db() {
    return this.handle.db;
  }

  private async setting() {
    await this.plans.assertOn();
    const s = await this.settings.get(SETTING.planSheets.key, SETTING.planSheets.schema);
    if (!s.enabled) throw new ApiError('NOT_FOUND');
    return s;
  }

  /**
   * BF-140 / DS-059: sheets and the snapshot stay owner only, through the one permission check.
   * W2.10: an a3_set is read by anyone who can read the plan (a viewer downloads it) and removed by
   * anyone who can write it; a viewer removing one is refused with 403 (they know the plan exists).
   */
  private async row(
    me: string,
    planId: string,
    exportId: string,
    use: 'read' | 'remove' = 'read',
  ): Promise<ExportRow> {
    const { role } = await planAccess(this.db, me, planId, 'read');
    const rows = (await this.db.execute(sql`
      SELECT e.id, e.plan_id, e.version, e.kind, e.status, e.stage, e.progress_done, e.progress_total,
             e.page_count, e.byte_size, e.failure_reason,
             to_char(e.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS created_at,
             f.storage_key, e.file_id, p.title, e.options->>'paper' AS paper,
             e.issue_id, i.revision, e.options->>'object_id' AS object_id
        FROM plan_exports e
        JOIN home_plans p ON p.id = e.plan_id AND p.deleted_at IS NULL
        LEFT JOIN files f ON f.id = e.file_id AND f.deleted_at IS NULL
        LEFT JOIN drawing_issues i ON i.id = e.issue_id
       WHERE e.id = ${exportId} AND e.plan_id = ${planId}`)) as unknown as ExportRow[];
    const row = rows[0];
    if (!row) throw new ApiError('NOT_FOUND');
    if (isPartKind(row.kind)) {
      // AHS-P03.5: whoever may make a piece export reads and removes it (the web removes it after
      // the download starts); below that, 403.
      if (!roleCan(role, row.kind === 'step_draft' ? 'comment' : 'read'))
        throw new ApiError('FORBIDDEN');
    } else if (row.kind !== 'a3_set' && row.kind !== 'cabinet_schedule') {
      if (!roleCan(role, 'owner')) throw new ApiError('NOT_FOUND');
    } else if (use === 'remove' && !roleCan(role, 'write')) throw new ApiError('FORBIDDEN');
    return row;
  }

  private async view(row: ExportRow, ttl: number): Promise<PlanExport> {
    let url: string | null = null;
    let expires: string | null = null;
    const part = isPartKind(row.kind) && row.object_id ? row.kind : null;
    if (row.status === 'ready' && row.storage_key) {
      const signed = await this.storage.signedRead(
        row.storage_key,
        part ? PART_EXPORT_FILES[part].mime : 'application/pdf',
        Math.min(ttl, part ? PART_EXPORT_LINK_TTL_S : 3_600),
      );
      url = signed.url;
      expires = signed.expiresAt.toISOString();
    }
    return {
      id: row.id,
      plan_id: row.plan_id,
      version: row.version,
      kind: row.kind,
      status: row.status,
      stage: row.stage,
      progress_done: row.progress_done,
      progress_total: row.progress_total,
      page_count: row.page_count,
      byte_size: row.byte_size,
      file_name: part
        ? partExportFileName(part, row.object_id!, row.version)
        : row.kind === 'spatial_snapshot'
          ? spatialSnapshotFileName(row.title, row.version)
          : row.kind === 'a3_set'
            ? a3SetFileName(row.title, row.version, row.revision)
            : row.kind === 'cabinet_schedule'
              ? cabinetScheduleFileName(row.title, row.version)
              : planSheetsFileName(row.title, row.version, row.paper),
      url,
      url_expires_at: expires,
      failure_reason: row.failure_reason,
      ...(row.kind === 'a3_set' ? { issue_id: row.issue_id } : {}),
      ...(part ? { object_id: row.object_id!, label: PART_EXPORT_LABELS[part] } : {}),
      created_at: row.created_at,
    };
  }

  async create(
    actor: UserActor,
    planId: string,
    body: CreatePlanSheets,
  ): Promise<{ status: number; body: PlanExport }> {
    const s = await this.setting();
    const me = actor.userId;
    const created = await this.db.transaction(async (tx) => {
      const { plan } = await planAccess(tx, me, planId, 'owner', true);
      const [active] = (await tx.execute(sql`
        SELECT id FROM plan_exports
         WHERE plan_id = ${planId} AND kind = 'sheets' AND status IN ('queued', 'preparing')`)) as unknown as {
        id: string;
      }[];
      if (active) return { id: active.id, fresh: false };
      const version = body.version ?? plan.current_version;
      const [stored] = (await tx.execute(sql`
        SELECT scene FROM home_plan_versions WHERE plan_id = ${planId} AND version = ${version}`)) as unknown as {
        scene: unknown;
      }[];
      if (!stored) throw new ApiError('PLAN_VERSION_NOT_FOUND');
      const parsed = PlanSceneAny.safeParse(stored.scene);
      if (!parsed.success) throw new Error(`Stored plan ${planId} does not parse as a plan scene`);
      const scene = upgradePlan(parsed.data);
      const known = new Set(scene.levels.map((l) => l.id));
      if (body.levels?.some((l) => !known.has(l))) throw new ApiError('PLAN_LEVEL_NOT_FOUND');
      const levelCount = body.levels?.length ?? scene.levels.length;
      const options = {
        paper: body.paper,
        ...(body.levels ? { levels: body.levels } : {}),
        schedules: body.schedules,
      };
      const [row] = (await tx.execute(sql`
        INSERT INTO plan_exports (plan_id, version, requested_by_user_id, options)
        VALUES (${planId}, ${version}, ${me}, ${JSON.stringify(options)}::jsonb)
        RETURNING id`)) as unknown as { id: string }[];
      await this.events.write(tx, { userId: me, role: actor.activeRole }, 'plan_sheets_requested', {
        plan_id: planId,
        paper: body.paper,
        level_count: levelCount,
      });
      return { id: row!.id, fresh: true };
    });
    if (created.fresh) {
      const data: PlanSheetsData = { export_id: created.id };
      await this.jobs.add(PLAN_SHEETS_JOB, data, { jobId: `j39-${created.id}` });
    }
    return {
      status: created.fresh ? 201 : 200,
      body: await this.view(await this.row(me, planId, created.id), s.url_ttl_seconds),
    };
  }

  /**
   * SI-006 server path: the one-page Spatial Snapshot PDF, made by the worker (`j39-spatial-snapshot`)
   * from the stored version and kept like a drawing-sheet export (same table, link life and sweep).
   * Owner only, while the export pipeline (`features.plan_sheets`) and `spatial_report` are both on
   * (404 otherwise). 201 for a new export, 200 for the active one. The plan studio also downloads the
   * same PDF in the browser without the server; this path keeps a copy for sharing.
   */
  async createSpatialSnapshot(
    actor: UserActor,
    planId: string,
    body: CreateSpatialSnapshot,
  ): Promise<{ status: number; body: PlanExport }> {
    const s = await this.setting();
    await this.flags.assertOn('spatial_report', () => new ApiError('NOT_FOUND'));
    const me = actor.userId;
    const created = await this.db.transaction(async (tx) => {
      const { plan } = await planAccess(tx, me, planId, 'owner', true);
      const [active] = (await tx.execute(sql`
        SELECT id FROM plan_exports
         WHERE plan_id = ${planId} AND kind = 'spatial_snapshot'
           AND status IN ('queued', 'preparing')`)) as unknown as { id: string }[];
      if (active) return { id: active.id, fresh: false };
      const version = body.version ?? plan.current_version;
      const [stored] = (await tx.execute(sql`
        SELECT 1 AS ok FROM home_plan_versions
         WHERE plan_id = ${planId} AND version = ${version}`)) as unknown as { ok: number }[];
      if (!stored) throw new ApiError('PLAN_VERSION_NOT_FOUND');
      const [row] = (await tx.execute(sql`
        INSERT INTO plan_exports (plan_id, version, kind, requested_by_user_id)
        VALUES (${planId}, ${version}, 'spatial_snapshot', ${me})
        RETURNING id`)) as unknown as { id: string }[];
      return { id: row!.id, fresh: true };
    });
    if (created.fresh) {
      const data: SpatialSnapshotData = { export_id: created.id };
      await this.jobs.add(SPATIAL_SNAPSHOT_JOB, data, { jobId: `j39s-${created.id}` });
    }
    return {
      status: created.fresh ? 201 : 200,
      body: await this.view(await this.row(me, planId, created.id), s.url_ttl_seconds),
    };
  }

  /**
   * Scenario 2 W2.10: the combined A3 drawing set, made by the worker (`j39-plan-a3-set`) from the
   * stored version and kept like a drawing-sheet export (same table, link life and sweep). Anyone who
   * can write the plan asks for one (owner or editor); a viewer or commenter is refused with 403, and
   * a person without the plan gets 404 as on every plan route. The parts asked for are resolved here
   * and stored: ceiling plans need `plan_ceilings` (dropped with a note when it is off), so a
   * switched-off view never reaches the set. `issue_id` must be an issue of the same plan version
   * (422 otherwise). 201 for a new export, 200 for the active one.
   */
  async createA3Set(
    actor: UserActor,
    planId: string,
    body: CreateA3Set,
  ): Promise<{ status: number; body: PlanExport }> {
    const s = await this.setting();
    const me = actor.userId;
    const inc = body.include;
    if (!inc.plans && !inc.elevations && !inc.sections && !inc.rcp && !inc.schedules)
      throw new ApiError('A3_SET_EMPTY');
    const ceilingsOn = inc.rcp ? await this.flags.isOn('plan_ceilings') : false;
    const created = await this.db.transaction(async (tx) => {
      const { plan, role } = await planAccess(tx, me, planId, 'read', true);
      if (!roleCan(role, 'write')) throw new ApiError('FORBIDDEN');
      const [active] = (await tx.execute(sql`
        SELECT id FROM plan_exports
         WHERE plan_id = ${planId} AND kind = 'a3_set'
           AND status IN ('queued', 'preparing')`)) as unknown as { id: string }[];
      if (active) return { id: active.id, fresh: false };
      const version = body.version ?? plan.current_version;
      const [stored] = (await tx.execute(sql`
        SELECT 1 AS ok FROM home_plan_versions
         WHERE plan_id = ${planId} AND version = ${version}`)) as unknown as { ok: number }[];
      if (!stored) throw new ApiError('PLAN_VERSION_NOT_FOUND');
      if (body.issue_id) {
        const [issue] = (await tx.execute(sql`
          SELECT 1 AS ok FROM drawing_issues
           WHERE id = ${body.issue_id} AND plan_id = ${planId} AND version = ${version}`)) as unknown as {
          ok: number;
        }[];
        if (!issue) throw new ApiError('ISSUE_NOT_FOR_VERSION');
      }
      const options = {
        paper: 'A3',
        include: { ...inc, rcp: inc.rcp && ceilingsOn },
        ...(inc.rcp && !ceilingsOn ? { rcp_off: true } : {}),
      };
      const [row] = (await tx.execute(sql`
        INSERT INTO plan_exports (plan_id, version, kind, requested_by_user_id, options, issue_id)
        VALUES (${planId}, ${version}, 'a3_set', ${me}, ${JSON.stringify(options)}::jsonb,
                ${body.issue_id ?? null})
        RETURNING id`)) as unknown as { id: string }[];
      return { id: row!.id, fresh: true };
    });
    if (created.fresh) {
      const data: A3SetData = { export_id: created.id };
      await this.jobs.add(A3_SET_JOB, data, { jobId: `j39a-${created.id}` });
    }
    return {
      status: created.fresh ? 201 : 200,
      body: await this.view(await this.row(me, planId, created.id), s.url_ttl_seconds),
    };
  }

  /**
   * Scenario 2 W3.03: the cabinet schedule PDF, made by the worker (`j39-plan-cabinet-schedule`)
   * from the stored version and kept like the A3 set (same table, link life, sweep and access: an
   * owner or editor asks for one, a viewer is refused with 403 and reads it, a stranger gets 404).
   * 404 while `features.plan_modules` is off. 201 for a new export, 200 for the active one.
   */
  async createCabinetSchedule(
    actor: UserActor,
    planId: string,
    body: CreateCabinetScheduleExport,
  ): Promise<{ status: number; body: PlanExport }> {
    const s = await this.setting();
    await this.flags.assertOn('plan_modules', () => new ApiError('NOT_FOUND'));
    const me = actor.userId;
    const created = await this.db.transaction(async (tx) => {
      const { plan, role } = await planAccess(tx, me, planId, 'read', true);
      if (!roleCan(role, 'write')) throw new ApiError('FORBIDDEN');
      const [active] = (await tx.execute(sql`
        SELECT id FROM plan_exports
         WHERE plan_id = ${planId} AND kind = 'cabinet_schedule'
           AND status IN ('queued', 'preparing')`)) as unknown as { id: string }[];
      if (active) return { id: active.id, fresh: false };
      const version = body.version ?? plan.current_version;
      const [stored] = (await tx.execute(sql`
        SELECT 1 AS ok FROM home_plan_versions
         WHERE plan_id = ${planId} AND version = ${version}`)) as unknown as { ok: number }[];
      if (!stored) throw new ApiError('PLAN_VERSION_NOT_FOUND');
      const [row] = (await tx.execute(sql`
        INSERT INTO plan_exports (plan_id, version, kind, requested_by_user_id, options)
        VALUES (${planId}, ${version}, 'cabinet_schedule', ${me}, ${JSON.stringify({ paper: 'A4' })}::jsonb)
        RETURNING id`)) as unknown as { id: string }[];
      return { id: row!.id, fresh: true };
    });
    if (created.fresh) {
      const data: CabinetScheduleData = { export_id: created.id };
      await this.jobs.add(CABINET_SCHEDULE_JOB, data, { jobId: `j39c-${created.id}` });
    }
    return {
      status: created.fresh ? 201 : 200,
      body: await this.view(await this.row(me, planId, created.id), s.url_ttl_seconds),
    };
  }

  /**
   * AHS-P03.5: one piece's export, made by the worker (`geom-export` on the `exports` queue) from
   * the piece's finished Manifold preview of its stored spec at that version (this plan's builds
   * only, cache rule T6; never built here). 404 while `features.part_model` or the export pipeline
   * is off, or when the piece has no part spec; an older version needs history access. One active
   * export of each kind per plan: the same piece and version returns it with 200, another piece
   * answers `EXPORT_NOT_READY` until it ends. 201 for a new export.
   */
  async createPartExport(
    actor: UserActor,
    planId: string,
    body: CreatePartExport,
  ): Promise<{ status: number; body: PlanExport }> {
    const s = await this.setting();
    await this.flags.assertOn('part_model', () => new ApiError('NOT_FOUND'));
    const me = actor.userId;
    const created = await this.db.transaction(async (tx) => {
      const { plan, role } = await planAccess(tx, me, planId, 'read', true);
      partExportAllowed(body.kind, role, MANIFOLD_CAPABILITIES);
      const spec = await PlanGeometryService.specAt(
        tx,
        planId,
        plan.current_version,
        role,
        body.version,
        body.object_id,
      );
      const [active] = (await tx.execute(sql`
        SELECT id, version, options->>'object_id' AS object_id FROM plan_exports
         WHERE plan_id = ${planId} AND kind = ${body.kind}
           AND status IN ('queued', 'preparing')`)) as unknown as {
        id: string;
        version: number;
        object_id: string | null;
      }[];
      if (active) {
        if (active.object_id === body.object_id && Number(active.version) === body.version)
          return { id: active.id, fresh: false };
        throw new ApiError('EXPORT_NOT_READY', { reason: 'another_export_running' });
      }
      const hash = await specHash(spec);
      const compiled = compilePart({ kind: 'spec', spec }, 'manifold');
      if (!compiled.job) throw new ApiError('GEOMETRY_FAILED');
      const [build] = (await tx.execute(sql`
        SELECT g.status, g.inspection, (f.id IS NOT NULL) AS has_file
          FROM geometry_jobs g
          LEFT JOIN files f ON f.id = g.glb_file_id AND f.deleted_at IS NULL
                           AND f.purpose = 'geometry_preview'
         WHERE g.plan_id = ${planId} AND g.spec_hash = ${hash} AND g.run_id IS NULL
           AND g.executor_id = ${PREVIEW_EXECUTOR}
           AND g.executor_version = ${MANIFOLD_EXECUTOR_VERSION}
           AND g.compiler_version = ${COMPILER_VERSION}
         ORDER BY (g.status = 'done' AND f.id IS NOT NULL) DESC, g.created_at DESC
         LIMIT 1`)) as unknown as PartBuildRow[];
      partBuildReady(build, compiled.job.expected);
      const options = { object_id: body.object_id, spec_hash: hash };
      const [row] = (await tx.execute(sql`
        INSERT INTO plan_exports (plan_id, version, kind, requested_by_user_id, options)
        VALUES (${planId}, ${body.version}, ${body.kind}, ${me}, ${JSON.stringify(options)}::jsonb)
        RETURNING id`)) as unknown as { id: string }[];
      return { id: row!.id, fresh: true };
    });
    if (created.fresh) {
      const data: GeomExportData = {
        export_id: created.id,
        plan_id: planId,
        plan_version: body.version,
        object_id: body.object_id,
        format: body.kind,
      };
      await this.jobs.add(GEOM_EXPORT_JOB, data, { jobId: geomExportJobId(created.id) });
    }
    return {
      status: created.fresh ? 201 : 200,
      body: await this.view(await this.row(me, planId, created.id), s.url_ttl_seconds),
    };
  }

  /** The export with a fresh signed URL while the file exists; 404 after the sweep. */
  async get(actor: UserActor, planId: string, exportId: string): Promise<PlanExport> {
    const s = await this.setting();
    return this.view(await this.row(actor.userId, planId, exportId), s.url_ttl_seconds);
  }

  /**
   * Cancels a running export (kept as `cancelled` for the sweep, so the job stops at its next
   * sheet), or removes a ready, failed or cancelled one with its file at once. A ready file
   * removed this way counts as delivered.
   */
  async remove(actor: UserActor, planId: string, exportId: string): Promise<void> {
    await this.setting();
    const me = actor.userId;
    const row = await this.row(me, planId, exportId, 'remove');
    let key: string | null = null;
    await this.db.transaction(async (tx) => {
      const [cancelled] = (await tx.execute(sql`
        UPDATE plan_exports SET status = 'cancelled', stage = 'cancelled', failure_reason = 'cancelled',
                                updated_at = now()
         WHERE id = ${row.id} AND status IN ('queued', 'preparing')
        RETURNING id`)) as unknown as { id: string }[];
      if (cancelled) return;
      // Read again under the transaction: the job may have finished since the first read.
      const [now] = (await tx.execute(sql`
        SELECT e.status, e.page_count, e.file_id, f.storage_key
          FROM plan_exports e LEFT JOIN files f ON f.id = e.file_id
         WHERE e.id = ${row.id} FOR UPDATE OF e`)) as unknown as {
        status: string;
        page_count: number | null;
        file_id: string | null;
        storage_key: string | null;
      }[];
      if (!now) return;
      await tx.execute(sql`DELETE FROM plan_exports WHERE id = ${row.id}`);
      if (now.file_id) {
        await tx.execute(
          sql`UPDATE files SET deleted_at = coalesce(deleted_at, now()) WHERE id = ${now.file_id}`,
        );
      }
      key = now.storage_key;
      if (now.status === 'ready' && !isPartKind(row.kind)) {
        await this.events.write(
          tx,
          { userId: me, role: actor.activeRole },
          'plan_sheets_delivered',
          { plan_id: planId, page_count: now.page_count ?? 0 },
        );
      }
    });
    if (key) await this.storage.remove(key);
  }
}
