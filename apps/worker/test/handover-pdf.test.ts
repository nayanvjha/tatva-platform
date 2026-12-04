import { createHash } from 'node:crypto';
import { createTempDatabase } from '@tatva/db/testing';
import { loadHandoverRecord } from '@tatva/db';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  HANDOVER_COUNSEL_PLACEHOLDER,
  renderHandoverPdf,
  type HandoverPdfResult,
} from '../src/exports/handover-pdf';
import { loadFonts } from '../src/jobs/board-export';
import {
  packDay,
  runnerOfSql,
  runProjectExport,
  runProjectExportSweep,
} from '../src/jobs/project-export';
import { MemoryStorage } from './ard-helpers';

/**
 * Scenario 2 W4.02: the handover pack. The renderer prints every section with the no-money line on
 * every page and no amount; the job stores the PDF with its SHA-256, marks the export ready and tells
 * the requester (AC-06); a render that fails twice and then succeeds leaves one ready export (AC-07).
 */
type Temp = Awaited<ReturnType<typeof createTempDatabase>>;
let temp: Temp;
let homeowner: string;
let proUser: string;
let projectId: string;
const storage = new MemoryStorage();

async function newExport(): Promise<string> {
  const [e] = await temp.sql<{ id: string }[]>`
    INSERT INTO project_exports (project_id, requested_by_user_id)
    VALUES (${projectId}, ${homeowner}) RETURNING id`;
  return e!.id;
}

beforeAll(async () => {
  temp = await createTempDatabase();
  const sql = temp.sql;
  const [h] = await sql<{ id: string }[]>`
    INSERT INTO users (phone, name, status) VALUES ('+919041099001', 'Neha Jain', 'active') RETURNING id`;
  homeowner = h!.id;
  const [u] = await sql<{ id: string }[]>`
    INSERT INTO users (phone, name, status) VALUES ('+919041099002', 'Ankit Sharma', 'active') RETURNING id`;
  proUser = u!.id;
  const [category] = await sql<{ id: string }[]>`SELECT id FROM categories WHERE slug = 'painters'`;
  const [pro] = await sql<{ id: string }[]>`
    INSERT INTO professionals (user_id, slug, display_name, primary_category_id)
    VALUES (${proUser}, 'ankit-w402', 'Ankit Sharma', ${category!.id}) RETURNING id`;
  const [c] = await sql<{ id: string }[]>`
    INSERT INTO conversations (homeowner_user_id, professional_id, status, first_reply_at)
    VALUES (${homeowner}, ${pro!.id}, 'active', now()) RETURNING id`;
  const [p] = await sql<{ id: string }[]>`
    INSERT INTO projects (conversation_id, homeowner_user_id, professional_id, title, created_by_user_id,
                          professional_name)
    VALUES (${c!.id}, ${homeowner}, ${pro!.id}, 'Kitchen and living room', ${proUser}, 'Sharma Interiors')
    RETURNING id`;
  projectId = p!.id;
  await sql`INSERT INTO project_estimates (project_id, version) VALUES (${projectId}, 1)`;
  for (const [no, label] of [
    [1, 'Base cabinet'],
    [2, 'Wall putty and two coats'],
  ] as const)
    await sql`
      INSERT INTO project_estimate_lines (project_id, version, line_no, label, quantity, unit, rate_paise,
                                         amount_paise, room)
      VALUES (${projectId}, 1, ${no}, ${label}, 2, 'nos', 50000, 100000, 'Kitchen')`;
  await sql`UPDATE project_estimates SET status = 'sent', sent_at = now() WHERE project_id = ${projectId}`;
  await sql`UPDATE project_estimates SET status = 'accepted', decided_at = now(), decided_by_user_id = ${homeowner}
             WHERE project_id = ${projectId}`;
  await sql`UPDATE projects SET status = 'handover', accepted_estimate_version = 1, accepted_at = now(),
                                handover_requested_at = now(),
                                handover_note = 'Wipe the shutters with a dry cloth. Hinges carry a one-year warranty.'
             WHERE id = ${projectId}`;
  await sql`
    INSERT INTO project_handover_lines (project_id, line_key, estimate_version, result, note, checked_at)
    SELECT project_id, line_key, 1,
           CASE line_no WHEN 1 THEN 'as_agreed' END,
           NULL,
           CASE line_no WHEN 1 THEN now() END
      FROM project_estimate_lines WHERE project_id = ${projectId} AND version = 1`;
}, 120_000);
afterAll(async () => {
  await temp?.drop();
});

describe('handover pack PDF (W4.02)', () => {
  it('prints every section, the no-money line on every page and no amount', async () => {
    const record = await loadHandoverRecord(runnerOfSql(temp.sql), projectId);
    expect(record).not.toBeNull();
    const r = await renderHandoverPdf(
      { record: record!, date: '4 Dec 2026', day: packDay },
      loadFonts(),
    );
    expect(r.bytes.byteLength).toBeGreaterThan(1000);
    expect(Buffer.from(r.bytes.slice(0, 5)).toString()).toBe('%PDF-');
    expect(r.pageCount).toBeGreaterThanOrEqual(1);
    expect(r.noMoneyPages).toBe(r.pageCount);
    const all = r.texts.join('\n');
    for (const s of [
      'Handover pack',
      'Between Neha Jain and Sharma Interiors.',
      'Line check (1 of 2 checked)',
      'Outstanding items',
      'Approvals',
      'Documents shared',
      'Snags and issues',
      'Milestones',
      'Care and warranty notes',
      'Wipe the shutters with a dry cloth. Hinges carry a one-year warranty.',
      record!.no_money_line,
      HANDOVER_COUNSEL_PLACEHOLDER,
    ])
      expect(all).toContain(s);
    expect(all).toMatch(/1\. Base cabinet: 2 Nos?\. As agreed\./i);
    expect(all).toContain('Line not checked yet: Wall putty and two coats');
    expect(all).not.toMatch(/₹|Rs\.?\s?\d|paise|1,000/);
    expect(all).not.toContain('\u2014');
  });

  it('AC-06: the job stores the PDF with its SHA-256, marks it ready and tells the requester', async () => {
    const id = await newExport();
    let drawn: HandoverPdfResult | null = null;
    expect(
      await runProjectExport({ sql: temp.sql, storage, onRendered: (r) => (drawn = r) }, id, {
        final: false,
      }),
    ).toBe('ready');
    const [e] = await temp.sql<
      {
        status: string;
        stage: string;
        content_hash: string;
        page_count: number;
        byte_size: number;
        file_id: string;
      }[]
    >`SELECT status, stage, content_hash, page_count, byte_size, file_id FROM project_exports WHERE id = ${id}`;
    expect(e).toMatchObject({ status: 'ready', stage: 'ready', page_count: drawn!.pageCount });
    const stored = storage.objects.get(`exports/projects/${id}.pdf`);
    expect(stored).toBeDefined();
    expect(e!.content_hash).toBe(createHash('sha256').update(stored!).digest('hex'));
    expect(e!.byte_size).toBe(stored!.byteLength);
    const [f] = await temp.sql<{ owner_user_id: string; purpose: string; mime: string }[]>`
      SELECT owner_user_id, purpose::text, mime FROM files WHERE id = ${e!.file_id}`;
    expect(f).toEqual({
      owner_user_id: homeowner,
      purpose: 'project_export',
      mime: 'application/pdf',
    });
    const notes = await temp.sql<{ event_code: string; event_group: string; deep_link: string }[]>`
      SELECT event_code, event_group::text, deep_link FROM notifications
       WHERE user_id = ${homeowner} AND dedupe_key = ${`ntf40:${id}`}`;
    expect(notes).toEqual([
      {
        event_code: 'NTF-40',
        event_group: 'messages',
        deep_link: `/record/${projectId}/handover`,
      },
    ]);
    // A repeat run of the same job does nothing more.
    expect(await runProjectExport({ sql: temp.sql, storage }, id)).toBe('skipped');
    expect(
      await temp.sql`SELECT 1 FROM notifications WHERE dedupe_key = ${`ntf40:${id}`}`,
    ).toHaveLength(1);
  });

  it('AC-07: two failed renders then a good one leave one ready export and no failure', async () => {
    await temp.sql`UPDATE project_exports SET status = 'failed', stage = 'failed', error_code = 'stuck'
                    WHERE project_id = ${projectId} AND status IN ('queued', 'rendering')`;
    const id = await newExport();
    let calls = 0;
    const flaky: typeof renderHandoverPdf = async (input, fonts) => {
      calls += 1;
      if (calls < 3) throw new Error('render boom');
      return renderHandoverPdf(input, fonts);
    };
    const deps = { sql: temp.sql, storage, render: flaky };
    await expect(runProjectExport(deps, id, { final: false })).rejects.toThrow('render boom');
    const [mid] = await temp.sql<{ status: string; error_code: string | null }[]>`
      SELECT status, error_code FROM project_exports WHERE id = ${id}`;
    expect(mid).toEqual({ status: 'queued', error_code: null });
    await expect(runProjectExport(deps, id, { final: false })).rejects.toThrow('render boom');
    expect(await runProjectExport(deps, id, { final: true })).toBe('ready');
    const rows = await temp.sql<{ status: string }[]>`
      SELECT status FROM project_exports WHERE id = ${id}`;
    expect(rows).toEqual([{ status: 'ready' }]);
    expect(
      await temp.sql`SELECT 1 FROM notifications WHERE dedupe_key = ${`ntf40:${id}`}`,
    ).toHaveLength(1);
  });

  it('a failed last attempt marks the export failed with render', async () => {
    const id = await newExport();
    const broken: typeof renderHandoverPdf = () => Promise.reject(new Error('render boom'));
    await expect(
      runProjectExport({ sql: temp.sql, storage, render: broken }, id, { final: true }),
    ).rejects.toThrow('render boom');
    const [e] = await temp.sql<{ status: string; error_code: string }[]>`
      SELECT status, error_code FROM project_exports WHERE id = ${id}`;
    expect(e).toEqual({ status: 'failed', error_code: 'render' });
  });

  it('a job back in progress fails with project_gone, and the sweep marks a stuck export', async () => {
    const id = await newExport();
    await temp.sql`UPDATE projects SET status = 'active' WHERE id = ${projectId}`;
    expect(await runProjectExport({ sql: temp.sql, storage }, id, { final: false })).toBe('failed');
    const [e] = await temp.sql<{ error_code: string }[]>`
      SELECT error_code FROM project_exports WHERE id = ${id}`;
    expect(e!.error_code).toBe('project_gone');
    await temp.sql`UPDATE projects SET status = 'handover' WHERE id = ${projectId}`;
    const [row] = await temp.sql<{ id: string }[]>`
      INSERT INTO project_exports (project_id, requested_by_user_id, updated_at)
      VALUES (${projectId}, ${homeowner}, now() - interval '2 hours') RETURNING id`;
    const stuck = row!.id;
    expect(await runProjectExportSweep({ sql: temp.sql }, 30)).toEqual({ stuck: 1 });
    const [s] = await temp.sql<{ status: string; error_code: string }[]>`
      SELECT status, error_code FROM project_exports WHERE id = ${stuck}`;
    expect(s).toEqual({ status: 'failed', error_code: 'stuck' });
  });
});
