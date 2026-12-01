import {
  AdminKnowledgeRelation,
  AdminKnowledgeRelationList,
  ErrorEnvelope,
} from '@tatva/contracts';
import { promptRelations } from '@tatva/db';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { WorkflowContextService } from '../src/modules/ai/workflow-context.service';
import { createHarness, type Harness } from './harness';
import { ADMIN_ORIGIN, staffSession } from './staff-session';

/**
 * IE-M4 design relations (migration 0103, seed 103): the staff read and review routes
 * `/admin/ai/knowledge/relations`, the audit row of a review, and that only an approved relation
 * is readable for a prompt.
 */
let h: Harness;
let ops: string;
let sup: string;
let support: string;
const server = () => h.app.getHttpServer();
const code = (body: unknown) => ErrorEnvelope.parse(body).error;
const REASON = 'Relation check';
const admin = (cookie: string, method: 'get' | 'post', path: string) => {
  const agent = request(server());
  const t = agent[method](`/api/v1/admin/ai/knowledge/relations${path}`)
    .set('Cookie', cookie)
    .set('Origin', ADMIN_ORIGIN);
  return method === 'get' ? t : t.set('X-Action-Reason', encodeURIComponent(REASON));
};

beforeAll(async () => {
  h = await createHarness({ valkeyDb: 13 });
  ops = await staffSession(h, 'ops-relations@tatva.test', 'ops');
  sup = await staffSession(h, 'founder-relations@tatva.test', 'super_admin');
  support = await staffSession(h, 'support-relations@tatva.test', 'support');
});
afterAll(async () => {
  await h?.close();
});

describe('IE-M4 /admin/ai/knowledge/relations', () => {
  it('lists the seeded relations for Ops, unreviewed, with explanations; Support is refused', async () => {
    const all = AdminKnowledgeRelationList.parse((await admin(ops, 'get', '').expect(200)).body);
    expect(all.data).toHaveLength(393);
    expect(all.data.every((r) => r.review_state === 'unreviewed' && r.explanation.length > 0)).toBe(
      true,
    );
    const oak = AdminKnowledgeRelationList.parse(
      (
        await admin(
          ops,
          'get',
          '?subject_kind=material&subject_key=oak&predicate=pairs_with',
        ).expect(200)
      ).body,
    ).data;
    expect(oak.length).toBeGreaterThan(0);
    expect(oak.every((r) => r.subject_key === 'oak' && r.predicate === 'pairs_with')).toBe(true);
    await admin(ops, 'get', '?predicate=is_a').expect(400);
    expect(code((await admin(support, 'get', '').expect(403)).body).code).toBe(
      'STAFF_ROLE_REQUIRED',
    );
  });

  it('Super admin reviews with an audit row; Ops cannot; only approved rows reach a prompt read', async () => {
    const [target] = AdminKnowledgeRelationList.parse(
      (
        await admin(ops, 'get', '?subject_kind=material&subject_key=teak&predicate=finish').expect(
          200,
        )
      ).body,
    ).data;
    const path = `/${target!.id}/review`;
    expect(await promptRelations(h.db.sql, [{ kind: 'material', key: 'teak' }])).toEqual([]);

    expect(
      code((await admin(ops, 'post', path).send({ to: 'approved' }).expect(403)).body).code,
    ).toBe('STAFF_ROLE_REQUIRED');
    await admin(sup, 'post', path).send({ to: 'maybe' }).expect(400);
    await request(server())
      .post(`/api/v1/admin/ai/knowledge/relations${path}`)
      .set('Cookie', sup)
      .set('Origin', ADMIN_ORIGIN)
      .send({ to: 'approved' })
      .expect(400);

    const approved = AdminKnowledgeRelation.parse(
      (await admin(sup, 'post', path).send({ to: 'approved' }).expect(200)).body,
    );
    expect(approved.review_state).toBe('approved');
    expect(approved.reviewed_by).toBeTruthy();
    expect(approved.reviewed_at).toBeTruthy();
    expect(
      code((await admin(sup, 'post', path).send({ to: 'approved' }).expect(409)).body).code,
    ).toBe('INVALID_STATE');

    const read = await promptRelations(h.db.sql, [{ kind: 'material', key: 'teak' }]);
    expect(read).toHaveLength(1);
    expect(read[0]).toMatchObject({ predicate: 'finish', explanation: target!.explanation });

    const back = AdminKnowledgeRelation.parse(
      (await admin(sup, 'post', path).send({ to: 'unreviewed' }).expect(200)).body,
    );
    expect(back).toMatchObject({
      review_state: 'unreviewed',
      reviewed_by: null,
      reviewed_at: null,
    });
    expect(await promptRelations(h.db.sql, [{ kind: 'material', key: 'teak' }])).toEqual([]);

    const audit = await h.db.sql<{ action: string; reason: string; entity_id: string }[]>`
      SELECT action, reason, entity_id FROM audit_log WHERE entity_type = 'knowledge_relations'
       ORDER BY created_at, id`;
    expect(audit.map((a) => a.action)).toEqual([
      'ai.knowledge_relation_review',
      'ai.knowledge_relation_review',
    ]);
    expect(audit.every((a) => a.reason === REASON && a.entity_id === target!.id)).toBe(true);
  });

  it('switch on end to end: an approved relation reaches the context block with its explanation', async () => {
    const ctx = h.app.get(WorkflowContextService);
    const query = { text: 'teak cabinet', materials: ['teak'] };
    const [target] = AdminKnowledgeRelationList.parse(
      (
        await admin(ops, 'get', '?subject_kind=material&subject_key=teak&predicate=finish').expect(
          200,
        )
      ).body,
    ).data;
    await h.db.sql`
      UPDATE settings SET value = '{"enabled":true,"capabilities":["design_turn"]}'::jsonb
       WHERE key = 'ai.workflows.context'`;
    try {
      // Switch on without `relations`: no relations block.
      expect((await ctx.build('design_turn', query)).block).not.toContain('<tatva_relations>');
      await h.db.sql`
        UPDATE settings SET value = '{"enabled":true,"capabilities":["design_turn"],"relations":true}'::jsonb
         WHERE key = 'ai.workflows.context'`;
      // On, but nothing approved: still no block.
      const none = await ctx.build('design_turn', query);
      expect(none.block).not.toContain('<tatva_relations>');
      expect(none.detail).toMatchObject({ relations: 0 });
      await admin(sup, 'post', `/${target!.id}/review`).send({ to: 'approved' }).expect(200);
      const on = await ctx.build('design_turn', query);
      expect(on.block).toContain('<tatva_relations>');
      expect(on.block).toContain(target!.explanation);
      expect(on.detail).toMatchObject({ relations: 1, outcome: 'ok' });
    } finally {
      await h.db.sql`
        UPDATE settings SET value = '{"enabled":false,"capabilities":[]}'::jsonb
         WHERE key = 'ai.workflows.context'`;
      await h.db.sql`
        UPDATE knowledge_relations SET review_state = 'unreviewed', reviewed_by = NULL, reviewed_at = NULL
         WHERE id = ${target!.id}`;
    }
  });

  it('returns 404 for an unknown relation', async () => {
    await admin(sup, 'post', '/00000000-0000-4000-8000-000000000000/review')
      .send({ to: 'approved' })
      .expect(404);
  });
});
