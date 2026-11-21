import { randomUUID } from 'node:crypto';
import {
  AddBoardItemResult,
  AdminReportCase,
  BoardDetail,
  BoardExtras,
  BoardItem,
  ReportCreated,
  SavedIn,
  StudioDesignCommunity,
  StudioDesignDetail,
  StudioFeedList,
  StudioFindResult,
  StudioPreferences,
  StudioSearchResult,
} from '@tatva/contracts';
import { AiLimitsSetting, AiCapability } from '@tatva/contracts';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { AiContextService } from '../src/modules/ai/context.service';
import { AiGatewayService } from '../src/modules/ai/gateway.service';
import { errorOf } from './conversations';
import { createHarness, type Harness } from './harness';
import { bearer } from './member';
import { ADMIN_ORIGIN, staffSession } from './staff-session';
import { API, trackCKit, type LibraryMade } from './track-c-kit';

/**
 * Track C Part 15 (TC-15, trust and organisation fixes; D-EV-01 to D-EV-07, decision log D-TC-122
 * onward) against the real database and Valkey. TC15.1: Report on both ST-02 kinds reaches the one
 * safety queue (an idea design as its photo, a library design as `library_design` with no subject),
 * Block on the professional behind an idea design hides it from the blocker, and staff can decide a
 * library design report.
 */

let h: Harness;
let kit: ReturnType<typeof trackCKit>;
type Member = { token: string; userId: string };
let pro: Member & { proId: string };
let asha: Member;
let neha: Member;
let ravi: Member;
let photo: string;
let secondPhoto: string;
const project2Photo = () => secondPhoto;
let ideaDesign: string;
let lib: LibraryMade;
let opsCookie: string;

const server = () => h.app.getHttpServer();
const report = (m: Member, body: object) =>
  request(server())
    .post(`${API}/reports`)
    .set(bearer(m.token))
    .set('Idempotency-Key', randomUUID())
    .send({ source_screen_id: 'ST-02', ...body });

beforeAll(async () => {
  h = await createHarness({ valkeyDb: 13 });
  kit = trackCKit(h, '9815');
  await kit.open();
  pro = await kit.verifiedPro('Trust Pro');
  const project = await kit.kit.published(pro.token, 2, 'Trust courtyard');
  photo = project.images[0]!.id;
  secondPhoto = project.images[1]!.id;
  ideaDesign = await kit.ideaDesign(photo, 'A trusted courtyard room');
  lib = await kit.libraryDesign({
    title: 'Reported editorial room',
    category: 'living-rooms',
    ago: 2,
  });
  asha = await kit.homeowner('Asha Rao', 'homeowner');
  neha = await kit.homeowner('Neha Jain', 'homeowner');
  ravi = await kit.homeowner('Ravi Kumar', 'homeowner');
  opsCookie = await staffSession(h, 'ops-tc15@tatva.test', 'ops');
});

afterAll(async () => {
  await h?.close();
});

describe('TC15.1 Report and Block on ST-02 (D-EV-01)', () => {
  it('files a library design report with no subject, once per member, never for a guest', async () => {
    await request(server())
      .post(`${API}/reports`)
      .send({ target_type: 'library_design', target_id: lib.design, reason: 'copyright' })
      .expect(401);
    const res = await report(asha, {
      target_type: 'library_design',
      target_id: lib.design,
      reason: 'copyright',
    }).expect(201);
    const { report_id } = ReportCreated.parse(res.body);
    const [row] = await h.db.sql<
      { target_type: string; subject_user_id: string | null; severity: string }[]
    >`SELECT target_type::text, subject_user_id, severity::text FROM reports WHERE id = ${report_id}`;
    expect(row).toEqual({
      target_type: 'library_design',
      subject_user_id: null,
      severity: 'normal',
    });
    const again = await report(asha, {
      target_type: 'library_design',
      target_id: lib.design,
      reason: 'spam',
    }).expect(409);
    expect(errorOf(again.body).code).toBe('REPORT_EXISTS');
    // The server event carries the new target, and never the note. Schema version 2 added
    // `library_design`; BF-140 (DS-060) moved `report_created` to version 3 for `plan_comment`.
    const [event] = await h.db.sql<{ schema_version: number; props: Record<string, unknown> }[]>`
      SELECT schema_version, props FROM analytics_events
       WHERE name = 'report_created' AND props ->> 'report_id' = ${report_id}`;
    expect(event).toMatchObject({
      schema_version: 3,
      props: { target_type: 'library_design', source_screen_id: 'ST-02', has_note: false },
    });
  });

  it('answers 404 for an unknown, an idea or an unlicensed library design id', async () => {
    for (const id of [randomUUID(), ideaDesign]) {
      const res = await report(neha, {
        target_type: 'library_design',
        target_id: id,
        reason: 'spam',
      }).expect(404);
      expect(errorOf(res.body).code).toBe('NOT_FOUND');
    }
    const hidden = await kit.libraryDesign({
      title: 'Display not allowed',
      category: 'living-rooms',
      ago: 3,
      allowedDisplay: false,
    });
    await report(neha, {
      target_type: 'library_design',
      target_id: hidden.design,
      reason: 'spam',
    }).expect(404);
  });

  it('never auto-holds a library design: three reporters raise severity, the design stays', async () => {
    await report(neha, {
      target_type: 'library_design',
      target_id: lib.design,
      reason: 'fake',
    }).expect(201);
    await report(ravi, {
      target_type: 'library_design',
      target_id: lib.design,
      reason: 'fake',
    }).expect(201);
    const rows = await h.db.sql<{ severity: string; auto_hidden_at: string | null }[]>`
      SELECT severity::text, auto_hidden_at FROM reports
       WHERE target_type = 'library_design' AND target_id = ${lib.design}`;
    expect(rows).toHaveLength(3);
    expect(rows.every((r) => r.severity === 'high' && r.auto_hidden_at === null)).toBe(true);
    const held = await h.db.sql`
      SELECT 1 FROM moderation_actions WHERE target_id = ${lib.design}`;
    expect(held).toHaveLength(0);
    await kit.get(`${API}/studio/library-designs/${lib.design}`).expect(200);
  });

  it('reports an idea design as its photo, into the existing hold path', async () => {
    const res = await report(asha, {
      target_type: 'portfolio_image',
      target_id: photo,
      reason: 'inappropriate',
    }).expect(201);
    const [row] = await h.db.sql<{ subject_user_id: string }[]>`
      SELECT subject_user_id FROM reports WHERE id = ${ReportCreated.parse(res.body).report_id}`;
    expect(row!.subject_user_id).toBe(pro.userId);
  });

  it('blocks the professional behind an idea design: the design leaves that member only', async () => {
    StudioDesignDetail.parse(
      (await kit.get(`${API}/studio/designs/${ideaDesign}`, neha.token).expect(200)).body,
    );
    await request(server())
      .post(`${API}/blocks`)
      .set(bearer(neha.token))
      .set('Idempotency-Key', randomUUID())
      .send({ professional_id: pro.proId, source_screen_id: 'ST-02' })
      .expect(201);
    const gone = await kit.get(`${API}/studio/designs/${ideaDesign}`, neha.token).expect(404);
    expect(errorOf(gone.body).code).toBe('STUDIO_DESIGN_NOT_FOUND');
    const feed = StudioFeedList.parse(
      (await kit.get(`${API}/studio/feed?limit=50`, neha.token).expect(200)).body,
    );
    expect(feed.data.map((i) => i.design.id)).not.toContain(ideaDesign);
    // Everyone else still sees it.
    await kit.get(`${API}/studio/designs/${ideaDesign}`, asha.token).expect(200);
  });

  it('lets staff read and hide a library design report; the design then leaves the Studio', async () => {
    const [r] = await h.db.sql<{ id: string }[]>`
      SELECT id FROM reports WHERE target_type = 'library_design' AND target_id = ${lib.design}
       ORDER BY created_at LIMIT 1`;
    const c = AdminReportCase.parse(
      (
        await request(server())
          .get(`${API}/admin/reports/${r!.id}`)
          .set('Cookie', opsCookie)
          .set('X-Access-Reason', encodeURIComponent('Report review'))
          .expect(200)
      ).body,
    );
    expect(c.target).toMatchObject({
      type: 'library_design',
      design_id: lib.design,
      asset_id: lib.asset,
      licence_id: lib.licence,
      file_id: lib.file,
    });
    expect(c.subject).toBeNull();
    expect(c.allowed_actions).toEqual(expect.arrayContaining(['dismiss', 'hide']));
    expect(c.allowed_actions).not.toContain('suspend');
    await request(server())
      .post(`${API}/admin/reports/${r!.id}/decision`)
      .set('Cookie', opsCookie)
      .set('Origin', ADMIN_ORIGIN)
      .set('X-Action-Reason', encodeURIComponent('Checked the report'))
      .send({ action: 'hide', reason_code: 'copyright', note: 'Source asked us to remove it' })
      .expect(200);
    const [f] = await h.db.sql<{ s: string }[]>`
      SELECT moderation_status::text AS s FROM files WHERE id = ${lib.file}`;
    expect(f!.s).toBe('removed');
    await kit.get(`${API}/studio/library-designs/${lib.design}`).expect(404);
  });
});

describe('TC15.2 library designs on boards and item notes (D-EV-02, D-EV-04)', () => {
  let board: string;
  let saved: LibraryMade;
  let libItem: string;
  let ideaItem: string;
  const boards = (path: string) => `${API}/boards${path}`;
  const extras = async (token = asha.token) =>
    BoardExtras.parse((await kit.get(boards(`/${board}/extras`), token).expect(200)).body);
  const add = (body: object, token = asha.token) =>
    request(server())
      .post(boards(`/${board}/items`))
      .set(bearer(token))
      .set('Idempotency-Key', randomUUID())
      .send(body);
  const patch = (itemId: string, body: object, token = asha.token) =>
    request(server())
      .patch(boards(`/${board}/items/${itemId}`))
      .set(bearer(token))
      .send(body);

  beforeAll(async () => {
    saved = await kit.libraryDesign({
      title: 'Saved editorial room',
      category: 'living-rooms',
      ago: 4,
    });
    const created = await request(server())
      .post(boards(''))
      .set(bearer(asha.token))
      .set('Idempotency-Key', randomUUID())
      .send({ name: 'Hall ideas', room_type: 'living' })
      .expect(201);
    board = BoardDetail.parse(created.body).id;
  });

  it('saves a library design once, outside the frozen board shapes, read on /extras', async () => {
    const res = AddBoardItemResult.parse(
      (await add({ kind: 'library_design', design_id: saved.design }).expect(201)).body,
    );
    expect(res.item).toMatchObject({ kind: 'library_design', state: 'ok', idea: null });
    expect(res.item.snapshot.title).toBe('Saved editorial room');
    libItem = res.item.id;
    const dup = await add({ kind: 'library_design', design_id: saved.design }).expect(409);
    expect(errorOf(dup.body).code).toBe('BOARD_ITEM_EXISTS');
    // Installed builds parse BoardDetail strictly: the library item is counted, never listed.
    const detail = BoardDetail.parse(
      (await kit.get(boards(`/${board}`), asha.token).expect(200)).body,
    );
    expect(detail.items.map((i) => i.id)).not.toContain(libItem);
    expect(detail.item_count).toBe(1);
    const x = await extras();
    expect(x.library_items).toHaveLength(1);
    expect(x.library_items[0]).toMatchObject({
      id: libItem,
      state: 'ok',
      design: { id: saved.design, source_name: 'Tatva editorial' },
    });
    const where = SavedIn.parse(
      (await kit.get(boards(`/saved-in?library_design_id=${saved.design}`), asha.token).expect(200))
        .body,
    );
    expect(where.board_ids).toEqual([board]);
    await kit
      .get(
        boards(`/saved-in?library_design_id=${saved.design}&portfolio_image_id=${photo}`),
        asha.token,
      )
      .expect(400);
    const community = StudioDesignCommunity.parse(
      (await kit.get(`${API}/studio/designs/${saved.design}/community`, asha.token).expect(200))
        .body,
    );
    expect(community.saved).toBe(true);
    const [event] = await h.db.sql<{ schema_version: number; props: Record<string, unknown> }[]>`
      SELECT schema_version, props FROM analytics_events
       WHERE name = 'board_item_added' AND props ->> 'board_id' = ${board}`;
    // EC-019 (D-EC-1902): version 3 adds `product` to the kinds.
    expect(event).toMatchObject({ schema_version: 3, props: { kind: 'library_design' } });
  });

  it('refuses an unknown, an idea or a display-refused design with BOARD_ITEM_SOURCE_UNAVAILABLE', async () => {
    const refused = await kit.libraryDesign({
      title: 'No display on boards',
      category: 'living-rooms',
      ago: 5,
      allowedDisplay: false,
    });
    for (const id of [randomUUID(), ideaDesign, refused.design]) {
      const res = await add({ kind: 'library_design', design_id: id }).expect(404);
      expect(errorOf(res.body).code).toBe('BOARD_ITEM_SOURCE_UNAVAILABLE');
    }
  });

  it('keeps a note on any item: shown on /extras, edited, cleared, screened, never in events', async () => {
    const idea = AddBoardItemResult.parse(
      (await add({ kind: 'idea', portfolio_image_id: project2Photo() }).expect(201)).body,
    );
    ideaItem = idea.item.id;
    BoardItem.parse((await patch(ideaItem, { item_note: 'For the window wall' }).expect(200)).body);
    await patch(libItem, { item_note: 'Bell colour for the pooja shelf' }).expect(200);
    expect((await extras()).notes).toEqual([
      { item_id: libItem, note: 'Bell colour for the pooja shelf' },
      { item_id: ideaItem, note: 'For the window wall' },
    ]);
    await patch(ideaItem, { item_note: 'Teak, not oak' }).expect(200);
    for (const bad of ['Call me on 98765 43210', 'See https://example.com/x', 'www.example.com']) {
      const res = await patch(ideaItem, { item_note: bad }).expect(422);
      expect(errorOf(res.body).code).toBe('BLOCKED_TEXT');
      expect(JSON.stringify(res.body)).not.toContain('example');
    }
    await patch(ideaItem, { item_note: 'a'.repeat(281) }).expect(400);
    expect((await extras()).notes.find((n) => n.item_id === ideaItem)?.note).toBe('Teak, not oak');
    await patch(ideaItem, { item_note: null }).expect(200);
    await patch(libItem, { item_note: '' }).expect(200);
    expect((await extras()).notes).toEqual([]);
    const events = await h.db.sql<{ schema_version: number; props: Record<string, unknown> }[]>`
      SELECT schema_version, props FROM analytics_events
       WHERE name = 'board_item_noted' AND props ->> 'board_id' = ${board} ORDER BY occurred_at`;
    expect(events.length).toBe(5);
    expect(events.map((e) => e.props.has_note)).toEqual([true, true, true, false, false]);
    expect(JSON.stringify(events)).not.toMatch(/window|Teak|pooja/);
  });

  it('reads a removed library design as unavailable with its snapshot, never its image', async () => {
    await h.db
      .sql`UPDATE library_assets SET status = 'removed', removed_at = now() WHERE id = ${saved.asset}`;
    try {
      const [item] = (await extras()).library_items;
      expect(item).toMatchObject({ state: 'unavailable', design: null });
      expect(item!.snapshot.title).toBe('Saved editorial room');
      const one = BoardItem.parse((await patch(libItem, { sort_order: 0 }).expect(200)).body);
      expect(one.state).toBe('unavailable');
    } finally {
      await h.db
        .sql`UPDATE library_assets SET status = 'published', removed_at = NULL WHERE id = ${saved.asset}`;
    }
    expect((await extras()).library_items[0]!.state).toBe('ok');
  });

  it('keeps extras to the owner and the B-06 rule', async () => {
    const other = await kit.get(boards(`/${board}/extras`), neha.token).expect(404);
    expect(errorOf(other.body).code).not.toBe('BOARD_ITEM_SOURCE_UNAVAILABLE');
    const shared = await kit
      .get(`${API}/shared-boards/by-conversation/${randomUUID()}/${board}/extras`, neha.token)
      .expect(404);
    expect(errorOf(shared.body).code).toBe('BOARD_SHARE_NOT_FOUND');
  });
});

describe('TC15.3 "Real projects only" on the Studio feed and search (D-EV-03)', () => {
  let ravisDesign: string;
  let seedOnly: string;
  const feedIds = async (query: string, token?: string) =>
    StudioFeedList.parse(
      (await kit.get(`${API}/studio/feed?limit=50${query}`, token).expect(200)).body,
    ).data.map((i) => i.design.id);
  const put = (m: Member, on: boolean) =>
    request(server())
      .put(`${API}/studio/preferences`)
      .set(bearer(m.token))
      .send({ real_projects_only: on });

  beforeAll(async () => {
    const p = await kit.verifiedPro('Real Pro');
    const project = await kit.kit.published(p.token, 2, 'Real verandah');
    ravisDesign = await kit.ideaDesign(
      project.images[0]!.id,
      'A real verandah room',
      'living-rooms',
      0,
    );
    seedOnly = await kit.ideaDesign(
      project.images[1]!.id,
      'A seed verandah room',
      'living-rooms',
      0,
      true,
    );
  });

  it('is off by default, remembered per member, and never for a guest', async () => {
    await request(server()).get(`${API}/studio/preferences`).expect(401);
    await request(server())
      .put(`${API}/studio/preferences`)
      .send({ real_projects_only: true })
      .expect(401);
    expect(
      StudioPreferences.parse(
        (await kit.get(`${API}/studio/preferences`, ravi.token).expect(200)).body,
      ),
    ).toEqual({ real_projects_only: false });
    await put(ravi, true).expect(200);
    expect(
      StudioPreferences.parse(
        (await kit.get(`${API}/studio/preferences`, ravi.token).expect(200)).body,
      ),
    ).toEqual({ real_projects_only: true });
    await request(server())
      .put(`${API}/studio/preferences`)
      .set(bearer(ravi.token))
      .send({ real_projects_only: 'yes' })
      .expect(400);
  });

  it('filters the feed by facts for that member only; a request can say otherwise', async () => {
    const remembered = await feedIds('', ravi.token);
    expect(remembered).toContain(ravisDesign);
    expect(remembered).not.toContain(seedOnly);
    expect(remembered).not.toContain(lib.design);
    // Another member and a guest see everything unless they ask.
    const others = await feedIds('', asha.token);
    expect(others).toEqual(expect.arrayContaining([ravisDesign, seedOnly]));
    expect(await feedIds('&real_projects_only=true')).not.toContain(seedOnly);
    expect(await feedIds('')).toContain(seedOnly);
    // The member's own request wins over the remembered choice.
    expect(await feedIds('&real_projects_only=false', ravi.token)).toContain(seedOnly);
    await kit.get(`${API}/studio/feed?real_projects_only=1`).expect(400);
  });

  it('binds a cursor to the choice, so a page cannot continue the other list', async () => {
    const first = StudioFeedList.parse(
      (await kit.get(`${API}/studio/feed?limit=1&real_projects_only=true`).expect(200)).body,
    );
    expect(first.next_cursor).not.toBeNull();
    const res = await kit
      .get(`${API}/studio/feed?limit=1&cursor=${encodeURIComponent(first.next_cursor!)}`)
      .expect(400);
    expect(errorOf(res.body).code).toBe('INVALID_CURSOR');
  });

  it('applies to Studio search and find, remembered or per request', async () => {
    const search = StudioSearchResult.parse(
      (await kit.post(`${API}/studio/search`, ravi.token).send({ q: 'verandah' }).expect(200)).body,
    );
    expect(search.data.map((d) => d.id)).toEqual([ravisDesign]);
    const guest = StudioSearchResult.parse(
      (await kit.post(`${API}/studio/search`).send({ q: 'verandah' }).expect(200)).body,
    );
    expect(guest.data.map((d) => d.id).sort()).toEqual([ravisDesign, seedOnly].sort());
    const find = StudioFindResult.parse(
      (
        await kit
          .post(`${API}/studio/find`)
          .send({ category: 'living-rooms', real_projects_only: true })
          .expect(200)
      ).body,
    );
    expect(find.scope).toBe('designs');
    const found = find.scope === 'designs' ? find.data.map((i) => i.design.id) : [];
    expect(found).toContain(ravisDesign);
    expect(found).not.toContain(seedOnly);
    expect(find.scope === 'designs' && find.data.some((i) => i.kind === 'library_design')).toBe(
      false,
    );
    // Library designs are in the plain feed and never in the real projects list.
    const kinds = async (q: string) =>
      StudioFeedList.parse(
        (await kit.get(`${API}/studio/feed?limit=50${q}`).expect(200)).body,
      ).data.map((i) => i.kind);
    expect(await kinds('')).toContain('library_design');
    expect(await kinds('&real_projects_only=true')).not.toContain('library_design');
  });

  it('is 404 with the Studio off, and erased with the member (J-10 deletes the row)', async () => {
    await kit.flag('features.studio', false);
    try {
      await kit.get(`${API}/studio/preferences`, ravi.token).expect(404);
    } finally {
      await kit.flag('features.studio', true);
    }
    await put(ravi, false).expect(200);
    const [row] = await h.db.sql<{ real_projects_only: boolean }[]>`
      SELECT real_projects_only FROM studio_preferences WHERE user_id = ${ravi.userId}`;
    expect(row!.real_projects_only).toBe(false);
  });
});

describe('TC15.4 board text screening, the AI licence gate and AI limits (D-EV-05 to D-EV-07)', () => {
  let board: string;
  let note: string;
  const send = (method: 'post' | 'patch' | 'put', path: string, body: object) => {
    const base = request(server());
    const r =
      method === 'post'
        ? base.post(`${API}${path}`)
        : method === 'patch'
          ? base.patch(`${API}${path}`)
          : base.put(`${API}${path}`);
    return r.set(bearer(asha.token)).set('Idempotency-Key', randomUUID()).send(body);
  };
  const blocked = (res: request.Response) => {
    expect(res.status, JSON.stringify(res.body)).toBe(422);
    expect(errorOf(res.body).code).toBe('BLOCKED_TEXT');
    expect(JSON.stringify(res.body)).not.toMatch(/98765|example/);
  };

  beforeAll(async () => {
    board = BoardDetail.parse(
      (await send('post', '/boards', { name: 'Study wall' }).expect(201)).body,
    ).id;
    note = AddBoardItemResult.parse(
      (
        await send('post', `/boards/${board}/items`, {
          kind: 'note',
          note_text: 'Teak shelf',
        }).expect(201)
      ).body,
    ).item.id;
  });

  it('screens board names on create and rename (closes C-BL-06)', async () => {
    blocked(await send('post', '/boards', { name: 'Call 98765 43210' }));
    blocked(await send('patch', `/boards/${board}`, { name: 'www.example.com' }));
    await send('patch', `/boards/${board}`, { name: 'Study wall in teak' }).expect(200);
  });

  it('screens note items on add and edit', async () => {
    blocked(
      await send('post', `/boards/${board}/items`, {
        kind: 'note',
        note_text: 'See https://example.com/a',
      }),
    );
    blocked(
      await send('patch', `/boards/${board}/items/${note}`, { note_text: '+91 98765 43210' }),
    );
    await send('patch', `/boards/${board}/items/${note}`, { note_text: 'Teak, oiled' }).expect(200);
  });

  it('screens canvas labels', async () => {
    const label = (text: string) => ({
      base_version: 0,
      orientation: 'landscape',
      background: 'ivory',
      placements: [
        {
          id: 'p_label00001',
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
        },
      ],
    });
    const res = await send('put', `/boards/${board}/canvas`, label('Ask on 98765 43210'));
    if (res.status === 400) throw new Error(`label fixture rejected: ${JSON.stringify(res.body)}`);
    blocked(res);
  });

  it('never lets a library asset without AI permission reach a capability; training is refused always', async () => {
    const gateway = h.app.get(AiGatewayService);
    const spy = vi.spyOn(gateway, 'preflight').mockResolvedValue({
      route: { primary: 'fake', model_id: 'fake-1', region: 'local' },
      consentVersion: 'test',
    });
    const actor = { kind: 'user', userId: asha.userId, activeRole: 'homeowner' } as Parameters<
      AiGatewayService['createRun']
    >[0];
    const refused = await kit.libraryDesign({
      title: 'No AI licence',
      category: 'living-rooms',
      ago: 6,
    });
    const allowed = await kit.libraryDesign({
      title: 'AI licence',
      category: 'living-rooms',
      ago: 7,
    });
    const [l] = await h.db.sql<{ id: string }[]>`
      INSERT INTO content_licences (source_id, licence_type, rights_holder, allowed_display,
                                    allowed_commercial, allowed_edit, allowed_ai_features,
                                    allowed_ai_training, attribution_required, attribution_text,
                                    starts_at, review_due_at)
      SELECT source_id, licence_type, rights_holder, true, true, true, true, true, true,
             attribution_text, starts_at, review_due_at
        FROM content_licences WHERE id = ${allowed.licence}
      RETURNING id`;
    await h.db.sql`UPDATE library_assets SET licence_id = ${l!.id} WHERE id = ${allowed.asset}`;
    try {
      const err = async (p: Promise<unknown>) => {
        try {
          await p;
          return null;
        } catch (e) {
          return e as { code?: string; details?: Record<string, unknown> };
        }
      };
      const noLicence = await err(
        gateway.createRun(actor, { capability: 'moodboard', inputFileIds: [refused.file] }),
      );
      expect(noLicence).toMatchObject({
        code: 'AI_INPUT_NOT_ALLOWED',
        details: { reason: 'licence' },
      });
      const training = await err(
        gateway.createRun(actor, {
          capability: 'moodboard',
          inputFileIds: [allowed.file],
          use: 'training',
        }),
      );
      expect(training).toMatchObject({
        code: 'AI_INPUT_NOT_ALLOWED',
        details: { reason: 'training' },
      });
      // Allowed by the licence, the file still has to be the member's own (the MB-8 rule): 404.
      const own = await err(
        gateway.createRun(actor, { capability: 'moodboard', inputFileIds: [allowed.file] }),
      );
      expect(own).toMatchObject({ code: 'NOT_FOUND' });

      // A board's context: the library design's file goes in only with the licence's AI permission.
      const b = BoardDetail.parse(
        (await send('post', '/boards', { name: 'AI context' }).expect(201)).body,
      ).id;
      const ids: string[] = [];
      for (const d of [refused.design, allowed.design]) {
        ids.push(
          AddBoardItemResult.parse(
            (
              await send('post', `/boards/${b}/items`, {
                kind: 'library_design',
                design_id: d,
              }).expect(201)
            ).body,
          ).item.id,
        );
      }
      const ctx = await h.app.get(AiContextService).serialiseBoardContext(b, ids, asha.userId);
      expect(ctx.items).toEqual([
        { kind: 'library_design', file_id: null },
        { kind: 'library_design', file_id: allowed.file },
      ]);
    } finally {
      spy.mockRestore();
    }
  });

  it('has a limits row for every AI capability, so the quota check always runs', async () => {
    const [row] = await h.db.sql<
      { value: unknown }[]
    >`SELECT value FROM settings WHERE key = 'ai.limits'`;
    const limits = AiLimitsSetting.parse(row!.value);
    expect(Object.keys(limits).sort()).toEqual([...AiCapability.options].sort());
    for (const v of Object.values(limits)) expect(v.count).toBeGreaterThan(0);
  });
});
