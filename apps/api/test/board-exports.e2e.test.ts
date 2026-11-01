import { randomUUID } from 'node:crypto';
import { BoardDetail, BoardExport } from '@tatva/contracts';
import type { Storage } from '@tatva/storage';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { STORAGE } from '../src/infra/infra.module';
import { conversationKit, errorOf } from './conversations';
import { createHarness, type Harness } from './harness';
import { bearer } from './member';

/**
 * A4 B-07 PDF export routes (Part 11 phase 11.5; D-A4-13 to D-A4-15, D-A4-31) against the real
 * database, Valkey and the SeaweedFS stand-in. J-25 itself is proved in the worker's
 * board-export test; here the worker's "ready" is written directly.
 */

let h: Harness;
let k: ReturnType<typeof conversationKit>;
let storage: Storage;
let ho: { token: string; userId: string };
let other: { token: string; userId: string };

const BOARDS = '/api/v1/boards';
const server = () => k.server();
const exportSwitch = (enabled: boolean) =>
  h.db
    .sql`UPDATE settings SET value = value || ${JSON.stringify({ enabled })}::jsonb WHERE key = 'features.board_export'`;

async function board(token: string) {
  const res = await request(server())
    .post(BOARDS)
    .set(bearer(token))
    .set('Idempotency-Key', randomUUID())
    .send({ name: 'Living room, Sector 56' })
    .expect(201);
  return BoardDetail.parse(res.body);
}
const start = (token: string, id: string) =>
  request(server())
    .post(`${BOARDS}/${id}/exports`)
    .set(bearer(token))
    .send({ include_sources: true, include_notes: false });

beforeAll(async () => {
  h = await createHarness({ valkeyDb: 13 });
  k = conversationKit(h, '9878');
  storage = h.app.get<Storage>(STORAGE);
  await h.db
    .sql`UPDATE settings SET value = '{"enabled":true}'::jsonb WHERE key = 'features.boards'`;
  await exportSwitch(true);
  ho = await k.homeowner('Priya Malhotra', 'homeowner');
  other = await k.homeowner('Kiran Rao', 'homeowner');
});

afterAll(async () => {
  await h?.close();
});

describe('board PDF export routes (A4 11.5)', () => {
  it('queues one export per board, reports progress, hands out a signed URL when ready, and deletes it after delivery', async () => {
    const b = await board(ho.token);
    const first = await start(ho.token, b.id).expect(202);
    const exp = BoardExport.parse(first.body);
    expect(exp).toMatchObject({
      board_id: b.id,
      status: 'queued',
      file_name: 'Living room, Sector 56, Tatva board.pdf',
      url: null,
    });
    const again = await start(ho.token, b.id).expect(200);
    expect(again.body.id).toBe(exp.id);
    const [event] = await h.db.sql<{ props: Record<string, unknown> }[]>`
      SELECT props FROM analytics_events WHERE name = 'board_export_requested' AND entity_id = ${b.id}`;
    expect(event!.props).toEqual({ board_id: b.id, include_sources: true, include_notes: false });

    // What J-25 writes when it finishes.
    const key = `exports/${exp.id}.pdf`;
    await storage.write(key, Buffer.from('%PDF-1.7 test'), 'application/pdf');
    const [file] = await h.db.sql<{ id: string }[]>`
      INSERT INTO files (owner_user_id, purpose, storage_key, mime, size_bytes, scan_status, exif_stripped, moderation_status, derivation)
      VALUES (${ho.userId}, 'board_export', ${key}, 'application/pdf', 13, 'clean', true, 'approved', 'board_export') RETURNING id`;
    await h.db
      .sql`UPDATE board_exports SET status = 'ready', file_id = ${file!.id}, page_count = 2, byte_size = 13 WHERE id = ${exp.id}`;

    const ready = BoardExport.parse(
      (
        await request(server())
          .get(`${BOARDS}/${b.id}/exports/${exp.id}`)
          .set(bearer(ho.token))
          .expect(200)
      ).body,
    );
    expect(ready).toMatchObject({ status: 'ready', page_count: 2, byte_size: 13 });
    expect(ready.url).toMatch(/^https?:\/\//);
    const life = Date.parse(ready.url_expires_at!) - Date.now();
    expect(life).toBeGreaterThan(500_000);
    expect(life).toBeLessThanOrEqual(600_000);

    await request(server())
      .delete(`${BOARDS}/${b.id}/exports/${exp.id}`)
      .set(bearer(ho.token))
      .expect(204);
    expect(await h.db.sql`SELECT 1 FROM board_exports WHERE id = ${exp.id}`).toHaveLength(0);
    const [gone] = await h.db.sql<
      { deleted: boolean }[]
    >`SELECT deleted_at IS NOT NULL AS deleted FROM files WHERE id = ${file!.id}`;
    expect(gone!.deleted).toBe(true);
    expect(await storage.head(key)).toBeNull();
    const [delivered] = await h.db.sql<{ props: Record<string, unknown> }[]>`
      SELECT props FROM analytics_events WHERE name = 'board_export_delivered' AND entity_id = ${b.id}`;
    expect(delivered!.props).toEqual({ board_id: b.id, page_count: 2 });
    await request(server())
      .get(`${BOARDS}/${b.id}/exports/${exp.id}`)
      .set(bearer(ho.token))
      .expect(404);
  });

  it('cancels a running export', async () => {
    const b = await board(ho.token);
    const exp = BoardExport.parse((await start(ho.token, b.id).expect(202)).body);
    await request(server())
      .delete(`${BOARDS}/${b.id}/exports/${exp.id}`)
      .set(bearer(ho.token))
      .expect(204);
    expect(await h.db.sql`SELECT 1 FROM board_exports WHERE id = ${exp.id}`).toHaveLength(0);
    // A new export can start at once.
    await start(ho.token, b.id).expect(202);
  });

  it("is the owner's only: another member, a guest and a suspended owner are refused", async () => {
    const b = await board(ho.token);
    const exp = BoardExport.parse((await start(ho.token, b.id).expect(202)).body);
    const theirs = await start(other.token, b.id).expect(404);
    expect(errorOf(theirs.body).code).toBe('BOARD_NOT_FOUND');
    await request(server())
      .get(`${BOARDS}/${b.id}/exports/${exp.id}`)
      .set(bearer(other.token))
      .expect(404);
    await request(server())
      .delete(`${BOARDS}/${b.id}/exports/${exp.id}`)
      .set(bearer(other.token))
      .expect(404);
    await request(server())
      .post(`${BOARDS}/${b.id}/exports`)
      .send({ include_sources: true, include_notes: true })
      .expect(401);
    const member = await k.homeowner('Neha Bhatia', 'homeowner');
    const mine = await board(member.token);
    await h.db
      .sql`UPDATE users SET status = 'suspended', suspended_at = now(), suspension_reason_code = 'other' WHERE id = ${member.userId}`;
    const refused = await start(member.token, mine.id).expect(403);
    expect(errorOf(refused.body).code).toBe('ACCOUNT_SUSPENDED');
  });

  it('answers 404 while export is switched off, and while boards are off', async () => {
    const b = await board(ho.token);
    await exportSwitch(false);
    try {
      await start(ho.token, b.id).expect(404);
    } finally {
      await exportSwitch(true);
    }
    await h.db
      .sql`UPDATE settings SET value = '{"enabled":false}'::jsonb WHERE key = 'features.boards'`;
    try {
      await start(ho.token, b.id).expect(404);
    } finally {
      await h.db
        .sql`UPDATE settings SET value = '{"enabled":true}'::jsonb WHERE key = 'features.boards'`;
    }
  });

  it('refuses a malformed body and an unknown export', async () => {
    const b = await board(ho.token);
    await request(server())
      .post(`${BOARDS}/${b.id}/exports`)
      .set(bearer(ho.token))
      .send({ include_sources: 'yes' })
      .expect(400);
    const missing = await request(server())
      .get(`${BOARDS}/${b.id}/exports/${randomUUID()}`)
      .set(bearer(ho.token))
      .expect(404);
    expect(errorOf(missing.body).code).toBe('BOARD_EXPORT_NOT_FOUND');
  });
});
