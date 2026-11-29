import type { PlanFurniture, PlanScene } from '@tatva/contracts';
import { PlanScene as PlanSceneSchema } from '@tatva/contracts';
import { createTempDatabase } from '@tatva/db/testing';
import { applyPlanCommand, applyPlanCommands, createBlankPlan } from '@tatva/design';
import { Storage } from '@tatva/storage';
import { PDFDocument } from 'pdf-lib';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  chooseScale,
  DEMO_FURNITURE_SOURCE,
  NORTH_NOT_SET,
  paginateSchedules,
  printable,
  renderPlanSheets,
  scaleBar,
  scheduleTables,
  sheetLevels,
  SHEET_DISCLAIMER,
  SHEET_NOT_PRICES,
  SHEET_PROVENANCE_KEY,
  SHEET_REPLACED_NOTE,
  SHEET_SIZE,
  type PlanSheetsSpec,
  type PlanSheetsResult,
} from '../src/exports/plan-sheets-pdf';
import { loadFonts } from '../src/jobs/board-export';
import { planVersionLevel } from '../src/exports/output-level';
import { runPlanSheets, runPlanSheetsSweep } from '../src/jobs/plan-sheets';
import { analysePlan } from '@tatva/design';

/**
 * J-39 drawing sheets (DS-063; D-DS-250 to D-DS-256). The pure renderer is read through its
 * `drawn` record (the fonts are subset, as J-25's `texts`), and parsed back with pdf-lib for page
 * counts and sizes. The job runs against a real database and the SeaweedFS stand-in: stages,
 * cancellation between sheets, `plan_gone`, and a sweep that leaves no PDF behind.
 */

// ---------------------------------------------------------------------------------------------
// Fixtures

function ground(name = 'Our house'): PlanScene {
  let p = applyPlanCommand(createBlankPlan(name), {
    type: 'add_rect_room',
    x_mm: 0,
    y_mm: 0,
    w_mm: 8_000,
    h_mm: 6_000,
    name: 'Living',
    room_type: 'living',
  });
  p = applyPlanCommands(
    p,
    p.walls.map((w) => ({ type: 'set_wall' as const, id: w.id, kind: 'exterior' as const })),
  );
  const side = (y: number) =>
    p.walls.find((w) => {
      const a = p.nodes.find((n) => n.id === w.a)!;
      const b = p.nodes.find((n) => n.id === w.b)!;
      return a.y_mm === y && b.y_mm === y;
    })!;
  p = applyPlanCommand(p, {
    type: 'add_opening',
    opening: {
      wall_id: side(0).id,
      kind: 'door',
      offset_mm: 5_000,
      width_mm: 1_000,
      height_mm: 2_100,
      sill_mm: 0,
      swing: 'left',
      side: 1,
    },
  });
  return applyPlanCommand(p, {
    type: 'add_opening',
    opening: {
      wall_id: side(6_000).id,
      kind: 'window',
      offset_mm: 4_000,
      width_mm: 1_500,
      height_mm: 1_200,
      sill_mm: 900,
      swing: 'none',
      side: 1,
    },
  });
}

function twoLevels(): PlanScene {
  const p = applyPlanCommand(ground(), {
    type: 'add_level',
    name: 'First floor',
    height_mm: 3_000,
    copy_from: 'l1',
    copy: 'all',
  });
  return applyPlanCommand(p, {
    type: 'add_stair',
    from_level_id: 'l1',
    x_mm: 1_000,
    y_mm: 5_500,
    rotation_deg: 0,
    width_mm: 1_000,
    going_mm: 250,
  });
}

function withFurniture(p: PlanScene): PlanScene {
  const sofa: PlanFurniture = {
    id: 'f1',
    level_id: 'l1',
    item: { kind: 'demo_template', ref: 'sofa-3', variant_ref: null, label: 'Three-seat sofa' },
    category: 'sofa',
    x_mm: 3_000,
    y_mm: 3_000,
    rotation_deg: 0,
    size: { width_mm: 2_100, depth_mm: 900, height_mm: 800, source: 'demo_template', note: null },
    elevation_mm: 0,
    front_access: 'seat',
    floor_layer: true,
    layer_id: null,
    locked: false,
  };
  return PlanSceneSchema.parse({ ...p, furniture: [sofa] });
}

const spec = (scene: PlanScene, over: Partial<PlanSheetsSpec> = {}): PlanSheetsSpec => ({
  scene,
  planName: scene.name,
  statusLabel: 'User edited',
  date: '12 Nov 2026',
  paper: 'A4',
  schedules: { doors: true, windows: true, furniture: true, materials: true },
  ...over,
});

// ---------------------------------------------------------------------------------------------
// Pure renderer

describe('renderPlanSheets (pure)', () => {
  it('gives one plan sheet per level and a schedules sheet, in A4 and A3', async () => {
    for (const paper of ['A4', 'A3'] as const) {
      const one = await renderPlanSheets(spec(ground(), { paper }), loadFonts());
      expect(one.drawn.map((d) => d.kind)).toEqual(['plan', 'schedules']);
      const two = await renderPlanSheets(spec(twoLevels(), { paper }), loadFonts());
      expect(two.drawn.map((d) => d.kind)).toEqual(['plan', 'plan', 'schedules']);
      expect(two.drawn.map((d) => d.level_id)).toEqual(['l1', expect.any(String), null]);
      const pdf = await PDFDocument.load(two.bytes);
      expect(pdf.getPageCount()).toBe(3);
      expect(two.pageCount).toBe(3);
      const [w, h] = SHEET_SIZE[paper];
      for (const page of pdf.getPages()) expect(page.getSize()).toEqual({ width: w, height: h });
    }
  });

  it('prints the title block, a standard scale on every plan sheet, and sheet numbers', async () => {
    const r = await renderPlanSheets(spec(twoLevels(), { paper: 'A3' }), loadFonts());
    const plans = r.drawn.filter((d) => d.kind === 'plan');
    expect(new Set(plans.map((d) => d.scale)).size).toBe(1);
    expect(plans[0]!.scale).toMatch(/^1:(20|25|50|75|100|200|500) at A3$/);
    for (const d of plans) {
      expect(d.texts).toContain(`Scale ${d.scale}`);
      expect(d.texts).toContain('Lengths in mm');
      expect(d.texts).toContain('Made in Tatva Plan Studio');
      expect(d.texts).toContain('Date: 12 Nov 2026');
      expect(d.texts).toContain('Status: User edited');
      expect(d.texts.some((t) => /scale 1:\d+$/.test(t))).toBe(true);
    }
    expect(r.drawn[0]!.texts).toContain('Sheet 1 of 3');
    expect(r.drawn[2]!.texts).toContain('Sheet 3 of 3');
    expect(r.drawn[0]!.texts).toContain('Level: Ground floor');
    expect(r.drawn[0]!.texts).toContain('Orientation not given');
  });

  it('prints the disclaimer, the provenance key and the not-prices line on every sheet', async () => {
    const r = await renderPlanSheets(spec(twoLevels()), loadFonts());
    for (const d of r.drawn) {
      expect(d.texts).toContain(SHEET_DISCLAIMER);
      expect(d.texts).toContain(SHEET_PROVENANCE_KEY);
      expect(d.texts).toContain(SHEET_NOT_PRICES);
      expect(d.texts).toContain('Status ladder step: User edited.');
    }
  });

  it('draws the north arrow only with a person-set north, else prints "North not set"', async () => {
    const none = await renderPlanSheets(
      spec({ ...ground(), facing: null, north: null }),
      loadFonts(),
    );
    expect(none.drawn.every((d) => !d.north_arrow)).toBe(true);
    expect(none.drawn[0]!.texts).toContain(NORTH_NOT_SET);
    expect(none.drawn[0]!.texts).toContain('Orientation not given');
    const set = await renderPlanSheets(
      spec({ ...ground(), north: { bearing_deg: 30, source: 'user', note: null } }),
      loadFonts(),
    );
    expect(set.drawn.filter((d) => d.kind === 'plan').every((d) => d.north_arrow)).toBe(true);
    expect(set.drawn[0]!.texts).toContain('North set by you');
    expect(set.drawn[0]!.texts).toContain('N');
    // D-DS-015: a person-set facing gives north when read; the line says where it came from.
    const facing = await renderPlanSheets(spec({ ...ground(), facing: 'east' }), loadFonts());
    expect(facing.drawn[0]!.north_arrow).toBe(true);
    expect(facing.drawn[0]!.texts).toContain('North from the facing you chose');
    expect(facing.drawn[0]!.texts).toContain('Entrance faces east');
  });

  it('lists every door and window, and prints clear empty lines for furniture and finishes', async () => {
    const scene = twoLevels();
    const r = await renderPlanSheets(spec(scene), loadFonts());
    const sched = r.drawn.find((d) => d.kind === 'schedules')!.texts;
    const doors = scene.openings.filter((o) => o.kind !== 'window');
    const windows = scene.openings.filter((o) => o.kind === 'window');
    expect(doors.length).toBe(2);
    expect(windows.length).toBe(2);
    for (const o of scene.openings) expect(sched).toContain(o.id);
    expect(sched).toContain('Door schedule');
    expect(sched).toContain('Window schedule');
    expect(sched).toContain('1,000 est.');
    expect(sched).toContain('900 est.');
    expect(sched).toContain('2,100 est.');
    expect(sched).toContain('No furniture placed');
    expect(sched).toContain('Material schedule');
    expect(sched).toContain('Ivory vitrified tile');
    expect(sched).not.toContain('Finish schedule');
    const empty = await renderPlanSheets(
      spec({ ...scene, style: { floor: '', wall: '' } }),
      loadFonts(),
    );
    expect(empty.drawn.at(-1)!.texts).toContain('Finishes not chosen');
  });

  it('prints the finish schedule with each surface area and the skirting when asked (W2.08)', async () => {
    const scene = twoLevels();
    const r = await renderPlanSheets(
      {
        ...spec(scene),
        schedules: {
          doors: false,
          windows: false,
          furniture: false,
          materials: false,
          finishes: true,
        },
      },
      loadFonts(),
    );
    const texts = r.drawn.filter((d) => d.kind === 'schedules').flatMap((d) => d.texts);
    expect(texts).toContain('Finish schedule');
    expect(texts.some((t) => / m²$/.test(t))).toBe(true);
    expect(texts.some((t) => / m$/.test(t))).toBe(true);
    expect(texts.some((t) => t.startsWith('Wall '))).toBe(true);
    for (const head of ['Rate', 'Amount', 'Price', 'Wastage']) expect(texts).not.toContain(head);
  });

  it('labels demo furniture as a template, not a product', async () => {
    const r = await renderPlanSheets(spec(withFurniture(ground())), loadFonts());
    const sched = r.drawn.find((d) => d.kind === 'schedules')!.texts;
    expect(sched).toContain('Three-seat sofa');
    expect(sched).toContain(DEMO_FURNITURE_SOURCE);
    expect(sched).toContain('2100 × 900 × 800 est.');
  });

  it('continues a long schedule on a new sheet with "continued"', async () => {
    const scene = ground();
    const tables = scheduleTables(
      scene,
      sheetLevels(scene),
      new Map([['l1', analysePlan(scene, 'l1')]]),
      { doors: true, windows: false, furniture: false, materials: false },
    );
    tables[0]!.rows = Array.from({ length: 120 }, (_, i) => [
      `d${i}`,
      'Living',
      '900 est.',
      'Hinged, left',
      'Ground floor',
    ]);
    const pages = paginateSchedules(tables, 'A4');
    expect(pages.length).toBeGreaterThan(1);
    expect(pages[0]![0]!.continued).toBe(false);
    expect(pages[1]![0]!.continued).toBe(true);
    expect(pages.flat().reduce((n, b) => n + b.rows.length, 0)).toBe(120);
    // And through the renderer: many openings run over.
    let p = ground();
    const wall = p.walls[1]!;
    for (let i = 0; i < 4; i++)
      p = applyPlanCommand(p, {
        type: 'add_opening',
        opening: {
          wall_id: wall.id,
          kind: 'window',
          offset_mm: 700 + i * 1_400,
          width_mm: 600,
          height_mm: 600,
          sill_mm: 1_200,
          swing: 'none',
          side: 1,
        },
      });
    const r = await renderPlanSheets(spec(p), loadFonts());
    expect(r.drawn.at(-1)!.kind).toBe('schedules');
  });

  it('replaces characters the fonts lack with "?" and says so on every sheet', async () => {
    const chars = new Set([...'abc '].map((c) => c.codePointAt(0)!));
    expect(printable('ab रसोई c', chars)).toBe('ab ???? c');
    const p = applyPlanCommand(ground('घर'), {
      type: 'update_room',
      id: ground().rooms[0]!.id,
      name: 'रसोई',
    });
    const r = await renderPlanSheets(spec(p, { planName: 'घर' }), loadFonts());
    expect(r.replacedCharacters).toBe(true);
    for (const d of r.drawn) expect(d.texts).toContain(SHEET_REPLACED_NOTE);
    expect(r.drawn[0]!.texts).toContain('????');
    expect(r.drawn[0]!.texts).toContain('??');
  });

  it('draws only the chosen levels and leaves schedules out when none is chosen', async () => {
    const scene = twoLevels();
    const upper = scene.levels.find((l) => l.id !== 'l1')!.id;
    const r = await renderPlanSheets(
      spec(scene, {
        levelIds: [upper],
        schedules: { doors: false, windows: false, furniture: false, materials: false },
      }),
      loadFonts(),
    );
    expect(r.drawn.map((d) => [d.kind, d.level_id])).toEqual([['plan', upper]]);
  });

  it('stops between sheets when asked, and reports the total first', async () => {
    const seen: number[] = [];
    let total = 0;
    await expect(
      renderPlanSheets(spec(twoLevels()), loadFonts(), {
        onTotal: (t) => {
          total = t;
        },
        onSheet: (done) => {
          seen.push(done);
          return done < 2;
        },
      }),
    ).rejects.toThrow('stopped');
    expect(total).toBe(3);
    expect(seen).toEqual([1, 2]);
  });
});

describe('scale choice (D-DS-250)', () => {
  it('picks the largest standard scale that fits and the same rule for both papers', () => {
    // A4 plan area 782 by 359 pt, A3 1115 by 546 pt (sheet less margins, title block, bar band).
    expect(chooseScale(3_000, 2_000, 'A4')).toBe(20);
    expect(chooseScale(11_000, 9_000, 'A4')).toBe(75);
    expect(chooseScale(11_000, 9_000, 'A3')).toBe(50);
    expect(chooseScale(24_000, 16_000, 'A4')).toBe(200);
    expect(chooseScale(24_000, 16_000, 'A3')).toBe(100);
    expect(chooseScale(60_000, 40_000, 'A4')).toBe(500);
    // Nothing fits: the smallest standard scale.
    expect(chooseScale(1_000_000, 1_000_000, 'A4')).toBe(500);
  });

  it('uses a 5 m bar below 1:200 and a 10 m bar from 1:200', () => {
    expect(scaleBar(100)).toEqual({ metres: 5, step: 1 });
    expect(scaleBar(200)).toEqual({ metres: 10, step: 2 });
    expect(scaleBar(500)).toEqual({ metres: 10, step: 2 });
  });
});

// ---------------------------------------------------------------------------------------------
// The job against a real database and storage

type TempDb = Awaited<ReturnType<typeof createTempDatabase>>;
let temp: TempDb;
let owner: string;
const storage = new Storage({
  APP_ENV: 'test',
  S3_PROVIDER: 'railway' as const,
  S3_REGION: 'ap-south-1',
  S3_ENDPOINT: process.env.TEST_S3_ENDPOINT ?? 'http://127.0.0.1:9002',
  S3_FORCE_PATH_STYLE: true,
  S3_PRIVATE_BUCKET: 'tatva-test-private',
  S3_MEDIA_BUCKET: 'tatva-test-media',
  S3_ACCESS_KEY_ID: 'tatva-local',
  S3_SECRET_ACCESS_KEY: 'test-only-s3-secret',
});

beforeAll(async () => {
  temp = await createTempDatabase();
  await storage.ensureBuckets();
  const [u] = await temp.sql<{ id: string }[]>`
    INSERT INTO users (phone, name, status, active_role)
    VALUES ('+919800000091', 'Asha Rao', 'active', 'homeowner') RETURNING id`;
  owner = u!.id;
});
afterAll(async () => {
  await temp?.drop();
});

async function savedPlan(scene: PlanScene, status = 'rule_checked') {
  const [p] = await temp.sql<{ id: string }[]>`
    INSERT INTO home_plans (owner_user_id, title, current_version)
    VALUES (${owner}, ${scene.name}, 1) RETURNING id`;
  await temp.sql`
    INSERT INTO home_plan_versions (plan_id, version, scene, findings, errors, warnings, status, created_by)
    VALUES (${p!.id}, 1, ${JSON.stringify(scene)}::jsonb, '[]'::jsonb, 0, 0, ${status}, ${owner})`;
  return p!.id;
}

async function exportFor(planId: string, options: object = { paper: 'A3' }) {
  const [e] = await temp.sql<{ id: string }[]>`
    INSERT INTO plan_exports (plan_id, version, requested_by_user_id, options)
    VALUES (${planId}, 1, ${owner}, ${JSON.stringify(options)}::jsonb) RETURNING id`;
  return e!.id;
}

const rowOf = async (id: string) =>
  (
    await temp.sql<
      {
        status: string;
        stage: string;
        progress_done: number;
        progress_total: number;
        page_count: number | null;
        failure_reason: string | null;
        file_id: string | null;
      }[]
    >`SELECT status, stage, progress_done, progress_total, page_count, failure_reason, file_id
        FROM plan_exports WHERE id = ${id}`
  )[0];

describe('runPlanSheets (J-39)', () => {
  it('walks the real stages, stores a private plan_export file and marks the row ready', async () => {
    const planId = await savedPlan(twoLevels());
    const id = await exportFor(planId);
    const stages: string[] = [];
    let drawn: PlanSheetsResult | null = null;
    const outcome = await runPlanSheets(
      {
        sql: temp.sql,
        storage,
        now: () => new Date('2026-11-12T06:00:00Z'),
        onRendered: (r) => (drawn = r),
        afterSheet: async () => {
          stages.push((await rowOf(id))!.stage);
        },
      },
      id,
    );
    expect(outcome).toBe('ready');
    expect(stages).toEqual(['drawing_sheets', 'drawing_sheets', 'drawing_sheets']);
    const row = await rowOf(id);
    expect(row).toMatchObject({
      status: 'ready',
      stage: 'ready',
      progress_done: 3,
      progress_total: 3,
      page_count: 3,
      failure_reason: null,
    });
    const [file] = await temp.sql<
      { purpose: string; derivation: string; key: string; owner: string; visibility: string }[]
    >`
      SELECT purpose::text, derivation, storage_key AS key, owner_user_id AS owner, visibility::text
        FROM files WHERE id = ${row!.file_id}`;
    expect(file).toMatchObject({ purpose: 'plan_export', derivation: 'plan_export', owner });
    expect(file!.visibility).toBe('private');
    expect(file!.key).toBe(`exports/plans/${id}.pdf`);
    const bytes = await storage.read(file!.key, 20_000_000);
    expect((await PDFDocument.load(bytes)).getPageCount()).toBe(3);
    // The server-computed status, not a claim from the browser.
    expect(drawn!.drawn[0]!.texts).toContain('Status: Rule checked');
    expect(drawn!.drawn[0]!.texts).toContain('Date: 12 Nov 2026');
    // W1.01: the plan's own level is printed beside the ladder step and stored on the row.
    expect(drawn!.drawn[0]!.texts).toContain(
      'Status ladder step: Rule checked. Output level: Level 2: Measured layout.',
    );
    const [lv] = await temp.sql<{ output_level: number }[]>`
      SELECT output_level FROM plan_exports WHERE id = ${id}`;
    expect(lv!.output_level).toBe(2);
    // AC-03: a reviewed status with no professional approval recorded is capped at level 3.
    expect(await planVersionLevel(temp.sql, planId, 1, 'professionally_reviewed')).toEqual({
      output_level: 3,
      output_level_reason: 'No professional approval recorded',
    });

    // The sweep: nothing older than the age is kept, whatever its state.
    await temp.sql`UPDATE plan_exports SET created_at = now() - interval '2 hours' WHERE id = ${id}`;
    const failed = await exportFor(planId);
    await temp.sql`UPDATE plan_exports SET status = 'failed', stage = 'failed', failure_reason = 'render',
                                           created_at = now() - interval '2 hours' WHERE id = ${failed}`;
    expect(await runPlanSheetsSweep({ sql: temp.sql, storage }, 30)).toEqual({ removed: 2 });
    expect(await rowOf(id)).toBeUndefined();
    expect(await storage.head(file!.key)).toBeNull();
    const [gone] =
      await temp.sql`SELECT deleted_at IS NOT NULL AS d FROM files WHERE id = ${row!.file_id}`;
    expect(gone).toEqual({ d: true });
  });

  it('records every stage change in order: reading, drawing, writing, ready', async () => {
    // A test-only trigger logs each stage the job writes, so the whole sequence is seen.
    await temp.sql.unsafe(`
      CREATE TABLE test_stage_log (n bigserial PRIMARY KEY, export_id uuid, stage text);
      CREATE FUNCTION test_log_stage() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        IF NEW.stage IS DISTINCT FROM OLD.stage THEN
          INSERT INTO test_stage_log (export_id, stage) VALUES (NEW.id, NEW.stage);
        END IF;
        RETURN NEW;
      END $$;
      CREATE TRIGGER test_plan_exports_stage AFTER UPDATE ON plan_exports
        FOR EACH ROW EXECUTE FUNCTION test_log_stage();`);
    try {
      const planId = await savedPlan(twoLevels());
      const id = await exportFor(planId);
      expect(await runPlanSheets({ sql: temp.sql, storage }, id)).toBe('ready');
      const log = await temp.sql<{ stage: string }[]>`
        SELECT stage FROM test_stage_log WHERE export_id = ${id} ORDER BY n`;
      expect(log.map((r) => r.stage)).toEqual([
        'reading_plan',
        'drawing_sheets',
        'writing_file',
        'ready',
      ]);
    } finally {
      await temp.sql.unsafe(`DROP TRIGGER test_plan_exports_stage ON plan_exports;
                             DROP FUNCTION test_log_stage(); DROP TABLE test_stage_log;`);
    }
  });

  it('stops at the next sheet when cancelled and stores nothing', async () => {
    const planId = await savedPlan(twoLevels());
    const id = await exportFor(planId);
    const outcome = await runPlanSheets(
      {
        sql: temp.sql,
        storage,
        afterSheet: async (done) => {
          if (done === 1)
            await temp.sql`UPDATE plan_exports SET status = 'cancelled', stage = 'cancelled',
                                                   failure_reason = 'cancelled' WHERE id = ${id}`;
        },
      },
      id,
    );
    expect(outcome).toBe('skipped');
    const row = await rowOf(id);
    expect(row).toMatchObject({ status: 'cancelled', progress_done: 1, file_id: null });
    expect(await storage.head(`exports/plans/${id}.pdf`)).toBeNull();
  });

  it('fails with plan_gone when the plan was deleted while queued', async () => {
    const planId = await savedPlan(ground());
    const id = await exportFor(planId);
    await temp.sql`UPDATE home_plans SET deleted_at = now() WHERE id = ${planId}`;
    const warnings: object[] = [];
    const outcome = await runPlanSheets(
      { sql: temp.sql, storage, log: { warn: (o) => warnings.push(o) } },
      id,
    );
    expect(outcome).toBe('failed');
    expect(await rowOf(id)).toMatchObject({
      status: 'failed',
      stage: 'failed',
      failure_reason: 'plan_gone',
    });
    // Ids and the error name only.
    expect(JSON.stringify(warnings)).not.toContain('Our house');
    expect(warnings[0]).toMatchObject({ exportId: id, err: 'PlanGone' });
  });

  it('fails with render when the stored scene does not parse, and skips a row not queued', async () => {
    // W0.02 (FD-04): stored versions are frozen, so the bad scene is stored as written, not edited in.
    const [p] = await temp.sql<{ id: string }[]>`
      INSERT INTO home_plans (owner_user_id, title, current_version) VALUES (${owner}, 'Bad scene', 1)
      RETURNING id`;
    await temp.sql`
      INSERT INTO home_plan_versions (plan_id, version, scene, findings, errors, warnings, status, created_by)
      VALUES (${p!.id}, 1, '{"schema":"nonsense"}'::jsonb, '[]'::jsonb, 0, 0, 'rule_checked', ${owner})`;
    const planId = p!.id;
    const id = await exportFor(planId);
    expect(await runPlanSheets({ sql: temp.sql, storage }, id)).toBe('failed');
    expect(await rowOf(id)).toMatchObject({ failure_reason: 'render' });
    expect(await runPlanSheets({ sql: temp.sql, storage }, id)).toBe('skipped');
  });

  it("never reads another member's plan through a forged requester", async () => {
    const planId = await savedPlan(ground());
    const [other] = await temp.sql<{ id: string }[]>`
      INSERT INTO users (phone, status, active_role) VALUES ('+919800000092', 'active', 'homeowner') RETURNING id`;
    const [e] = await temp.sql<{ id: string }[]>`
      INSERT INTO plan_exports (plan_id, version, requested_by_user_id, options)
      VALUES (${planId}, 1, ${other!.id}, '{"paper":"A4"}') RETURNING id`;
    expect(await runPlanSheets({ sql: temp.sql, storage }, e!.id)).toBe('failed');
    expect(await rowOf(e!.id)).toMatchObject({ failure_reason: 'plan_gone' });
  });
});
