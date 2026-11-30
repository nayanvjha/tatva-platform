import { randomUUID } from 'node:crypto';
import { REDESIGN_EXPORT_MAX_EDGE, REDESIGN_EXPORT_PAIR_MAX_WIDTH } from '@tatva/contracts';
import { createTempDatabase } from '@tatva/db/testing';
import type { Storage } from '@tatva/storage';
import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  LEVEL_TEXT,
  PAIR_FOOTER_TEXT,
  pairLayout,
  renderBeforeAfterPng,
  renderRedesignPng,
} from '../src/exports/redesign-png';
import { aiTagChip, aiXmp, chipImage, tagGeometry, textImage } from '../src/media/ai-tag';
import { runRedesignExport, runRedesignExportSweep } from '../src/jobs/redesign-export';

/**
 * J-41 redesign export (EC-011a; D-EC-11A01 to D-EC-11A06). The drawing is tested as pure functions
 * of image bytes; the job runs against a real database with an in-memory store standing in for S3
 * (the local SeaweedFS is not needed): stages, `design_gone`, cancel, and a sweep that leaves no
 * file behind.
 */

const xmp = aiXmp({ runId: 'run-1', model: 'fake-model', provider: 'fake' });

/** A flat-colour JPEG, like a stored design or photo. */
function photo(width: number, height: number, rgb: [number, number, number]): Promise<Buffer> {
  return sharp({
    create: { width, height, channels: 3, background: { r: rgb[0], g: rgb[1], b: rgb[2] } },
  })
    .jpeg({ quality: 90 })
    .toBuffer();
}

/** Contrast in a region: a chip with words spans light and dark; flat colour does not. */
async function spread(bytes: Buffer, left: number, top: number, width: number, height: number) {
  const region = await sharp(bytes).extract({ left, top, width, height }).toBuffer();
  const stats = await sharp(region).stats();
  return Math.min(...stats.channels.slice(0, 3).map((c) => c.max - c.min));
}

describe('the mark (D-EC-11A04)', () => {
  it('draws its words from the bundled font file', async () => {
    const words = await textImage('Made with AI', 20);
    expect(words).not.toBeNull();
    expect(words!.width).toBeGreaterThan(60);
    expect(words!.height).toBeGreaterThan(10);
  });

  it('is an opaque chip at least the old tag width, never wider than allowed', async () => {
    const g = tagGeometry(1024, 768);
    const chip = await aiTagChip(1024, 768);
    expect(chip.left).toBe(g.left);
    expect(chip.top).toBe(g.top);
    expect(chip.height).toBe(g.height);
    expect(chip.width).toBeGreaterThanOrEqual(g.width);
    const narrow = await chipImage('A long label that cannot fit', 40, { maxWidth: 90 });
    expect(narrow.width).toBe(90);
    const meta = await sharp(narrow.input).metadata();
    expect(meta.width).toBe(90);
    expect(meta.height).toBe(40);
  });
});

describe('PNG drawing (D-EC-11A03)', () => {
  it('exports the design alone as a PNG with the mark and the AI manifest', async () => {
    const out = await renderRedesignPng(await photo(1200, 900, [40, 90, 140]), xmp);
    const meta = await sharp(out.bytes).metadata();
    expect(meta.format).toBe('png');
    expect([meta.width, meta.height]).toEqual([1200, 900]);
    expect(meta.hasAlpha).toBe(false);
    const manifest = meta.xmp?.toString() ?? '';
    expect(manifest).toContain('tatva:generator="Tatva AI"');
    expect(manifest).toContain('trainedAlgorithmicMedia');
    const g = tagGeometry(1200, 900);
    expect(await spread(out.bytes, g.left, g.top, g.width, g.height)).toBeGreaterThan(120);
    // The opposite corner is untouched.
    expect(await spread(out.bytes, 1200 - g.width - 2, 2, g.width, g.height)).toBeLessThan(12);
  });

  it('fits a large design inside the edge cap and never enlarges a small one', async () => {
    const big = await renderRedesignPng(await photo(4000, 3000, [200, 180, 150]), null);
    expect(Math.max(big.width, big.height)).toBe(REDESIGN_EXPORT_MAX_EDGE);
    const small = await renderRedesignPng(await photo(640, 480, [200, 180, 150]), null);
    expect([small.width, small.height]).toEqual([640, 480]);
  });

  it('drops every source metadata field except the AI manifest', async () => {
    const withExif = await sharp(await photo(800, 600, [10, 120, 60]))
      .withExif({ IFD0: { Make: 'TestCam', Model: 'Phone 1' } })
      .jpeg()
      .toBuffer();
    expect((await sharp(withExif).metadata()).exif).toBeDefined();
    const out = await renderRedesignPng(withExif, xmp);
    const meta = await sharp(out.bytes).metadata();
    expect(meta.exif).toBeUndefined();
    expect(meta.xmp?.toString()).not.toContain('TestCam');
  });

  it('lays out two halves at one height within the width cap', () => {
    const l = pairLayout({ width: 1600, height: 1200 }, { width: 1600, height: 1200 });
    expect(l.width).toBeLessThanOrEqual(REDESIGN_EXPORT_PAIR_MAX_WIDTH);
    expect(l.wb).toBe(l.wa);
    expect(l.width).toBe(l.wb + l.gap + l.wa);
    expect(l.height).toBe(l.h + l.footer);
    const tall = pairLayout({ width: 600, height: 900 }, { width: 900, height: 600 });
    expect(tall.h).toBe(600);
    expect(tall.width).toBeLessThanOrEqual(REDESIGN_EXPORT_PAIR_MAX_WIDTH);
  });

  it('marks only the design half of a before and after, with labels and the footer line', async () => {
    const before = await photo(1000, 750, [90, 90, 90]);
    const after = await photo(1000, 750, [30, 110, 160]);
    const out = await renderBeforeAfterPng(before, after, xmp);
    const l = pairLayout({ width: 1000, height: 750 }, { width: 1000, height: 750 });
    expect([out.width, out.height]).toEqual([l.width, l.height]);
    const meta = await sharp(out.bytes).metadata();
    expect(meta.format).toBe('png');
    expect(meta.hasAlpha).toBe(false);
    const g = tagGeometry(l.wa, l.h);
    // The AI tag sits at the bottom-start of the design half...
    expect(
      await spread(out.bytes, l.wb + l.gap + g.left, g.top, g.width, g.height),
    ).toBeGreaterThan(120);
    // ...and not on the person's photo.
    expect(await spread(out.bytes, g.left, g.top, g.width, g.height)).toBeLessThan(12);
    // "Before" and "After" chips at the top corners, words in the footer.
    expect(await spread(out.bytes, g.left, g.left, g.height, g.height)).toBeGreaterThan(120);
    expect(
      await spread(out.bytes, l.wb + l.gap + g.left, g.left, g.height, g.height),
    ).toBeGreaterThan(120);
    expect(await spread(out.bytes, 0, l.h, Math.round(l.width / 3), l.footer)).toBeGreaterThan(120);
    expect(meta.xmp?.toString()).toContain('tatva:generator="Tatva AI"');
  });
});

// ---------------------------------------------------------------------------------------------
// The job, against a real database and an in-memory store

type TempDb = Awaited<ReturnType<typeof createTempDatabase>>;
let temp: TempDb;
const objects = new Map<string, Buffer>();
const storage = {
  read: (key: string) => {
    const v = objects.get(key);
    return v ? Promise.resolve(v) : Promise.reject(new Error('NoSuchKey'));
  },
  write: (key: string, bytes: Buffer) => {
    objects.set(key, Buffer.from(bytes));
    return Promise.resolve();
  },
  remove: (key: string) => {
    objects.delete(key);
    return Promise.resolve();
  },
} as unknown as Storage;

let owner: string;
let project: string;
let aiVersion: string;
let photoVersion: string;
let aiFile: string;

async function file(
  purpose: 'cover' | 'ai_output',
  bytes: Buffer,
  source?: string,
): Promise<string> {
  const key = `files/${randomUUID()}/original`;
  objects.set(key, bytes);
  const [f] = await temp.sql<{ id: string }[]>`
    INSERT INTO files (owner_user_id, purpose, storage_key, mime, size_bytes, scan_status, exif_stripped,
                       moderation_status, source_kind, source_file_id, derivation)
    VALUES (${owner}, ${purpose}, ${key}, 'image/jpeg', ${bytes.byteLength}, 'clean', true, 'approved',
            ${purpose === 'ai_output' ? 'ai_output' : 'user_upload'}, ${source ?? null},
            ${purpose === 'ai_output' ? 'ai_output' : null})
    RETURNING id`;
  return f!.id;
}

async function request(versionId: string, kind: 'image' | 'before_after'): Promise<string> {
  const [e] = await temp.sql<{ id: string }[]>`
    INSERT INTO redesign_exports (version_id, project_id, requested_by_user_id, kind)
    VALUES (${versionId}, ${project}, ${owner}, ${kind}) RETURNING id`;
  return e!.id;
}

async function exportRow(id: string) {
  const [r] = await temp.sql<
    {
      status: string;
      stage: string;
      failure_reason: string | null;
      width: number | null;
      height: number | null;
      byte_size: number | null;
      storage_key: string | null;
      purpose: string | null;
      derivation: string | null;
      source_file_id: string | null;
    }[]
  >`
    SELECT e.status, e.stage, e.failure_reason, e.width, e.height, e.byte_size, f.storage_key,
           f.purpose::text AS purpose, f.derivation, f.source_file_id
      FROM redesign_exports e LEFT JOIN files f ON f.id = e.file_id WHERE e.id = ${id}`;
  return r!;
}

beforeAll(async () => {
  temp = await createTempDatabase();
  const [u] = await temp.sql<{ id: string }[]>`
    INSERT INTO users (phone, name, status, active_role)
    VALUES ('+919000077401', 'Asha', 'active', 'homeowner') RETURNING id`;
  owner = u!.id;
  const [p] = await temp.sql<{ id: string }[]>`
    INSERT INTO design_projects (owner_user_id, title, room_type)
    VALUES (${owner}, 'Living room', 'living') RETURNING id`;
  project = p!.id;
  const photoFile = await file('cover', await photo(900, 675, [120, 120, 110]));
  aiFile = await file('ai_output', await photo(900, 675, [30, 100, 150]), photoFile);
  const [v1] = await temp.sql<{ id: string }[]>`
    INSERT INTO redesign_versions (project_id, user_id, number, kind, file_id, original_file_id, made_with_ai)
    VALUES (${project}, ${owner}, 1, 'original', ${photoFile}, ${photoFile}, false) RETURNING id`;
  photoVersion = v1!.id;
  const [v2] = await temp.sql<{ id: string }[]>`
    INSERT INTO redesign_versions (project_id, user_id, number, kind, file_id, original_file_id, made_with_ai)
    VALUES (${project}, ${owner}, 2, 'ai_redesign', ${aiFile}, ${photoFile}, true) RETURNING id`;
  aiVersion = v2!.id;
}, 60_000);

afterAll(async () => {
  await temp?.drop();
});

describe('J-41 redesign export', () => {
  it('writes the design as a private redesign_export PNG drawn from the AI image', async () => {
    const id = await request(aiVersion, 'image');
    expect(await runRedesignExport({ sql: temp.sql, storage }, id)).toBe('ready');
    const r = await exportRow(id);
    expect(r).toMatchObject({
      status: 'ready',
      stage: 'ready',
      width: 900,
      height: 675,
      purpose: 'redesign_export',
      derivation: 'redesign_export',
      source_file_id: aiFile,
    });
    expect(r.storage_key).toBe(`exports/redesigns/${id}.png`);
    const bytes = objects.get(r.storage_key!)!;
    expect(bytes.byteLength).toBe(r.byte_size);
    expect((await sharp(bytes).metadata()).format).toBe('png');
    // W1.01 (AC-05): the level printed on the file is stored on the row at issue time.
    const [lv] = await temp.sql<{ output_level: number }[]>`
      SELECT output_level FROM redesign_exports WHERE id = ${id}`;
    expect(lv!.output_level).toBe(1);
    expect(LEVEL_TEXT).toBe('Level 1: Visual idea only');
    expect(PAIR_FOOTER_TEXT).toContain('Made with Tatva AI. Level 1: Visual idea only.');
    // A second run of the same job does nothing.
    expect(await runRedesignExport({ sql: temp.sql, storage }, id)).toBe('skipped');
  });

  it('writes a before and after with both halves', async () => {
    const id = await request(aiVersion, 'before_after');
    expect(await runRedesignExport({ sql: temp.sql, storage }, id)).toBe('ready');
    const r = await exportRow(id);
    const l = pairLayout({ width: 900, height: 675 }, { width: 900, height: 675 });
    expect([r.width, r.height]).toEqual([l.width, l.height]);
  });

  it('refuses a version not made with AI as design_gone', async () => {
    const id = await request(photoVersion, 'image');
    expect(await runRedesignExport({ sql: temp.sql, storage }, id)).toBe('failed');
    expect(await exportRow(id)).toMatchObject({ status: 'failed', failure_reason: 'design_gone' });
  });

  it('keeps nothing when cancelled while the image is drawn', async () => {
    await temp.sql`DELETE FROM redesign_exports WHERE status IN ('queued', 'preparing')`;
    const id = await request(aiVersion, 'image');
    const before = objects.size;
    const outcome = await runRedesignExport(
      {
        sql: temp.sql,
        storage,
        afterRender: async () => {
          await temp.sql`UPDATE redesign_exports SET status = 'cancelled', stage = 'cancelled',
                                                     failure_reason = 'cancelled' WHERE id = ${id}`;
        },
      },
      id,
    );
    expect(outcome).toBe('skipped');
    expect(objects.size).toBe(before);
    expect(await exportRow(id)).toMatchObject({ status: 'cancelled', storage_key: null });
  });

  it('sweeps every export and its file after the age', async () => {
    await temp.sql`UPDATE redesign_exports SET created_at = now() - interval '2 hours'`;
    const keys = (
      await temp.sql<{ storage_key: string }[]>`
        SELECT f.storage_key FROM redesign_exports e JOIN files f ON f.id = e.file_id`
    ).map((k) => k.storage_key);
    expect(keys.length).toBeGreaterThan(0);
    const { removed } = await runRedesignExportSweep({ sql: temp.sql, storage }, 30);
    expect(removed).toBeGreaterThan(0);
    for (const k of keys) expect(objects.has(k)).toBe(false);
    const [left] = await temp.sql<{ n: number }[]>`SELECT count(*)::int AS n FROM redesign_exports`;
    expect(left!.n).toBe(0);
    const [files] = await temp.sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM files WHERE purpose = 'redesign_export' AND deleted_at IS NULL`;
    expect(files!.n).toBe(0);
  });
});
