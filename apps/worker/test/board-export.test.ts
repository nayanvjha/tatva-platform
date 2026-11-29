import type { Placement } from '@tatva/core';
import { createTempDatabase } from '@tatva/db/testing';
import { Storage } from '@tatva/storage';
import { PDFDocument } from 'pdf-lib';
import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  pdfFileName,
  renderBoardPdf,
  sourceLine,
  type PdfItem,
  type PdfResult,
} from '../src/exports/board-pdf';
import {
  cropForPlacement,
  loadFonts,
  pdfDate,
  runBoardExport,
  runBoardExportSweep,
} from '../src/jobs/board-export';

/**
 * J-25 board PDF (A4 phase 11.5; prompt 62.2 "PDF content"; D-A4-12, D-A4-13) against a real
 * database and the SeaweedFS stand-in: the PDF is made, parsed back and read for the AI tag, the
 * footer and the Sources wording; an unavailable item's professional is never named; the sweep
 * leaves no PDF behind.
 */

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

const pid = (n: number) => `p_${String(n).padStart(10, '0')}`;

beforeAll(async () => {
  temp = await createTempDatabase();
  await storage.ensureBuckets();
  const [u] = await temp.sql<{ id: string }[]>`
    INSERT INTO users (phone, name, status, active_role)
    VALUES ('+919800000090', 'Priya Malhotra', 'active', 'homeowner') RETURNING id`;
  owner = u!.id;
});
afterAll(async () => {
  await temp?.drop();
});

async function boardWithCanvas(orientation: 'landscape' | 'portrait' = 'landscape') {
  const sql = temp.sql;
  const [b] = await sql<{ id: string }[]>`
    INSERT INTO boards (owner_user_id, name) VALUES (${owner}, 'Living room, Sector 56') RETURNING id`;
  const [note] = await sql<{ id: string }[]>`
    INSERT INTO board_items (board_id, kind, note_text, added_by_user_id)
    VALUES (${b!.id}, 'note', 'Keep the teak swing near the window.', ${owner}) RETURNING id`;
  const [colour] = await sql<{ id: string }[]>`
    INSERT INTO board_items (board_id, kind, swatch, added_by_user_id)
    VALUES (${b!.id}, 'colour_swatch', '{"hex":"#eae4d8","name":"Limewash sand"}', ${owner}) RETURNING id`;
  // An idea whose photo is gone: a blank on page 1, no professional named on Sources.
  const [gone] = await sql<{ id: string }[]>`
    INSERT INTO board_items (board_id, kind, snapshot, added_by_user_id)
    VALUES (${b!.id}, 'idea', '{"title":"Cane lounge chair","professional_name":"Meera Shah"}', ${owner}) RETURNING id`;
  const placements: Placement[] = [
    {
      id: pid(1),
      kind: 'item',
      item_id: note!.id,
      x: 24,
      y: 24,
      w: 260,
      h: 150,
      crop: null,
      keep_proportions: false,
      caption: true,
    },
    {
      id: pid(2),
      kind: 'item',
      item_id: colour!.id,
      x: 320,
      y: 24,
      w: 120,
      h: 120,
      crop: null,
      keep_proportions: false,
      caption: true,
    },
    {
      id: pid(3),
      kind: 'item',
      item_id: gone!.id,
      x: 480,
      y: 24,
      w: 200,
      h: 150,
      crop: null,
      keep_proportions: true,
      caption: true,
    },
    {
      id: pid(4),
      kind: 'label',
      text: 'Living room, Sector 56',
      font: 'spectral',
      size: 'title',
      colour: 'ink',
      align: 'left',
      x: 24,
      y: 480,
      w: 500,
      h: 42,
      caption: false,
    },
    // Off the page: never exported.
    {
      id: pid(5),
      kind: 'label',
      text: 'Parked idea',
      font: 'plex',
      size: 'body',
      colour: 'ink',
      align: 'left',
      x: 900,
      y: 40,
      w: 200,
      h: 20,
      caption: false,
    },
  ];
  await sql`
    INSERT INTO board_canvases (board_id, version, orientation, background, placements)
    VALUES (${b!.id}, 2, ${orientation}, 'ivory', ${JSON.stringify(placements)}::jsonb)`;
  return b!.id;
}

describe('J-25 board PDF (A4 11.5)', () => {
  it('renders an AI item with its tag and the concept line, which no option removes', async () => {
    const items = new Map<string, PdfItem>([
      [
        'ai',
        {
          id: 'ai',
          kind: 'ai_design',
          available: true,
          title: 'Warm minimal concept',
          professional: null,
          professionalListed: false,
          noteText: null,
          swatch: null,
        },
      ],
    ]);
    const r = await renderBoardPdf(
      {
        boardName: 'Living room, Sector 56',
        ownerShort: 'Priya M.',
        date: '5 Oct 2026',
        doc: {
          orientation: 'landscape',
          background: 'charcoal',
          placements: [
            {
              id: pid(9),
              kind: 'item',
              item_id: 'ai',
              x: 360,
              y: 24,
              w: 200,
              h: 200,
              crop: { t: 0, r: 0.2, b: 0, l: 0 },
              keep_proportions: true,
              caption: true,
            },
          ],
        },
        items,
        images: new Map(),
        includeSources: false,
        includeNotes: false,
        webOrigin: 'https://tatva.in',
      },
      loadFonts(),
    );
    expect(r.pageCount).toBe(1);
    expect(r.texts).toContain('Made with Tatva AI');
    expect(r.texts).toContain('Concept. Not to scale.');
    expect(r.texts).toContain('Living room, Sector 56 · Priya M. · Made on Tatva · 5 Oct 2026');
    expect(r.texts).toContain('[COUNSEL: PDF export footer and image rights line]');
  });

  it('makes, stores and marks ready a two-page PDF with the Sources wording, then the sweep removes it', async () => {
    const boardId = await boardWithCanvas('landscape');
    const [e] = await temp.sql<{ id: string }[]>`
      INSERT INTO board_exports (board_id, requested_by_user_id, options)
      VALUES (${boardId}, ${owner}, '{"include_sources":true,"include_notes":true}') RETURNING id`;
    const outcome = await runBoardExport(
      {
        sql: temp.sql,
        storage,
        webOrigin: 'https://tatva.in',
        now: () => new Date('2026-10-05T08:00:00Z'),
      },
      e!.id,
    );
    expect(outcome).toBe('ready');
    const [row] = await temp.sql<
      { status: string; page_count: number; byte_size: number; key: string; purpose: string }[]
    >`
      SELECT e.status, e.page_count, e.byte_size, f.storage_key AS key, f.purpose::text AS purpose
        FROM board_exports e JOIN files f ON f.id = e.file_id WHERE e.id = ${e!.id}`;
    expect(row).toMatchObject({ status: 'ready', page_count: 2, purpose: 'board_export' });
    const bytes = await storage.read(row!.key, 10_000_000);
    expect(bytes.byteLength).toBe(row!.byte_size);
    const pdf = await PDFDocument.load(bytes);
    expect(pdf.getPageCount()).toBe(2);
    expect(pdf.getPage(0).getSize()).toEqual({ width: 842, height: 595 });
    expect(pdf.getPage(1).getSize()).toEqual({ width: 595, height: 842 });

    // The renderer's own record of what it drew (subset fonts make the PDF text unsearchable).
    const again = await renderFor(boardId);
    expect(again.texts).toContain('Sources');
    expect(again.texts).toContain('Living room, Sector 56 · Priya M. · Made on Tatva · 5 Oct 2026');
    expect(again.texts).toContain(
      'Made on Tatva, 5 Oct 2026. Prices and availability may have changed since.',
    );
    expect(again.texts).toContain('Keep the teak swing near the window.');
    expect(again.texts).toContain('Limewash sand, #EAE4D8');
    expect(again.texts).toContain('A Tatva colour name, not a paint brand shade.');
    expect(again.texts).toContain('Cane lounge chair');
    expect(again.texts).toContain('No longer available on Tatva');
    expect(again.texts.join(' ')).not.toContain('Meera Shah');
    expect(again.texts.join(' ')).not.toContain('Parked idea');
    expect(again.texts.join(' ')).not.toMatch(/[Vv]erified/);

    // The sweep: nothing older than the age is kept.
    await temp.sql`UPDATE board_exports SET created_at = now() - interval '2 hours' WHERE id = ${e!.id}`;
    expect(await runBoardExportSweep({ sql: temp.sql, storage }, 30)).toEqual({ removed: 1 });
    const left = await temp.sql`SELECT 1 FROM board_exports WHERE id = ${e!.id}`;
    expect(left).toHaveLength(0);
    expect(await storage.head(row!.key)).toBeNull();
  });

  it('leaves notes out when asked and skips an export that is no longer queued', async () => {
    const boardId = await boardWithCanvas('portrait');
    const r = await renderFor(boardId, { include_notes: false });
    expect(r.texts).not.toContain('Keep the teak swing near the window.');
    const [e] = await temp.sql<{ id: string }[]>`
      INSERT INTO board_exports (board_id, requested_by_user_id, status) VALUES (${boardId}, ${owner}, 'cancelled') RETURNING id`;
    expect(
      await runBoardExport({ sql: temp.sql, storage, webOrigin: 'https://tatva.in' }, e!.id),
    ).toBe('skipped');
  });

  it('crops an image to its placement at print size without stretching', async () => {
    const src = await sharp({
      create: { width: 400, height: 200, channels: 3, background: '#b5543a' },
    })
      .jpeg()
      .toBuffer();
    const out = await cropForPlacement(src, {
      id: pid(7),
      kind: 'item',
      item_id: 'x',
      x: 0,
      y: 0,
      w: 100,
      h: 100,
      crop: { t: 0, r: 0.25, b: 0, l: 0.25 },
      keep_proportions: true,
      caption: true,
    });
    const meta = await sharp(Buffer.from(out)).metadata();
    expect(meta).toMatchObject({ width: 200, height: 200, format: 'jpeg' });
  });

  it('names the file, dates in India time and writes the source lines', () => {
    expect(pdfFileName('Living room, Sector 56')).toBe('Living room, Sector 56, Tatva board.pdf');
    expect(pdfFileName('a/b:c')).toBe('a b c, Tatva board.pdf');
    expect(pdfDate(new Date('2026-10-04T20:00:00Z'))).toBe('5 Oct 2026');
    const idea: PdfItem = {
      id: 'i',
      kind: 'idea',
      available: true,
      title: 'Living room, DLF Phase 2',
      professional: { name: 'Ananya Sethi', slug: 'sethi-design-studio' },
      professionalListed: true,
      noteText: null,
      swatch: null,
    };
    expect(sourceLine(idea, 'https://tatva.in')).toBe(
      'Work by Ananya Sethi. See the live profile: tatva.in/professionals/sethi-design-studio',
    );
    expect(sourceLine({ ...idea, professionalListed: false }, 'https://tatva.in')).toBe(
      'Work from a professional no longer listed on Tatva',
    );
    expect(sourceLine({ ...idea, available: false }, 'https://tatva.in')).toBe(
      'No longer available on Tatva',
    );
  });
});

/** Renders a board's PDF the way J-25 does, for the drawn-text record. */
async function renderFor(boardId: string, options: { include_notes?: boolean } = {}) {
  const [e] = await temp.sql<{ id: string }[]>`
    INSERT INTO board_exports (board_id, requested_by_user_id, options)
    VALUES (${boardId}, ${owner}, ${JSON.stringify({ include_sources: true, include_notes: options.include_notes ?? true })}::jsonb)
    RETURNING id`;
  let captured: PdfResult | null = null;
  await runBoardExport(
    {
      sql: temp.sql,
      storage,
      webOrigin: 'https://tatva.in',
      now: () => new Date('2026-10-05T08:00:00Z'),
      onRendered: (r) => (captured = r),
    },
    e!.id,
  );
  return captured!;
}
