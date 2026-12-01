import { Inject, Injectable } from '@nestjs/common';
import type {
  AdminKnowledgeRelation,
  AdminKnowledgeRelationList,
  AdminKnowledgeRelationQuery,
  KnowledgeRelationReviewRequest,
} from '@tatva/contracts';
import type { DbHandle } from '@tatva/db';
import { sql } from 'drizzle-orm';
import { AuditService } from '../../common/audit/audit.service';
import type { Tx } from '../../common/database/transaction';
import { ApiError } from '../../common/errors/api-error';
import { DB } from '../../infra/infra.module';

type Raw = Record<string, unknown>;

const iso = (v: unknown): string | null =>
  v == null ? null : new Date(v as string).toISOString().replace(/\.\d{3}Z$/, '.000Z');

const COLUMNS = sql.raw(`r.id, r.subject_kind, r.subject_key, r.predicate, r.object_kind,
  r.object_key, r.object_text, r.maps_to_kind, r.maps_to_key, r.knowledge_type, r.condition,
  r.explanation, r.source, r.use_scope, r.review_state, r.reviewed_by, r.reviewed_at, r.updated_at`);

/** Rows a list returns at most (the seed holds 393). */
export const RELATIONS_LIST_MAX = 500;

function toRow(r: Raw): AdminKnowledgeRelation {
  return {
    id: r.id as string,
    subject_kind: r.subject_kind as AdminKnowledgeRelation['subject_kind'],
    subject_key: r.subject_key as string,
    predicate: r.predicate as AdminKnowledgeRelation['predicate'],
    object_kind: (r.object_kind as AdminKnowledgeRelation['object_kind']) ?? null,
    object_key: (r.object_key as string | null) ?? null,
    object_text: (r.object_text as string | null) ?? null,
    maps_to_kind: (r.maps_to_kind as AdminKnowledgeRelation['maps_to_kind']) ?? null,
    maps_to_key: (r.maps_to_key as string | null) ?? null,
    knowledge_type: r.knowledge_type as AdminKnowledgeRelation['knowledge_type'],
    condition: (r.condition as string | null) ?? null,
    explanation: r.explanation as string,
    source: r.source as string,
    use_scope: r.use_scope as AdminKnowledgeRelation['use_scope'],
    review_state: r.review_state as AdminKnowledgeRelation['review_state'],
    reviewed_by: (r.reviewed_by as string | null) ?? null,
    reviewed_at: iso(r.reviewed_at),
    updated_at: iso(r.updated_at)!,
  };
}

/**
 * IE-M4 staff read and review of the design relations (`knowledge_relations`, migration 0103).
 * A list reads; a review is one transaction with its `audit_log` row (the AI3-04 pattern). Only an
 * `approved` relation can reach a prompt, and only while `ai.workflows.context` has `relations` on.
 */
@Injectable()
export class KnowledgeRelationsAdminService {
  constructor(
    @Inject(DB) private readonly db: DbHandle,
    private readonly audit: AuditService,
  ) {}

  async list(q: AdminKnowledgeRelationQuery): Promise<AdminKnowledgeRelationList> {
    const parts = [sql`true`];
    if (q.subject_kind) parts.push(sql`r.subject_kind = ${q.subject_kind}`);
    if (q.subject_key) parts.push(sql`r.subject_key = ${q.subject_key}`);
    if (q.predicate) parts.push(sql`r.predicate = ${q.predicate}`);
    if (q.review_state) parts.push(sql`r.review_state = ${q.review_state}`);
    const raw = (await this.db.db.execute(sql`
      SELECT ${COLUMNS} FROM knowledge_relations r WHERE ${sql.join(parts, sql` AND `)}
       ORDER BY r.subject_kind, r.subject_key, r.predicate, r.object_kind NULLS LAST,
                r.object_key NULLS LAST, r.object_text NULLS LAST
       LIMIT ${RELATIONS_LIST_MAX}`)) as unknown as Raw[];
    return { data: raw.map(toRow) };
  }

  private async one(tx: Tx, id: string): Promise<AdminKnowledgeRelation> {
    const [r] = (await tx.execute(sql`
      SELECT ${COLUMNS} FROM knowledge_relations r WHERE r.id = ${id} FOR UPDATE`)) as unknown as Raw[];
    if (!r) throw new ApiError('NOT_FOUND');
    return toRow(r);
  }

  /** Approve, reject or return a relation to unreviewed; the reviewer is the staff member. */
  async review(
    actor: { staffId: string; reason: string },
    id: string,
    body: KnowledgeRelationReviewRequest,
  ): Promise<AdminKnowledgeRelation> {
    return this.db.db.transaction(async (tx) => {
      const row = await this.one(tx, id);
      if (row.review_state === body.to)
        throw new ApiError('INVALID_STATE', { reason: 'same_state' });
      if (body.to === 'approved' && row.use_scope !== 'ai_retrieval')
        throw new ApiError('INVALID_STATE', { reason: 'internal_reference' });
      if (body.to === 'unreviewed') {
        await tx.execute(sql`
          UPDATE knowledge_relations SET review_state = 'unreviewed', reviewed_by = NULL,
                 reviewed_at = NULL WHERE id = ${id}`);
      } else {
        await tx.execute(sql`
          UPDATE knowledge_relations SET review_state = ${body.to}, reviewed_by = ${actor.staffId},
                 reviewed_at = now() WHERE id = ${id}`);
      }
      await this.audit.write(tx, {
        actor: { actorType: 'staff', actorId: actor.staffId, reason: actor.reason },
        action: 'ai.knowledge_relation_review',
        entityType: 'knowledge_relations',
        entityId: id,
        before: { review_state: row.review_state },
        after: {
          subject: `${row.subject_kind}/${row.subject_key}`,
          predicate: row.predicate,
          review_state: body.to,
        },
      });
      return this.one(tx, id);
    });
  }
}
