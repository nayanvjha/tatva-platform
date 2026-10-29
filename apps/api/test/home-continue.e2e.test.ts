import { HomeContinue } from '@tatva/contracts';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { BoardsService } from '../src/modules/boards/boards.service';
import { createHarness, type Harness } from './harness';
import { bearer, memberFactory } from './member';

/**
 * A1 `GET /home/continue` (A1-PLAN T04): homeowner only, own boards and AI designs only, each
 * source answering on its own, switched-off areas never read, and nothing personal in the body.
 */

let h: Harness;
let ho: { token: string; userId: string };
let other: { token: string; userId: string };
let pro: { token: string; userId: string };

const PATH = '/api/v1/home/continue';
const PREFIX = '9861';
const server = () => h.app.getHttpServer();
const read = async (token: string) =>
  HomeContinue.parse((await request(server()).get(PATH).set(bearer(token)).expect(200)).body);

const flag = (key: 'features.boards' | 'features.ai', enabled: boolean) =>
  h.db.sql`UPDATE settings SET value = ${JSON.stringify({ enabled })}::jsonb WHERE key = ${key}`;

async function board(owner: string, name: string, items: number) {
  const [b] = await h.db.sql<{ id: string }[]>`
    INSERT INTO boards (owner_user_id, name) VALUES (${owner}, ${name}) RETURNING id`;
  for (let i = 0; i < items; i++)
    await h.db.sql`INSERT INTO board_items (board_id, kind, note_text, added_by_user_id)
      VALUES (${b!.id}, 'note', ${`Note ${i + 1}`}, ${owner})`;
  return b!.id;
}

async function run(owner: string, status: string, kept = false) {
  const [r] = await h.db.sql<{ id: string }[]>`
    INSERT INTO ai_runs (user_id, capability, status, prompt_version, input_hash, consent_version,
                         data_left_india)
    VALUES (${owner}, 'room_redesign', ${status}::ai_run_status, 'test-1', ${'a'.repeat(64)},
            'test-1', false) RETURNING id`;
  if (kept)
    await h.db
      .sql`INSERT INTO ai_run_outputs (run_id, variant_index, kept) VALUES (${r!.id}, 0, true)`;
  return r!.id;
}

beforeAll(async () => {
  h = await createHarness({ valkeyDb: 13 });
  const member = memberFactory(h, PREFIX);
  ho = await member('Priya Mehta', 'homeowner');
  other = await member('Asha Verma', 'homeowner');
  pro = await member('Meera Shah', 'professional');
  await flag('features.boards', true);
  await flag('features.ai', true);
});

afterAll(async () => {
  await h?.close();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('GET /home/continue access', () => {
  it('is 401 signed out and refuses a professional', async () => {
    await request(server()).get(PATH).expect(401);
    const res = await request(server()).get(PATH).set(bearer(pro.token));
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('ROLE_REQUIRED');
  });
});

describe('GET /home/continue sources (D-70-3, D-A1-04)', () => {
  it('has nothing to continue for a new homeowner', async () => {
    const body = await read(ho.token);
    expect(body).toEqual({
      conversations: { status: 'ok', items: [] },
      boards: { status: 'ok', items: [] },
      ai_designs: { status: 'ok', items: [] },
      has_continuable: false,
    });
  });

  it('does not count an empty board, a cancelled run or a finished run with nothing kept', async () => {
    await board(ho.userId, 'Empty board', 0);
    await run(ho.userId, 'cancelled');
    await run(ho.userId, 'done');
    const body = await read(ho.token);
    expect(body.boards).toEqual({ status: 'ok', items: [] });
    expect(body.ai_designs).toEqual({ status: 'ok', items: [] });
    expect(body.has_continuable).toBe(false);
  });

  it('counts a board with items and continuable AI designs, newest first', async () => {
    const boardId = await board(ho.userId, 'Living room, Sector 56', 2);
    const kept = await run(ho.userId, 'done', true);
    const failed = await run(ho.userId, 'failed');
    const body = await read(ho.token);
    expect(body.has_continuable).toBe(true);
    expect(
      body.boards.status === 'ok' && body.boards.items.map((b) => [b.id, b.item_count]),
    ).toEqual([[boardId, 2]]);
    expect(body.ai_designs.status === 'ok' && body.ai_designs.items.map((r) => r.id)).toEqual([
      failed,
      kept,
    ]);
  });

  it("never shows another homeowner's boards or AI designs", async () => {
    await board(other.userId, 'Their board', 3);
    const theirs = await run(other.userId, 'running');
    const body = await read(ho.token);
    const boards = body.boards.status === 'ok' ? body.boards.items : [];
    const runs = body.ai_designs.status === 'ok' ? body.ai_designs.items : [];
    expect(boards.map((b) => b.name)).not.toContain('Their board');
    expect(runs.map((r) => r.id)).not.toContain(theirs);
    const mine = await read(other.token);
    expect(mine.has_continuable).toBe(true);
  });

  it('leaves out deleted boards and deleted AI designs', async () => {
    const id = await board(other.userId, 'Deleted board', 1);
    await h.db.sql`UPDATE boards SET deleted_at = now() WHERE id = ${id}`;
    await h.db.sql`UPDATE ai_runs SET deleted_at = now() WHERE user_id = ${other.userId}`;
    const body = await read(other.token);
    expect(body.boards.status === 'ok' && body.boards.items.map((b) => b.name)).toEqual([
      'Their board',
    ]);
    expect(body.ai_designs).toEqual({ status: 'ok', items: [] });
  });
});

describe('GET /home/continue switches and failures', () => {
  it('answers off for a switched-off area and never counts it', async () => {
    await flag('features.boards', false);
    await flag('features.ai', false);
    try {
      const body = await read(ho.token);
      expect(body.boards).toEqual({ status: 'off' });
      expect(body.ai_designs).toEqual({ status: 'off' });
      expect(body.has_continuable).toBe(false);
    } finally {
      await flag('features.boards', true);
      await flag('features.ai', true);
    }
  });

  it('answers 200 with one source failed and the others intact', async () => {
    vi.spyOn(h.app.get(BoardsService), 'recentWithItems').mockRejectedValueOnce(new Error('boom'));
    const body = await read(ho.token);
    expect(body.boards).toEqual({ status: 'failed' });
    expect(body.conversations.status).toBe('ok');
    expect(body.ai_designs.status).toBe('ok');
    expect(body.has_continuable).toBe(true);
  });

  it('carries no phone number or email', async () => {
    const res = await request(server()).get(PATH).set(bearer(ho.token)).expect(200);
    const text = JSON.stringify(res.body);
    expect(text).not.toMatch(new RegExp(PREFIX + '\\d{6}'));
    expect(text).not.toContain('@');
  });
});
