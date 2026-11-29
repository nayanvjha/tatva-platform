import { Inject, Injectable } from '@nestjs/common';
import {
  CreateKnowledgeDraft,
  knowledgeContentProblem,
  knowledgeTransitionProblem,
  type AdminKnowledgeList,
  type AdminKnowledgeQuery,
  type AdminKnowledgeRow,
  type KnowledgeKind,
  type KnowledgeSourceKind,
  type KnowledgeTransitionRequest,
  type UpdateKnowledgeDraft,
} from '@tatva/contracts';
import type { DbHandle } from '@tatva/db';
import { sql, type SQL } from 'drizzle-orm';
import { AuditService } from '../../common/audit/audit.service';
import type { Tx } from '../../common/database/transaction';
import { ApiError } from '../../common/errors/api-error';
import { DB } from '../../infra/infra.module';
import { KNOWLEDGE_COLUMNS, toKnowledgeItem } from './knowledge.service';

type Raw = Record<string, unknown>;
type Actor = { staffId: string | null; reason: string };

const iso = (v: unknown): string | null =>
  v == null ? null : new Date(v as string).toISOString().replace(/\.\d{3}Z$/, '.000Z');

const ADMIN_COLUMNS = sql.raw(`${KNOWLEDGE_COLUMNS}, k.status::text AS status,
  k.source_kind::text AS source_kind, k.reviewed_by, k.reviewed_at, k.updated_at`);

function toRow(r: Raw): AdminKnowledgeRow {
  return {
    ...toKnowledgeItem(r),
    status: r.status as AdminKnowledgeRow['status'],
    source_kind: r.source_kind as AdminKnowledgeRow['source_kind'],
    reviewed_by: (r.reviewed_by as string | null) ?? null,
    reviewed_at: iso(r.reviewed_at),
    updated_at: iso(r.updated_at)!,
  };
}

/** A text[] parameter without relying on driver array binding. */
const textArray = (xs: readonly string[]) =>
  sql`ARRAY(SELECT jsonb_array_elements_text(${JSON.stringify(xs)}::jsonb))::text[]`;

const lockKey = (kind: string, key: string, region: string | null) =>
  `knowledge:${kind}:${key}:${region ?? ''}`;

function contentOk(fields: { title?: string; body?: string }) {
  for (const [path, text] of Object.entries(fields)) {
    if (text === undefined) continue;
    const problem = knowledgeContentProblem(text);
    if (problem) throw new ApiError('VALIDATION_FAILED', { fields: [{ path, rule: problem }] });
  }
}

const auditActor = (a: Actor) =>
  a.staffId
    ? ({ actorType: 'staff', actorId: a.staffId, reason: a.reason } as const)
    : ({ actorType: 'system', reason: a.reason } as const);

/**
 * AI3-04 staff knowledge console: list, versions, new draft versions, edit a draft in place, and
 * the one-step review (the rulebook order). Every write is one transaction with its `audit_log`
 * row. Activating retires the current active version of the same (kind, key, region) first.
 */
@Injectable()
export class KnowledgeAdminService {
  constructor(
    @Inject(DB) private readonly db: DbHandle,
    private readonly audit: AuditService,
  ) {}

  private async rows(where: SQL): Promise<AdminKnowledgeRow[]> {
    const raw = (await this.db.db.execute(sql`
      SELECT ${ADMIN_COLUMNS} FROM knowledge_items k WHERE ${where}
       ORDER BY k.kind, k.key, k.region NULLS FIRST, k.version DESC`)) as unknown as Raw[];
    return raw.map(toRow);
  }

  /** The latest version of every item (or every version in a status when one is given). */
  async list(q: AdminKnowledgeQuery): Promise<AdminKnowledgeList> {
    const parts = [sql`true`];
    if (q.kind) parts.push(sql`k.kind = ${q.kind}::knowledge_kind`);
    if (q.key) parts.push(sql`k.key = ${q.key}`);
    if (q.status) parts.push(sql`k.status = ${q.status}::ai_rule_status`);
    else {
      parts.push(sql`k.version = (SELECT max(m.version) FROM knowledge_items m
        WHERE m.kind = k.kind AND m.key = k.key AND m.region IS NOT DISTINCT FROM k.region)`);
    }
    return { data: await this.rows(sql.join(parts, sql` AND `)) };
  }

  /** Every version of one item, newest first; 404 when there is none. */
  async versions(
    kind: KnowledgeKind,
    key: string,
    region: string | null,
  ): Promise<AdminKnowledgeList> {
    const data = await this.rows(
      sql`k.kind = ${kind}::knowledge_kind AND k.key = ${key} AND k.region IS NOT DISTINCT FROM ${region}`,
    );
    if (!data.length) throw new ApiError('NOT_FOUND');
    return { data };
  }

  private async one(tx: Tx, id: string): Promise<AdminKnowledgeRow> {
    const [r] = (await tx.execute(sql`
      SELECT ${ADMIN_COLUMNS} FROM knowledge_items k WHERE k.id = ${id} FOR UPDATE`)) as unknown as Raw[];
    if (!r) throw new ApiError('NOT_FOUND');
    return toRow(r);
  }

  /**
   * A new draft version (the next number) of (kind, key, region). `sourceKind: 'ai'` is how an AI
   * suggestion enters: always a draft, like a staff draft.
   */
  async createDraft(
    actor: Actor,
    kind: KnowledgeKind,
    key: string,
    input: CreateKnowledgeDraft,
    sourceKind: Exclude<KnowledgeSourceKind, 'seed'> = 'staff',
  ): Promise<AdminKnowledgeRow> {
    const body = CreateKnowledgeDraft.parse(input);
    contentOk({ title: body.title, body: body.body });
    return this.db.db.transaction(async (tx) => {
      await tx.execute(
        sql`SELECT pg_advisory_xact_lock(hashtext(${lockKey(kind, key, body.region)}))`,
      );
      const [prev] = (await tx.execute(sql`
        SELECT coalesce(max(version), 0)::int AS v FROM knowledge_items
         WHERE kind = ${kind}::knowledge_kind AND key = ${key}
           AND region IS NOT DISTINCT FROM ${body.region}`)) as unknown as Raw[];
      const version = Number(prev?.v ?? 0) + 1;
      const [ins] = (await tx.execute(sql`
        INSERT INTO knowledge_items (kind, key, region, version, title, body, value, basis, source_id,
                                     tags, room_types, styles, materials, budget_band, status,
                                     source_kind, created_by)
        VALUES (${kind}::knowledge_kind, ${key}, ${body.region}, ${version}, ${body.title},
                ${body.body}, ${JSON.stringify(body.value)}::jsonb, ${body.basis}::ai_rule_basis,
                ${body.source_id}, ${textArray(body.tags)}, ${textArray(body.room_types)},
                ${textArray(body.styles)}, ${textArray(body.materials)}, ${body.budget_band},
                'draft', ${sourceKind}::ai_rule_source_kind, ${actor.staffId})
        RETURNING id`)) as unknown as Raw[];
      const id = ins!.id as string;
      await this.audit.write(tx, {
        actor: auditActor(actor),
        action: 'ai.knowledge_draft',
        entityType: 'knowledge_items',
        entityId: id,
        after: {
          kind,
          key,
          region: body.region,
          version,
          basis: body.basis,
          source_kind: sourceKind,
        },
      });
      return this.one(tx, id);
    });
  }

  /** Edits a draft in place; any other status is refused (make a new draft version instead). */
  async updateDraft(
    actor: { staffId: string; reason: string },
    id: string,
    patch: UpdateKnowledgeDraft,
  ): Promise<AdminKnowledgeRow> {
    contentOk({ title: patch.title, body: patch.body });
    return this.db.db.transaction(async (tx) => {
      const row = await this.one(tx, id);
      if (row.status !== 'draft') throw new ApiError('INVALID_STATE', { reason: 'not_draft' });
      const sets: SQL[] = [];
      if (patch.title !== undefined) sets.push(sql`title = ${patch.title}`);
      if (patch.body !== undefined) sets.push(sql`body = ${patch.body}`);
      if (patch.value !== undefined) sets.push(sql`value = ${JSON.stringify(patch.value)}::jsonb`);
      if (patch.basis !== undefined) sets.push(sql`basis = ${patch.basis}::ai_rule_basis`);
      if (patch.source_id !== undefined) sets.push(sql`source_id = ${patch.source_id}`);
      if (patch.tags !== undefined) sets.push(sql`tags = ${textArray(patch.tags)}`);
      if (patch.room_types !== undefined)
        sets.push(sql`room_types = ${textArray(patch.room_types)}`);
      if (patch.styles !== undefined) sets.push(sql`styles = ${textArray(patch.styles)}`);
      if (patch.materials !== undefined) sets.push(sql`materials = ${textArray(patch.materials)}`);
      if (patch.budget_band !== undefined) sets.push(sql`budget_band = ${patch.budget_band}`);
      await tx.execute(sql`UPDATE knowledge_items SET ${sql.join(sets, sql`, `)} WHERE id = ${id}`);
      await this.audit.write(tx, {
        actor: { actorType: 'staff', actorId: actor.staffId, reason: actor.reason },
        action: 'ai.knowledge_edit',
        entityType: 'knowledge_items',
        entityId: id,
        before: { title: row.title, body: row.body, basis: row.basis },
        after: { kind: row.kind, key: row.key, version: row.version, fields: Object.keys(patch) },
      });
      return this.one(tx, id);
    });
  }

  /** One step forward in the review order; activating retires the current active version. */
  async transition(
    actor: { staffId: string; reason: string },
    id: string,
    body: KnowledgeTransitionRequest,
  ): Promise<AdminKnowledgeRow> {
    return this.db.db.transaction(async (tx) => {
      const peek = await this.one(tx, id);
      await tx.execute(
        sql`SELECT pg_advisory_xact_lock(hashtext(${lockKey(peek.kind, peek.key, peek.region)}))`,
      );
      const row = await this.one(tx, id);
      const problem = knowledgeTransitionProblem({
        from: row.status,
        to: body.to,
        reviewedBy: body.to === 'approved' ? actor.staffId : row.reviewed_by,
        title: row.title,
        body: row.body,
      });
      if (problem) throw new ApiError('INVALID_STATE', { reason: problem });
      let retired: number | null = null;
      if (body.to === 'active') {
        const [prev] = (await tx.execute(sql`
          UPDATE knowledge_items SET status = 'retired'
           WHERE kind = ${row.kind}::knowledge_kind AND key = ${row.key}
             AND region IS NOT DISTINCT FROM ${row.region} AND status = 'active'
          RETURNING version`)) as unknown as Raw[];
        retired = prev ? Number(prev.version) : null;
      }
      if (body.to === 'approved') {
        await tx.execute(sql`
          UPDATE knowledge_items SET status = 'approved', reviewed_by = ${actor.staffId},
                 reviewed_at = now() WHERE id = ${id}`);
      } else {
        await tx.execute(sql`
          UPDATE knowledge_items SET status = ${body.to}::ai_rule_status WHERE id = ${id}`);
      }
      await this.audit.write(tx, {
        actor: { actorType: 'staff', actorId: actor.staffId, reason: actor.reason },
        action: 'ai.knowledge_status',
        entityType: 'knowledge_items',
        entityId: id,
        before: { status: row.status },
        after: {
          kind: row.kind,
          key: row.key,
          region: row.region,
          version: row.version,
          status: body.to,
          ...(retired !== null ? { retired_version: retired } : {}),
        },
      });
      return this.one(tx, id);
    });
  }
}
