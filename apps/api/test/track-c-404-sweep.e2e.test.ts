import { randomUUID } from 'node:crypto';
import { BoardDetail } from '@tatva/contracts';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from './harness';
import { bearer } from './member';
import { API, trackCKit, type LibraryMade } from './track-c-kit';

/**
 * The uniform 404 sweep for Track C (TC14.4 item 4, D-TC-110; threat T2 enumeration). Per route
 * family, an unknown id, a malformed id and every hidden state answer the same status, code, message
 * and body keys, so a caller cannot tell "never existed" from "exists but hidden". Ids are uuids in
 * every Track C path (no sequential id). A board item whose photo left keeps no link to it: no file,
 * project or professional id, only the snapshot written when it was saved.
 */

let h: Harness;
let kit: ReturnType<typeof trackCKit>;

type Pro = Awaited<ReturnType<ReturnType<typeof trackCKit>['verifiedPro']>>;
type Member = { token: string; userId: string };

interface Shape {
  status: number;
  keys: string[];
  errorKeys: string[];
  code: string | null;
  message: string | null;
  details: unknown;
}

function shape(res: { status: number; body: unknown }): Shape {
  const body = (res.body ?? {}) as Record<string, unknown>;
  const error = (body.error ?? {}) as Record<string, unknown>;
  return {
    status: res.status,
    keys: Object.keys(body).sort(),
    errorKeys: Object.keys(error).sort(),
    code: (error.code as string | undefined) ?? null,
    message: (error.message as string | undefined) ?? null,
    details: error.details ?? null,
  };
}

const unknown = randomUUID();
const MALFORMED = 'not-a-uuid';

let viewer: Member;
let other: Member;
let control: { pro: Pro; photo: string; design: string; project: string };
/** One photo (and an idea design over it) per hidden state; set in the sweep's beforeAll. */
const hidden: Record<string, { photo: string; design: string }> = {};
const lib = {} as Record<
  | 'control'
  | 'removed'
  | 'review'
  | 'licenceExpired'
  | 'assetExpired'
  | 'designHidden'
  | 'external',
  LibraryMade
>;

async function work(name: string, title: string, verified = true) {
  const pro = verified ? await kit.verifiedPro(name) : await kit.kit.professional(name);
  const project = await kit.kit.published(pro.token, 1, title);
  const photo = project.images[0]!.id;
  const design = await kit.ideaDesign(photo, `${title} design`);
  return { pro, project: project.id, photo, design };
}

beforeAll(async () => {
  h = await createHarness({ valkeyDb: 11 });
  kit = trackCKit(h, '9862');
  await kit.open();
  control = await work('Control Pro', 'Control living room');

  const hiddenProject = await work('Hidden Project Pro', 'Hidden project');
  await h.db.sql`UPDATE portfolio_projects SET status = 'hidden', moderation_hidden_at = now()
                  WHERE id = ${hiddenProject.project}`;
  const suspended = await work('Suspended Pro', 'Suspended pro room');
  await h.db.sql`UPDATE users SET status = 'suspended', suspended_at = now(),
                   suspension_reason_code = 'fraud_suspected' WHERE id = ${suspended.pro.userId}`;
  const excluded = await work('Excluded Pro', 'Excluded photo room');
  await h.db
    .sql`UPDATE portfolio_images SET ideas_excluded_at = now() WHERE id = ${excluded.photo}`;
  const unverified = await work('Unverified Pro', 'Unverified pro room', false);
  const unpublished = await work('Unpublished Pro', 'Unpublished project');
  await h.db.sql`UPDATE portfolio_projects SET status = 'draft', published_at = NULL
                  WHERE id = ${unpublished.project}`;
  const designHidden = await work('Design Hidden Pro', 'Design hidden room');
  await h.db.sql`UPDATE studio_designs SET status = 'hidden' WHERE id = ${designHidden.design}`;
  const designDraft = await work('Design Draft Pro', 'Design draft room');
  await h.db.sql`UPDATE studio_designs SET status = 'draft', published_at = NULL
                  WHERE id = ${designDraft.design}`;
  const blocked = await work('Blocking Pro', 'Blocking pro room');

  viewer = await kit.homeowner('Sweep Viewer', 'homeowner');
  other = await kit.homeowner('Sweep Other', 'homeowner');
  await h.db.sql`INSERT INTO blocks (blocker_user_id, blocked_user_id)
                  VALUES (${blocked.pro.userId}, ${viewer.userId})`;

  for (const [state, w] of Object.entries({
    'hidden project': hiddenProject,
    'suspended professional': suspended,
    'excluded photo': excluded,
    'unverified professional': unverified,
    'unpublished project': unpublished,
  })) {
    hidden[state] = { photo: w.photo, design: w.design };
  }
  hidden['design hidden'] = { photo: designHidden.photo, design: designHidden.design };
  hidden['design draft'] = { photo: designDraft.photo, design: designDraft.design };
  hidden['blocked pair'] = { photo: blocked.photo, design: blocked.design };

  lib.control = await kit.libraryDesign({
    title: 'Control library room',
    category: 'bathrooms',
    ago: 1,
  });
  lib.removed = await kit.libraryDesign({
    title: 'Removed library room',
    category: 'bathrooms',
    ago: 2,
  });
  await h.db.sql`UPDATE library_assets SET status = 'removed', removed_at = now()
                  WHERE id = ${lib.removed.asset}`;
  lib.review = await kit.libraryDesign({
    title: 'Review library room',
    category: 'bathrooms',
    ago: 3,
  });
  await h.db.sql`UPDATE library_assets SET status = 'under_review' WHERE id = ${lib.review.asset}`;
  lib.licenceExpired = await kit.libraryDesign({
    title: 'Expired licence room',
    category: 'bathrooms',
    ago: 4,
  });
  await h.db.sql`UPDATE content_licences SET expires_at = now() - interval '1 minute'
                  WHERE id = ${lib.licenceExpired.licence}`;
  lib.assetExpired = await kit.libraryDesign({
    title: 'Expired asset room',
    category: 'bathrooms',
    ago: 5,
  });
  await h.db.sql`UPDATE library_assets SET expires_at = now() - interval '1 minute'
                  WHERE id = ${lib.assetExpired.asset}`;
  lib.designHidden = await kit.libraryDesign({
    title: 'Hidden library design',
    category: 'bathrooms',
    ago: 6,
  });
  await h.db.sql`UPDATE studio_designs SET status = 'hidden' WHERE id = ${lib.designHidden.design}`;
  lib.external = await kit.libraryDesign({
    title: 'External while off',
    category: 'bathrooms',
    ago: 7,
    channel: 'creator_direct',
    sourceName: 'Creator Studio',
  });
  await kit.flag('features.licensed_content', false);
});

afterAll(async () => {
  await h?.close();
});

/** Asserts every case answers exactly like the unknown id on the same route. */
async function sweep(
  routes: [string, (id: string) => Promise<{ status: number; body: unknown }>][],
  cases: Record<string, string>,
) {
  for (const [route, call] of routes) {
    const baseline = shape(await call(unknown));
    expect(baseline.status, route).toBe(404);
    expect(baseline.keys, route).toEqual(['error']);
    for (const [state, id] of Object.entries(cases)) {
      expect({ route, state, ...shape(await call(id)) }).toEqual({ route, state, ...baseline });
    }
  }
}

describe('uniform 404 (D-TC-110)', () => {
  it('ideas: detail, related and "Not for me" answer the unknown id for every hidden state', async () => {
    // Visible before: the control photo opens for the same viewer.
    expect((await kit.get(`${API}/ideas/${control.photo}`, viewer.token)).status).toBe(200);
    const cases: Record<string, string> = {
      malformed: MALFORMED,
      ...Object.fromEntries(
        Object.entries(hidden)
          .filter(([s]) => !s.startsWith('design '))
          .map(([s, v]) => [s, v.photo]),
      ),
    };
    await sweep(
      [
        ['GET /ideas/:id (member)', (id) => kit.get(`${API}/ideas/${id}`, viewer.token)],
        [
          'GET /ideas/:id/related (member)',
          (id) => kit.get(`${API}/ideas/${id}/related`, viewer.token),
        ],
        ['POST /ideas/:id/hide', (id) => kit.post(`${API}/ideas/${id}/hide`, viewer.token)],
        [
          'DELETE /ideas/:id/hide',
          (id) => request(kit.server()).delete(`${API}/ideas/${id}/hide`).set(bearer(viewer.token)),
        ],
      ],
      cases,
    );
    const { 'blocked pair': _blocked, ...guestCases } = cases;
    await sweep(
      [
        ['GET /ideas/:id (guest)', (id) => kit.get(`${API}/ideas/${id}`)],
        ['GET /ideas/:id/related (guest)', (id) => kit.get(`${API}/ideas/${id}/related`)],
      ],
      guestCases,
    );
  });

  it('Studio designs: detail, attribution, community, same-maker and "Not for me"', async () => {
    expect((await kit.get(`${API}/studio/designs/${control.design}`, viewer.token)).status).toBe(
      200,
    );
    const cases: Record<string, string> = {
      malformed: MALFORMED,
      'a library design on the idea route': lib.control.design!,
      ...Object.fromEntries(Object.entries(hidden).map(([s, v]) => [s, v.design])),
    };
    const { 'a library design on the idea route': _lib, ...subCases } = cases;
    await sweep(
      [
        [
          'GET /studio/designs/:id (member)',
          (id) => kit.get(`${API}/studio/designs/${id}`, viewer.token),
        ],
      ],
      cases,
    );
    // The sub-routes answer for both kinds (D-TC-78), so a library id is not a hidden case there.
    await sweep(
      [
        [
          'GET attribution',
          (id) => kit.get(`${API}/studio/designs/${id}/attribution`, viewer.token),
        ],
        ['GET community', (id) => kit.get(`${API}/studio/designs/${id}/community`, viewer.token)],
        ['GET same-maker', (id) => kit.get(`${API}/studio/designs/${id}/same-maker`, viewer.token)],
        ['POST hide', (id) => kit.post(`${API}/studio/designs/${id}/hide`, viewer.token)],
      ],
      subCases,
    );
    const { 'blocked pair': _b, ...guestCases } = cases;
    await sweep(
      [['GET /studio/designs/:id (guest)', (id) => kit.get(`${API}/studio/designs/${id}`)]],
      guestCases,
    );
  });

  it('library designs: every non-published state, expiry and the switch', async () => {
    expect((await kit.get(`${API}/studio/library-designs/${lib.control.design}`)).status).toBe(200);
    const cases = {
      malformed: MALFORMED,
      'an idea design on the library route': control.design,
      'asset removed': lib.removed.design!,
      'asset under review': lib.review.design!,
      'licence expired': lib.licenceExpired.design!,
      'asset expired': lib.assetExpired.design!,
      'design hidden': lib.designHidden.design!,
      'external file while the switch is off': lib.external.design!,
    };
    await sweep(
      [
        [
          'GET /studio/library-designs/:id (guest)',
          (id) => kit.get(`${API}/studio/library-designs/${id}`),
        ],
        [
          'GET /studio/library-designs/:id (member)',
          (id) => kit.get(`${API}/studio/library-designs/${id}`, viewer.token),
        ],
      ],
      cases,
    );
    // The attribution route answers for both kinds (D-TC-78): every library state but the idea id.
    const { 'an idea design on the library route': _idea, ...libraryStates } = cases;
    await sweep(
      [['GET attribution (library)', (id) => kit.get(`${API}/studio/designs/${id}/attribution`)]],
      libraryStates,
    );
  });

  it('categories: unknown, malformed, draft and inactive slugs', async () => {
    await h.db.sql`INSERT INTO studio_categories (slug, name, status)
                   VALUES ('draft-corners', 'Draft corners', 'draft'),
                          ('retired-corners', 'Retired corners', 'inactive')`;
    const route = (slug: string) => kit.get(`${API}/studio/categories/${slug}`);
    expect((await route('living-rooms')).status).toBe(200);
    const baseline = shape(await route('no-such-category'));
    expect(baseline.status).toBe(404);
    for (const slug of [
      'Not_A_Slug',
      'draft-corners',
      'retired-corners',
      'a'.repeat(101),
      '-bad-',
    ]) {
      expect({ slug, ...shape(await route(slug)) }).toEqual({ slug, ...baseline });
    }
  });

  it("boards: another member's board answers as an unknown one on every route", async () => {
    const created = await request(kit.server())
      .post(`${API}/boards`)
      .set(bearer(other.token))
      .set('Idempotency-Key', randomUUID())
      .send({ name: 'Other member board' })
      .expect(201);
    const theirs = BoardDetail.parse(created.body).id;
    const t = viewer.token;
    await sweep(
      [
        ['GET /boards/:id', (id) => kit.get(`${API}/boards/${id}`, t)],
        ['GET /boards/:id/details', (id) => kit.get(`${API}/boards/${id}/details`, t)],
        ['GET /boards/:id/canvas', (id) => kit.get(`${API}/boards/${id}/canvas`, t)],
        ['GET /boards/:id/shares', (id) => kit.get(`${API}/boards/${id}/shares`, t)],
        [
          'PATCH /boards/:id',
          (id) =>
            request(kit.server())
              .patch(`${API}/boards/${id}`)
              .set(bearer(t))
              .send({ name: 'Mine now' }),
        ],
        [
          'DELETE /boards/:id',
          (id) => request(kit.server()).delete(`${API}/boards/${id}`).set(bearer(t)),
        ],
        [
          'POST /boards/:id/items',
          (id) =>
            request(kit.server())
              .post(`${API}/boards/${id}/items`)
              .set(bearer(t))
              .set('Idempotency-Key', randomUUID())
              .send({ kind: 'note', note_text: 'A note' }),
        ],
      ],
      { malformed: MALFORMED, "another member's board": theirs },
    );
    expect((await kit.get(`${API}/boards/${theirs}`, other.token)).status).toBe(200);
    // The ids under a board of one's own: malformed answers as unknown for each kind.
    const mine = BoardDetail.parse(
      (
        await request(kit.server())
          .post(`${API}/boards`)
          .set(bearer(t))
          .set('Idempotency-Key', randomUUID())
          .send({ name: 'My board' })
          .expect(201)
      ).body,
    ).id;
    await sweep(
      [
        [
          'PATCH /boards/:id/items/:itemId',
          (id) =>
            request(kit.server())
              .patch(`${API}/boards/${mine}/items/${id}`)
              .set(bearer(t))
              .send({ note_text: 'Changed' }),
        ],
        [
          'DELETE /boards/:id/items/:itemId',
          (id) => request(kit.server()).delete(`${API}/boards/${mine}/items/${id}`).set(bearer(t)),
        ],
        [
          'DELETE /boards/:id/shares/:shareId',
          (id) => request(kit.server()).delete(`${API}/boards/${mine}/shares/${id}`).set(bearer(t)),
        ],
      ],
      { malformed: MALFORMED },
    );
    const exportsOn = (on: boolean) =>
      h.db.sql`UPDATE settings SET value = value || ${JSON.stringify({ enabled: on })}::jsonb
                WHERE key = 'features.board_export'`;
    await exportsOn(true);
    try {
      await sweep(
        [
          [
            'GET /boards/:id/exports/:exportId',
            (id) => kit.get(`${API}/boards/${mine}/exports/${id}`, t),
          ],
        ],
        { malformed: MALFORMED },
      );
    } finally {
      await exportsOn(false);
    }
  });

  it('shared boards: wrong conversation, unshared board and a revoked share answer as unknown', async () => {
    const enquiry = await kit.enquire(viewer.token, control.pro.proId);
    const conversation = enquiry.conversation.id;
    const board = async (name: string) =>
      BoardDetail.parse(
        (
          await request(kit.server())
            .post(`${API}/boards`)
            .set(bearer(viewer.token))
            .set('Idempotency-Key', randomUUID())
            .send({ name })
            .expect(201)
        ).body,
      ).id;
    const shared = await board('Shared board');
    const notShared = await board('Not shared board');
    const revoked = await board('Revoked board');
    const share = (boardId: string) =>
      request(kit.server())
        .post(`${API}/boards/${boardId}/shares`)
        .set(bearer(viewer.token))
        .set('Idempotency-Key', randomUUID())
        .send({ kind: 'conversation', conversation_id: conversation })
        .expect(201);
    await share(shared);
    const revokedShare = (await share(revoked)).body as { id: string };
    await request(kit.server())
      .delete(`${API}/boards/${revoked}/shares/${revokedShare.id}`)
      .set(bearer(viewer.token))
      .expect(204);
    const pro = control.pro.token;
    const path = (c: string, b: string, tail = '') =>
      `${API}/shared-boards/by-conversation/${c}/${b}${tail}`;
    expect((await kit.get(path(conversation, shared), pro)).status).toBe(200);
    for (const tail of ['', '/details', '/canvas']) {
      const baseline = shape(await kit.get(path(unknown, unknown, tail), pro));
      expect(baseline.status, tail).toBe(404);
      for (const [state, res] of Object.entries({
        'malformed conversation': await kit.get(path(MALFORMED, shared, tail), pro),
        'malformed board': await kit.get(path(conversation, MALFORMED, tail), pro),
        'unknown board': await kit.get(path(conversation, unknown, tail), pro),
        'board not shared here': await kit.get(path(conversation, notShared, tail), pro),
        'share revoked': await kit.get(path(conversation, revoked, tail), pro),
        'not a participant': await kit.get(path(conversation, shared, tail), other.token),
      })) {
        expect({ tail, state, ...shape(res) }).toEqual({ tail, state, ...baseline });
      }
    }
  });

  it('public images: private, hidden and removed files answer as unknown, every variant name', async () => {
    const [message] = await h.db.sql<{ id: string }[]>`
      INSERT INTO files (owner_user_id, purpose, storage_key, mime, size_bytes, scan_status,
                         moderation_status, exif_stripped, upload_completed_at)
      VALUES (${viewer.userId}, 'message', ${`incoming/${randomUUID()}`}, 'image/jpeg', 10, 'clean',
              'not_applicable', true, now())
      RETURNING id`;
    const fileOf = async (photo: string) => {
      const [r] = await h.db.sql<{ file_id: string }[]>`
        SELECT file_id FROM portfolio_images WHERE id = ${photo}`;
      return r!.file_id;
    };
    const image = (id: string) => kit.get(`${API}/public/images/${id}/display`);
    expect((await image(await fileOf(control.photo))).status).toBe(302);
    expect((await image(lib.control.file)).status).toBe(302);
    const cases: Record<string, string> = {
      malformed: MALFORMED,
      'a message file': message!.id,
      'library asset removed': lib.removed.file,
      'library licence expired': lib.licenceExpired.file,
      'external library file while off': lib.external.file,
    };
    for (const state of [
      'hidden project',
      'suspended professional',
      'unverified professional',
      'unpublished project',
    ]) {
      cases[state] = await fileOf(hidden[state]!.photo);
    }
    await sweep(
      [
        ['GET /public/images/:id/display', image],
        ['GET /public/images/:id/w400', (id) => kit.get(`${API}/public/images/${id}/w400`)],
        [
          'GET /public/images/:id/w400/:v',
          (id) => kit.get(`${API}/public/images/${id}/w400/0123abcd`),
        ],
      ],
      cases,
    );
    // A variant that is not public answers the same 404 on an eligible file.
    const eligible = lib.control.file;
    const baseline = shape(await image(unknown));
    for (const variant of [
      'original',
      'crop_display',
      'crop_thumb',
      'w1600',
      'DISPLAY',
      'display.jpg',
    ]) {
      expect({
        variant,
        ...shape(await kit.get(`${API}/public/images/${eligible}/${variant}`)),
      }).toEqual({
        variant,
        ...baseline,
      });
    }
  });
});

describe('a board item whose photo left (D-TC-110, Canvas rule 3)', () => {
  it('keeps only its saved snapshot: no file, project, professional or photo id', async () => {
    const w = await work('Leaving Pro', 'Leaving room');
    const created = BoardDetail.parse(
      (
        await request(kit.server())
          .post(`${API}/boards`)
          .set(bearer(other.token))
          .set('Idempotency-Key', randomUUID())
          .send({ name: 'Saved ideas' })
          .expect(201)
      ).body,
    );
    await request(kit.server())
      .post(`${API}/boards/${created.id}/items`)
      .set(bearer(other.token))
      .set('Idempotency-Key', randomUUID())
      .send({ kind: 'idea', portfolio_image_id: w.photo })
      .expect(201);
    const before = BoardDetail.parse(
      (await kit.get(`${API}/boards/${created.id}`, other.token).expect(200)).body,
    );
    expect(before.items[0]!.state).toBe('ok');
    const snapshot = before.items[0]!.snapshot;
    const [file] = await h.db.sql<{ file_id: string }[]>`
      SELECT file_id FROM portfolio_images WHERE id = ${w.photo}`;

    await h.db.sql`UPDATE portfolio_projects SET status = 'hidden', moderation_hidden_at = now()
                    WHERE id = ${w.project}`;
    const res = await kit.get(`${API}/boards/${created.id}`, other.token).expect(200);
    const item = BoardDetail.parse(res.body).items[0]!;
    expect(item.state).toBe('unavailable');
    expect(item.idea).toBeNull();
    // What the member saw when saving, unchanged; nothing that points back at the photo.
    expect(item.snapshot).toEqual(snapshot);
    const text = JSON.stringify(item);
    for (const id of [w.photo, w.project, w.pro.proId, w.pro.userId, file!.file_id]) {
      expect(text).not.toContain(id);
    }
    expect(text).not.toContain('/public/images/');
  });
});
