import { getTableColumns } from 'drizzle-orm';
import type { Sql } from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { seed } from './migrator';
import { IE_M4_RELATION_TABLES, knowledgeRelations } from './schema';
import { createTempDatabase } from './testing/temp-database';
import {
  PROMPT_RELATIONS_MAX,
  promptRelations,
  sqlWorkflowContextLoader,
} from './workflow-context';

/** Migration 0103 and seed 103: Tatva design relations (IE-M4 table half). */
type TempDb = Awaited<ReturnType<typeof createTempDatabase>>;
let temp: TempDb;
let staffId: string;
beforeAll(async () => {
  temp = await createTempDatabase();
  const [s] = await temp.sql<{ id: string }[]>`
    INSERT INTO staff (email, name, role) VALUES ('relations@example.test', 'Relations', 'super_admin') RETURNING id`;
  staffId = s!.id;
});
afterAll(async () => temp?.drop());

/** Runs `fn` as one role inside a transaction that is rolled back. */
async function asRole<T>(role: string, fn: (tx: Sql) => Promise<T>): Promise<T> {
  let out: T;
  await temp.sql
    .begin(async (tx) => {
      await tx.unsafe(`SET LOCAL ROLE ${role}`);
      out = await fn(tx as unknown as Sql);
      throw new Error('rollback');
    })
    .catch((e: Error) => {
      if (e.message !== 'rollback') throw e;
    });
  return out!;
}

const insert = (
  tx: Sql,
  over: {
    subject_key?: string;
    object_text?: string | null;
    object_key?: string | null;
    source?: string;
    use_scope?: string;
    review_state?: string;
    reviewer?: string | null;
    explanation?: string;
  } = {},
) => {
  const objectKey = over.object_key === undefined ? null : over.object_key;
  const objectText =
    over.object_text === undefined ? (objectKey ? null : 'raw linen') : over.object_text;
  const reviewer = over.reviewer === undefined ? null : over.reviewer;
  return tx`
    INSERT INTO knowledge_relations (subject_kind, subject_key, predicate, object_kind, object_key,
                                     object_text, knowledge_type, explanation, source, use_scope,
                                     review_state, reviewed_by, reviewed_at)
    VALUES ('material', ${over.subject_key ?? 'test-wood'}, 'pairs_with',
            ${objectKey ? 'material' : null}, ${objectKey}, ${objectText}, 'design_recommendation',
            ${over.explanation ?? 'Test wood pairs with raw linen.'},
            ${over.source ?? 'packages/core/src/design-knowledge.ts#MATERIAL_CARDS.test'},
            ${over.use_scope ?? 'ai_retrieval'}, ${over.review_state ?? 'unreviewed'},
            ${reviewer}, ${reviewer ? new Date().toISOString() : null})`;
};

describe('0103 knowledge relations', () => {
  it('mirrors every column in schema.ts and is listed', async () => {
    const cols = (
      await temp.sql<{ column_name: string }[]>`
        SELECT column_name FROM information_schema.columns WHERE table_name = 'knowledge_relations'`
    )
      .map((r) => r.column_name)
      .sort();
    expect(
      Object.values(getTableColumns(knowledgeRelations))
        .map((c: { name: string }) => c.name)
        .sort(),
    ).toEqual(cols);
    expect(IE_M4_RELATION_TABLES).toEqual(['knowledge_relations']);
  });

  it('seeds the platform relations unreviewed, ai_retrieval, each with a source and explanation', async () => {
    const rows = await temp.sql<{ subject_kind: string; predicate: string; n: number }[]>`
      SELECT subject_kind, predicate, count(*)::int AS n FROM knowledge_relations
       GROUP BY subject_kind, predicate ORDER BY subject_kind, predicate`;
    const total = rows.reduce((a, r) => a + r.n, 0);
    expect(total).toBe(393);
    const [bad] = await temp.sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM knowledge_relations
       WHERE review_state <> 'unreviewed' OR use_scope <> 'ai_retrieval' OR source_kind <> 'seed'
          OR source NOT LIKE 'packages/%' OR length(btrim(explanation)) = 0 OR reviewed_by IS NOT NULL`;
    expect(bad!.n).toBe(0);
    expect(new Set(rows.map((r) => r.subject_kind))).toEqual(new Set(['material', 'style']));
    const [oak] = await temp.sql<{ object_key: string; explanation: string }[]>`
      SELECT object_key, explanation FROM knowledge_relations
       WHERE subject_kind = 'material' AND subject_key = 'oak' AND predicate = 'pairs_with'
         AND object_key = 'cane'`;
    expect(oak).toEqual({ object_key: 'cane', explanation: 'Oak pairs well with cane.' });
  });

  it('a reseed adds nothing and keeps a staff review', async () => {
    await temp.sql`
      UPDATE knowledge_relations SET review_state = 'approved', reviewed_by = ${staffId}, reviewed_at = now()
       WHERE subject_key = 'oak' AND predicate = 'finish'`;
    await seed(temp.sql);
    const [n] = await temp.sql<{ n: number }[]>`SELECT count(*)::int AS n FROM knowledge_relations`;
    expect(n!.n).toBe(393);
    const [oak] = await temp.sql<{ review_state: string }[]>`
      SELECT review_state FROM knowledge_relations WHERE subject_key = 'oak' AND predicate = 'finish'`;
    expect(oak!.review_state).toBe('approved');
    await temp.sql`
      UPDATE knowledge_relations SET review_state = 'unreviewed', reviewed_by = NULL, reviewed_at = NULL
       WHERE subject_key = 'oak' AND predicate = 'finish'`;
  });

  it('refuses ai_retrieval for a source outside the platform lists (the Drive library rule)', async () => {
    await expect(
      insert(temp.sql, { source: 'Drive material library: walnut sheet' }),
    ).rejects.toThrow(/knowledge_relations_scope_ck/);
    await temp.sql
      .begin(async (tx) => {
        await insert(tx as unknown as Sql, {
          subject_key: 'drive-ref',
          source: 'Drive material library: walnut sheet',
          use_scope: 'internal_reference',
        });
        throw new Error('rollback');
      })
      .catch((e: Error) => expect(e.message).toBe('rollback'));
  });

  it('holds the shape: one object form, an explanation, a reviewer for a review, a known predicate', async () => {
    await expect(insert(temp.sql, { object_text: null })).rejects.toThrow(
      /knowledge_relations_object_ck/,
    );
    await expect(insert(temp.sql, { object_key: 'oak', object_text: 'oak' })).rejects.toThrow(
      /knowledge_relations_object_ck/,
    );
    await expect(insert(temp.sql, { explanation: '   ' })).rejects.toThrow(
      /knowledge_relations_text_ck/,
    );
    await expect(insert(temp.sql, { review_state: 'approved' })).rejects.toThrow(
      /knowledge_relations_review_ck/,
    );
    await expect(
      temp.sql`INSERT INTO knowledge_relations (subject_kind, subject_key, predicate, object_text,
                 knowledge_type, explanation, source)
               VALUES ('material', 'oak', 'is_a_rule', 'x', 'design_recommendation', 'x.', 'packages/x')`,
    ).rejects.toThrow(/knowledge_relations_predicate_ck/);
    await expect(
      temp.sql`INSERT INTO knowledge_relations (subject_kind, subject_key, predicate, object_text,
                 knowledge_type, explanation, source)
               VALUES ('material', 'oak', 'pairs_with', 'cane', 'rule', 'x.', 'packages/x')`,
    ).rejects.toThrow(/knowledge_relations_type_ck/);
    // The seed already holds oak pairs_with cane.
    await expect(
      temp.sql`INSERT INTO knowledge_relations (subject_kind, subject_key, predicate, object_kind, object_key,
                 knowledge_type, explanation, source)
               VALUES ('material', 'oak', 'pairs_with', 'material', 'cane', 'design_recommendation', 'x.', 'packages/x')`,
    ).rejects.toThrow(/knowledge_relations_uq/);
  });
});

describe('IE-M4 promptRelations', () => {
  it('reads nothing today: every seed row is unreviewed', async () => {
    expect(
      await promptRelations(temp.sql, [
        { kind: 'material', key: 'oak' },
        { kind: 'style', key: 'japandi' },
      ]),
    ).toEqual([]);
    expect(await promptRelations(temp.sql, [])).toEqual([]);
  });

  it('reads only approved ai_retrieval rows of the asked subjects, as each runtime role', async () => {
    await temp.sql
      .begin(async (tx) => {
        const t = tx as unknown as Sql;
        await t`
        UPDATE knowledge_relations SET review_state = 'approved', reviewed_by = ${staffId}, reviewed_at = now()
         WHERE subject_kind = 'material' AND subject_key = 'oak'`;
        await t`
        UPDATE knowledge_relations SET review_state = 'rejected', reviewed_by = ${staffId}, reviewed_at = now()
         WHERE subject_key = 'oak' AND predicate = 'budget_band'`;
        await insert(t, {
          subject_key: 'oak',
          object_text: 'drive note',
          source: 'Drive material library',
          use_scope: 'internal_reference',
          review_state: 'approved',
          reviewer: staffId,
        });
        await t`
        UPDATE knowledge_relations SET review_state = 'approved', reviewed_by = ${staffId}, reviewed_at = now()
         WHERE subject_key = 'teak'`;
        await t`SAVEPOINT roles`;
        for (const role of ['tatva_app', 'tatva_ai', 'tatva_worker', 'tatva_admin']) {
          await t.unsafe(`SET LOCAL ROLE ${role}`);
          const rows = await sqlWorkflowContextLoader(t).relations([
            { kind: 'material', key: 'oak' },
          ]);
          expect(rows.length, role).toBeGreaterThan(0);
          expect(
            rows.every((r) => r.subject_key === 'oak'),
            role,
          ).toBe(true);
          expect(
            rows.some((r) => r.predicate === 'budget_band'),
            role,
          ).toBe(false);
          expect(
            rows.some((r) => r.object_text === 'drive note'),
            role,
          ).toBe(false);
          expect(
            rows.every((r) => r.explanation.length > 0 && r.source.startsWith('packages/')),
          ).toBe(true);
          await t.unsafe('RESET ROLE');
        }
        const again = await promptRelations(t, [{ kind: 'material', key: 'oak' }]);
        const first = await promptRelations(t, [{ kind: 'material', key: 'oak' }]);
        expect(again).toEqual(first);
        expect(first.length).toBeLessThanOrEqual(PROMPT_RELATIONS_MAX);
        throw new Error('rollback');
      })
      .catch((e: Error) => {
        if (e.message !== 'rollback') throw e;
      });
  });

  it('runtime roles cannot change relations; the app and admin can review', async () => {
    for (const role of ['tatva_ai', 'tatva_worker']) {
      await expect(
        asRole(role, (tx) => tx`UPDATE knowledge_relations SET review_state = 'unreviewed'`),
      ).rejects.toThrow(/permission denied/);
    }
    for (const role of ['tatva_app', 'tatva_admin']) {
      const n = await asRole(role, async (tx) => {
        const r = await tx`
          UPDATE knowledge_relations SET review_state = 'approved', reviewed_by = ${staffId}, reviewed_at = now()
           WHERE subject_key = 'oak' AND predicate = 'finish'`;
        return r.count;
      });
      expect(n, role).toBe(1);
    }
  });
});
