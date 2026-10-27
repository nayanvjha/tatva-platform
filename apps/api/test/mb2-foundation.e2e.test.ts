import { AppFlags, ErrorEnvelope, TagList } from '@tatva/contracts';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from './harness';
import { bearer, memberFactory } from './member';

/**
 * MB-2 visual foundation, API side (TATVA-DOCS/22-MOODBOARD-ROADMAP-PROMPTS/03): the Amendment A
 * switches on GET /app/flags (D-MB2-03), the vocabulary on GET /taxonomy/tags, and the new file
 * purposes that a client may not create yet (D-MB2-04).
 */
let h: Harness;
let member: ReturnType<typeof memberFactory>;
const server = () => h.app.getHttpServer();

beforeAll(async () => {
  h = await createHarness({ valkeyDb: 8 });
  member = memberFactory(h, '98127');
});
afterAll(async () => {
  await h?.close();
});

describe('GET /app/flags (MB-2)', () => {
  it('answers both switches off from the seed, cacheable for 30 s, and follows the settings', async () => {
    const res = await request(server()).get('/api/v1/app/flags').expect(200);
    expect(AppFlags.parse(res.body)).toEqual({
      canvas: false,
      boards: false,
      canvas_prefs: false,
      ai: false,
    });
    expect(res.headers['cache-control']).toBe('public, max-age=30');
    await h.db.sql`UPDATE settings SET value = '{"enabled":true}' WHERE key = 'features.boards'`;
    try {
      const on = AppFlags.parse(
        (await request(server()).get('/api/v1/app/flags').expect(200)).body,
      );
      expect(on).toEqual({ canvas: false, boards: true, canvas_prefs: false, ai: false });
    } finally {
      await h.db.sql`UPDATE settings SET value = '{"enabled":false}' WHERE key = 'features.boards'`;
    }
  });

  it('leaves GET /app/status unchanged for installed builds', async () => {
    const res = await request(server()).get('/api/v1/app/status').expect(200);
    expect(Object.keys(res.body as object).sort()).toEqual([
      'latest_version',
      'maintenance',
      'min_supported_version',
      'server_time',
    ]);
  });
});

describe('GET /taxonomy/tags (MB-2)', () => {
  it('lists the 67 active v1 tags in six kinds with an ETag and 304', async () => {
    const res = await request(server()).get('/api/v1/taxonomy/tags').expect(200);
    const list = TagList.parse(res.body);
    expect(list.version).toBe(1);
    expect(list.tags).toHaveLength(67);
    expect(new Set(list.tags.map((t) => t.kind)).size).toBe(6);
    expect(res.headers['cache-control']).toBe('public, max-age=60');
    const wardrobe = list.tags.find((t) => t.slug === 'wardrobe');
    expect(wardrobe).toMatchObject({ kind: 'furniture', name: 'Wardrobe' });
    const again = await request(server())
      .get('/api/v1/taxonomy/tags')
      .set('If-None-Match', res.headers.etag as string);
    expect(again.status).toBe(304);
  });

  it('drops an inactive or retired tag', async () => {
    await h.db.sql`UPDATE tags SET status = 'inactive' WHERE kind = 'theme' AND slug = 'premium'`;
    try {
      const list = TagList.parse(
        (await request(server()).get('/api/v1/taxonomy/tags').expect(200)).body,
      );
      expect(list.tags).toHaveLength(66);
      expect(list.tags.some((t) => t.slug === 'premium')).toBe(false);
    } finally {
      await h.db.sql`UPDATE tags SET status = 'active' WHERE kind = 'theme' AND slug = 'premium'`;
    }
  });
});

describe('POST /files with the MB-2 purposes (D-MB2-04)', () => {
  it('refuses ai_input, ai_output and board_photo with 403 FILE_PURPOSE_NOT_ALLOWED', async () => {
    const pro = await member('Asha Kapoor');
    const base = { mime: 'image/jpeg', size_bytes: 10, sha256: 'a'.repeat(64) };
    for (const purpose of ['ai_input', 'ai_output', 'board_photo']) {
      const res = await request(server())
        .post('/api/v1/files')
        .set(bearer(pro.token))
        .send({ ...base, purpose })
        .expect(403);
      expect(ErrorEnvelope.parse(res.body).error.code).toBe('FILE_PURPOSE_NOT_ALLOWED');
    }
    await request(server())
      .post('/api/v1/files')
      .set(bearer(pro.token))
      .send({ ...base, purpose: 'cover' })
      .expect(201);
  });
});
