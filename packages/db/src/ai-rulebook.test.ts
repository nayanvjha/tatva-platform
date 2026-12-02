import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { seed } from './migrator';
import { createTempDatabase } from './testing/temp-database';

/** Migration 0088 and seed 093: the Tatva AI rulebook (AI3-03). */
type TempDb = Awaited<ReturnType<typeof createTempDatabase>>;
let temp: TempDb;
let staffId: string;
beforeAll(async () => {
  temp = await createTempDatabase();
  const [s] = await temp.sql<{ id: string }[]>`
    INSERT INTO staff (email, name, role) VALUES ('rules@example.test', 'Rules', 'ops') RETURNING id`;
  staffId = s!.id;
});
afterAll(async () => temp?.drop());

const draft = (id: string, version: number, status = 'draft', approver: string | null = null) =>
  temp.sql`
    INSERT INTO ai_rules (id, version, domain, kind, title, value, source, basis, confidence, status,
                          source_kind, approved_by, approved_at)
    VALUES (${id}, ${version}, 'spatial', 'constraint', 'Test', '{"value_mm":500}'::jsonb, 'test',
            'assumption', 'low', ${status}::ai_rule_status, 'staff', ${approver},
            ${approver ? new Date().toISOString() : null})`;

describe('0088 ai rulebook', () => {
  it('seeds the nine live clearance rules active and the instruction and check rows as drafts', async () => {
    const rows = await temp.sql<{ kind: string; status: string; n: number }[]>`
      SELECT kind::text, status::text, count(*)::int AS n FROM ai_rules
       GROUP BY kind, status ORDER BY kind::text`;
    expect(rows).toEqual([
      // AI3-09 (seed 106): the ten FUR-* furniture range rules, drafts for staff review.
      { kind: 'check', status: 'draft', n: 10 },
      { kind: 'constraint', status: 'active', n: 9 },
      { kind: 'instruction', status: 'draft', n: 16 },
    ]);
    const [bed] = await temp.sql<{ value: unknown; confidence: string }[]>`
      SELECT value, confidence::text FROM ai_rules WHERE id = 'BED-01' AND version = 1`;
    expect(bed).toEqual({ value: { value_mm: 600, preferred_mm: 750 }, confidence: 'low' });
  });

  it('is idempotent and never undoes a staff change', async () => {
    await temp.sql`UPDATE ai_rules SET status = 'retired' WHERE id = 'LGT-BED-01' AND version = 1`;
    await seed(temp.sql);
    const [r] = await temp.sql<{ status: string }[]>`
      SELECT status::text FROM ai_rules WHERE id = 'LGT-BED-01' AND version = 1`;
    expect(r!.status).toBe('retired');
    const [n] = await temp.sql<{ n: number }[]>`SELECT count(*)::int AS n FROM ai_rules`;
    expect(n!.n).toBe(35);
  });

  it('keeps one active version per id', async () => {
    await draft('BED-01', 2, 'approved', staffId);
    await expect(
      temp.sql`UPDATE ai_rules SET status = 'active' WHERE id = 'BED-01' AND version = 2`,
    ).rejects.toThrow(/ai_rules_one_active_uq/);
    await temp.sql.begin(async (tx) => {
      await tx`UPDATE ai_rules SET status = 'retired' WHERE id = 'BED-01' AND status = 'active'`;
      await tx`UPDATE ai_rules SET status = 'active' WHERE id = 'BED-01' AND version = 2`;
    });
    const active = await temp.sql<{ version: number }[]>`
      SELECT version FROM ai_rules WHERE id = 'BED-01' AND status = 'active'`;
    expect(active).toEqual([{ version: 2 }]);
  });

  it('needs an approver for staff rows that reach approval, and a valid id', async () => {
    await expect(draft('TST-01', 1, 'approved')).rejects.toThrow(/ai_rules_approver_ck/);
    await expect(draft('TST-01', 1, 'active')).rejects.toThrow(/ai_rules_approver_ck/);
    await expect(draft('bad id', 1)).rejects.toThrow(/ai_rules_id_ck/);
    await expect(draft('TST-01', 0)).rejects.toThrow(/ai_rules_version_ck/);
    await draft('TST-01', 1);
    await expect(draft('TST-01', 1)).rejects.toThrow(/ai_rules_pk/);
  });

  it('stores test cases per rule version and checks the result word', async () => {
    const [t] = await temp.sql<{ id: string }[]>`
      INSERT INTO ai_rule_tests (rule_id, version, "case", expected)
      VALUES ('BED-01', 1, '{}'::jsonb, '{"finding": true}'::jsonb) RETURNING id`;
    expect(t!.id).toBeTruthy();
    await expect(
      temp.sql`UPDATE ai_rule_tests SET last_result = 'maybe' WHERE id = ${t!.id}`,
    ).rejects.toThrow(/ai_rule_tests_result_ck/);
    await expect(
      temp.sql`INSERT INTO ai_rule_tests (rule_id, version, "case", expected)
               VALUES ('NOPE-01', 1, '{}'::jsonb, '{}'::jsonb)`,
    ).rejects.toThrow(/ai_rule_tests_rule_fk/);
  });

  it('lets the app read and write, and the worker only read', async () => {
    const grants = await temp.sql<{ grantee: string; privilege_type: string }[]>`
      SELECT grantee, privilege_type FROM information_schema.role_table_grants
       WHERE table_name = 'ai_rules' AND grantee IN ('tatva_app', 'tatva_worker')
       ORDER BY grantee, privilege_type`;
    expect(grants).toEqual([
      { grantee: 'tatva_app', privilege_type: 'INSERT' },
      { grantee: 'tatva_app', privilege_type: 'SELECT' },
      { grantee: 'tatva_app', privilege_type: 'UPDATE' },
      { grantee: 'tatva_worker', privilege_type: 'SELECT' },
    ]);
  });
});
