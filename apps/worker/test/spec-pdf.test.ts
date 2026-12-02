import { randomUUID } from 'node:crypto';
import type { DesignSpec } from '@tatva/contracts';
import { createTempDatabase } from '@tatva/db/testing';
import type { Storage } from '@tatva/storage';
import { PDFDocument } from 'pdf-lib';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { measureText, pieceSizeText, renderSpecPdf } from '../src/exports/spec-pdf';
import { loadFonts } from '../src/jobs/board-export';
import { runRedesignExport } from '../src/jobs/redesign-export';

/**
 * AI3-08: the design specification PDF made by J-41 (kind `spec_pdf`). The drawing is a pure
 * function of the stored spec; the job runs against a real database with an in-memory store.
 * Sizes and names are TEST FIXTURES.
 */

const ID = '11111111-1111-4111-8111-111111111111';

const spec = (over: Partial<DesignSpec> = {}): DesignSpec => ({
  project_id: ID,
  concept: { output_id: ID, label: 'Quiet Oak' },
  room: {
    design_project_id: ID,
    title: 'Living room from photo',
    width: { value_mm: 4200, state: 'estimated' },
    depth: { value_mm: 5500, state: 'site_verified' },
    ceiling_height: { value_mm: 2900, state: 'estimated' },
    openings: [
      {
        id: 'door-0',
        kind: 'door',
        wall: 'east',
        width: { value_mm: 900, state: 'estimated' },
        height_mm: 2100,
      },
    ],
  },
  pieces: [
    {
      ref: 'concept-0',
      name: 'Low platform sofa',
      category: 'sofa',
      size: { width_mm: 2100, depth_mm: 900, height_mm: 750 },
      source: 'template_estimate',
      source_note: 'Estimated from the Tatva AI concept with a Tatva template size.',
      product: null,
      placed: true,
    },
    {
      ref: 'concept-1',
      name: 'Paper screens',
      category: null,
      size: null,
      source: null,
      source_note: 'Tatva cannot size this yet.',
      product: null,
      placed: false,
    },
  ],
  materials: [
    {
      surface: 'floor',
      name: 'Natural oak',
      material_id: 'oak-natural',
      source: 'room',
      note: null,
    },
  ],
  lighting_points: [],
  lighting_ideas: ['warm lamps'],
  open_items: [
    {
      kind: 'room_not_measured',
      ref: 'room.width',
      text: 'Room width is not measured on site yet.',
    },
    { kind: 'piece_no_size', ref: 'concept-1', text: 'Paper screens: no size yet.' },
  ],
  design_status: 'preliminary_design',
  ...over,
});

describe('spec PDF drawing (AI3-08)', () => {
  it('says the state of every size and where each piece size comes from', () => {
    expect(measureText({ value_mm: 4200, state: 'estimated' })).toBe('4,200 mm (estimated)');
    expect(measureText({ value_mm: 5500, state: 'site_verified' })).toBe(
      '5,500 mm (measured on site)',
    );
    expect(pieceSizeText(spec().pieces[0]!)).toBe(
      '2100 x 900 x 750 mm (W x D x H). Template estimate',
    );
    expect(pieceSizeText(spec().pieces[1]!)).toBe('No size yet');
  });

  it('prints the status, the level, every piece and every open item, and no em dash', async () => {
    const out = await renderSpecPdf(
      { title: 'Living room', date: '2 Dec 2026', spec: spec() },
      loadFonts(),
    );
    const all = out.texts.join('\n');
    expect(all).toContain('Design specification');
    expect(all).toContain('Early design.');
    expect(all).toContain('Level 2');
    expect(all).toContain('Low platform sofa');
    expect(all).toContain('Paper screens (not placed in the room)');
    expect(all).toContain('Room width is not measured on site yet.');
    expect(all).toContain('Paper screens: no size yet.');
    expect(all).toContain('Floor: Natural oak');
    expect(all).toContain('Idea: warm lamps');
    expect(all).not.toMatch(/—/);
    expect(all).not.toMatch(/\bAI\b(?<!Tatva AI)/);
    expect(out.level.output_level).toBe(2);
    const doc = await PDFDocument.load(out.bytes);
    expect(doc.getPageCount()).toBe(out.pageCount);
  });

  it('a picture-only spec prints level 1', async () => {
    const out = await renderSpecPdf(
      {
        title: 'Living room',
        date: '2 Dec 2026',
        spec: spec({ room: null, design_status: 'visual_concept' }),
      },
      loadFonts(),
    );
    expect(out.level.output_level).toBe(1);
    expect(out.texts.join('\n')).toContain('No room with sizes yet.');
  });
});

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
let version: string;
let photoFile: string;

beforeAll(async () => {
  temp = await createTempDatabase();
  const [u] = await temp.sql<{ id: string }[]>`
    INSERT INTO users (phone, name, status, active_role)
    VALUES ('+919000077408', 'Asha', 'active', 'homeowner') RETURNING id`;
  owner = u!.id;
  const [p] = await temp.sql<{ id: string }[]>`
    INSERT INTO design_projects (owner_user_id, title, room_type)
    VALUES (${owner}, 'Living room', 'living') RETURNING id`;
  project = p!.id;
  const key = `files/${randomUUID()}/original`;
  const [f] = await temp.sql<{ id: string }[]>`
    INSERT INTO files (owner_user_id, purpose, storage_key, mime, size_bytes, scan_status, exif_stripped,
                       moderation_status, source_kind)
    VALUES (${owner}, 'cover', ${key}, 'image/jpeg', 10, 'clean', true, 'approved', 'user_upload')
    RETURNING id`;
  photoFile = f!.id;
  const [v] = await temp.sql<{ id: string }[]>`
    INSERT INTO redesign_versions (project_id, user_id, number, kind, file_id, original_file_id, made_with_ai)
    VALUES (${project}, ${owner}, 1, 'original', ${photoFile}, ${photoFile}, false) RETURNING id`;
  version = v!.id;
}, 60_000);

afterAll(async () => {
  await temp?.drop();
});

describe('J-41 spec PDF (AI3-08)', () => {
  it('a spec_pdf row needs its spec, and an image row may not carry one', async () => {
    await expect(
      temp.sql`INSERT INTO redesign_exports (version_id, project_id, requested_by_user_id, kind)
               VALUES (${version}, ${project}, ${owner}, 'spec_pdf')`,
    ).rejects.toThrow(/redesign_exports_spec_ck/);
    await expect(
      temp.sql`INSERT INTO redesign_exports (version_id, project_id, requested_by_user_id, kind, spec)
               VALUES (${version}, ${project}, ${owner}, 'image', '{}'::jsonb)`,
    ).rejects.toThrow(/redesign_exports_spec_ck/);
  });

  it('prints the stored spec as a private PDF with the level it prints', async () => {
    const [e] = await temp.sql<{ id: string }[]>`
      INSERT INTO redesign_exports (version_id, project_id, requested_by_user_id, kind, spec)
      VALUES (${version}, ${project}, ${owner}, 'spec_pdf', ${JSON.stringify(spec())}::jsonb)
      RETURNING id`;
    const id = e!.id;
    expect(await runRedesignExport({ sql: temp.sql, storage }, id)).toBe('ready');
    const [r] = await temp.sql<
      {
        status: string;
        stage: string;
        byte_size: number;
        output_level: number;
        width: number | null;
        storage_key: string;
        mime: string;
        purpose: string;
        source_file_id: string;
      }[]
    >`
      SELECT e.status, e.stage, e.byte_size, e.output_level, e.width, f.storage_key, f.mime,
             f.purpose::text AS purpose, f.source_file_id
        FROM redesign_exports e JOIN files f ON f.id = e.file_id WHERE e.id = ${id}`;
    expect(r).toMatchObject({
      status: 'ready',
      stage: 'ready',
      output_level: 2,
      width: null,
      storage_key: `exports/redesigns/${id}.pdf`,
      mime: 'application/pdf',
      purpose: 'redesign_export',
      source_file_id: photoFile,
    });
    const bytes = objects.get(r!.storage_key)!;
    expect(bytes.byteLength).toBe(r!.byte_size);
    expect(bytes.subarray(0, 5).toString()).toBe('%PDF-');
    expect(await runRedesignExport({ sql: temp.sql, storage }, id)).toBe('skipped');
  });

  it('fails with render when the stored spec is not a spec', async () => {
    const [e] = await temp.sql<{ id: string }[]>`
      INSERT INTO redesign_exports (version_id, project_id, requested_by_user_id, kind, spec)
      VALUES (${version}, ${project}, ${owner}, 'spec_pdf', '{"pieces":"no"}'::jsonb) RETURNING id`;
    expect(await runRedesignExport({ sql: temp.sql, storage }, e!.id)).toBe('failed');
    const [r] = await temp.sql<{ failure_reason: string }[]>`
      SELECT failure_reason FROM redesign_exports WHERE id = ${e!.id}`;
    expect(r!.failure_reason).toBe('render');
  });
});
