import { applyPlanCommand, createBlankPlan } from '@tatva/design';
import { createTempDatabase } from '@tatva/db/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { PlanSheetsResult } from '../src/exports/plan-sheets-pdf';
import { runDrawingIssue } from '../src/jobs/drawing-issue';
import { MemoryStorage } from './ard-helpers';

/**
 * Scenario 2 W1.09: the issued drawing prints its revision and the revision table; an approval adds
 * a stamped copy and never touches the issued file; a failed render is made again with its letter.
 */
type Temp = Awaited<ReturnType<typeof createTempDatabase>>;
let temp: Temp;
let owner: string;
let planId: string;
let projectId: string;
const storage = new MemoryStorage();
const scene = applyPlanCommand(createBlankPlan('Flat'), {
  type: 'add_rect_room',
  x_mm: 0,
  y_mm: 0,
  w_mm: 4_000,
  h_mm: 3_000,
  name: 'Living',
  room_type: 'living',
});
const texts = (r: PlanSheetsResult) => r.drawn.flatMap((d) => d.texts);

async function issue(sequence: number, revision: string, status = 'queued') {
  const [r] = await temp.sql<{ id: string }[]>`
    INSERT INTO drawing_issues (plan_id, version, home_project_id, sequence, revision, purpose, note, paper,
                                options, lint_summary, status_at_issue, issued_by, issued_by_name_snapshot,
                                render_status)
    VALUES (${planId}, 1, ${projectId}, ${sequence}, ${revision}, 'client_approval', ${`Note ${revision}`},
            'A4', '{"schedules":{"doors":true,"windows":false,"furniture":false,"materials":false}}'::jsonb,
            '{"errors":0,"warnings":2}'::jsonb, 'rule_checked', ${owner}, 'Asha Rao', ${status})
    RETURNING id`;
  return r!.id;
}

beforeAll(async () => {
  temp = await createTempDatabase();
  const [u] = await temp.sql<{ id: string }[]>`
    INSERT INTO users (phone, name, status, active_role)
    VALUES ('+919820099101', 'Asha Rao', 'active', 'homeowner') RETURNING id`;
  owner = u!.id;
  const [p] = await temp.sql<{ id: string }[]>`
    INSERT INTO home_projects (owner_user_id, name) VALUES (${owner}, 'Flat') RETURNING id`;
  projectId = p!.id;
  const [pl] = await temp.sql<{ id: string }[]>`
    INSERT INTO home_plans (owner_user_id, project_id, title, current_version)
    VALUES (${owner}, ${projectId}, 'Ground floor', 1) RETURNING id`;
  planId = pl!.id;
  await temp.sql`
    INSERT INTO home_plan_versions (plan_id, version, scene, findings, errors, warnings, status, created_by)
    VALUES (${planId}, 1, ${JSON.stringify(scene)}::jsonb, '[]'::jsonb, 0, 2, 'rule_checked', ${owner})`;
}, 120_000);
afterAll(async () => {
  await temp?.drop();
});

describe('drawing issue render (W1.09)', () => {
  let a: string;
  let b: string;

  it('AC-01 and AC-03: the issued file prints its revision line and the revision table', async () => {
    a = await issue(1, 'A', 'ready');
    b = await issue(2, 'B');
    let drawn: PlanSheetsResult | null = null;
    expect(
      await runDrawingIssue(
        { sql: temp.sql, storage, onRendered: (r) => (drawn = r) },
        { issue_id: b },
      ),
    ).toBe('ready');
    const t = texts(drawn!);
    expect(t).toContain(
      'Revision B, For client approval, plan version 1. Checks at issue: 0 errors, 2 warnings.',
    );
    expect(t).toContain('Revision table');
    for (const word of ['A', 'B', 'Note A', 'Note B', 'Not yet']) expect(t).toContain(word);
    const [row] = await temp.sql<{ render_status: string; n: number }[]>`
      SELECT render_status, (SELECT count(*)::int FROM drawing_issue_files WHERE issue_id = ${b}) AS n
        FROM drawing_issues WHERE id = ${b}`;
    expect(row).toEqual({ render_status: 'ready', n: 1 });
    // A second run does nothing: the issued file is made once.
    expect(await runDrawingIssue({ sql: temp.sql, storage }, { issue_id: b })).toBe('skipped');
  });

  it('AC-04: an approval adds a stamped copy; the issued file is byte-for-byte unchanged', async () => {
    const issuedKey = `exports/issues/${b}/issued.pdf`;
    const before = Buffer.from(storage.objects.get(issuedKey)!);
    const [ap] = await temp.sql<{ id: string }[]>`
      INSERT INTO approvals (home_project_id, subject_kind, subject_id, subject_version, scope, decision,
                             approver_user_id, approver_role, approver_name_snapshot, wording_version,
                             wording, content_hash)
      VALUES (${projectId}, 'drawing_issue', ${b}, 1, 'design', 'approved', ${owner}, 'homeowner',
              'Asha Rao', 'design-v1', 'I approve these drawings', ${'a'.repeat(64)})
      RETURNING id`;
    let drawn: PlanSheetsResult | null = null;
    expect(
      await runDrawingIssue(
        { sql: temp.sql, storage, onRendered: (r) => (drawn = r) },
        { issue_id: b, approval_id: ap!.id },
      ),
    ).toBe('ready');
    expect(texts(drawn!).some((x) => x.startsWith('Approved by Asha Rao (homeowner),'))).toBe(true);
    expect(storage.objects.get(issuedKey)!.equals(before)).toBe(true);
    const files = await temp.sql<{ role: string; approval_id: string | null }[]>`
      SELECT role, approval_id FROM drawing_issue_files WHERE issue_id = ${b} ORDER BY role`;
    expect(files).toEqual([
      { role: 'issued', approval_id: null },
      { role: 'stamped', approval_id: ap!.id },
    ]);
    // The same approval never stamps twice.
    expect(
      await runDrawingIssue({ sql: temp.sql, storage }, { issue_id: b, approval_id: ap!.id }),
    ).toBe('skipped');
    expect(a).toBeTruthy();
  });

  it('AC-10: a failed render is made again with the same revision letter', async () => {
    const c = await issue(3, 'C', 'failed');
    expect(await runDrawingIssue({ sql: temp.sql, storage }, { issue_id: c })).toBe('ready');
    const [row] = await temp.sql<{ revision: string; render_status: string }[]>`
      SELECT revision, render_status FROM drawing_issues WHERE id = ${c}`;
    expect(row).toEqual({ revision: 'C', render_status: 'ready' });
  });
});
