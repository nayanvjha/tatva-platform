import { createHash, randomUUID } from 'node:crypto';
import {
  BoardAiPictures,
  BoardCanvasView,
  BoardDetail,
  ErrorEnvelope,
  SharedBoardCanvas,
  SharedBoardDetail,
} from '@tatva/contracts';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CONV, conversationKit } from './conversations';
import { createHarness, type Harness } from './harness';
import { bearer } from './member';

/**
 * T2-3b: a board's concept picture (`ai_design`). The item rides in the frozen shapes (its kind
 * was always in the enum, so installed builds parse it); the private file id only comes from
 * `GET /boards/{id}/ai-pictures`, for the owner. A person the board is shared with gets the item
 * with no file id anywhere, 404 on that route and 404 on the picture link. A deleted design reads
 * `deleted_ai`. Files are rows as J-30 leaves them, so nothing here writes to object storage.
 */

let h: Harness;
let k: ReturnType<typeof conversationKit>;
let ho: { token: string; userId: string };
let pro: { token: string; userId: string; proId: string };
let conversationId: string;

const BOARDS = '/api/v1/boards';
const SHARED = '/api/v1/shared-boards/by-conversation';
const server = () => k.server();
const get = (token: string, path: string) => request(server()).get(path).set(bearer(token));
const code = (body: unknown) => ErrorEnvelope.parse(body).error.code;

/** A finished AI output of `owner` with its private `ai_output` file (1536 by 1024). */
async function aiOutput(
  owner: string,
): Promise<{ outputId: string; runId: string; fileId: string }> {
  const fileId = randomUUID();
  const key = `files/${fileId}/display.jpg`;
  await h.db.sql`
    INSERT INTO files (id, owner_user_id, purpose, visibility, storage_key, mime, size_bytes, width, height, sha256,
                       variants, scan_status, moderation_status, exif_stripped, upload_completed_at, source_kind)
    VALUES (${fileId}, ${owner}, 'ai_output', 'private', ${key}, 'image/jpeg', 2048, 1536, 1024,
            ${createHash('sha256').update(fileId).digest('hex')},
            ${JSON.stringify({ original: key, display: key, thumb: key })}::jsonb, 'clean', 'pending', true, now(),
            'ai_output')`;
  const [run] = await h.db.sql<{ id: string }[]>`
    INSERT INTO ai_runs (user_id, capability, prompt_version, input_hash, consent_version, data_left_india, status, finished_at)
    VALUES (${owner}, 'room_redesign', 'v1', ${createHash('sha256').update(key).digest('hex')}, 'v1', false, 'done', now())
    RETURNING id`;
  const [o] = await h.db.sql<{ id: string }[]>`
    INSERT INTO ai_run_outputs (run_id, variant_index, file_id) VALUES (${run!.id}, 0, ${fileId}) RETURNING id`;
  return { outputId: o!.id, runId: run!.id, fileId };
}

/** A board with the picture as its `ai_design` item (as T2-3 writes it) and a note. */
async function boardWithPicture(outputId: string, name = 'Living room moodboard: Japandi') {
  const [b] = await h.db.sql<{ id: string }[]>`
    INSERT INTO boards (owner_user_id, name, made_with_ai) VALUES (${ho.userId}, ${name}, true) RETURNING id`;
  const [pic] = await h.db.sql<{ id: string }[]>`
    INSERT INTO board_items (board_id, kind, ai_run_output_id, snapshot, sort_order, added_by_user_id)
    VALUES (${b!.id}, 'ai_design', ${outputId},
            '{"title":"Concept picture","made_with_ai":true,"w":1536,"h":1024}', 0, ${ho.userId}) RETURNING id`;
  await h.db.sql`
    INSERT INTO board_items (board_id, kind, note_text, snapshot, sort_order, added_by_user_id)
    VALUES (${b!.id}, 'note', 'Keep the sofa and the window.', '{"made_with_ai":true,"section":"other"}', 1, ${ho.userId})`;
  return { boardId: b!.id, itemId: pic!.id };
}

beforeAll(async () => {
  h = await createHarness({ valkeyDb: 13 });
  k = conversationKit(h, '9867');
  await h.db
    .sql`UPDATE settings SET value = '{"enabled":true}'::jsonb WHERE key = 'features.boards'`;
  ho = await k.homeowner('Kavya Rao', 'homeowner');
  pro = await k.verifiedPro('Rohan Das');
  conversationId = (await k.enquire(ho.token, pro.proId)).conversation.id;
  await request(server())
    .post(`${CONV}/${conversationId}/messages`)
    .set(bearer(pro.token))
    .send({ body: 'Happy to look at the board.', client_msg_id: randomUUID() })
    .expect(201);
});

afterAll(async () => {
  await h?.close();
});

describe('T2-3b concept picture on a board', () => {
  it('the owner: the item parses in the frozen shapes, the file id only on ai-pictures', async () => {
    const { outputId, fileId } = await aiOutput(ho.userId);
    const { boardId, itemId } = await boardWithPicture(outputId);
    const detail = BoardDetail.parse(
      (await get(ho.token, `${BOARDS}/${boardId}`).expect(200)).body,
    );
    const item = detail.items.find((i) => i.id === itemId)!;
    expect(item).toMatchObject({ kind: 'ai_design', state: 'ok', idea: null, swatch: null });
    expect(item.snapshot).toMatchObject({ title: 'Concept picture', w: 1536, h: 1024 });
    expect(item.snapshot.placeholder_hash).toBeNull();
    expect(JSON.stringify(detail)).not.toContain(fileId);
    // The canvas opens composed (no stored row): the picture right under the title.
    const view = BoardCanvasView.parse(
      (await get(ho.token, `${BOARDS}/${boardId}/canvas`).expect(200)).body,
    );
    expect(JSON.stringify(view)).not.toContain(fileId);
    const hero = view.canvas.placements.find((p) => p.kind === 'item' && p.item_id === itemId)!;
    const title = view.canvas.placements.find((p) => p.kind === 'label' && p.size === 'title')!;
    expect(hero.y).toBe(title.y + 46);
    expect(Math.abs(hero.w / hero.h - 1.5)).toBeLessThan(0.02);
    const pics = BoardAiPictures.parse(
      (await get(ho.token, `${BOARDS}/${boardId}/ai-pictures`).expect(200)).body,
    );
    expect(pics).toEqual({
      board_id: boardId,
      pictures: [{ item_id: itemId, state: 'ok', file_id: fileId, width: 1536, height: 1024 }],
    });
  });

  it('a person the board is shared with: no file id, 404 on ai-pictures and on the link', async () => {
    const { outputId, fileId } = await aiOutput(ho.userId);
    const { boardId, itemId } = await boardWithPicture(outputId, 'Shared moodboard');
    await request(server())
      .post(`${BOARDS}/${boardId}/shares`)
      .set(bearer(ho.token))
      .set('Idempotency-Key', randomUUID())
      .send({ kind: 'conversation', conversation_id: conversationId })
      .expect(201);
    const res = await get(pro.token, `${SHARED}/${conversationId}/${boardId}`).expect(200);
    const shared = SharedBoardDetail.parse(res.body);
    expect(shared.items.find((i) => i.id === itemId)).toMatchObject({
      kind: 'ai_design',
      state: 'ok',
      idea: null,
    });
    expect(JSON.stringify(res.body)).not.toContain(fileId);
    const canvas = await get(pro.token, `${SHARED}/${conversationId}/${boardId}/canvas`).expect(
      200,
    );
    SharedBoardCanvas.parse(canvas.body);
    expect(JSON.stringify(canvas.body)).not.toContain(fileId);
    const extras = await get(pro.token, `${SHARED}/${conversationId}/${boardId}/extras`).expect(
      200,
    );
    expect(JSON.stringify(extras.body)).not.toContain(fileId);
    const refused = await get(pro.token, `${BOARDS}/${boardId}/ai-pictures`).expect(404);
    expect(code(refused.body)).toBe('BOARD_NOT_FOUND');
    await get(pro.token, `/api/v1/files/${fileId}/link`).expect(404);
  });

  it('a deleted design reads deleted_ai, with no file id', async () => {
    const { outputId, runId } = await aiOutput(ho.userId);
    const { boardId, itemId } = await boardWithPicture(outputId, 'Deleted design board');
    await h.db.sql`UPDATE ai_runs SET deleted_at = now() WHERE id = ${runId}`;
    const detail = BoardDetail.parse(
      (await get(ho.token, `${BOARDS}/${boardId}`).expect(200)).body,
    );
    expect(detail.items.find((i) => i.id === itemId)!.state).toBe('deleted_ai');
    const pics = BoardAiPictures.parse(
      (await get(ho.token, `${BOARDS}/${boardId}/ai-pictures`).expect(200)).body,
    );
    expect(pics.pictures).toEqual([
      { item_id: itemId, state: 'deleted', file_id: null, width: 1536, height: 1024 },
    ]);
  });

  it('a picture moderation has held is hidden from the owner too (D-ARD-20)', async () => {
    const { outputId, fileId } = await aiOutput(ho.userId);
    const { boardId, itemId } = await boardWithPicture(outputId, 'Held picture board');
    await h.db.sql`UPDATE files SET moderation_status = 'flagged' WHERE id = ${fileId}`;
    const detail = BoardDetail.parse(
      (await get(ho.token, `${BOARDS}/${boardId}`).expect(200)).body,
    );
    expect(detail.items.find((i) => i.id === itemId)!.state).toBe('deleted_ai');
    const pics = BoardAiPictures.parse(
      (await get(ho.token, `${BOARDS}/${boardId}/ai-pictures`).expect(200)).body,
    );
    expect(pics.pictures[0]).toMatchObject({ state: 'deleted', file_id: null });
  });

  it('moving the picture to a board that already has it answers BOARD_ITEM_EXISTS, not a 500', async () => {
    const { outputId } = await aiOutput(ho.userId);
    const a = await boardWithPicture(outputId, 'Board A');
    const b = await boardWithPicture(outputId, 'Board B');
    const res = await request(server())
      .patch(`${BOARDS}/${a.boardId}/items/${a.itemId}`)
      .set(bearer(ho.token))
      .send({ move_to_board_id: b.boardId });
    expect(res.status).toBe(409);
    expect(code(res.body)).toBe('BOARD_ITEM_EXISTS');
  });
});
