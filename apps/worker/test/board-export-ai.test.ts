import { createHash, randomUUID } from 'node:crypto';
import type { Placement } from '@tatva/core';
import { createTempDatabase } from '@tatva/db/testing';
import type { Storage } from '@tatva/storage';
import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { PdfResult } from '../src/exports/board-pdf';
import { runBoardExport } from '../src/jobs/board-export';

/**
 * T2-3b: the board PDF embeds the concept's AI picture (`ai_design`) from storage itself: the
 * owner's own private file, read by the worker. A deleted design, or a file that is not the
 * owner's, is left blank. Storage is an in-memory stand-in (local SeaweedFS uploads are broken),
 * so this suite needs only Postgres.
 */

type TempDb = Awaited<ReturnType<typeof createTempDatabase>>;
let temp: TempDb;
let owner: string;
let stranger: string;
let jpeg: Buffer;
const blobs = new Map<string, Buffer>();
const reads: string[] = [];
const storage = {
  read: (key: string) => {
    reads.push(key);
    const b = blobs.get(key);
    return b ? Promise.resolve(b) : Promise.reject(new Error('missing'));
  },
  write: (key: string, body: Buffer) => {
    blobs.set(key, body);
    return Promise.resolve();
  },
  remove: (key: string) => {
    blobs.delete(key);
    return Promise.resolve();
  },
} as unknown as Storage;

const pid = (n: number) => `p_${String(n).padStart(10, '0')}`;

beforeAll(async () => {
  temp = await createTempDatabase();
  const [u] = await temp.sql<{ id: string }[]>`
    INSERT INTO users (phone, name, status, active_role)
    VALUES ('+919800000091', 'Priya Malhotra', 'active', 'homeowner') RETURNING id`;
  owner = u!.id;
  const [s] = await temp.sql<{ id: string }[]>`
    INSERT INTO users (phone, name, status, active_role)
    VALUES ('+919800000092', 'Arjun Nair', 'active', 'homeowner') RETURNING id`;
  stranger = s!.id;
  jpeg = await sharp({
    create: { width: 400, height: 300, channels: 3, background: { r: 200, g: 170, b: 120 } },
  })
    .jpeg()
    .toBuffer();
});
afterAll(async () => {
  await temp?.drop();
});

/** An AI output as J-30 leaves it: a private `ai_output` file of `fileOwner` on a run of `owner`. */
async function aiOutput(
  fileOwner: string,
  moderation: 'approved' | 'pending' = 'approved',
): Promise<{ outputId: string; runId: string; key: string }> {
  const sql = temp.sql;
  const fileId = randomUUID();
  const key = `files/${fileId}/display.jpg`;
  blobs.set(key, jpeg);
  await sql`
    INSERT INTO files (id, owner_user_id, purpose, visibility, storage_key, mime, size_bytes, width, height, sha256,
                       variants, scan_status, moderation_status, exif_stripped, upload_completed_at, source_kind)
    VALUES (${fileId}, ${fileOwner}, 'ai_output', 'private', ${key}, 'image/jpeg', ${jpeg.byteLength}, 400, 300,
            ${createHash('sha256').update(fileId).digest('hex')},
            ${JSON.stringify({ original: key, display: key, thumb: key })}::jsonb, 'clean', ${moderation}, true, now(),
            'ai_output')`;
  const [run] = await sql<{ id: string }[]>`
    INSERT INTO ai_runs (user_id, capability, prompt_version, input_hash, consent_version, data_left_india)
    VALUES (${owner}, 'room_redesign', 'v1', ${createHash('sha256').update(key).digest('hex')}, 'v1', false)
    RETURNING id`;
  // Finished, as J-30 leaves it (one active run per capability).
  await sql`UPDATE ai_runs SET status = 'done', finished_at = now() WHERE id = ${run!.id}`;
  const [o] = await sql<{ id: string }[]>`
    INSERT INTO ai_run_outputs (run_id, variant_index, file_id) VALUES (${run!.id}, 0, ${fileId}) RETURNING id`;
  return { outputId: o!.id, runId: run!.id, key };
}

async function boardWithPicture(outputId: string): Promise<string> {
  const sql = temp.sql;
  const [b] = await sql<{ id: string }[]>`
    INSERT INTO boards (owner_user_id, name, made_with_ai)
    VALUES (${owner}, 'Living room moodboard: Scandinavian', true) RETURNING id`;
  const [pic] = await sql<{ id: string }[]>`
    INSERT INTO board_items (board_id, kind, ai_run_output_id, snapshot, sort_order, added_by_user_id)
    VALUES (${b!.id}, 'ai_design', ${outputId}, '{"title":"Concept picture","made_with_ai":true,"w":400,"h":300}',
            0, ${owner}) RETURNING id`;
  const [note] = await sql<{ id: string }[]>`
    INSERT INTO board_items (board_id, kind, note_text, sort_order, added_by_user_id)
    VALUES (${b!.id}, 'note', 'Keep the sofa and the window.', 1, ${owner}) RETURNING id`;
  const placements: Placement[] = [
    {
      id: pid(1),
      kind: 'item',
      item_id: pic!.id,
      x: 24,
      y: 70,
      w: 333,
      h: 250,
      crop: null,
      keep_proportions: true,
      caption: true,
    },
    {
      id: pid(2),
      kind: 'item',
      item_id: note!.id,
      x: 24,
      y: 350,
      w: 547,
      h: 60,
      crop: null,
      keep_proportions: false,
      caption: false,
    },
  ];
  await sql`
    INSERT INTO board_canvases (board_id, version, orientation, background, placements, updated_by_user_id)
    VALUES (${b!.id}, 1, 'portrait', 'ivory', ${JSON.stringify(placements)}::jsonb, ${owner})`;
  return b!.id;
}

async function exportOf(
  boardId: string,
): Promise<{ outcome: string; result: PdfResult; total: number }> {
  const [e] = await temp.sql<{ id: string }[]>`
    INSERT INTO board_exports (board_id, requested_by_user_id, options)
    VALUES (${boardId}, ${owner}, '{"include_sources":true,"include_notes":true}') RETURNING id`;
  let result: PdfResult | null = null;
  const outcome = await runBoardExport(
    { sql: temp.sql, storage, webOrigin: 'https://tatva.in', onRendered: (r) => (result = r) },
    e!.id,
  );
  const [row] = await temp.sql<{ progress_total: number }[]>`
    SELECT progress_total FROM board_exports WHERE id = ${e!.id}`;
  return { outcome, result: result!, total: row!.progress_total };
}

describe('T2-3b board export with the concept picture', () => {
  it("embeds the owner's AI picture from storage, tagged Made with AI", async () => {
    const { outputId, key } = await aiOutput(owner);
    const boardId = await boardWithPicture(outputId);
    reads.length = 0;
    const { outcome, result, total } = await exportOf(boardId);
    expect(outcome).toBe('ready');
    expect(total).toBe(1);
    expect(reads).toContain(key);
    expect(result.texts).toContain('Made with Tatva AI');
    expect(result.texts.some((t) => t.includes('Level 1: Visual idea only'))).toBe(true);
    expect(result.texts).toContain('Concept. Not to scale.');
    expect(result.texts).not.toContain('No longer available on Tatva');
  });

  it('leaves a deleted design blank and never reads its file', async () => {
    const { outputId, runId, key } = await aiOutput(owner);
    const boardId = await boardWithPicture(outputId);
    await temp.sql`UPDATE ai_runs SET deleted_at = now() WHERE id = ${runId}`;
    reads.length = 0;
    const { outcome, result, total } = await exportOf(boardId);
    expect(outcome).toBe('ready');
    expect(total).toBe(0);
    expect(reads).not.toContain(key);
    expect(result.texts).toContain('No longer available on Tatva');
  });

  it("never embeds a file that is not the board owner's", async () => {
    const { outputId, key } = await aiOutput(stranger);
    const boardId = await boardWithPicture(outputId);
    reads.length = 0;
    const { total } = await exportOf(boardId);
    expect(total).toBe(0);
    expect(reads).not.toContain(key);
  });

  it('leaves a picture still being checked by moderation blank (D-ARD-20)', async () => {
    const { outputId, key } = await aiOutput(owner, 'pending');
    const boardId = await boardWithPicture(outputId);
    reads.length = 0;
    const { outcome, total } = await exportOf(boardId);
    expect(outcome).toBe('ready');
    expect(total).toBe(0);
    expect(reads).not.toContain(key);
  });
});
