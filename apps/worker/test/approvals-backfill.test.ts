import { createHash, randomUUID } from 'node:crypto';
import {
  canonicalJson,
  estimateSnapshot,
  executionSnapshot,
  planQuoteSnapshot,
  redesignSnapshot,
} from '@tatva/core';
import { createTempDatabase } from '@tatva/db/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runApprovalsBackfill } from '../src/content/approvals-backfill';

/**
 * Scenario 2 W0.04: decisions made before the approvals record become `backfilled` rows: an
 * accepted estimate, an accepted plan quote, a completed execution approval (one row per party) and
 * a current redesign approval. Dry-run writes nothing; a re-run is idempotent; each hash equals the
 * one the API's flow writes for the same subject (the shared `@tatva/core` builders).
 */
type Temp = Awaited<ReturnType<typeof createTempDatabase>>;
let temp: Temp;
let n = 0;
const hash = (v: unknown) => createHash('sha256').update(canonicalJson(v)).digest('hex');
const QUOTE_HASH = 'e'.repeat(64);

beforeAll(async () => {
  temp = await createTempDatabase();
});
afterAll(async () => {
  await temp?.drop();
});

async function user(name: string) {
  n += 1;
  const [u] = await temp.sql<{ id: string }[]>`
    INSERT INTO users (phone, name, status, active_role)
    VALUES (${`+9198200${String(n).padStart(5, '0')}`}, ${name}, 'active', 'homeowner') RETURNING id`;
  return u!.id;
}
const count = async () =>
  (await temp.sql<{ n: number }[]>`SELECT count(*)::int AS n FROM approvals`)[0]!.n;

describe('approvals backfill', () => {
  let projectId: string;
  let jobId: string;
  let quoteId: string;
  let planId: string;
  let designId: string;
  let versionId: string;
  let fileId: string;

  beforeAll(async () => {
    const ho = await user('Asha Rao');
    const proUser = await user('Ankit Sharma');
    const [cat] = await temp.sql<
      { id: string }[]
    >`SELECT id FROM categories WHERE slug = 'painters'`;
    const [pro] = await temp.sql<{ id: string }[]>`
      INSERT INTO professionals (user_id, slug, display_name, primary_category_id)
      VALUES (${proUser}, 'ankit-w004', 'Ankit Sharma', ${cat!.id}) RETURNING id`;
    projectId = (
      await temp.sql<{ id: string }[]>`
        INSERT INTO home_projects (owner_user_id, name) VALUES (${ho}, 'Flat') RETURNING id`
    )[0]!.id;
    const [c] = await temp.sql<{ id: string }[]>`
      INSERT INTO conversations (homeowner_user_id, professional_id, status, first_reply_at)
      VALUES (${ho}, ${pro!.id}, 'active', now()) RETURNING id`;
    // An accepted estimate.
    jobId = (
      await temp.sql<{ id: string }[]>`
        INSERT INTO projects (conversation_id, homeowner_user_id, professional_id, title, created_by_user_id,
                              home_project_id, status, accepted_estimate_version, accepted_at)
        VALUES (${c!.id}, ${ho}, ${pro!.id}, 'Kitchen', ${proUser}, ${projectId}, 'active', 1, now())
        RETURNING id`
    )[0]!.id;
    await temp.sql`
      INSERT INTO project_estimates (project_id, version, status, total_paise, sent_at, decided_at, decided_by_user_id)
      VALUES (${jobId}, 1, 'accepted', 120000, now(), now(), ${ho})`;
    // A plan at version 1 with an accepted quote and a completed execution approval.
    planId = (
      await temp.sql<{ id: string }[]>`
        INSERT INTO home_plans (owner_user_id, project_id, title, current_version)
        VALUES (${ho}, ${projectId}, 'Ground floor', 1) RETURNING id`
    )[0]!.id;
    await temp.sql`
      INSERT INTO home_plan_versions (plan_id, version, scene, findings, errors, warnings, status, created_by)
      VALUES (${planId}, 1, '{}'::jsonb, '[]'::jsonb, 0, 0, 'user_edited', ${ho})`;
    quoteId = (
      await temp.sql<{ id: string }[]>`
        INSERT INTO plan_quotes (plan_id, plan_version, pro_document_version, conversation_id, professional_id,
                                 professional_name_snapshot, title_snapshot, body_snapshot, totals_snapshot,
                                 snapshot_hash, status, accepted_at, linked_by_user_id)
        VALUES (${planId}, 1, 1, ${c!.id}, ${pro!.id}, 'Ankit Sharma', 'Kitchen quote', '{}'::jsonb, '{}'::jsonb,
                ${QUOTE_HASH}, 'accepted', now(), ${ho})
        RETURNING id`
    )[0]!.id;
    await temp.sql`
      INSERT INTO plan_quote_acceptances (quote_id, action, by_user_id, wording_version, wording, snapshot_hash)
      VALUES (${quoteId}, 'accepted', ${ho}, 'qa-1', 'I accept this quotation.', ${QUOTE_HASH})`;
    await temp.sql`
      INSERT INTO execution_approvals (plan_id, version, owner_user_id, owner_name_snapshot, owner_approved_at,
                                       reviewer_user_id, reviewer_name_snapshot, reviewer_approved_at,
                                       wording_version, completed_at)
      VALUES (${planId}, 1, ${ho}, 'Asha Rao', now(), ${proUser}, 'Ankit Sharma', now(),
              'draft-counsel-2026-11-16', now())`;
    // A current redesign approval.
    designId = (
      await temp.sql<{ id: string }[]>`
        INSERT INTO design_projects (owner_user_id, title, room_type, home_project_id)
        VALUES (${ho}, 'Bedroom', 'bedroom', ${projectId}) RETURNING id`
    )[0]!.id;
    fileId = randomUUID();
    await temp.sql`
      INSERT INTO files (id, owner_user_id, purpose, storage_key, mime, size_bytes, upload_completed_at)
      VALUES (${fileId}, ${ho}, 'ai_input', ${`incoming/${fileId}`}, 'image/jpeg', 10, now())`;
    versionId = (
      await temp.sql<{ id: string }[]>`
        INSERT INTO redesign_versions (project_id, user_id, number, kind, file_id, original_file_id, made_with_ai)
        VALUES (${designId}, ${ho}, 1, 'original', ${fileId}, ${fileId}, false) RETURNING id`
    )[0]!.id;
    await temp.sql`
      UPDATE design_projects SET approved_redesign_version_id = ${versionId}, approved_by_user_id = ${ho},
                                 approved_at = now() WHERE id = ${designId}`;
  });

  it('dry-run counts and writes nothing; the stored mode is dry_run (seed 097)', async () => {
    const before = await count();
    const r = await runApprovalsBackfill(temp.sql, { mode: 'dry_run' });
    expect(r).toEqual({ mode: 'dry_run', estimates: 1, quotes: 1, executions: 2, redesigns: 1 });
    expect(await count()).toBe(before);
    expect((await runApprovalsBackfill(temp.sql)).mode).toBe('dry_run');
  });

  it('live writes backfilled rows whose hashes equal the live builders; a re-run adds nothing', async () => {
    await runApprovalsBackfill(temp.sql, { mode: 'live' });
    const rows = await temp.sql<
      {
        kind: string;
        role: string;
        hash: string;
        backfilled: boolean;
        decision: string;
        hp: string | null;
        wording_version: string;
      }[]
    >`
      SELECT subject_kind AS kind, approver_role AS role, content_hash AS hash, backfilled, decision,
             home_project_id AS hp, wording_version
        FROM approvals ORDER BY subject_kind, approver_role`;
    expect(rows.map((x) => [x.kind, x.role, x.decision, x.backfilled, x.hp])).toEqual([
      ['estimate', 'homeowner', 'approved', true, projectId],
      ['execution', 'homeowner', 'approved', true, projectId],
      ['execution', 'professional', 'approved', true, projectId],
      ['plan_quote', 'homeowner', 'approved', true, projectId],
      ['redesign', 'homeowner', 'approved', true, projectId],
    ]);
    const byKind = (k: string) => rows.find((r) => r.kind === k)!;
    expect(byKind('estimate').hash).toBe(
      hash(
        estimateSnapshot({
          job_id: jobId,
          version: 1,
          total_paise: 120000,
          design_project_id: null,
          design_version: null,
          board_id: null,
        }),
      ),
    );
    expect(byKind('plan_quote')).toMatchObject({
      wording_version: 'qa-1',
      hash: hash(
        planQuoteSnapshot({
          quote_id: quoteId,
          plan_id: planId,
          plan_version: 1,
          snapshot_hash: QUOTE_HASH,
        }),
      ),
    });
    expect(byKind('execution').hash).toBe(
      hash(executionSnapshot({ plan_id: planId, version: 1, review_id: null })),
    );
    expect(byKind('redesign').hash).toBe(
      hash(
        redesignSnapshot({
          design_project_id: designId,
          version_id: versionId,
          number: 1,
          file_id: fileId,
        }),
      ),
    );
    const audits = await temp.sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM audit_log WHERE action = 'approval.backfill'`;
    expect(audits[0]!.n).toBe(5);
    const again = await runApprovalsBackfill(temp.sql, { mode: 'live' });
    expect(again).toEqual({ mode: 'live', estimates: 0, quotes: 0, executions: 0, redesigns: 0 });
    expect(await count()).toBe(5);
  });
});
