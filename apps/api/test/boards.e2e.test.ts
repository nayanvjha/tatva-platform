import { randomUUID } from 'node:crypto';
import {
  AddBoardItemResult,
  AdminReportList,
  BoardDetail,
  BoardItem,
  BoardLikes,
  BoardLimits,
  BoardList,
  MessageList,
  ReportCreated,
  SaveSuggestion,
  SavedIn,
  Share,
  SharedBoardDetail,
} from '@tatva/contracts';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CONV, conversationKit, errorOf } from './conversations';
import { createHarness, type Harness } from './harness';
import { bearer } from './member';
import { staffSession } from './staff-session';

/**
 * MB-3 boards (prompt 04 section 12, cases 1 to 28) against the real database, Valkey and the
 * SeaweedFS stand-in. Private by default, sources resolved on read, shares through one
 * conversation, and every miss a 404.
 */

let h: Harness;
let k: ReturnType<typeof conversationKit>;
let ho: { token: string; userId: string };
let pro: { token: string; userId: string; proId: string };
let otherHo: { token: string; userId: string };
let images: string[];
let projectId: string;
let conversationId: string;

const BOARDS = '/api/v1/boards';
const SHARED = '/api/v1/shared-boards/by-conversation';

const flag = (enabled: boolean) =>
  h.db
    .sql`UPDATE settings SET value = ${JSON.stringify({ enabled })}::jsonb WHERE key = 'features.boards'`;

const server = () => k.server();
const create = (token: string, body: object, key: string = randomUUID()) =>
  request(server()).post(BOARDS).set(bearer(token)).set('Idempotency-Key', key).send(body);
const add = (token: string, boardId: string, body: object, key: string = randomUUID()) =>
  request(server())
    .post(`${BOARDS}/${boardId}/items`)
    .set(bearer(token))
    .set('Idempotency-Key', key)
    .send(body);
const share = (token: string, boardId: string, body: object, key: string = randomUUID()) =>
  request(server())
    .post(`${BOARDS}/${boardId}/shares`)
    .set(bearer(token))
    .set('Idempotency-Key', key)
    .send(body);
const get = (token: string, path: string) => request(server()).get(path).set(bearer(token));

async function board(token: string, name = 'Living room', room?: string) {
  const res = await create(token, { name, ...(room ? { room_type: room } : {}) });
  if (res.status !== 201) throw new Error(`create ${res.status}: ${JSON.stringify(res.body)}`);
  return BoardDetail.parse(res.body);
}

async function messages(token: string, conversation: string) {
  return MessageList.parse((await get(token, `${CONV}/${conversation}/messages`).expect(200)).body);
}

beforeAll(async () => {
  h = await createHarness({ valkeyDb: 14 });
  k = conversationKit(h, '9866');
  await flag(true);
  ho = await k.homeowner('Priya Mehta', 'homeowner');
  otherHo = await k.homeowner('Asha Verma', 'homeowner');
  pro = await k.verifiedPro('Meera Shah');
  const project = await k.kit.published(pro.token, 3, 'Warm kitchen');
  projectId = project.id;
  images = project.images.map((i) => i.id);
  // Give the first photo stored colours (what J-12 writes, MB-2).
  const [first] = await h.db.sql<{ file_id: string }[]>`
    SELECT file_id FROM portfolio_images WHERE id = ${images[0]!}`;
  await h.db.sql`INSERT INTO file_features (file_id, dominant_colours)
                 VALUES (${first!.file_id}, ${JSON.stringify([
                   { hex: '#b5543a', weight: 0.6, role: 'dominant' },
                   { hex: '#f4efe6', weight: 0.3, role: 'base' },
                 ])}::jsonb)`;
  const created = await k.enquire(ho.token, pro.proId);
  conversationId = created.conversation.id;
  // The professional's first reply makes the conversation active.
  await request(server())
    .post(`${CONV}/${conversationId}/messages`)
    .set(bearer(pro.token))
    .send({ body: 'Happy to help with the kitchen.', client_msg_id: randomUUID() })
    .expect(201);
});

afterAll(async () => {
  await h?.close();
});

describe('boards (MB-3)', () => {
  it('1. creates boards and lists them most recently edited first', async () => {
    const a = await board(ho.token, 'Kitchen', 'kitchen');
    const b = await board(ho.token, 'Bedroom');
    expect(a).toMatchObject({ name: 'Kitchen', room_type: 'kitchen', item_count: 0 });
    expect(a.cover_kind).toBe('empty');
    expect(a.shares).toEqual({ conversation_count: 0, link_active: false });
    const list = BoardList.parse((await get(ho.token, BOARDS).expect(200)).body);
    expect(list.data.map((x) => x.id).slice(0, 2)).toEqual([b.id, a.id]);
  });

  it("1b. `q` filters the owner's own boards by a name substring (dp-search universal search)", async () => {
    const a = await board(ho.token, 'Reading nook');
    const b = await board(ho.token, 'Garden terrace');
    const matched = BoardList.parse((await get(ho.token, `${BOARDS}?q=nook`).expect(200)).body);
    expect(matched.data.map((x) => x.id)).toContain(a.id);
    expect(matched.data.map((x) => x.id)).not.toContain(b.id);
    // A wildcard character in the query is matched literally, not as a SQL wildcard.
    const literal = BoardList.parse(
      (await get(ho.token, `${BOARDS}?q=${encodeURIComponent('%')}`).expect(200)).body,
    );
    expect(literal.data).toHaveLength(0);
    // Another member's boards never leak into the search, same as the plain list.
    const otherHit = BoardList.parse(
      (await get(otherHo.token, `${BOARDS}?q=nook`).expect(200)).body,
    );
    expect(otherHit.data).toHaveLength(0);
  });

  it('2. replays an idempotent create', async () => {
    const key = randomUUID();
    const first = await create(ho.token, { name: 'Balcony' }, key).expect(201);
    const again = await create(ho.token, { name: 'Balcony' }, key).expect(201);
    expect(again.headers['idempotent-replayed']).toBe('true');
    expect(again.body.id).toBe(first.body.id);
    const missing = await request(server()).post(BOARDS).set(bearer(ho.token)).send({ name: 'X' });
    expect(errorOf(missing.body).code).toBe('IDEMPOTENCY_KEY_REQUIRED');
  });

  it('2b. replays an idempotent item add and refuses the key with another body (TC14.4)', async () => {
    const b = await board(ho.token, 'Replay board');
    const key = randomUUID();
    const first = await add(ho.token, b.id, { kind: 'note', note_text: 'Brass' }, key).expect(201);
    const again = await add(ho.token, b.id, { kind: 'note', note_text: 'Brass' }, key).expect(201);
    expect(again.headers['idempotent-replayed']).toBe('true');
    expect(again.body).toEqual(first.body);
    const other = await add(ho.token, b.id, { kind: 'note', note_text: 'Copper' }, key);
    expect(errorOf(other.body).code).toBe('IDEMPOTENCY_KEY_REUSED');
    const detail = BoardDetail.parse((await get(ho.token, `${BOARDS}/${b.id}`).expect(200)).body);
    expect(detail.items).toHaveLength(1);
    const missing = await request(server())
      .post(`${BOARDS}/${b.id}/items`)
      .set(bearer(ho.token))
      .send({ kind: 'note', note_text: 'No key' });
    expect(errorOf(missing.body).code).toBe('IDEMPOTENCY_KEY_REQUIRED');
  });

  it('3. refuses names of 0 and 61 characters', async () => {
    expect((await create(ho.token, { name: '' })).status).toBe(400);
    expect((await create(ho.token, { name: 'x'.repeat(61) })).status).toBe(400);
    expect((await create(ho.token, { name: '   ' })).status).toBe(400);
  });

  it('4. enforces boards_per_user', async () => {
    const member = await k.homeowner('Limit Tester', 'homeowner');
    await h.db
      .sql`UPDATE settings SET value = value || '{"boards_per_user":2}' WHERE key = 'limits.boards'`;
    try {
      await board(member.token, 'One');
      await board(member.token, 'Two');
      const third = await create(member.token, { name: 'Three' }).expect(422);
      expect(errorOf(third.body)).toMatchObject({
        code: 'BOARD_LIMIT_REACHED',
        details: { limit: 2 },
      });
    } finally {
      await h.db
        .sql`UPDATE settings SET value = value || '{"boards_per_user":50}' WHERE key = 'limits.boards'`;
    }
  });

  it('5. another member gets 404 on every board, item and share route', async () => {
    const mine = await board(ho.token, 'Private');
    const item = AddBoardItemResult.parse(
      (await add(ho.token, mine.id, { kind: 'note', note_text: 'Brass handles' }).expect(201)).body,
    ).item;
    const calls = [
      get(otherHo.token, `${BOARDS}/${mine.id}`),
      request(server())
        .patch(`${BOARDS}/${mine.id}`)
        .set(bearer(otherHo.token))
        .send({ name: 'Mine' }),
      request(server()).delete(`${BOARDS}/${mine.id}`).set(bearer(otherHo.token)),
      add(otherHo.token, mine.id, { kind: 'note', note_text: 'Hi' }),
      request(server())
        .patch(`${BOARDS}/${mine.id}/items/${item.id}`)
        .set(bearer(otherHo.token))
        .send({ note_text: 'Changed' }),
      request(server()).delete(`${BOARDS}/${mine.id}/items/${item.id}`).set(bearer(otherHo.token)),
      get(otherHo.token, `${BOARDS}/${mine.id}/shares`),
      share(otherHo.token, mine.id, { kind: 'conversation', conversation_id: conversationId }),
      get(otherHo.token, `${BOARDS}/not-a-uuid`),
    ];
    for (const res of await Promise.all(calls)) {
      expect(res.status).toBe(404);
    }
    // The item really is untouched.
    const still = BoardDetail.parse((await get(ho.token, `${BOARDS}/${mine.id}`).expect(200)).body);
    expect(still.items[0]!.note_text).toBe('Brass handles');
  });

  it('6. a suspended member reads boards but cannot write', async () => {
    const member = await k.homeowner('Neha Bhatia', 'homeowner');
    const b = await board(member.token, 'Study');
    await h.db.sql`UPDATE users SET status = 'suspended', suspended_at = now(),
                   suspension_reason_code = 'other' WHERE id = ${member.userId}`;
    await get(member.token, BOARDS).expect(200);
    await get(member.token, `${BOARDS}/${b.id}`).expect(200);
    const write = await create(member.token, { name: 'Another' }).expect(403);
    expect(errorOf(write.body).code).toBe('ACCOUNT_SUSPENDED');
  });

  it('7. soft delete hides the board and revokes its shares', async () => {
    const b = await board(ho.token, 'Temporary');
    const s = Share.parse(
      (
        await share(ho.token, b.id, {
          kind: 'conversation',
          conversation_id: conversationId,
        }).expect(201)
      ).body,
    );
    await request(server()).delete(`${BOARDS}/${b.id}`).set(bearer(ho.token)).expect(204);
    await get(ho.token, `${BOARDS}/${b.id}`).expect(404);
    const [row] = await h.db.sql<{ revoked: boolean }[]>`
      SELECT revoked_at IS NOT NULL AS revoked FROM board_shares WHERE id = ${s.id}`;
    expect(row!.revoked).toBe(true);
    const list = BoardList.parse((await get(ho.token, BOARDS).expect(200)).body);
    expect(list.data.some((x) => x.id === b.id)).toBe(false);
  });

  it('8. every board route is 404 while features.boards is off', async () => {
    const b = await board(ho.token, 'Switch');
    await flag(false);
    try {
      const calls = [
        get(ho.token, BOARDS),
        get(ho.token, `${BOARDS}/${b.id}`),
        get(ho.token, `${BOARDS}/suggestion`),
        create(ho.token, { name: 'Off' }),
        add(ho.token, b.id, { kind: 'note', note_text: 'Off' }),
        get(ho.token, `${SHARED}/${conversationId}/${b.id}`),
      ];
      for (const res of await Promise.all(calls)) expect(res.status).toBe(404);
      const flags = await request(server()).get('/api/v1/app/flags').expect(200);
      expect(flags.body).toMatchObject({ boards: false });
    } finally {
      await flag(true);
    }
  });

  it('9. saves a published, verified, approved photo with a snapshot', async () => {
    const b = await board(ho.token, 'Kitchen ideas', 'kitchen');
    const res = AddBoardItemResult.parse(
      (await add(ho.token, b.id, { kind: 'idea', portfolio_image_id: images[0] }).expect(201)).body,
    );
    expect(res.already_present).toBe(false);
    expect(res.item).toMatchObject({ kind: 'idea', state: 'ok', sort_order: 0 });
    expect(res.item.idea).toMatchObject({
      portfolio_image_id: images[0],
      project_id: projectId,
      professional: { display_name: 'Meera Shah' },
    });
    expect(res.item.snapshot).toMatchObject({
      title: 'Warm kitchen',
      professional_name: 'Meera Shah',
    });
    const saved = SavedIn.parse(
      (await get(ho.token, `${BOARDS}/saved-in?portfolio_image_id=${images[0]}`).expect(200)).body,
    );
    expect(saved.board_ids).toContain(b.id);
  });

  it('10. refuses a photo of a draft project', async () => {
    const b = await board(ho.token, 'Drafts');
    const draft = await k.kit.project(pro.token, { title: 'Not yet' });
    const photo = await k.kit.photo(pro.token, draft.id);
    const res = await add(ho.token, b.id, { kind: 'idea', portfolio_image_id: photo.id }).expect(
      404,
    );
    expect(errorOf(res.body).code).toBe('BOARD_ITEM_SOURCE_UNAVAILABLE');
  });

  it('11. refuses a photo of an unverified professional', async () => {
    const unverified = await k.kit.professional('Kavya Rao');
    const p = await k.kit.published(unverified.token, 1, 'Unverified room');
    const b = await board(ho.token, 'Unverified');
    const res = await add(ho.token, b.id, {
      kind: 'idea',
      portfolio_image_id: p.images[0]!.id,
    }).expect(404);
    expect(errorOf(res.body).code).toBe('BOARD_ITEM_SOURCE_UNAVAILABLE');
  });

  it('12. a duplicate photo answers 409 with the existing item', async () => {
    const b = await board(ho.token, 'Dupes');
    const first = AddBoardItemResult.parse(
      (await add(ho.token, b.id, { kind: 'idea', portfolio_image_id: images[1] }).expect(201)).body,
    );
    const again = await add(ho.token, b.id, { kind: 'idea', portfolio_image_id: images[1] }).expect(
      409,
    );
    const err = errorOf(again.body);
    expect(err.code).toBe('BOARD_ITEM_EXISTS');
    expect((err.details as { item: { id: string } }).item.id).toBe(first.item.id);
  });

  it('13. adds notes and swatches', async () => {
    const b = await board(ho.token, 'Notes');
    await add(ho.token, b.id, { kind: 'note', note_text: 'Keep the window seat' }).expect(201);
    await add(ho.token, b.id, {
      kind: 'colour_swatch',
      swatch: { hex: '#6f7358', name: 'Olive' },
    }).expect(201);
    const detail = BoardDetail.parse((await get(ho.token, `${BOARDS}/${b.id}`).expect(200)).body);
    expect(detail.items.map((i) => i.kind)).toEqual(['note', 'colour_swatch']);
    expect(detail.cover_kind).toBe('swatches');
    expect(detail.cover_swatches).toEqual([{ hex: '#6f7358', name: 'Olive' }]);
  });

  it('14. refuses own_photo items with 422; a product that is not listed is unavailable', async () => {
    const b = await board(ho.token, 'Kinds');
    const res = await add(ho.token, b.id, { kind: 'own_photo', file_id: randomUUID() }).expect(422);
    expect(errorOf(res.body).code).toBe('BOARD_ITEM_KIND_UNAVAILABLE');
    // EC-019 (D-EC-1902): products are writable now; an unknown product is not listed.
    const missing = await add(ho.token, b.id, { kind: 'product', product_id: randomUUID() }).expect(
      404,
    );
    expect(errorOf(missing.body).code).toBe('BOARD_ITEM_SOURCE_UNAVAILABLE');
  });

  it('15. enforces items_per_board and notes_per_board', async () => {
    const b = await board(ho.token, 'Limits');
    await h.db.sql`UPDATE settings SET value = value || '{"items_per_board":3,"notes_per_board":1}'
                   WHERE key = 'limits.boards'`;
    try {
      await add(ho.token, b.id, { kind: 'note', note_text: 'One' }).expect(201);
      const note = await add(ho.token, b.id, { kind: 'note', note_text: 'Two' }).expect(422);
      expect(errorOf(note.body).code).toBe('BOARD_NOTE_LIMIT_REACHED');
      await add(ho.token, b.id, {
        kind: 'colour_swatch',
        swatch: { hex: '#ffffff', name: 'White' },
      }).expect(201);
      await add(ho.token, b.id, {
        kind: 'colour_swatch',
        swatch: { hex: '#000000', name: 'Black' },
      }).expect(201);
      const full = await add(ho.token, b.id, {
        kind: 'colour_swatch',
        swatch: { hex: '#333333', name: 'Grey' },
      }).expect(422);
      expect(errorOf(full.body)).toMatchObject({
        code: 'BOARD_ITEM_LIMIT_REACHED',
        details: { limit: 3 },
      });
    } finally {
      await h.db
        .sql`UPDATE settings SET value = value || '{"items_per_board":300,"notes_per_board":100}'
                     WHERE key = 'limits.boards'`;
    }
  });

  it('16. reorders and re-packs sort order', async () => {
    const b = await board(ho.token, 'Order');
    const ids: string[] = [];
    for (const t of ['A', 'B', 'C']) {
      ids.push(
        AddBoardItemResult.parse(
          (await add(ho.token, b.id, { kind: 'note', note_text: t }).expect(201)).body,
        ).item.id,
      );
    }
    await request(server())
      .patch(`${BOARDS}/${b.id}/items/${ids[2]}`)
      .set(bearer(ho.token))
      .send({ sort_order: 0 })
      .expect(200);
    await request(server())
      .delete(`${BOARDS}/${b.id}/items/${ids[0]}`)
      .set(bearer(ho.token))
      .expect(204);
    const detail = BoardDetail.parse((await get(ho.token, `${BOARDS}/${b.id}`).expect(200)).body);
    expect(detail.items.map((i) => [i.note_text, i.sort_order])).toEqual([
      ['C', 0],
      ['B', 1],
    ]);
  });

  it('17. moves an item to another own board, never to another member', async () => {
    const from = await board(ho.token, 'From');
    const to = await board(ho.token, 'To');
    const theirs = await board(otherHo.token, 'Theirs');
    const item = AddBoardItemResult.parse(
      (await add(ho.token, from.id, { kind: 'idea', portfolio_image_id: images[2] }).expect(201))
        .body,
    ).item;
    await request(server())
      .patch(`${BOARDS}/${from.id}/items/${item.id}`)
      .set(bearer(ho.token))
      .send({ move_to_board_id: theirs.id })
      .expect(404);
    const moved = await request(server())
      .patch(`${BOARDS}/${from.id}/items/${item.id}`)
      .set(bearer(ho.token))
      .send({ move_to_board_id: to.id })
      .expect(200);
    expect(moved.body.board_id).toBe(to.id);
    const target = BoardDetail.parse((await get(ho.token, `${BOARDS}/${to.id}`).expect(200)).body);
    expect(target.items.map((i) => i.id)).toEqual([item.id]);
  });

  it('18. a hidden source reads unavailable with its snapshot', async () => {
    const b = await board(ho.token, 'Gone');
    const extra = await k.kit.published(pro.token, 1, 'Soon hidden');
    await add(ho.token, b.id, { kind: 'idea', portfolio_image_id: extra.images[0]!.id }).expect(
      201,
    );
    await k.kit.patch(pro.token, extra.id, { status: 'hidden' }).expect(200);
    const detail = BoardDetail.parse((await get(ho.token, `${BOARDS}/${b.id}`).expect(200)).body);
    expect(detail.items[0]).toMatchObject({ state: 'unavailable', idea: null });
    expect(detail.items[0]!.snapshot.title).toBe('Soon hidden');
  });

  it('computes the palette from stored colours and swatches, owner swatches first', async () => {
    const b = await board(ho.token, 'Palette');
    await add(ho.token, b.id, {
      kind: 'colour_swatch',
      swatch: { hex: '#2f5d9e', name: 'Indigo' },
    }).expect(201);
    await add(ho.token, b.id, { kind: 'idea', portfolio_image_id: images[0] }).expect(201);
    const detail = BoardDetail.parse((await get(ho.token, `${BOARDS}/${b.id}`).expect(200)).body);
    expect(detail.palette[0]).toEqual({ hex: '#2f5d9e', name: 'Indigo' });
    expect(detail.palette.map((p) => p.hex)).toContain('#b5543a');
    expect(detail.palette.length).toBeLessThanOrEqual(8);
  });

  it('suggests the same-room board, else the last edited', async () => {
    const member = await k.homeowner('Suggest Tester', 'homeowner');
    const none = SaveSuggestion.parse(
      (await get(member.token, `${BOARDS}/suggestion`).expect(200)).body,
    );
    expect(none).toEqual({ board_id: null, reason: 'none' });
    const kitchen = await board(member.token, 'Kitchen', 'kitchen');
    const other = await board(member.token, 'Other');
    expect(
      SaveSuggestion.parse(
        (await get(member.token, `${BOARDS}/suggestion?room_type=kitchen`).expect(200)).body,
      ),
    ).toEqual({ board_id: kitchen.id, reason: 'same_room' });
    expect(
      SaveSuggestion.parse((await get(member.token, `${BOARDS}/suggestion`).expect(200)).body),
    ).toEqual({ board_id: other.id, reason: 'last_used' });
  });
});

describe('board shares (MB-3)', () => {
  let shared: BoardDetail;
  let shareId: string;

  it('19. shares into an active conversation and posts one board card', async () => {
    shared = await board(ho.token, 'For Meera', 'kitchen');
    await add(ho.token, shared.id, { kind: 'idea', portfolio_image_id: images[0] }).expect(201);
    await add(ho.token, shared.id, { kind: 'note', note_text: 'Island please' }).expect(201);
    const res = await share(ho.token, shared.id, {
      kind: 'conversation',
      conversation_id: conversationId,
      message: 'Here is what I like',
    }).expect(201);
    shareId = Share.parse(res.body).id;
    const thread = await messages(pro.token, conversationId);
    const cards = thread.data.filter((m) => m.kind === 'board' && m.card?.board_id === shared.id);
    expect(cards).toHaveLength(1);
    expect(cards[0]!.card).toMatchObject({
      board_id: shared.id,
      share_id: shareId,
      title: 'For Meera',
      item_count: 2,
      room_type: 'kitchen',
      state: 'active',
    });
    expect(cards[0]!.card!.cover).not.toBeNull();
    expect(thread.data.at(-1)).toMatchObject({ kind: 'text', body: 'Here is what I like' });
    const detail = BoardDetail.parse(
      (await get(ho.token, `${BOARDS}/${shared.id}`).expect(200)).body,
    );
    expect(detail.tag).toBe('shared');
    expect(detail.shares.conversation_count).toBe(1);
  });

  it('20. refuses a declined conversation', async () => {
    const pro2 = await k.verifiedPro('Rohan Gupta');
    const c = await k.enquire(ho.token, pro2.proId);
    await request(server())
      .post(`${CONV}/${c.conversation.id}/decline`)
      .set(bearer(pro2.token))
      .send({ reason_code: 'fully_booked' })
      .expect(200);
    const b = await board(ho.token, 'Declined');
    const res = await share(ho.token, b.id, {
      kind: 'conversation',
      conversation_id: c.conversation.id,
    }).expect(422);
    expect(errorOf(res.body)).toMatchObject({
      code: 'BOARD_SHARE_TARGET_INVALID',
      details: { reason: 'declined' },
    });
  });

  it('21. refuses a non-participant and a link share', async () => {
    const b = await board(otherHo.token, 'Outsider');
    const res = await share(otherHo.token, b.id, {
      kind: 'conversation',
      conversation_id: conversationId,
    }).expect(422);
    expect(errorOf(res.body)).toMatchObject({
      code: 'BOARD_SHARE_TARGET_INVALID',
      details: { reason: 'not_participant' },
    });
    const link = await share(otherHo.token, b.id, { kind: 'link' }).expect(422);
    expect(errorOf(link.body).code).toBe('BOARD_SHARE_KIND_UNAVAILABLE');
  });

  it('22. a second share to the same conversation returns the first', async () => {
    const res = await share(ho.token, shared.id, {
      kind: 'conversation',
      conversation_id: conversationId,
    }).expect(200);
    expect(res.body.id).toBe(shareId);
    const thread = await messages(ho.token, conversationId);
    expect(
      thread.data.filter((m) => m.kind === 'board' && m.card?.board_id === shared.id),
    ).toHaveLength(1);
  });

  it('23. the recipient reads the board through the conversation, read-only', async () => {
    const view = SharedBoardDetail.parse(
      (await get(pro.token, `${SHARED}/${conversationId}/${shared.id}`).expect(200)).body,
    );
    expect(view).toMatchObject({ read_only: true, owner_name: 'Priya M.', name: 'For Meera' });
    expect(view.items.map((i) => i.kind)).toEqual(['idea', 'note']);
    expect(JSON.stringify(view)).not.toContain(ho.userId);
    // The recipient still cannot use the owner's routes.
    await get(pro.token, `${BOARDS}/${shared.id}`).expect(404);
  });

  it('24. a non-participant gets 404 on the shared view', async () => {
    const res = await get(otherHo.token, `${SHARED}/${conversationId}/${shared.id}`).expect(404);
    expect(errorOf(res.body).code).toBe('BOARD_SHARE_NOT_FOUND');
  });

  it('26. a suspended owner stops the share; reinstatement restores it', async () => {
    await h.db.sql`UPDATE users SET status = 'suspended', suspended_at = now(),
                   suspension_reason_code = 'other' WHERE id = ${ho.userId}`;
    await get(pro.token, `${SHARED}/${conversationId}/${shared.id}`).expect(404);
    let thread = await messages(pro.token, conversationId);
    expect(thread.data.find((m) => m.card?.board_id === shared.id)!.card).toMatchObject({
      state: 'revoked',
      title: '',
      cover: null,
    });
    await h.db.sql`UPDATE users SET status = 'active', suspended_at = NULL,
                   suspension_reason_code = NULL WHERE id = ${ho.userId}`;
    await get(pro.token, `${SHARED}/${conversationId}/${shared.id}`).expect(200);
    thread = await messages(pro.token, conversationId);
    expect(thread.data.find((m) => m.card?.board_id === shared.id)!.card!.state).toBe('active');
  });

  it('blocks either way end access to the shared board', async () => {
    await h.db
      .sql`INSERT INTO blocks (blocker_user_id, blocked_user_id) VALUES (${pro.userId}, ${ho.userId})`;
    await get(pro.token, `${SHARED}/${conversationId}/${shared.id}`).expect(404);
    await h.db.sql`DELETE FROM blocks WHERE blocker_user_id = ${pro.userId}`;
    await get(pro.token, `${SHARED}/${conversationId}/${shared.id}`).expect(200);
  });

  it('25. revoking ends the recipient read and marks the card', async () => {
    await request(server())
      .delete(`${BOARDS}/${shared.id}/shares/${shareId}`)
      .set(bearer(ho.token))
      .expect(204);
    await get(pro.token, `${SHARED}/${conversationId}/${shared.id}`).expect(404);
    const thread = await messages(pro.token, conversationId);
    expect(thread.data.find((m) => m.card?.board_id === shared.id)!.card).toMatchObject({
      state: 'revoked',
      title: '',
      item_count: 0,
      room_type: null,
      cover: null,
    });
    await request(server())
      .delete(`${BOARDS}/${shared.id}/shares/${randomUUID()}`)
      .set(bearer(ho.token))
      .expect(404);
  });

  it('27. deleting a board revokes its card', async () => {
    const b = await board(ho.token, 'Delete me');
    await share(ho.token, b.id, { kind: 'conversation', conversation_id: conversationId }).expect(
      201,
    );
    await request(server()).delete(`${BOARDS}/${b.id}`).set(bearer(ho.token)).expect(204);
    const thread = await messages(pro.token, conversationId);
    const card = thread.data.filter((m) => m.kind === 'board').at(-1)!.card!;
    expect(card).toMatchObject({ board_id: b.id, state: 'revoked' });
  });

  it('28. board messages carry a card and no body; other messages carry no card key', async () => {
    const thread = await messages(ho.token, conversationId);
    for (const m of thread.data) {
      if (m.kind === 'board') {
        expect(m.body).toBeNull();
        expect(m.card).toBeDefined();
      } else {
        expect('card' in m).toBe(false);
      }
    }
    const inbox = await get(pro.token, CONV).expect(200);
    expect(inbox.body.data[0].id).toBe(conversationId);
  });

  it('refuses a professional sharing into a new enquiry before replying', async () => {
    const homeowner = await k.homeowner('Fresh Enquirer', 'homeowner');
    const c = await k.enquire(homeowner.token, pro.proId);
    const b = await board(pro.token, 'Pro board');
    const res = await share(pro.token, b.id, {
      kind: 'conversation',
      conversation_id: c.conversation.id,
    }).expect(422);
    expect(errorOf(res.body).details).toEqual({ reason: 'awaiting_reply' });
  });
});

/**
 * A3 close-out, phase 10.1 (A3-PLAN T-A02 to T-A05): the limits route, a Closed conversation,
 * a board report from a recipient, and the stop-sharing and item-removed events.
 */
describe('boards close-out (A3, phase 10.1)', () => {
  const LIMITS = `${BOARDS}/limits`;
  const seeded = async () => {
    const [row] = await h.db.sql<{ value: Record<string, number> }[]>`
      SELECT value FROM settings WHERE key = 'limits.boards'`;
    return row!.value;
  };
  const events = (name: string, userId: string) =>
    h.db.sql<{ props: Record<string, unknown> }[]>`
      SELECT props FROM analytics_events WHERE name = ${name} AND user_id = ${userId}
       ORDER BY created_at`;

  it('T-A02 a guest gets 401 on the limits route', async () => {
    await request(server()).get(LIMITS).expect(401);
  });

  it('T-A02 a member reads their own live board count and the seeded limits', async () => {
    const member = await k.homeowner('Kavya Iyer', 'homeowner');
    const empty = BoardLimits.parse((await get(member.token, LIMITS).expect(200)).body);
    const limits = await seeded();
    expect(empty).toEqual({
      boards: { used: 0, limit: limits.boards_per_user },
      items_per_board: limits.items_per_board,
      notes_per_board: limits.notes_per_board,
      note_length: limits.note_length,
    });
    await board(member.token, 'One');
    const two = await board(member.token, 'Two');
    await request(server()).delete(`${BOARDS}/${two.id}`).set(bearer(member.token)).expect(204);
    const after = BoardLimits.parse((await get(member.token, LIMITS).expect(200)).body);
    // A deleted board frees its place; another member's boards never count.
    expect(after.boards.used).toBe(1);
  });

  it('T-A02 a suspended member still reads the limits', async () => {
    const member = await k.homeowner('Ishaan Kapoor', 'homeowner');
    await board(member.token, 'Hall');
    await h.db.sql`UPDATE users SET status = 'suspended', suspended_at = now(),
                   suspension_reason_code = 'other' WHERE id = ${member.userId}`;
    const res = BoardLimits.parse((await get(member.token, LIMITS).expect(200)).body);
    expect(res.boards.used).toBe(1);
  });

  it('T-A02 the numbers follow a settings change', async () => {
    const limits = await seeded();
    await h.db.sql`UPDATE settings SET value = value || '{"boards_per_user":7,"items_per_board":40}'
                   WHERE key = 'limits.boards'`;
    try {
      const res = BoardLimits.parse((await get(ho.token, LIMITS).expect(200)).body);
      expect(res.boards.limit).toBe(7);
      expect(res.items_per_board).toBe(40);
    } finally {
      await h.db.sql`UPDATE settings SET value = value || ${JSON.stringify({
        boards_per_user: limits.boards_per_user,
        items_per_board: limits.items_per_board,
      })}::jsonb WHERE key = 'limits.boards'`;
    }
  });

  it('T-A02 the limits route is 404 while features.boards is off', async () => {
    await flag(false);
    try {
      const res = await get(ho.token, LIMITS).expect(404);
      expect(errorOf(res.body).code).toBe('NOT_FOUND');
    } finally {
      await flag(true);
    }
  });

  it('T-A03 refuses a Closed conversation with the code a Declined one gets, and posts no card', async () => {
    const pro3 = await k.verifiedPro('Tanvi Desai');
    const c = await k.enquire(ho.token, pro3.proId);
    await request(server())
      .post(`${CONV}/${c.conversation.id}/messages`)
      .set(bearer(pro3.token))
      .send({ body: 'Thanks for writing.', client_msg_id: randomUUID() })
      .expect(201);
    await h.db.sql`UPDATE conversations SET status = 'closed', closed_at = now()
                   WHERE id = ${c.conversation.id}`;
    const b = await board(ho.token, 'Closed');
    const res = await share(ho.token, b.id, {
      kind: 'conversation',
      conversation_id: c.conversation.id,
    }).expect(422);
    expect(errorOf(res.body)).toMatchObject({
      code: 'BOARD_SHARE_TARGET_INVALID',
      details: { reason: 'closed' },
    });
    const cards = await h.db.sql`
      SELECT 1 FROM messages WHERE conversation_id = ${c.conversation.id} AND kind = 'board'`;
    expect(cards).toHaveLength(0);
    const rows = await h.db.sql`SELECT 1 FROM board_shares WHERE board_id = ${b.id}`;
    expect(rows).toHaveLength(0);
  });

  describe('T-A04 Report board (D-MB3-11)', () => {
    const CANARY_BOARD = 'Canary board 5d1e';
    const CANARY_NOTE = 'canary-note-a3b7 the owner wrote this';
    let reported: BoardDetail;

    const report = (token: string, body: object) =>
      request(server())
        .post('/api/v1/reports')
        .set(bearer(token))
        .set('Idempotency-Key', randomUUID())
        .send(body);

    beforeAll(async () => {
      reported = await board(ho.token, CANARY_BOARD, 'kitchen');
      await add(ho.token, reported.id, { kind: 'note', note_text: CANARY_NOTE }).expect(201);
      await share(ho.token, reported.id, {
        kind: 'conversation',
        conversation_id: conversationId,
      }).expect(201);
    });

    it('the owner gets SELF_TARGET and a non-participant 404', async () => {
      const own = await report(ho.token, {
        target_type: 'board',
        target_id: reported.id,
        reason: 'spam',
      }).expect(422);
      expect(errorOf(own.body).code).toBe('SELF_TARGET');
      const outsider = await report(otherHo.token, {
        target_type: 'board',
        target_id: reported.id,
        reason: 'spam',
      }).expect(404);
      expect(errorOf(outsider.body).code).toBe('NOT_FOUND');
    });

    it('the recipient reports it; ADM-21 lists it with the owner as subject', async () => {
      const res = await report(pro.token, {
        target_type: 'board',
        target_id: reported.id,
        reason: 'inappropriate',
        note: 'Not right for a shared thread',
      }).expect(201);
      const reportId = ReportCreated.parse(res.body).report_id;
      const cookie = await staffSession(h, 'a3-boards-support@tatva.test', 'support');
      const list = AdminReportList.parse(
        (
          await request(server())
            .get('/api/v1/admin/reports?target_type=board')
            .set('Cookie', cookie)
            .expect(200)
        ).body,
      );
      const row = list.data.find((i) => i.kind === 'report' && i.id === reportId);
      expect(row).toMatchObject({
        kind: 'report',
        target_type: 'board',
        target_id: reported.id,
        subject: { user_id: ho.userId },
      });
      expect(JSON.stringify(list)).not.toContain(CANARY_BOARD);
      expect(JSON.stringify(list)).not.toContain(CANARY_NOTE);
    });

    it('report_created carries target_type board and no board name or note text', async () => {
      const rows = await events('report_created', pro.userId);
      const onBoards = rows.filter((r) => r.props.target_type === 'board');
      expect(onBoards).toHaveLength(1);
      expect(onBoards[0]!.props).toMatchObject({ target_type: 'board', has_note: true });
      const all = JSON.stringify(
        await h.db
          .sql`SELECT props FROM analytics_events WHERE name LIKE '%board%' OR name = 'report_created'`,
      );
      expect(all).not.toContain(CANARY_BOARD);
      expect(all).not.toContain(CANARY_NOTE);
      expect(all).not.toContain('Not right for a shared thread');
    });

    it('a revoked share ends reporting with the same 404', async () => {
      const { data } = (await get(ho.token, `${BOARDS}/${reported.id}/shares`).expect(200))
        .body as {
        data: { id: string }[];
      };
      await request(server())
        .delete(`${BOARDS}/${reported.id}/shares/${data[0]!.id}`)
        .set(bearer(ho.token))
        .expect(204);
      const res = await report(pro.token, {
        target_type: 'board',
        target_id: reported.id,
        reason: 'spam',
      }).expect(404);
      expect(errorOf(res.body).code).toBe('NOT_FOUND');
    });
  });

  it('T-A05 stopping a share writes board_share_revoked once', async () => {
    const owner = await k.homeowner('Rhea Sinha', 'homeowner');
    const c = await k.enquire(owner.token, pro.proId);
    await request(server())
      .post(`${CONV}/${c.conversation.id}/messages`)
      .set(bearer(pro.token))
      .send({ body: 'Hello Rhea.', client_msg_id: randomUUID() })
      .expect(201);
    const b = await board(owner.token, 'Revoke once');
    const created = Share.parse(
      (
        await share(owner.token, b.id, {
          kind: 'conversation',
          conversation_id: c.conversation.id,
        }).expect(201)
      ).body,
    );
    for (let i = 0; i < 2; i++) {
      await request(server())
        .delete(`${BOARDS}/${b.id}/shares/${created.id}`)
        .set(bearer(owner.token))
        .expect(204);
    }
    const rows = await events('board_share_revoked', owner.userId);
    expect(rows.map((r) => r.props)).toEqual([
      { board_id: b.id, conversation_id: c.conversation.id },
    ]);
  });

  it('T-A05 removing an item writes board_item_removed with the kind only', async () => {
    const owner = await k.homeowner('Dev Malhotra', 'homeowner');
    const b = await board(owner.token, 'Remove one');
    const text = 'canary-removed-note-0c4f';
    const added = AddBoardItemResult.parse(
      (await add(owner.token, b.id, { kind: 'note', note_text: text }).expect(201)).body,
    );
    await request(server())
      .delete(`${BOARDS}/${b.id}/items/${added.item.id}`)
      .set(bearer(owner.token))
      .expect(204);
    // A second delete of the same item is a 404 and writes nothing.
    await request(server())
      .delete(`${BOARDS}/${b.id}/items/${added.item.id}`)
      .set(bearer(owner.token))
      .expect(404);
    const rows = await events('board_item_removed', owner.userId);
    expect(rows.map((r) => r.props)).toEqual([{ board_id: b.id, kind: 'note' }]);
    expect(JSON.stringify(rows)).not.toContain(text);
  });
});

describe('board item likes and project scope (design parity P1.3, screens 036-037)', () => {
  const patch = (token: string, boardId: string, itemId: string, body: object) =>
    request(server()).patch(`${BOARDS}/${boardId}/items/${itemId}`).set(bearer(token)).send(body);
  const likes = async (token: string, boardId: string) =>
    BoardLikes.parse((await get(token, `${BOARDS}/${boardId}/likes`).expect(200)).body);

  it('saves with no likes or note exactly as before, and lists nothing on /likes', async () => {
    const b = await board(ho.token, 'Loose save');
    const added = AddBoardItemResult.parse(
      (await add(ho.token, b.id, { kind: 'idea', portfolio_image_id: images[0]! }).expect(201))
        .body,
    );
    expect(added.already_present).toBe(false);
    expect(await likes(ho.token, b.id)).toEqual({ board_id: b.id, likes: [] });
    expect((await get(ho.token, `${BOARDS}/${b.id}/extras`).expect(200)).body.notes).toEqual([]);
  });

  it('stores the liked aspects and a note, reads them back, replaces and clears them', async () => {
    const b = await board(ho.token, 'Kitchen ideas', 'kitchen');
    const added = AddBoardItemResult.parse(
      (await add(ho.token, b.id, { kind: 'idea', portfolio_image_id: images[1]! }).expect(201))
        .body,
    );
    const item = added.item.id;
    BoardItem.parse(
      (
        await patch(ho.token, b.id, item, {
          liked_aspects: ['material', 'colour', 'colour'],
          item_note: 'Quartz counter',
        }).expect(200)
      ).body,
    );
    // Duplicates dropped, in the contract's order.
    expect((await likes(ho.token, b.id)).likes).toEqual([
      { item_id: item, aspects: ['colour', 'material'] },
    ]);
    const extras = (await get(ho.token, `${BOARDS}/${b.id}/extras`).expect(200)).body;
    expect(extras.notes).toEqual([{ item_id: item, note: 'Quartz counter' }]);
    await patch(ho.token, b.id, item, { liked_aspects: ['mood'] }).expect(200);
    expect((await likes(ho.token, b.id)).likes).toEqual([{ item_id: item, aspects: ['mood'] }]);
    await patch(ho.token, b.id, item, { liked_aspects: ['price'] }).expect(400);
    await patch(ho.token, b.id, item, { liked_aspects: [] }).expect(200);
    expect((await likes(ho.token, b.id)).likes).toEqual([]);
  });

  it("keeps likes owner-only: another member's read and write are 404", async () => {
    const b = await board(ho.token, 'Private likes');
    const added = AddBoardItemResult.parse(
      (await add(ho.token, b.id, { kind: 'idea', portfolio_image_id: images[2]! }).expect(201))
        .body,
    );
    await get(otherHo.token, `${BOARDS}/${b.id}/likes`).expect(404);
    await patch(otherHo.token, b.id, added.item.id, { liked_aspects: ['layout'] }).expect(404);
  });

  it('a deleted project drops only its board link; the board, item and likes stay', async () => {
    const b = await board(ho.token, 'Living room moodboard');
    const added = AddBoardItemResult.parse(
      (await add(ho.token, b.id, { kind: 'idea', portfolio_image_id: images[0]! }).expect(201))
        .body,
    );
    await patch(ho.token, b.id, added.item.id, { liked_aspects: ['furniture'] }).expect(200);
    const [hp] = await h.db.sql<{ id: string }[]>`
      INSERT INTO home_projects (owner_user_id, name) VALUES (${ho.userId}, 'Rao residence')
      RETURNING id`;
    await h.db.sql`
      INSERT INTO project_assets (project_id, kind, board_id, source_kind, added_by)
      VALUES (${hp!.id}, 'board', ${b.id}, 'board', ${ho.userId})`;
    await h.db.sql`DELETE FROM home_projects WHERE id = ${hp!.id}`;
    const [link] = await h.db.sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM project_assets WHERE board_id = ${b.id}`;
    expect(link!.n).toBe(0);
    const detail = BoardDetail.parse((await get(ho.token, `${BOARDS}/${b.id}`).expect(200)).body);
    expect(detail.items.map((i) => i.id)).toEqual([added.item.id]);
    expect((await likes(ho.token, b.id)).likes).toEqual([
      { item_id: added.item.id, aspects: ['furniture'] },
    ]);
  });
});
