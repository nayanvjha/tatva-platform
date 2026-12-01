import { createTempDatabase } from '@tatva/db/testing';
import type { Storage } from '@tatva/storage';
import { PDFDict, PDFDocument, PDFName } from 'pdf-lib';
import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { canvasSvg, wrap } from '../src/exports/canvas-render';
import { markFailed, runCanvasExport, runCanvasExportSweep } from '../src/jobs/canvas-export';

/**
 * G-15 canvas export: PDF pages equal the frames asked for; PNG of a board; the "Made with AI" mark is
 * drawn (pixel sample); a picture whose file has gone shows the neutral tile; too large fails with a
 * closed reason; the failed path marks the row; save-to-project adds a project asset; the sweep keeps
 * saved files and removes the rest. Storage is an in-memory stand-in (local SeaweedFS is TD-70).
 */
type Temp = Awaited<ReturnType<typeof createTempDatabase>>;
let temp: Temp;
let owner: string;
let project: string;
let doc: string;
const objects = new Map<string, Buffer>();
const storage = {
  read: (key: string) => {
    const b = objects.get(key);
    return b ? Promise.resolve(b) : Promise.reject(new Error('missing'));
  },
  write: (key: string, body: Buffer) => {
    objects.set(key, body);
    return Promise.resolve();
  },
  remove: (key: string) => {
    objects.delete(key);
    return Promise.resolve();
  },
} as unknown as Storage;

const el = (o: Record<string, unknown>) => ({
  type: 'shape',
  parent_id: null,
  z: 1,
  x: 0,
  y: 0,
  w: 100,
  h: 100,
  rotation: 0,
  props: { shape: 'rectangle', fill: 'sage' },
  locked: false,
  ...o,
});

async function insert(e: Record<string, unknown>): Promise<string> {
  const [r] = await temp.sql<{ id: string }[]>`
    INSERT INTO canvas_elements (document_id, parent_id, type, z, x, y, w, h, rotation, props, file_id, locked, created_by)
    VALUES (${doc}, ${(e.parent_id as string | null) ?? null}, ${e.type as string}, ${e.z as number}, ${e.x as number}, ${e.y as number},
            ${e.w as number}, ${e.h as number}, 0, ${JSON.stringify(e.props)}::jsonb, ${(e.file_id as string | null) ?? null}, false, ${owner})
    RETURNING id`;
  return r!.id;
}

async function exportRow(format: string, scope: object, scale = 1): Promise<string> {
  const [r] = await temp.sql<{ id: string }[]>`
    INSERT INTO canvas_exports (document_id, requested_by, format, scope, scale, doc_version)
    VALUES (${doc}, ${owner}, ${format}, ${JSON.stringify(scope)}::jsonb, ${scale}, 1) RETURNING id`;
  return r!.id;
}

let frameA: string;
let frameB: string;
let aiFile: string;

beforeAll(async () => {
  temp = await createTempDatabase();
  const [u] = await temp.sql<{ id: string }[]>`
    INSERT INTO users (phone, name, status, active_role) VALUES ('+919800015001', 'Asha Rao', 'active', 'homeowner') RETURNING id`;
  owner = u!.id;
  const [p] = await temp.sql<
    { id: string }[]
  >`INSERT INTO home_projects (owner_user_id, name) VALUES (${owner}, 'Flat') RETURNING id`;
  project = p!.id;
  const [d] = await temp.sql<{ id: string }[]>`
    INSERT INTO canvas_documents (project_id, owner_user_id, title) VALUES (${project}, ${owner}, 'Living room') RETURNING id`;
  doc = d!.id;
  // A light picture (so the dark AI badge stands out), stored as the display rung.
  const pic = await sharp({
    create: { width: 400, height: 300, channels: 3, background: { r: 240, g: 236, b: 226 } },
  })
    .jpeg()
    .toBuffer();
  objects.set('files/ai/display.jpg', pic);
  const [f] = await temp.sql<{ id: string }[]>`
    INSERT INTO files (owner_user_id, purpose, visibility, storage_key, mime, size_bytes, width, height, sha256, scan_status, moderation_status, exif_stripped, upload_completed_at, variants)
    VALUES (${owner}, 'canvas_asset', 'private', 'files/ai/x.jpg', 'image/jpeg', 10, 400, 300, ${'d'.repeat(64)}, 'clean', 'pending', true, now(),
            '{"display":"files/ai/display.jpg"}'::jsonb) RETURNING id`;
  aiFile = f!.id;
  frameA = await insert(
    el({ type: 'frame', x: 0, y: 0, w: 600, h: 400, props: { name: 'One', fill: 'white' } }),
  );
  frameB = await insert(
    el({ type: 'frame', x: 700, y: 0, w: 600, h: 400, props: { name: 'Two', fill: 'white' } }),
  );
  await insert(
    el({
      type: 'image',
      x: 50,
      y: 50,
      w: 400,
      h: 300,
      z: 2,
      file_id: aiFile,
      props: { file_id: aiFile, made_with_ai: true },
    }),
  );
  await insert(
    el({
      type: 'product',
      x: 760,
      y: 40,
      w: 240,
      h: 320,
      z: 2,
      props: {
        name: 'Teak table',
        match: 'similar',
        from: 'design',
        size_line: '180 x 90 cm · Estimated',
      },
    }),
  );
});
afterAll(async () => {
  await temp?.drop();
});

describe('renderer', () => {
  it('draws the Made with AI badge over an AI picture (dark pixels at the badge), the match label, never a price', async () => {
    const els = (
      await temp.sql`SELECT id, type, parent_id, z, x, y, w, h, rotation, props, locked, version, file_id FROM canvas_elements WHERE document_id = ${doc}`
    ).map((e) => ({ ...e, z: Number(e.z) })) as never[];
    const pic = await sharp(objects.get('files/ai/display.jpg')).jpeg().toBuffer();
    const svg = canvasSvg(
      els,
      { x: 0, y: 0, w: 600, h: 400 },
      { scale: 1, images: new Map([[aiFile, `data:image/jpeg;base64,${pic.toString('base64')}`]]) },
    );
    expect(svg).toContain('Made with Tatva AI');
    const all = canvasSvg(els, { x: 700, y: 0, w: 600, h: 400 }, { scale: 1, images: new Map() });
    expect(all).toContain('Similar product');
    expect(all).not.toMatch(/₹|price/i);
    const { data, info } = await sharp(Buffer.from(svg))
      .raw()
      .toBuffer({ resolveWithObject: true });
    // Inside the badge (picture at 50,50; badge from 58,58): the ink background, not the light picture.
    const at = (x: number, y: number) => data[(y * info.width + x) * info.channels]!;
    expect(at(62, 62)).toBeLessThan(80);
    expect(at(300, 250)).toBeGreaterThan(200);
  });

  it('wraps long text and draws a gone picture as a neutral tile', () => {
    expect(wrap('one two three four five six seven', 60, 16).length).toBeGreaterThan(1);
    const svg = canvasSvg(
      [
        {
          id: '00000000-0000-4000-8000-000000000001',
          type: 'image',
          parent_id: null,
          z: 1,
          x: 0,
          y: 0,
          w: 100,
          h: 100,
          rotation: 0,
          props: { file_id: 'f' },
          locked: false,
          version: 1,
          file_id: 'f',
        } as never,
      ],
      { x: 0, y: 0, w: 100, h: 100 },
      { scale: 1, images: new Map([['f', null]]) },
    );
    expect(svg).toContain('Image no longer available');
  });
});

describe('job', () => {
  it('a PDF of two frames has two pages; a PNG of the board is one picture', async () => {
    const id = await exportRow('pdf', { kind: 'frames', ids: [frameA, frameB] });
    expect(await runCanvasExport({ sql: temp.sql, storage }, id)).toBe('ready');
    const [r] = await temp.sql<{ status: string; page_count: number; key: string }[]>`
      SELECT e.status, e.page_count, f.storage_key AS key FROM canvas_exports e JOIN files f ON f.id = e.file_id WHERE e.id = ${id}`;
    expect(r).toMatchObject({ status: 'ready', page_count: 2 });
    // W1.01 (AC-07): the level printed at issue time stays on the row, whatever changes later.
    const level = async () =>
      (
        await temp.sql<
          { output_level: number }[]
        >`SELECT output_level FROM canvas_exports WHERE id = ${id}`
      )[0]!.output_level;
    expect(await level()).toBe(1);
    await temp.sql`UPDATE canvas_elements SET props = props || '{"made_with_ai": false}'::jsonb`;
    expect(await level()).toBe(1);
    expect((await PDFDocument.load(objects.get(r!.key)!)).getPageCount()).toBe(2);
    const png = await exportRow('png', { kind: 'board' }, 2);
    expect(await runCanvasExport({ sql: temp.sql, storage }, png)).toBe('ready');
    const [p] = await temp.sql<
      { key: string }[]
    >`SELECT f.storage_key AS key FROM canvas_exports e JOIN files f ON f.id = e.file_id WHERE e.id = ${png}`;
    const meta = await sharp(objects.get(p!.key)).metadata();
    expect(meta.format).toBe('png');
    expect(meta.width).toBe((1300 + 48) * 2);
  });

  it('too large fails with a closed reason; the failed path marks a queued row', async () => {
    const id = await exportRow('png', { kind: 'board' }, 2);
    expect(await runCanvasExport({ sql: temp.sql, storage }, id, 1_000_000)).toBe('failed');
    expect(
      (await temp.sql`SELECT status, error_code FROM canvas_exports WHERE id = ${id}`)[0],
    ).toEqual({ status: 'failed', error_code: 'too_large' });
    const q = await exportRow('jpg', { kind: 'board' });
    await markFailed(temp.sql, q, 'crashed');
    expect((await temp.sql`SELECT status FROM canvas_exports WHERE id = ${q}`)[0]).toEqual({
      status: 'failed',
    });
  });

  it('save to project adds a file asset; the sweep keeps it and removes the rest', async () => {
    const id = await exportRow('jpg', { kind: 'frames', ids: [frameA], save_to_project: true });
    expect(await runCanvasExport({ sql: temp.sql, storage }, id)).toBe('ready');
    const [a] = await temp.sql<{ kind: string; source_kind: string }[]>`
      SELECT a.kind, a.source_kind FROM project_assets a JOIN canvas_exports e ON e.file_id = a.file_id WHERE e.id = ${id}`;
    expect(a).toEqual({ kind: 'file', source_kind: 'canvas' });
    await temp.sql`UPDATE canvas_exports SET finished_at = now() - interval '2 hours' WHERE status = 'ready'`;
    const { removed } = await runCanvasExportSweep({ sql: temp.sql, storage }, 30);
    expect(removed).toBe(2);
    const [kept] = await temp.sql<{ deleted: boolean }[]>`
      SELECT f.deleted_at IS NOT NULL AS deleted FROM canvas_exports e JOIN files f ON f.id = e.file_id WHERE e.id = ${id}`;
    expect(kept).toEqual({ deleted: false });
  });
});

describe('hidden layers', () => {
  it('a hidden group and what is inside it are left out of the export', async () => {
    const g = await insert(el({ type: 'group', x: 3000, y: 0, w: 200, h: 200 }));
    await insert(el({ parent_id: g, x: 0, y: 0, w: 200, h: 200 }));
    const lone = await insert(el({ x: 3500, y: 0 }));
    await temp.sql`UPDATE canvas_elements SET hidden = true WHERE id IN (${g}, ${lone})`;
    const png = await exportRow('png', { kind: 'board' }, 1);
    expect(await runCanvasExport({ sql: temp.sql, storage }, png)).toBe('ready');
    const [p] = await temp.sql<
      { key: string }[]
    >`SELECT f.storage_key AS key FROM canvas_exports e JOIN files f ON f.id = e.file_id WHERE e.id = ${png}`;
    // Only the two frames (0 to 1300 wide) and the margin: nothing at x 3000 or beyond.
    expect((await sharp(objects.get(p!.key)).metadata()).width).toBe(1300 + 48);
    await temp.sql`UPDATE canvas_elements SET deleted_at = now() WHERE id IN (${g}, ${lone}) OR parent_id = ${g}`;
  });
});

describe('vector PDF on paper (W2.01, AC-09)', () => {
  it('an A3 landscape PDF has that page size and writes the words as text', async () => {
    const frame = await insert(
      el({
        type: 'frame',
        x: 2000,
        y: 0,
        w: 800,
        h: 600,
        props: { name: 'Words', clip: true, fill: 'white' },
      }),
    );
    await insert(
      el({
        type: 'text',
        parent_id: frame,
        x: 40,
        y: 40,
        w: 600,
        h: 60,
        props: { text: 'Warm oak floor', size: 'l' },
      }),
    );
    const [r] = await temp.sql<{ id: string }[]>`
      INSERT INTO canvas_exports (document_id, requested_by, format, scope, scale, doc_version, paper)
      VALUES (${doc}, ${owner}, 'pdf', ${JSON.stringify({ kind: 'frames', ids: [frame] })}::jsonb, 1, 1, 'A3-landscape')
      RETURNING id`;
    expect(await runCanvasExport({ sql: temp.sql, storage }, r!.id)).toBe('ready');
    const [f] = await temp.sql<{ key: string }[]>`
      SELECT f.storage_key AS key FROM canvas_exports e JOIN files f ON f.id = e.file_id WHERE e.id = ${r!.id}`;
    const bytes = objects.get(f!.key)!;
    const pdf = await PDFDocument.load(bytes);
    const { width, height } = pdf.getPage(0).getSize();
    expect([Math.round(width), Math.round(height)]).toEqual([1191, 842]);
    // A font resource on the page: the words are text a reader can select, not pixels.
    const fonts = pdf.getPage(0).node.Resources()?.lookup(PDFName.of('Font'), PDFDict);
    expect(fonts?.keys().length).toBeGreaterThan(0);
  });
});
