import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import {
  EngineeringCheckQuery,
  FurnitureStoredValue,
  deriveDesignStatus,
  type DesignApprovalInput,
  type EngineeringCheckLatest,
  type EngineeringCheckRecord,
  type EngineeringCheckRun,
  type EngineeringMethodStatus,
  type FurnitureSpecCategory,
  type ValidateProjectRequest,
} from '@tatva/contracts';
import type { DbHandle } from '@tatva/db';
import {
  ENGINEERING_CHECKS_CODE,
  roomDesignStatus,
  runEngineeringChecks,
  summariseEngineeringChecks,
  type EngineeringOutcome,
  type EngineeringSpecInput,
} from '@tatva/design';
import type { UserActor } from '../../common/access/current-user.decorator';
import { ApiError } from '../../common/errors/api-error';
import { ZodPipe } from '../../common/validation/zod.pipe';
import { DB } from '../../infra/infra.module';
import { FeatureFlagsService } from '../settings/feature-flags.service';
import { WorkspaceSpecService } from './workspace-spec.service';
import { ownProject, type ProjectRow } from './workspace-sql';

/** jsonb read through the raw client may arrive as text; this reads both. */
function json<T>(v: unknown, fallback: T): T {
  if (v === null || v === undefined) return fallback;
  if (typeof v === 'string') {
    try {
      return JSON.parse(v) as T;
    } catch {
      return fallback;
    }
  }
  return v as T;
}

const iso = (v: string | Date) => new Date(v).toISOString();

interface RecordRow {
  id: string;
  run_id: string;
  subject_kind: EngineeringCheckRecord['subject_kind'];
  subject_id: string | null;
  subject_ref: string | null;
  subject_label: string;
  subject_version: number | null;
  layer: number;
  method_id: EngineeringCheckRecord['method_id'];
  method_version: string;
  code_version: string;
  inputs: unknown;
  input_sources: unknown;
  missing: unknown;
  result: unknown;
  status: EngineeringCheckRecord['status'];
  needs_engineer: boolean;
  created_at: string | Date;
  method_status: EngineeringMethodStatus;
}

interface StoredInput {
  key: string;
  label: string;
  value: number | string | null;
  unit: EngineeringCheckRecord['inputs'][number]['unit'];
}
interface StoredSource {
  key: string;
  source: EngineeringCheckRecord['inputs'][number]['source'];
  ref: string | null;
}

/**
 * AI3-10: engineering checks on a workspace project (`POST .../validate`, `GET .../validation`).
 * Code only: no Tatva AI call. The room the Spec tab reads, the project's furniture specs and the
 * member's typed items go through `@tatva/design` runEngineeringChecks; each outcome is one
 * append-only `validation_records` row. Approvals are only read here (plain SQL); this module
 * never writes one (Tatva AI never approves, `ai-never-approves.test.ts`).
 */
@Injectable()
export class EngineeringChecksService {
  constructor(
    @Inject(DB) private readonly db: DbHandle,
    private readonly features: FeatureFlagsService,
    private readonly spec: WorkspaceSpecService,
  ) {}

  /** 404 while `validation_records` (which needs `design_spec`) is off, or for a foreign project. */
  async assertProject(actor: UserActor, projectId: string): Promise<ProjectRow> {
    await this.features.assertOn('validation_records');
    await this.features.assertOn('design_spec');
    const row = await ownProject(this.db.sql, actor.userId, projectId);
    if (!row) throw new ApiError('NOT_FOUND');
    return row;
  }

  private codeVersion(): string {
    const release = (process.env.RELEASE ?? 'local').replace(/[^\w.-]/g, '').slice(0, 8);
    return `${ENGINEERING_CHECKS_CODE}@${release || 'local'}`.slice(0, 60);
  }

  /** `POST /workspace/projects/:id/validate`: run every check, write the records, return the run. */
  async validate(
    actor: UserActor,
    project: ProjectRow,
    body: ValidateProjectRequest,
  ): Promise<EngineeringCheckRun> {
    const userId = actor.userId;
    const room = await this.spec.specRoom(userId, project);
    const specs = await this.specs(userId, project.id);
    const outcomes = runEngineeringChecks({ room, specs, items: body.items ?? [] });
    const runId = randomUUID();
    if (outcomes.length === 0) {
      // Nothing to check (no room, no spec, no typed item): nothing is recorded.
      return {
        run_id: runId,
        created_at: new Date().toISOString(),
        records: [],
        summary: { pass: 0, fail: 0, incomplete: 0, needs_engineer: 0 },
        room: null,
        design_status: deriveDesignStatus({ hasDesign: false }),
      };
    }
    const code = this.codeVersion();
    await this.db.sql.begin(async (tx) => {
      for (const o of outcomes)
        await this.insert(tx as unknown as DbHandle['sql'], userId, project.id, runId, code, o);
    });
    const run = await this.run(userId, project.id, runId);
    if (!run) throw new ApiError('INTERNAL_ERROR');
    return run;
  }

  /** `GET /workspace/projects/:id/validation`: the newest run, or null. Order: flag, owner, query. */
  async latest(
    actor: UserActor,
    projectId: string,
    rawQuery: unknown,
  ): Promise<EngineeringCheckLatest> {
    await this.assertProject(actor, projectId);
    new ZodPipe(EngineeringCheckQuery).transform(rawQuery ?? {});
    const [last] = await this.db.sql<{ run_id: string }[]>`
      SELECT run_id FROM validation_records
       WHERE project_id = ${projectId} AND owner_id = ${actor.userId}
       ORDER BY created_at DESC, id DESC LIMIT 1`;
    return { run: last ? await this.run(actor.userId, projectId, last.run_id) : null };
  }

  private async insert(
    tx: DbHandle['sql'],
    userId: string,
    projectId: string,
    runId: string,
    code: string,
    o: EngineeringOutcome,
  ) {
    const inputs: StoredInput[] = o.inputs.map((i) => ({
      key: i.key,
      label: i.label,
      value: i.value,
      unit: i.unit,
    }));
    const sources: StoredSource[] = o.inputs.map((i) => ({
      key: i.key,
      source: i.source,
      ref: i.ref,
    }));
    await tx`
      INSERT INTO validation_records (owner_id, project_id, run_id, subject_kind, subject_id, subject_ref,
                                      subject_label, subject_version, layer, method_id, method_version,
                                      code_version, inputs, input_sources, missing, result, status,
                                      needs_engineer, created_at)
      VALUES (${userId}, ${projectId}, ${runId}, ${o.subject_kind}, ${o.subject_id}, ${o.subject_ref},
              ${o.subject_label}, ${o.subject_version}, ${o.layer}, ${o.method_id}, ${o.method_version},
              ${code}, ${JSON.stringify(inputs)}::jsonb, ${JSON.stringify(sources)}::jsonb,
              ${JSON.stringify(o.missing)}::jsonb, ${JSON.stringify(o.result)}::jsonb, ${o.status}, ${o.needs_engineer}, clock_timestamp())`;
  }

  private async specs(userId: string, projectId: string): Promise<EngineeringSpecInput[]> {
    const rows = await this.db.sql<
      {
        id: string;
        version: number;
        title: string;
        category: FurnitureSpecCategory;
        dims: unknown;
        construction: unknown;
      }[]
    >`
      SELECT id, version, title, category, dims, construction FROM furniture_specs
       WHERE project_id = ${projectId} AND owner_id = ${userId} AND deleted_at IS NULL
       ORDER BY created_at DESC, id DESC LIMIT 12`;
    return rows.map((r) => ({
      id: r.id,
      version: Number(r.version),
      title: r.title,
      category: r.category,
      values: [...json<unknown[]>(r.dims, []), ...json<unknown[]>(r.construction, [])].flatMap(
        (v) => {
          const parsed = FurnitureStoredValue.safeParse(v);
          return parsed.success ? [parsed.data] : [];
        },
      ),
    }));
  }

  /**
   * The room's standing professional approval (newest first; rejections are skipped, a withdrawal
   * or supersession ends the chain), read the way the approvals service reads a chain. A
   * credential checked against the CoA register reads as an architect; any other verified
   * professional as a designer (no engineer credential is checked today).
   */
  private async approvals(roomId: string, version: number): Promise<DesignApprovalInput[]> {
    const rows = await this.db.sql<
      {
        decision: string;
        subject_version: number;
        design_scope: string | null;
        credential_ref: string | null;
      }[]
    >`
      SELECT decision, subject_version, design_scope, credential_ref FROM approvals
       WHERE subject_kind = 'design_version' AND subject_id = ${roomId} AND scope = 'design'
         AND approver_role = 'professional'
       ORDER BY decided_at DESC, id DESC LIMIT 100`;
    for (const r of rows) {
      if (r.decision === 'rejected') continue;
      if (r.decision !== 'approved' || Number(r.subject_version) !== version) return [];
      // Only a scoped approval with a staff-checked credential counts (AI3-10); the generic W0.04
      // design approval does not check verification, so it never lifts the status.
      if (!r.design_scope || !r.credential_ref) return [];
      return [
        {
          scope: r.design_scope as DesignApprovalInput['scope'],
          decision: 'approved',
          approver_role: r.credential_ref.startsWith('coa-checked:') ? 'architect' : 'designer',
        },
      ];
    }
    return [];
  }

  private async run(
    userId: string,
    projectId: string,
    runId: string,
  ): Promise<EngineeringCheckRun | null> {
    const rows = await this.db.sql<RecordRow[]>`
      SELECT r.id, r.run_id, r.subject_kind, r.subject_id, r.subject_ref, r.subject_label, r.subject_version,
             r.layer, r.method_id, r.method_version, r.code_version, r.inputs, r.input_sources, r.missing,
             r.result, r.status, r.needs_engineer, r.created_at, m.status AS method_status
        FROM validation_records r
        JOIN validation_methods m ON m.id = r.method_id AND m.version = r.method_version
       WHERE r.run_id = ${runId} AND r.project_id = ${projectId} AND r.owner_id = ${userId}
       ORDER BY r.created_at, r.id`;
    if (rows.length === 0) return null;
    const records = rows.map((r) => this.view(r));
    const roomRow = records.find((r) => r.subject_kind === 'room');
    const room =
      roomRow && roomRow.subject_id && roomRow.subject_version
        ? { design_project_id: roomRow.subject_id, version: roomRow.subject_version }
        : null;
    // Draft methods never count as a Tatva check pass (B-13), so `validation.passed` is only true
    // when every record passed and every method behind them is approved: never today.
    const passed =
      records.every((r) => r.status === 'pass') &&
      records.every((r) => r.method_status === 'approved');
    let design_status = deriveDesignStatus({
      hasDesign: records.some((r) => r.subject_kind !== 'member_item'),
      sizes: [],
    });
    if (room) {
      const [scene] = await this.db.sql<{ scene: unknown; current_version: number }[]>`
        SELECT v.scene, p.current_version FROM design_projects p
          JOIN design_versions v ON v.project_id = p.id AND v.version = ${room.version}
         WHERE p.id = ${room.design_project_id} AND p.owner_user_id = ${userId} AND p.deleted_at IS NULL`;
      if (scene) {
        const approvals = await this.approvals(room.design_project_id, room.version);
        design_status = roomDesignStatus(json(scene.scene, null), {
          approvals,
          validation: {
            passed,
            blocking_findings: records.filter((r) => r.status === 'fail').length,
          },
        });
      }
    }
    return {
      run_id: runId,
      created_at: records[0]!.created_at,
      records,
      summary: summariseEngineeringChecks(records),
      room,
      design_status,
    };
  }

  private view(r: RecordRow): EngineeringCheckRecord {
    const inputs = json<StoredInput[]>(r.inputs, []);
    const sources = new Map(json<StoredSource[]>(r.input_sources, []).map((s) => [s.key, s]));
    return {
      id: r.id,
      run_id: r.run_id,
      subject_kind: r.subject_kind,
      subject_id: r.subject_id,
      subject_ref: r.subject_ref,
      subject_label: r.subject_label,
      subject_version: r.subject_version === null ? null : Number(r.subject_version),
      layer: Number(r.layer) === 3 ? 3 : 4,
      method_id: r.method_id,
      method_version: r.method_version,
      method_status: r.method_status,
      code_version: r.code_version,
      status: r.status,
      needs_engineer: r.needs_engineer,
      inputs: inputs.map((i) => ({
        ...i,
        source: sources.get(i.key)?.source ?? null,
        ref: sources.get(i.key)?.ref ?? null,
      })),
      missing: json<string[]>(r.missing, []),
      result: json(r.result, {
        value: null,
        limit: null,
        unit: null,
        formula: null,
        note: '',
        findings: [],
      }),
      created_at: iso(r.created_at),
    };
  }
}
