import type { PlanScene } from '@tatva/contracts';
import { createTempDatabase } from '@tatva/db/testing';
import { applyPlanCommands, BENCHMARK_HOME, planBounds } from '@tatva/design';
import { PDFDocument, PDFName, PDFRawStream } from 'pdf-lib';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { A3SetResult } from '../src/exports/a3-set-pdf';
import { approvalLineOf, runA3Set } from '../src/jobs/a3-set';

/**
 * Scenario 2 W2.10: the combined A3 set job against a temporary database, for the benchmark home
 * with two section lines, a ceiling cove and its finishes, issued as revision B (AC-01, AC-02,
 * AC-07, security). Storage is an in-memory stand-in with the two calls the job makes.
 */
type TempDb = Awaited<ReturnType<typeof createTempDatabase>>;
let temp: TempDb;
let owner: string;
let stranger: string;
const stored = new Map<string, Buffer>();
const storage = {
  write: (key: string, body: Buffer) => {
    stored.set(key, body);
    return Promise.resolve();
  },
  remove: (key: string) => {
    stored.delete(key);
    return Promise.resolve();
  },
};
const ALL = { plans: true, elevations: true, sections: true, rcp: true, schedules: true };

function benchmarkWithViews(): PlanScene {
  const b = planBounds(BENCHMARK_HOME, 0);
  const mx = Math.round((b.minX + b.maxX) / 2);
  const my = Math.round((b.minY + b.maxY) / 2);
  return applyPlanCommands(BENCHMARK_HOME, [
    {
      type: 'add_section_line',
      level_id: 'l1',
      a: { x_mm: mx, y_mm: b.minY - 500 },
      b: { x_mm: mx, y_mm: b.maxY + 500 },
      name: 'Section A',
      id: 'sec-a',
    },
    {
      type: 'add_section_line',
      level_id: 'l1',
      a: { x_mm: b.minX - 500, y_mm: my },
      b: { x_mm: b.maxX + 500, y_mm: my },
      name: 'Section B',
      id: 'sec-b',
    },
    {
      type: 'add_ceiling_feature',
      room_id: 'room1',
      kind: 'cove',
      offset_mm: 300,
      depth_mm: 150,
      id: 'cove1',
    },
  ]);
}

beforeAll(async () => {
  temp = await createTempDatabase();
  const [u] = await temp.sql<{ id: string }[]>`
    INSERT INTO users (phone, name, status, active_role)
    VALUES ('+919800000191', 'Asha Rao', 'active', 'homeowner') RETURNING id`;
  owner = u!.id;
  const [s] = await temp.sql<{ id: string }[]>`
    INSERT INTO users (phone, name, status, active_role)
    VALUES ('+919800000192', 'Ravi Kumar', 'active', 'homeowner') RETURNING id`;
  stranger = s!.id;
}, 120_000);
afterAll(async () => {
  await temp?.drop();
});

async function savedPlan(scene: PlanScene, title = scene.name) {
  const [proj] = await temp.sql<{ id: string }[]>`
    INSERT INTO home_projects (owner_user_id, name) VALUES (${owner}, 'Rao home') RETURNING id`;
  const [p] = await temp.sql<{ id: string }[]>`
    INSERT INTO home_plans (owner_user_id, title, current_version, project_id)
    VALUES (${owner}, ${title}, 1, ${proj!.id}) RETURNING id`;
  await temp.sql`
    INSERT INTO home_plan_versions (plan_id, version, scene, findings, errors, warnings, status, created_by)
    VALUES (${p!.id}, 1, ${JSON.stringify(scene)}::jsonb, '[]'::jsonb, 0, 0, 'rule_checked', ${owner})`;
  return p!.id;
}

async function issues(planId: string) {
  const ids: string[] = [];
  for (const [seq, rev] of [
    [1, 'A'],
    [2, 'B'],
  ] as const) {
    const [i] = await temp.sql<{ id: string }[]>`
      INSERT INTO drawing_issues (plan_id, version, sequence, revision, purpose, paper, lint_summary,
                                  status_at_issue, issued_by)
      VALUES (${planId}, 1, ${seq}, ${rev}, ${seq === 1 ? 'information' : 'client_approval'}, 'A3',
              '{"errors":0,"warnings":1}'::jsonb, 'rule_checked', ${owner})
      RETURNING id`;
    ids.push(i!.id);
  }
  return ids;
}

async function setExport(planId: string, issueId: string | null, by = owner, include = ALL) {
  const [e] = await temp.sql<{ id: string }[]>`
    INSERT INTO plan_exports (plan_id, version, kind, requested_by_user_id, options, issue_id)
    VALUES (${planId}, 1, 'a3_set', ${by}, ${JSON.stringify({ paper: 'A3', include })}::jsonb, ${issueId})
    RETURNING id`;
  return e!.id;
}

const rowOf = async (id: string) =>
  (
    await temp.sql<
      {
        status: string;
        stage: string;
        failure_reason: string | null;
        file_id: string | null;
        progress_done: number;
        progress_total: number;
        page_count: number | null;
      }[]
    >`SELECT status, stage, failure_reason, file_id, progress_done, progress_total, page_count
        FROM plan_exports WHERE id = ${id}`
  )[0]!;

/** Image XObjects in the file: the set is vector only. */
function imageCount(pdf: PDFDocument): number {
  let n = 0;
  for (const [, obj] of pdf.context.enumerateIndirectObjects())
    if (obj instanceof PDFRawStream && obj.dict.get(PDFName.of('Subtype')) === PDFName.of('Image'))
      n += 1;
  return n;
}

describe('runA3Set (W2.10)', () => {
  let rendered: A3SetResult;
  let exportId: string;

  it('AC-01: one A3 landscape PDF, index numbers matching the title blocks, every sheet type', async () => {
    const planId = await savedPlan(benchmarkWithViews(), 'Benchmark home');
    const [, revB] = await issues(planId);
    exportId = await setExport(planId, revB!);
    expect(
      await runA3Set({ sql: temp.sql, storage, onRendered: (r) => (rendered = r) }, exportId),
    ).toBe('ready');
    const row = await rowOf(exportId);
    expect(row).toMatchObject({ status: 'ready', stage: 'ready', failure_reason: null });
    expect(row.progress_done).toBe(row.progress_total);
    expect(row.page_count).toBe(rendered.pageCount);
    const bytes = stored.get(`exports/plans/${exportId}.pdf`)!;
    const pdf = await PDFDocument.load(bytes);
    expect(pdf.getPageCount()).toBe(rendered.drawn.length);
    // 420 by 297 mm landscape (1191 by 842 points).
    for (const p of pdf.getPages()) {
      const { width, height } = p.getSize();
      expect(Math.round((width * 25.4) / 72)).toBe(420);
      expect(Math.round((height * 25.4) / 72)).toBe(297);
    }
    expect(imageCount(pdf)).toBe(0);
    expect(pdf.getKeywords()).toContain(`plan:${planId}`);
    expect(pdf.getKeywords()).toContain('revision:B');
    // The index lists every sheet with the number in its title block, in order.
    expect(rendered.index.map((e) => e.number)).toEqual(rendered.drawn.map((d) => d.number));
    for (const d of rendered.drawn)
      expect(d.title_block.join('\n')).toContain(`Sheet ${d.number},`);
    expect(new Set(rendered.drawn.map((d) => d.kind))).toEqual(
      new Set(['cover', 'plan', 'elevation', 'section', 'rcp', 'schedules']),
    );
    expect(rendered.omitted).toEqual([]);
    const file = await temp.sql<{ purpose: string; owner_user_id: string }[]>`
      SELECT purpose, owner_user_id FROM files WHERE id = ${row.file_id}`;
    expect(file[0]).toEqual({ purpose: 'plan_export', owner_user_id: owner });
    // Vector only and small: 15 sheets came to about 0.2 MB when this was written (report).
    expect(bytes.byteLength).toBeLessThan(2_000_000);
  });

  it('AC-02: every title block shows rev B, the version, the scale at A3, the level and approval; one revision table', () => {
    for (const d of rendered.drawn) {
      const block = d.title_block.join('\n');
      expect(block).toContain('Revision B, plan version 1');
      expect(block).toContain('Output level: ');
      expect(block).toContain('Approval: Awaiting approval');
      expect(block).toContain('Project: Rao home');
      if (['plan', 'elevation', 'section', 'rcp'].includes(d.kind)) {
        expect(d.scale).toMatch(/^1:\d+ at A3$/);
        expect(block).toContain(`Scale ${d.scale}`);
        // A scale bar on every drawing sheet.
        expect(d.texts.some((t) => /^\d+ m, scale 1:\d+$/.test(t))).toBe(true);
      }
    }
    const tables = rendered.drawn.flatMap((d) => d.texts).filter((t) => t === 'Revision table');
    expect(tables).toHaveLength(1);
    const cover = rendered.drawn[0]!;
    expect(cover.kind).toBe('cover');
    expect(cover.texts).toContain('A');
    expect(cover.texts).toContain('B');
    expect(cover.texts).toContain('Awaiting approval');
  });

  it('AC-03: a plan without section lines notes it on the index and prints no section sheet', async () => {
    const planId = await savedPlan(BENCHMARK_HOME);
    let r: A3SetResult | undefined;
    const id = await setExport(planId, null);
    expect(await runA3Set({ sql: temp.sql, storage, onRendered: (x) => (r = x) }, id)).toBe(
      'ready',
    );
    expect(r!.drawn.some((d) => d.kind === 'section')).toBe(false);
    expect(r!.drawn[0]!.texts.some((t) => t.startsWith('Sections: no section lines'))).toBe(true);
    // Without an issue: not issued, and the approval reads as not issued.
    expect(r!.drawn[1]!.title_block).toContain('Revision not issued, plan version 1');
    expect(r!.drawn[1]!.title_block).toContain('Approval: Not issued for approval');
  });

  it('AC-07: a fault while drawing sheet 7 fails the row with render and stores nothing; a new request succeeds', async () => {
    const planId = await savedPlan(benchmarkWithViews());
    const id = await setExport(planId, null);
    const before = stored.size;
    const warnings: object[] = [];
    const outcome = await runA3Set(
      {
        sql: temp.sql,
        storage,
        log: { warn: (o) => warnings.push(o) },
        afterSheet: (done) => (done === 7 ? Promise.reject(new Error('boom')) : Promise.resolve()),
      },
      id,
    );
    expect(outcome).toBe('failed');
    expect(await rowOf(id)).toMatchObject({
      status: 'failed',
      failure_reason: 'render',
      file_id: null,
    });
    expect(stored.size).toBe(before);
    expect(JSON.stringify(warnings)).not.toContain('Living');
    const again = await setExport(planId, null);
    expect(await runA3Set({ sql: temp.sql, storage }, again)).toBe('ready');
  });

  it('stops at the next sheet when cancelled, and fails with plan_gone for a requester who cannot reach the plan', async () => {
    const planId = await savedPlan(BENCHMARK_HOME);
    const id = await setExport(planId, null);
    const outcome = await runA3Set(
      {
        sql: temp.sql,
        storage,
        afterSheet: async (done) => {
          if (done === 2)
            await temp.sql`UPDATE plan_exports SET status = 'cancelled' WHERE id = ${id}`;
        },
      },
      id,
    );
    expect(outcome).toBe('skipped');
    expect((await rowOf(id)).file_id).toBeNull();
    const forged = await setExport(planId, null, stranger);
    expect(await runA3Set({ sql: temp.sql, storage }, forged)).toBe('failed');
    expect((await rowOf(forged)).failure_reason).toBe('plan_gone');
    // An editor of the plan can make one.
    await temp.sql`INSERT INTO plan_members (plan_id, user_id, role, status, invited_by)
                   VALUES (${planId}, ${stranger}, 'editor', 'active', ${owner})`;
    const byEditor = await setExport(planId, null, stranger);
    expect(await runA3Set({ sql: temp.sql, storage }, byEditor)).toBe('ready');
  });

  it('prints markup and unsupported characters in member text safely, and says so', async () => {
    const scene = {
      ...BENCHMARK_HOME,
      rooms: BENCHMARK_HOME.rooms.map((r, i) =>
        i === 0 ? { ...r, name: '<b>Living</b> \u{1F600}' } : r,
      ),
    };
    const planId = await savedPlan(scene, 'Home <script>');
    let r: A3SetResult | undefined;
    const warnings: object[] = [];
    const id = await setExport(planId, null);
    expect(
      await runA3Set(
        {
          sql: temp.sql,
          storage,
          log: { warn: (o) => warnings.push(o) },
          onRendered: (x) => (r = x),
        },
        id,
      ),
    ).toBe('ready');
    expect(r!.replacedCharacters).toBe(true);
    const texts = r!.drawn.flatMap((d) => d.texts);
    expect(texts.some((t) => t.includes('<b>Living</b> ?'))).toBe(true);
    expect(texts.some((t) => t.includes('\u{1F600}'))).toBe(false);
    expect(warnings).toEqual([]);
  });

  it("reads the approval state as the client's, never as Tatva approving", () => {
    expect(approvalLineOf(null)).toBe('Not issued for approval');
    const base = { name: null, role: null, at: null, decision: null };
    expect(approvalLineOf({ ...base, purpose: 'client_approval' })).toBe('Awaiting approval');
    expect(approvalLineOf({ ...base, purpose: 'information' })).toBe('Approval not asked for');
    expect(approvalLineOf({ ...base, purpose: 'client_approval', decision: 'rejected' })).toBe(
      'Not approved',
    );
    expect(
      approvalLineOf({
        purpose: 'client_approval',
        decision: 'approved',
        name: 'Asha Rao',
        role: 'homeowner',
        at: new Date('2026-11-30T10:00:00Z'),
      }),
    ).toBe('Approved by Asha Rao (homeowner), 30 Nov 2026');
  });
});
