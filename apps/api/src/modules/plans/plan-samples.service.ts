import { Inject, Injectable } from '@nestjs/common';
import type { SpecSample, SpecSampleRecordIn, SpecSampleState } from '@tatva/contracts';
import type { DbHandle } from '@tatva/db';
import { sql } from 'drizzle-orm';
import type { UserActor } from '../../common/access/current-user.decorator';
import { AuditService } from '../../common/audit/audit.service';
import type { Tx } from '../../common/database/transaction';
import { ApiError } from '../../common/errors/api-error';
import { DB } from '../../infra/infra.module';
import { FilesService } from '../files/files.service';
import { NTF } from '../notifications/catalogue';
import { NotificationService } from '../notifications/notification.service';
import { FeatureFlagsService } from '../settings/feature-flags.service';
import { planAccess, roleCan } from './plan-access';
import { PlansService } from './plans.service';
import { lineFacts, lineHash } from './spec-line-hash';

type Runner = Pick<Tx, 'execute'>;

const TS = (col: string) =>
  sql.raw(`to_char(${col} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`);

interface SampleRow {
  id: string;
  line_id: string;
  file_id: string | null;
  note: string | null;
  batch_ref: string | null;
  content_hash: string | null;
  reject_reason: string | null;
  requested_at: string;
  recorded_at: string | null;
  a_id: string | null;
  a_decision: 'approved' | 'rejected' | null;
  a_name: string | null;
  a_at: string | null;
  a_hash: string | null;
}

/** The newest sample of each line asked for (or of the plan), with its decision row if any. */
const sampleSelect = (where: ReturnType<typeof sql>) => sql`
  SELECT DISTINCT ON (ss.line_id) ss.id, ss.line_id, ss.file_id, ss.note, ss.batch_ref,
         ss.content_hash, ss.reject_reason, ${TS('ss.requested_at')} AS requested_at,
         ${TS('ss.recorded_at')} AS recorded_at,
         a.id AS a_id, a.decision AS a_decision, a.approver_name_snapshot AS a_name,
         ${TS('a.decided_at')} AS a_at, a.content_hash AS a_hash
    FROM spec_samples ss
    LEFT JOIN LATERAL (
      SELECT id, decision, approver_name_snapshot, decided_at, content_hash FROM approvals
       WHERE subject_kind = 'sample' AND subject_id = ss.id AND scope = 'material'
         AND decision IN ('approved', 'rejected')
       ORDER BY decided_at DESC, id DESC LIMIT 1) a ON true
   WHERE ${where}
   ORDER BY ss.line_id, ss.created_at DESC, ss.id DESC`;

function stateOf(r: SampleRow): Exclude<SpecSampleState, 'none'> {
  if (!r.recorded_at) return 'requested';
  if (r.a_decision === 'approved') return 'approved';
  if (r.a_decision === 'rejected') return 'rejected';
  return 'recorded';
}

/**
 * Scenario 2 W3.02: physical samples of specification lines. A writer of the plan (owner or editor)
 * requests a sample and records its photo; the homeowner (the home project's owner) decides through
 * the shared approvals record (`ApprovalsService`, subject `sample`, scope `material`), which locks
 * the line on approval. A line locks only with an approved sample of exactly what it names now
 * (`SPEC_SAMPLE_REQUIRED`). Behind `features.plan_specification`. Tatva AI never reaches this file
 * and never reads a sample photo (D-RW-01).
 */
@Injectable()
export class PlanSamplesService {
  constructor(
    @Inject(DB) private readonly handle: DbHandle,
    private readonly plans: PlansService,
    private readonly flags: FeatureFlagsService,
    private readonly audit: AuditService,
    private readonly files: FilesService,
    private readonly notifications: NotificationService,
  ) {}

  private async on() {
    await this.plans.assertOn();
    await this.flags.assertOn('plan_specification', () => new ApiError('NOT_FOUND'));
  }

  private async view(
    reader: string,
    r: SampleRow,
    currentHash: string | null,
  ): Promise<SpecSample> {
    let photo: { url: string; path: string } | null = null;
    if (r.file_id)
      photo = await this.files.readerLink(reader, r.file_id, 'display').catch(() => null);
    return {
      id: r.id,
      line_id: r.line_id,
      state: stateOf(r),
      requested_at: r.requested_at,
      recorded_at: r.recorded_at,
      note: r.note,
      batch_ref: r.batch_ref,
      photo_url: photo?.url ?? null,
      photo_path: photo?.path ?? null,
      stale: r.content_hash !== null && currentHash !== null && r.content_hash !== currentHash,
      reject_reason: r.reject_reason,
      approval:
        r.a_id && r.a_decision
          ? {
              id: r.a_id,
              decision: r.a_decision,
              approver_name: r.a_name ?? '',
              decided_at: r.a_at!,
              content_hash: r.a_hash!,
            }
          : null,
    };
  }

  /**
   * The newest sample of every line of a plan, for the specification list (the caller has already
   * checked the plan read). `hashes` maps each line id to its current content hash.
   */
  async forPlan(
    reader: string,
    planId: string,
    hashes: Map<string, string>,
  ): Promise<Map<string, SpecSample>> {
    const rows = (await this.handle.db.execute(
      sampleSelect(sql`ss.plan_id = ${planId}`),
    )) as unknown as SampleRow[];
    const out = new Map<string, SpecSample>();
    for (const r of rows)
      out.set(r.line_id, await this.view(reader, r, hashes.get(r.line_id) ?? null));
    return out;
  }

  private static async newest(tx: Runner, lineId: string): Promise<SampleRow | null> {
    const [r] = (await tx.execute(
      sampleSelect(sql`ss.line_id = ${lineId}`),
    )) as unknown as SampleRow[];
    return r ?? null;
  }

  /** Loads the plan for a write (owner or editor) and the line of that plan, both locked. */
  private static async writable(tx: Tx, me: string, planId: string, lineId: string) {
    const { plan, role } = await planAccess(tx, me, planId, 'read', true);
    if (!roleCan(role, 'write')) throw new ApiError('FORBIDDEN');
    const line = await lineFacts(tx, lineId, true);
    if (!line || line.plan_id !== planId) throw new ApiError('NOT_FOUND');
    return { plan, line };
  }

  /** `POST .../lines/:lineId/samples`: ask for a sample (answers the open one when one waits). */
  async request(actor: UserActor, planId: string, lineId: string): Promise<SpecSample> {
    await this.on();
    const me = actor.userId;
    const out = await this.handle.db.transaction(async (tx) => {
      const { plan, line } = await PlanSamplesService.writable(tx, me, planId, lineId);
      if (!plan.project_id) throw new ApiError('SAMPLE_NO_PROJECT');
      if (line.state === 'locked') throw new ApiError('SPEC_LOCKED');
      const hash = lineHash(line);
      const last = await PlanSamplesService.newest(tx, lineId);
      if (last) {
        const state = stateOf(last);
        if (state === 'requested') return { row: last, hash };
        const stale = last.content_hash !== hash;
        if (state === 'recorded' && !stale) throw new ApiError('SAMPLE_PENDING');
        if (state === 'approved' && !stale) throw new ApiError('SAMPLE_DECIDED');
      }
      const [made] = (await tx.execute(sql`
        INSERT INTO spec_samples (line_id, plan_id, requested_by, requested_at, created_at)
        VALUES (${lineId}, ${planId}, ${me}, clock_timestamp(), clock_timestamp())
        RETURNING id`)) as unknown as { id: string }[];
      await this.audit.write(tx, {
        actor: { actorType: 'user', actorId: me },
        action: 'plan.sample_request',
        entityType: 'home_plan',
        entityId: planId,
        after: { line_id: lineId, sample_id: made!.id },
      });
      return { row: (await PlanSamplesService.newest(tx, lineId))!, hash };
    });
    return this.view(me, out.row, out.hash);
  }

  /**
   * `PUT .../samples/:sampleId/record`: the photo, note and batch reference, written once. The same
   * file again answers the recorded sample (AC-07); another file is `SAMPLE_ALREADY_RECORDED`. The
   * photo must be the caller's own live `spec_sample` upload (`FILE_NOT_ALLOWED`). Tells the
   * project owner a sample waits for them (NTF-91).
   */
  async record(
    actor: UserActor,
    planId: string,
    lineId: string,
    sampleId: string,
    body: SpecSampleRecordIn,
  ): Promise<SpecSample> {
    await this.on();
    const me = actor.userId;
    const out = await this.handle.db.transaction(async (tx) => {
      const { plan, line } = await PlanSamplesService.writable(tx, me, planId, lineId);
      const [sample] = (await tx.execute(sql`
        SELECT id, file_id, recorded_at FROM spec_samples
         WHERE id = ${sampleId} AND line_id = ${lineId} AND plan_id = ${planId}
           FOR UPDATE`)) as unknown as {
        id: string;
        file_id: string | null;
        recorded_at: string | null;
      }[];
      if (!sample) throw new ApiError('NOT_FOUND');
      const hash = lineHash(line);
      if (sample.recorded_at) {
        if (sample.file_id === body.file_id) {
          const rows = (await tx.execute(
            sampleSelect(sql`ss.id = ${sampleId}`),
          )) as unknown as SampleRow[];
          return { row: rows[0]!, hash };
        }
        throw new ApiError('SAMPLE_ALREADY_RECORDED');
      }
      if (line.state === 'locked') throw new ApiError('SPEC_LOCKED');
      const [file] = (await tx.execute(sql`
        SELECT id FROM files
         WHERE id = ${body.file_id} AND owner_user_id = ${me} AND purpose::text = 'spec_sample'
           AND deleted_at IS NULL AND upload_completed_at IS NOT NULL`)) as unknown as {
        id: string;
      }[];
      if (!file) throw new ApiError('FILE_NOT_ALLOWED');
      await tx.execute(sql`
        UPDATE spec_samples SET file_id = ${body.file_id}, recorded_by = ${me},
               recorded_at = clock_timestamp(), note = ${body.note ?? null},
               batch_ref = ${body.batch_ref ?? null}, content_hash = ${hash}
         WHERE id = ${sampleId}`);
      await this.audit.write(tx, {
        actor: { actorType: 'user', actorId: me },
        action: 'plan.sample_record',
        entityType: 'home_plan',
        entityId: planId,
        after: { line_id: lineId, sample_id: sampleId, content_hash: hash },
      });
      const [owner] = (await tx.execute(sql`
        SELECT owner_user_id FROM home_projects WHERE id = ${plan.project_id}`)) as unknown as {
        owner_user_id: string;
      }[];
      if (owner && owner.owner_user_id !== me)
        await this.notifications.emit(tx, {
          userId: owner.owner_user_id,
          copy: NTF.sampleToApprove(plan.title, planId),
          entity: { type: 'home_plan', id: planId },
          dedupeKey: `sample:${sampleId}:recorded`,
          actorUserId: me,
        });
      const rows = (await tx.execute(
        sampleSelect(sql`ss.id = ${sampleId}`),
      )) as unknown as SampleRow[];
      return { row: rows[0]!, hash };
    });
    return this.view(me, out.row, out.hash);
  }

  /**
   * `POST .../lines/:lineId/lock`: a writer locks a line whose newest sample was approved for
   * exactly what the line names now (else `SPEC_SAMPLE_REQUIRED`). The homeowner's approval locks
   * the line already, so this answers a locked line as it is.
   */
  async lock(actor: UserActor, planId: string, lineId: string): Promise<void> {
    await this.on();
    const me = actor.userId;
    await this.handle.db.transaction(async (tx) => {
      const { plan, line } = await PlanSamplesService.writable(tx, me, planId, lineId);
      if (line.state === 'locked') return;
      const last = await PlanSamplesService.newest(tx, lineId);
      if (!last || stateOf(last) !== 'approved' || last.content_hash !== lineHash(line))
        throw new ApiError('SPEC_SAMPLE_REQUIRED');
      await tx.execute(sql`
        UPDATE spec_items SET state = 'locked', locked_at_version = ${Math.max(plan.current_version, 1)},
               updated_at = clock_timestamp()
         WHERE id = ${lineId}`);
      await this.audit.write(tx, {
        actor: { actorType: 'user', actorId: me },
        action: 'plan.spec_line_lock',
        entityType: 'home_plan',
        entityId: planId,
        after: { line_id: lineId, sample_id: last.id },
      });
    });
  }

  /** True when the line has any sample (it is then never removed: `SPEC_HAS_SAMPLES`). */
  static async hasSamples(tx: Runner, lineId: string): Promise<boolean> {
    const [r] = (await tx.execute(sql`
      SELECT 1 AS ok FROM spec_samples WHERE line_id = ${lineId} LIMIT 1`)) as unknown as {
      ok: number;
    }[];
    return !!r;
  }
}
