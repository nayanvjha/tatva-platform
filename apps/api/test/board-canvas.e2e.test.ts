import { randomUUID } from 'node:crypto';
import {
  AddBoardItemResult,
  BoardCanvasConflictDetails,
  BoardCanvasView,
  BoardDetail,
  CopyBoardResult,
  Share,
  SharedBoardCanvas,
} from '@tatva/contracts';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CONV, conversationKit, errorOf } from './conversations';
import { createHarness, type Harness } from './harness';
import { bearer } from './member';

/**
 * A4 board canvas (Part 11 phase 11.1; A4-PLAN section 5; D-A4-04, D-A4-05, D-A4-15, D-A4-17)
 * against the real database and Valkey: owner-only reads and saves with a version, the conflict
 * answer with the server copy, "Keep both", the recipient's read-only arrangement, and every miss.
 */

let h: Harness;
let k: ReturnType<typeof conversationKit>;
let ho: { token: string; userId: string };
let pro: { token: string; userId: string; proId: string };
let stranger: { token: string; userId: string };
let images: string[];
let conversationId: string;

const BOARDS = '/api/v1/boards';
const SHARED = '/api/v1/shared-boards/by-conversation';

const server = () => k.server();
const get = (token: string, path: string) => request(server()).get(path).set(bearer(token));
const put = (token: string, boardId: string, body: object) =>
  request(server()).put(`${BOARDS}/${boardId}/canvas`).set(bearer(token)).send(body);
const copy = (token: string, boardId: string, body: object, key: string = randomUUID()) =>
  request(server())
    .post(`${BOARDS}/${boardId}/copy`)
    .set(bearer(token))
    .set('Idempotency-Key', key)
    .send(body);

let seq = 0;
const pid = () => `p_${String(seq++).padStart(10, '0')}`;

const itemAt = (itemId: string, x = 40, y = 40, w = 200, h2 = 150) => ({
  id: pid(),
  kind: 'item',
  item_id: itemId,
  x,
  y,
  w,
  h: h2,
  crop: null,
  keep_proportions: true,
  caption: true,
});
const label = (text = 'Living room, Sector 56') => ({
  id: pid(),
  kind: 'label',
  text,
  font: 'spectral',
  size: 'title',
  colour: 'ink',
  align: 'left',
  x: 40,
  y: 520,
  w: 400,
  h: 40,
  caption: false,
});

async function board(token: string, name = 'Living room') {
  const res = await request(server())
    .post(BOARDS)
    .set(bearer(token))
    .set('Idempotency-Key', randomUUID())
    .send({ name });
  if (res.status !== 201) throw new Error(`create ${res.status}`);
  return BoardDetail.parse(res.body);
}

async function add(token: string, boardId: string, body: object) {
  const res = await request(server())
    .post(`${BOARDS}/${boardId}/items`)
    .set(bearer(token))
    .set('Idempotency-Key', randomUUID())
    .send(body);
  if (res.status !== 201) throw new Error(`add ${res.status}: ${JSON.stringify(res.body)}`);
  return AddBoardItemResult.parse(res.body).item;
}

async function boardWithItems(token: string, name = 'Living room') {
  const b = await board(token, name);
  const note = await add(token, b.id, { kind: 'note', note_text: 'Keep the teak swing' });
  const colour = await add(token, b.id, {
    kind: 'colour_swatch',
    swatch: { hex: '#eae4d8', name: 'Limewash sand' },
  });
  const idea = await add(token, b.id, { kind: 'idea', portfolio_image_id: images[0]! });
  return { board: b, note, colour, idea };
}

beforeAll(async () => {
  h = await createHarness({ valkeyDb: 14 });
  k = conversationKit(h, '9877');
  await h.db
    .sql`UPDATE settings SET value = '{"enabled":true}'::jsonb WHERE key = 'features.boards'`;
  ho = await k.homeowner('Priya Malhotra', 'homeowner');
  stranger = await k.homeowner('Kiran Rao', 'homeowner');
  pro = await k.verifiedPro('Ananya Sethi');
  const project = await k.kit.published(pro.token, 2, 'Living room, DLF Phase 2');
  images = project.images.map((i) => i.id);
  const created = await k.enquire(ho.token, pro.proId);
  conversationId = created.conversation.id;
  await request(server())
    .post(`${CONV}/${conversationId}/messages`)
    .set(bearer(pro.token))
    .send({ body: 'Happy to help.', client_msg_id: randomUUID() })
    .expect(201);
});

afterAll(async () => {
  await h?.close();
});

describe('board canvas (A4)', () => {
  it('1. reads an empty canvas at version 0 with the items, limits and export switch', async () => {
    const { board: b, note } = await boardWithItems(ho.token);
    const view = BoardCanvasView.parse(
      (await get(ho.token, `${BOARDS}/${b.id}/canvas`).expect(200)).body,
    );
    expect(view.canvas).toMatchObject({
      board_id: b.id,
      version: 0,
      orientation: 'landscape',
      background: 'ivory',
      placements: [],
      updated_at: null,
    });
    expect(view.board_name).toBe('Living room');
    expect(view.items.map((i) => i.id)).toContain(note.id);
    expect(view.limits).toEqual({ placements: 60, large_at: 30, undo_steps: 50 });
    expect(view.export_enabled).toBe(false);
    expect(view.read_only).toBe(false);
    expect(view.dropped).toBe(0);
  });

  it('2. saves, bumps the version and reads it back with labels and crops', async () => {
    const { board: b, note, idea } = await boardWithItems(ho.token);
    const photo = { ...itemAt(idea.id, 10, 10, 300, 200), crop: { t: 0, r: 0.1, b: 0, l: 0.1 } };
    const body = {
      base_version: 0,
      orientation: 'portrait',
      background: 'charcoal',
      placements: [photo, itemAt(note.id), label()],
    };
    const saved = BoardCanvasView.parse((await put(ho.token, b.id, body).expect(200)).body);
    expect(saved.canvas.version).toBe(1);
    expect(saved.canvas.updated_at).not.toBeNull();
    expect(saved.canvas.placements.map((p) => p.kind)).toEqual(['item', 'item', 'label']);
    const read = BoardCanvasView.parse(
      (await get(ho.token, `${BOARDS}/${b.id}/canvas`).expect(200)).body,
    );
    expect(read.canvas).toMatchObject({
      version: 1,
      orientation: 'portrait',
      background: 'charcoal',
    });
    expect(read.canvas.placements[0]).toMatchObject({ crop: { t: 0, r: 0.1, b: 0, l: 0.1 } });
    const [event] = await h.db.sql<{ props: Record<string, unknown> }[]>`
      SELECT props FROM analytics_events WHERE name = 'board_canvas_saved' AND entity_id = ${b.id}`;
    expect(event!.props).toEqual({ board_id: b.id, placement_count: 3 });
  });

  it('3. answers a stale version with 409 and the server copy, writing nothing', async () => {
    const { board: b, note } = await boardWithItems(ho.token);
    await put(ho.token, b.id, {
      base_version: 0,
      orientation: 'landscape',
      background: 'white',
      placements: [itemAt(note.id)],
    }).expect(200);
    const stale = await put(ho.token, b.id, {
      base_version: 0,
      orientation: 'landscape',
      background: 'ivory',
      placements: [],
    }).expect(409);
    const err = errorOf(stale.body);
    expect(err.code).toBe('BOARD_CANVAS_CONFLICT');
    const details = BoardCanvasConflictDetails.parse(err.details);
    expect(details.canvas).toMatchObject({ version: 1, background: 'white' });
    expect(details.items.length).toBe(3);
    const read = BoardCanvasView.parse(
      (await get(ho.token, `${BOARDS}/${b.id}/canvas`).expect(200)).body,
    );
    expect(read.canvas.version).toBe(1);
    // "Keep this phone's version": the phone saves again at the server's version.
    await put(ho.token, b.id, {
      base_version: 1,
      orientation: 'landscape',
      background: 'ivory',
      placements: [],
    }).expect(200);
  });

  it('4. drops placements whose item left the board, on write and on read', async () => {
    const { board: b, note, colour } = await boardWithItems(ho.token);
    const foreign = randomUUID();
    const saved = BoardCanvasView.parse(
      (
        await put(ho.token, b.id, {
          base_version: 0,
          orientation: 'landscape',
          background: 'ivory',
          placements: [itemAt(note.id), itemAt(colour.id), itemAt(foreign)],
        }).expect(200)
      ).body,
    );
    expect(saved.canvas.placements.map((p) => (p.kind === 'item' ? p.item_id : null))).toEqual([
      note.id,
      colour.id,
    ]);
    await request(server())
      .delete(`${BOARDS}/${b.id}/items/${colour.id}`)
      .set(bearer(ho.token))
      .expect(204);
    const read = BoardCanvasView.parse(
      (await get(ho.token, `${BOARDS}/${b.id}/canvas`).expect(200)).body,
    );
    expect(read.dropped).toBe(1);
    expect(read.canvas.placements).toHaveLength(1);
  });

  it("5. never stores another member's item and clamps boxes to the pasteboard", async () => {
    const mine = await boardWithItems(ho.token, 'Mine');
    const theirs = await boardWithItems(stranger.token, 'Theirs');
    const saved = BoardCanvasView.parse(
      (
        await put(ho.token, mine.board.id, {
          base_version: 0,
          orientation: 'landscape',
          background: 'ivory',
          placements: [itemAt(theirs.note.id), itemAt(mine.note.id, 99_000, -99_000, 50, 50)],
        }).expect(200)
      ).body,
    );
    expect(saved.canvas.placements).toHaveLength(1);
    expect(saved.canvas.placements[0]).toMatchObject({ x: 842 * 2 - 24 });
    expect(saved.canvas.placements[0]!.y).toBeGreaterThan(-99_000);
  });

  it('6. refuses duplicate placement ids, bad shapes and more than the cap', async () => {
    const { board: b, note } = await boardWithItems(ho.token);
    const one = itemAt(note.id);
    const dup = await put(ho.token, b.id, {
      base_version: 0,
      orientation: 'landscape',
      background: 'ivory',
      placements: [one, { ...one }],
    }).expect(422);
    expect(errorOf(dup.body).code).toBe('BOARD_CANVAS_INVALID');
    await put(ho.token, b.id, {
      base_version: 0,
      orientation: 'landscape',
      background: 'pink',
      placements: [],
    }).expect(400);
    await put(ho.token, b.id, {
      base_version: 0,
      orientation: 'landscape',
      background: 'ivory',
      placements: [{ ...label(), size: 'eyebrow' }],
    }).expect(400);
    await h.db
      .sql`UPDATE settings SET value = value || '{"placements_per_canvas":2}' WHERE key = 'limits.boards'`;
    try {
      const over = await put(ho.token, b.id, {
        base_version: 0,
        orientation: 'landscape',
        background: 'ivory',
        placements: [itemAt(note.id), itemAt(note.id), label()],
      }).expect(422);
      expect(errorOf(over.body)).toMatchObject({
        code: 'BOARD_CANVAS_LIMIT_REACHED',
        details: { limit: 2 },
      });
    } finally {
      await h.db
        .sql`UPDATE settings SET value = value || '{"placements_per_canvas":60}' WHERE key = 'limits.boards'`;
    }
  });

  it("7. another member's board is 404, a guest is 401", async () => {
    const { board: b } = await boardWithItems(ho.token);
    const read = await get(stranger.token, `${BOARDS}/${b.id}/canvas`).expect(404);
    expect(errorOf(read.body).code).toBe('BOARD_NOT_FOUND');
    await put(stranger.token, b.id, {
      base_version: 0,
      orientation: 'landscape',
      background: 'ivory',
      placements: [],
    }).expect(404);
    await copy(stranger.token, b.id, {}).expect(404);
    await request(server()).get(`${BOARDS}/${b.id}/canvas`).expect(401);
    await get(ho.token, `${BOARDS}/not-a-uuid/canvas`).expect(404);
  });

  it('8. a suspended owner reads read-only and cannot save or copy', async () => {
    const member = await k.homeowner('Neha Bhatia', 'homeowner');
    const { board: b } = await boardWithItems(member.token, 'Study');
    await h.db.sql`UPDATE users SET status = 'suspended', suspended_at = now(),
                   suspension_reason_code = 'other' WHERE id = ${member.userId}`;
    const view = BoardCanvasView.parse(
      (await get(member.token, `${BOARDS}/${b.id}/canvas`).expect(200)).body,
    );
    expect(view.read_only).toBe(true);
    const save = await put(member.token, b.id, {
      base_version: 0,
      orientation: 'landscape',
      background: 'ivory',
      placements: [],
    }).expect(403);
    expect(errorOf(save.body).code).toBe('ACCOUNT_SUSPENDED');
    await copy(member.token, b.id, {}).expect(403);
  });

  it('9. keep both: copies the board, its items and the phone canvas with ids remapped, not the shares', async () => {
    const { board: b, note, idea } = await boardWithItems(ho.token, 'Living room, Sector 56');
    await request(server())
      .post(`${BOARDS}/${b.id}/shares`)
      .set(bearer(ho.token))
      .set('Idempotency-Key', randomUUID())
      .send({ kind: 'conversation', conversation_id: conversationId })
      .expect(201);
    const phone = {
      orientation: 'portrait',
      background: 'white',
      placements: [itemAt(note.id), itemAt(idea.id), label('Phone version')],
    };
    const key = randomUUID();
    const res = await copy(ho.token, b.id, { canvas: phone }, key).expect(201);
    const result = CopyBoardResult.parse(res.body);
    expect(result.name).toBe('Living room, Sector 56 (copy)');
    const again = await copy(ho.token, b.id, { canvas: phone }, key).expect(201);
    expect(again.headers['idempotent-replayed']).toBe('true');
    expect(again.body.board_id).toBe(result.board_id);
    const detail = BoardDetail.parse(
      (await get(ho.token, `${BOARDS}/${result.board_id}`).expect(200)).body,
    );
    expect(detail.items).toHaveLength(3);
    expect(detail.shares.conversation_count).toBe(0);
    const view = BoardCanvasView.parse(
      (await get(ho.token, `${BOARDS}/${result.board_id}/canvas`).expect(200)).body,
    );
    expect(view.canvas).toMatchObject({ version: 1, orientation: 'portrait', background: 'white' });
    const placed = view.canvas.placements.flatMap((p) => (p.kind === 'item' ? [p.item_id] : []));
    expect(placed).toHaveLength(2);
    for (const id of placed) expect(detail.items.map((i) => i.id)).toContain(id);
    expect(placed).not.toContain(note.id);
  });

  it('10. keep both cuts a long name and counts against the board limit', async () => {
    const member = await k.homeowner('Copy Tester', 'homeowner');
    const long = 'x'.repeat(60);
    const { board: b } = await boardWithItems(member.token, long);
    const res = CopyBoardResult.parse((await copy(member.token, b.id, {}).expect(201)).body);
    expect(res.name).toHaveLength(60);
    expect(res.name.endsWith(' (copy)')).toBe(true);
    await h.db
      .sql`UPDATE settings SET value = value || '{"boards_per_user":2}' WHERE key = 'limits.boards'`;
    try {
      const refused = await copy(member.token, b.id, {}).expect(422);
      expect(errorOf(refused.body).code).toBe('BOARD_LIMIT_REACHED');
    } finally {
      await h.db
        .sql`UPDATE settings SET value = value || '{"boards_per_user":50}' WHERE key = 'limits.boards'`;
    }
  });

  it('11. the recipient reads the arrangement read-only; a non-participant and a revoked share are 404', async () => {
    const { board: b, note } = await boardWithItems(ho.token, 'Shared living room');
    await put(ho.token, b.id, {
      base_version: 0,
      orientation: 'landscape',
      background: 'ivory',
      placements: [itemAt(note.id), label()],
    }).expect(200);
    const s = Share.parse(
      (
        await request(server())
          .post(`${BOARDS}/${b.id}/shares`)
          .set(bearer(ho.token))
          .set('Idempotency-Key', randomUUID())
          .send({ kind: 'conversation', conversation_id: conversationId })
          .expect(201)
      ).body,
    );
    const path = `${SHARED}/${conversationId}/${b.id}/canvas`;
    const view = SharedBoardCanvas.parse((await get(pro.token, path).expect(200)).body);
    expect(view).toMatchObject({
      read_only: true,
      owner_name: 'Priya M.',
      board_name: 'Shared living room',
    });
    expect(view.canvas.placements).toHaveLength(2);
    expect(JSON.stringify(view)).not.toContain(ho.userId);
    const outsider = await get(stranger.token, path).expect(404);
    expect(errorOf(outsider.body).code).toBe('BOARD_SHARE_NOT_FOUND');
    await get(pro.token, `${SHARED}/${conversationId}/not-a-uuid/canvas`).expect(404);
    await request(server())
      .delete(`${BOARDS}/${b.id}/shares/${s.id}`)
      .set(bearer(ho.token))
      .expect(204);
    const revoked = await get(pro.token, path).expect(404);
    expect(errorOf(revoked.body).code).toBe('BOARD_SHARE_NOT_FOUND');
  });

  it('12. every canvas route is 404 while boards are off', async () => {
    const { board: b } = await boardWithItems(ho.token);
    await h.db
      .sql`UPDATE settings SET value = '{"enabled":false}'::jsonb WHERE key = 'features.boards'`;
    try {
      await get(ho.token, `${BOARDS}/${b.id}/canvas`).expect(404);
      await put(ho.token, b.id, {
        base_version: 0,
        orientation: 'landscape',
        background: 'ivory',
        placements: [],
      }).expect(404);
      await copy(ho.token, b.id, {}).expect(404);
      await get(pro.token, `${SHARED}/${conversationId}/${b.id}/canvas`).expect(404);
    } finally {
      await h.db
        .sql`UPDATE settings SET value = '{"enabled":true}'::jsonb WHERE key = 'features.boards'`;
    }
  });

  it('13. a deleted board takes its canvas with it', async () => {
    const { board: b, note } = await boardWithItems(ho.token);
    await put(ho.token, b.id, {
      base_version: 0,
      orientation: 'landscape',
      background: 'ivory',
      placements: [itemAt(note.id)],
    }).expect(200);
    await request(server()).delete(`${BOARDS}/${b.id}`).set(bearer(ho.token)).expect(204);
    await get(ho.token, `${BOARDS}/${b.id}/canvas`).expect(404);
  });
});
