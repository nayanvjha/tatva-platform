import { randomUUID } from 'node:crypto';
import { PortfolioImage, UpdatePortfolioImageResult } from '@tatva/contracts';
import { CROP_RENDER_JOB, cropVersion, MEDIA_QUEUE, type CropRenderData } from '@tatva/storage';
import { Queue } from 'bullmq';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from './harness';
import { bearer } from './member';
import { BASE, errorOf, portfolioKit } from './portfolio';

/**
 * Photos of a project (08 §2.8 endpoints 6 to 9; P6-PLAN T12 to T14; SRS PORTFOLIO-005), with
 * real presigned uploads to the SeaweedFS stand-in.
 */
let h: Harness;
let kit: ReturnType<typeof portfolioKit>;
const server = () => h.app.getHttpServer();

beforeAll(async () => {
  h = await createHarness({ valkeyDb: 0 });
  kit = portfolioKit(h, '98763');
  await h.db.sql`UPDATE settings SET value = jsonb_set(value, '{per_ip_hour}', '1000')
    WHERE key = 'auth.otp'`;
});
afterAll(async () => {
  await h?.close();
});
beforeEach(async () => {
  const keys = await h.valkey.keys('rl:*');
  if (keys.length) await h.valkey.del(...keys);
});

const removeImage = (token: string, projectId: string, imageId: string, query = '') =>
  request(server()).delete(`${BASE}/${projectId}/images/${imageId}${query}`).set(bearer(token));
const patchImage = (token: string, projectId: string, imageId: string, body: object) =>
  request(server()).patch(`${BASE}/${projectId}/images/${imageId}`).set(bearer(token)).send(body);
const order = (token: string, projectId: string, ids: string[]) =>
  request(server())
    .patch(`${BASE}/${projectId}/images/order`)
    .set(bearer(token))
    .send({ image_ids: ids });

describe('POST .../images (T12)', () => {
  it('accepts a photo still being checked, makes the first one the cover and replays by key', async () => {
    const pro = await kit.professional('Asha Rao');
    const p = await kit.project(pro.token);
    const fileId = await kit.files.uploaded(pro.token);
    const key = randomUUID();
    const first = await kit.attachRaw(pro.token, p.id, { file_id: fileId }, key).expect(201);
    const image = PortfolioImage.parse(first.body);
    expect(image).toMatchObject({
      file_id: fileId,
      sort_order: 1,
      caption: null,
      crop: null,
      pair: null,
      hidden: false,
      file_state: { scan_status: 'pending', ready: false, stage: 'checking' },
      thumb_url: null,
      display_url: null,
    });
    const again = await kit.attachRaw(pro.token, p.id, { file_id: fileId }, key).expect(201);
    expect(again.headers['idempotent-replayed']).toBe('true');
    expect(again.body.id).toBe(image.id);
    const [stored] = await h.db
      .sql`SELECT cover_image_id FROM portfolio_projects WHERE id = ${p.id}`;
    expect(stored!.cover_image_id).toBe(image.id);

    // Waiting for staff review: the owner still sees the photo through short signed links.
    await kit.files.processed(fileId, 'pending');
    const waiting = (await kit.detail(pro.token, p.id)).images[0]!;
    expect(waiting.file_state.stage).toBe('waiting_for_review');
    const thumb = new URL(waiting.thumb_url!);
    expect(Number(thumb.searchParams.get('X-Amz-Expires'))).toBe(300);
    expect((await fetch(thumb)).status).toBe(200);
    expect((await fetch(waiting.display_url!)).status).toBe(200);

    const added = await h.db.sql<{ props: Record<string, unknown> }[]>`
      SELECT props FROM analytics_events WHERE name = 'portfolio_image_added' AND entity_id = ${p.id}`;
    expect(added).toHaveLength(1);
    expect(added[0]!.props).toEqual({
      professional_id: pro.proId,
      project_id: p.id,
      image_count_after: 1,
      is_held_for_review: false,
      is_pair: false,
    });
  });

  it('refuses files that are not the caller own completed portfolio upload', async () => {
    const pro = await kit.professional('Ravi Das');
    const other = await kit.professional('Other Pro');
    const p = await kit.project(pro.token);
    const theirs = await kit.files.portfolioFile(other.token);
    const notYours = await kit.attachRaw(pro.token, p.id, { file_id: theirs }).expect(422);
    expect(errorOf(notYours.body)).toMatchObject({ code: 'FILE_NOT_READY', details: {} });
    await kit.attachRaw(pro.token, p.id, { file_id: randomUUID() }).expect(422);

    const cover = await kit.files.uploaded(pro.token, 'cover');
    const notUploaded = (await kit.files.presign(pro.token, undefined, 'portfolio')).file_id;
    const blocked = await kit.files.uploaded(pro.token);
    await h.db.sql`UPDATE files SET scan_status = 'blocked' WHERE id = ${blocked}`;
    const removed = await kit.files.portfolioFile(pro.token, 'removed');
    const deleted = await kit.files.portfolioFile(pro.token);
    await h.db.sql`UPDATE files SET deleted_at = now() WHERE id = ${deleted}`;
    for (const [fileId, rule] of [
      [cover, 'wrong_purpose'],
      [notUploaded, 'not_uploaded'],
      [blocked, 'blocked'],
      [removed, 'removed'],
      [deleted, 'deleted'],
    ] as const) {
      const res = await kit.attachRaw(pro.token, p.id, { file_id: fileId }).expect(422);
      expect(errorOf(res.body)).toMatchObject({ code: 'FILE_NOT_READY', details: { rule } });
    }
    const [counted] = await h.db.sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM portfolio_images WHERE project_id = ${p.id}`;
    expect(counted!.n).toBe(0);
  });

  it('attaches a file once, caps a project at 20 and refuses pairing while it is off', async () => {
    const pro = await kit.professional('Kiran Shah');
    const p = await kit.project(pro.token);
    const q = await kit.project(pro.token, { title: 'Second project' });
    const fileId = await kit.files.portfolioFile(pro.token);
    await kit.attach(pro.token, p.id, fileId);
    expect(
      errorOf((await kit.attachRaw(pro.token, p.id, { file_id: fileId }).expect(409)).body),
    ).toMatchObject({ code: 'INVALID_STATE', details: { rule: 'already_attached' } });
    expect(
      errorOf((await kit.attachRaw(pro.token, q.id, { file_id: fileId }).expect(409)).body),
    ).toMatchObject({ code: 'INVALID_STATE', details: { rule: 'attached_elsewhere' } });

    const pair = await kit
      .attachRaw(pro.token, q.id, {
        file_id: await kit.files.portfolioFile(pro.token),
        pair: { role: 'before', with_image_id: randomUUID() },
      })
      .expect(422);
    expect(errorOf(pair.body)).toMatchObject({
      code: 'PAIR_INVALID',
      details: { rule: 'pairing_not_available' },
    });

    // Fill to 20 with rows as the API writes them, then the 21st real upload is refused.
    await h.db.sql`
      WITH f AS (
        INSERT INTO files (owner_user_id, purpose, storage_key, mime, size_bytes, upload_completed_at)
        SELECT ${pro.userId}, 'portfolio', 'incoming/fill-' || g, 'image/jpeg', 10, now()
        FROM generate_series(2, 20) g RETURNING id
      )
      INSERT INTO portfolio_images (project_id, file_id, sort_order)
      SELECT ${p.id}, id, row_number() OVER () + 1 FROM f`;
    const full = await kit
      .attachRaw(pro.token, p.id, { file_id: await kit.files.portfolioFile(pro.token) })
      .expect(409);
    expect(errorOf(full.body)).toMatchObject({ code: 'LIMIT_REACHED', details: { limit: 20 } });
  });

  it('sends one NTF-14 for an already flagged file and refuses when publishing is suspended', async () => {
    const pro = await kit.professional('Mira Kapoor');
    const p = await kit.project(pro.token, { title: 'Pooja room' });
    const flagged = await kit.files.portfolioFile(pro.token, 'flagged');
    const key = randomUUID();
    const image = PortfolioImage.parse(
      (await kit.attachRaw(pro.token, p.id, { file_id: flagged }, key).expect(201)).body,
    );
    expect(image.file_state.stage).toBe('held');
    expect(image.thumb_url).not.toBeNull();
    await kit.attachRaw(pro.token, p.id, { file_id: flagged }, key).expect(201);
    const rows = await h.db.sql`
      SELECT event_code, title, body, deep_link, dedupe_key, priority FROM notifications
      WHERE user_id = ${pro.userId}`;
    expect(rows).toEqual([
      {
        event_code: 'NTF-14',
        title: 'We are checking an image in "Pooja room" before it can be public.',
        body: 'You do not need to do anything.',
        deep_link: `/pro/portfolio/${p.id}`,
        dedupe_key: `ntf14:${image.id}`,
        priority: 'low',
      },
    ]);
    const [event] = await h.db.sql<{ props: Record<string, unknown> }[]>`
      SELECT props FROM analytics_events WHERE name = 'portfolio_image_added' AND entity_id = ${p.id}`;
    expect(event!.props.is_held_for_review).toBe(true);

    await h.db
      .sql`UPDATE professionals SET publishing_suspended_at = now() WHERE id = ${pro.proId}`;
    const suspended = await kit
      .attachRaw(pro.token, p.id, { file_id: await kit.files.portfolioFile(pro.token) })
      .expect(403);
    expect(errorOf(suspended.body).code).toBe('PUBLISHING_SUSPENDED');
  });

  it('DELETE /files/{id} answers 409 FILE_IN_USE for an attached photo', async () => {
    const pro = await kit.professional('Tara Sen');
    const p = await kit.project(pro.token);
    const image = await kit.photo(pro.token, p.id);
    const res = await request(server())
      .delete(`/api/v1/files/${image.file_id}`)
      .set(bearer(pro.token))
      .expect(409);
    expect(errorOf(res.body)).toMatchObject({
      code: 'FILE_IN_USE',
      details: { used_as: 'portfolio' },
    });
  });
});

describe('DELETE .../images/{imageId} (T13, PORTFOLIO-005 acceptance 2 to 4)', () => {
  it('keeps the last ready photo of a published project unless the project moves too', async () => {
    const pro = await kit.professional('Ira Bose');
    const p = await kit.published(pro.token, 1);
    const pending = await kit.photo(pro.token, p.id, 'pending');
    const last = p.images[0]!;
    const refused = await removeImage(pro.token, p.id, last.id).expect(422);
    expect(errorOf(refused.body)).toMatchObject({
      code: 'CANNOT_PUBLISH',
      details: { reasons: ['IMAGES_NOT_READY'] },
    });
    expect((await kit.detail(pro.token, p.id)).images).toHaveLength(2);
    // A photo that is not ready can always go.
    await removeImage(pro.token, p.id, pending.id).expect(204);

    await removeImage(pro.token, p.id, last.id, '?then_status=hidden').expect(204);
    const after = await kit.detail(pro.token, p.id);
    expect(after).toMatchObject({ status: 'hidden', images: [], cover_image_id: null });
    const [file] = await h.db.sql`SELECT deleted_at FROM files WHERE id = ${last.file_id}`;
    expect(file!.deleted_at).not.toBeNull();
    await removeImage(pro.token, p.id, last.id).expect(404);
    const hidden = await h.db.sql`
      SELECT props FROM analytics_events WHERE name = 'portfolio_hidden' AND entity_id = ${p.id}`;
    expect(hidden).toHaveLength(1);
    const trail = await h.db.sql<{ action: string }[]>`
      SELECT action FROM audit_log
      WHERE action IN ('portfolio.image_delete', 'portfolio.project_hide')
        AND (entity_id = ${p.id} OR after->>'project_id' = ${p.id})
      ORDER BY id`;
    expect(trail.map((t) => t.action)).toEqual([
      'portfolio.image_delete',
      'portfolio.image_delete',
      'portfolio.project_hide',
    ]);
    await removeImage(pro.token, p.id, last.id, '?then_status=published').expect(400);
  });

  it('moves the cover to the next ready photo and refuses then_status on a held project', async () => {
    const pro = await kit.professional('Neel Arora');
    const p = await kit.published(pro.token, 3);
    const [a, b, c] = p.images;
    await kit.patch(pro.token, p.id, { cover_image_id: b!.id }).expect(200);
    await removeImage(pro.token, p.id, b!.id).expect(204);
    const after = await kit.detail(pro.token, p.id);
    expect(after.status).toBe('published');
    expect(after.cover_image_id).toBe(a!.id);
    const [stored] = await h.db
      .sql`SELECT cover_image_id FROM portfolio_projects WHERE id = ${p.id}`;
    expect(stored!.cover_image_id).toBe(a!.id);

    await h.db.sql`UPDATE portfolio_projects SET status = 'held_for_review' WHERE id = ${p.id}`;
    expect(
      errorOf((await removeImage(pro.token, p.id, c!.id, '?then_status=draft').expect(409)).body)
        .code,
    ).toBe('PROJECT_HELD');
    // Editing a held project is allowed (SRS §13.3 rule 9).
    await removeImage(pro.token, p.id, c!.id).expect(204);
    // An image id under another of the owner's projects is not found.
    const q = await kit.project(pro.token, { title: 'Other project' });
    await removeImage(pro.token, q.id, a!.id).expect(404);
  });
});

describe('PATCH order, caption and crop (T14)', () => {
  it('saves a full order and refuses a partial one without changing anything', async () => {
    const pro = await kit.professional('Rhea Gill');
    const p = await kit.project(pro.token);
    const a = await kit.photo(pro.token, p.id);
    const b = await kit.photo(pro.token, p.id);
    const c = await kit.photo(pro.token, p.id);
    await order(pro.token, p.id, [c.id, a.id, b.id]).expect(204);
    expect((await kit.detail(pro.token, p.id)).images.map((i) => [i.id, i.sort_order])).toEqual([
      [c.id, 1],
      [a.id, 2],
      [b.id, 3],
    ]);
    expect(errorOf((await order(pro.token, p.id, [a.id, b.id]).expect(409)).body).code).toBe(
      'ORDER_MISMATCH',
    );
    await order(pro.token, p.id, [a.id, b.id, randomUUID()]).expect(409);
    await order(pro.token, p.id, [a.id, a.id, b.id]).expect(400);
    expect((await kit.detail(pro.token, p.id)).images.map((i) => i.id)).toEqual([c.id, a.id, b.id]);
  });

  it('changes caption and crop, checks bounds, refuses pairing and queues the crop render', async () => {
    const pro = await kit.professional('Dev Malhotra');
    const p = await kit.project(pro.token);
    const image = await kit.photo(pro.token, p.id);
    const captioned = UpdatePortfolioImageResult.parse(
      (await patchImage(pro.token, p.id, image.id, { caption: 'Island counter' }).expect(200)).body,
    );
    expect(captioned.images[0]).toMatchObject({ id: image.id, caption: 'Island counter' });
    await patchImage(pro.token, p.id, image.id, { caption: 'x'.repeat(301) }).expect(400);
    await patchImage(pro.token, p.id, image.id, {
      crop: { x: 0.6, y: 0, w: 0.5, h: 0.5, aspect: '1:1' },
    }).expect(400);
    await patchImage(pro.token, p.id, image.id, {
      crop: { x: -0.1, y: 0, w: 0.5, h: 0.5, aspect: '1:1' },
    }).expect(400);
    const pair = await patchImage(pro.token, p.id, image.id, {
      pair: { role: 'after', with_image_id: randomUUID() },
    }).expect(422);
    expect(errorOf(pair.body).details).toEqual({ rule: 'pairing_not_available' });

    const crop = { x: 0.1, y: 0.1, w: 0.5, h: 0.5, aspect: '1:1' as const };
    const cropped = await patchImage(pro.token, p.id, image.id, { crop }).expect(200);
    expect(cropped.body.images[0].crop).toEqual(crop);
    await patchImage(pro.token, p.id, image.id, { crop }).expect(200); // same crop: no new job
    const restored = await patchImage(pro.token, p.id, image.id, { crop: null }).expect(200);
    expect(restored.body.images[0].crop).toBeNull();

    const queue = new Queue<CropRenderData>(MEDIA_QUEUE, {
      connection: { url: process.env.VALKEY_URL! },
    });
    const jobs = (await queue.getJobs(['waiting', 'delayed', 'active'])).filter(
      (j) => j.name === CROP_RENDER_JOB && j.data.imageId === image.id,
    );
    await queue.close();
    expect(jobs.map((j) => [j.id, j.data.version]).sort()).toEqual(
      [
        [`crop-${image.id}-${cropVersion(crop)}`, cropVersion(crop)],
        [`crop-${image.id}-none`, null],
      ].sort(),
    );
  });

  it('queues a crop render for a photo attached with a crop', async () => {
    const pro = await kit.professional('Zoya Khan');
    const p = await kit.project(pro.token);
    const crop = { x: 0, y: 0, w: 1, h: 0.75, aspect: '4:3' as const };
    const image = PortfolioImage.parse(
      (
        await kit
          .attachRaw(pro.token, p.id, { file_id: await kit.files.portfolioFile(pro.token), crop })
          .expect(201)
      ).body,
    );
    const queue = new Queue<CropRenderData>(MEDIA_QUEUE, {
      connection: { url: process.env.VALKEY_URL! },
    });
    const job = await queue.getJob(`crop-${image.id}-${cropVersion(crop)}`);
    await queue.close();
    expect(job?.data).toEqual({ imageId: image.id, version: cropVersion(crop) });
  });
});
