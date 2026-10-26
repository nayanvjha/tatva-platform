import { randomUUID } from 'node:crypto';
import {
  AddBoardItemResult,
  BoardDetail,
  BoardList,
  MessageList,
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

  it('2. replays an idempotent create', async () => {
    const key = randomUUID();
    const first = await create(ho.token, { name: 'Balcony' }, key).expect(201);
    const again = await create(ho.token, { name: 'Balcony' }, key).expect(201);
    expect(again.headers['idempotent-replayed']).toBe('true');
    expect(again.body.id).toBe(first.body.id);
    const missing = await request(server()).post(BOARDS).set(bearer(ho.token)).send({ name: 'X' });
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

  it('14. refuses own_photo and product items with 422', async () => {
    const b = await board(ho.token, 'Kinds');
    for (const body of [
      { kind: 'own_photo', file_id: randomUUID() },
      { kind: 'product', product_id: randomUUID() },
    ]) {
      const res = await add(ho.token, b.id, body).expect(422);
      expect(errorOf(res.body).code).toBe('BOARD_ITEM_KIND_UNAVAILABLE');
    }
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
