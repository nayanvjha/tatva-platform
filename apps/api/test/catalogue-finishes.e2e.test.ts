import {
  AdminCatalogueFinish,
  AdminCatalogueFinishList,
  CatalogueFinishList,
} from '@tatva/contracts';
import { LIBRARY_HOLDER_USER_ID } from '@tatva/db';
import { PLAN_MATERIALS, DEMO_MATERIALS } from '@tatva/design';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { errorOf } from './conversations';
import { createHarness, type Harness } from './harness';
import { bearer, memberFactory } from './member';
import { ADMIN_ORIGIN, staffSession } from './staff-session';

/**
 * DS-033 finishes (BF-092): one finish list holding every demo and plan swatch id, the surface
 * filter, staff create and update with reasons, the licence checks on attaching a map (expired,
 * hotlink-only, non-commercial and not started refused; active CC0 accepted), takedown hiding the
 * texture at once, AI output refused, and members never seeing the licence.
 */

let h: Harness;
let ops: string;
let memberToken: string;
const server = () => h.app.getHttpServer();
const REASON = 'BF-092 finishes e2e';
const BASE = '/api/v1/admin/studio/catalogue/finishes';
const write = (method: 'post' | 'patch' | 'delete', path: string, body: object = {}) => {
  const agent = request(server());
  return agent[method](`${BASE}${path}`)
    .set('Cookie', ops)
    .set('Origin', ADMIN_ORIGIN)
    .set('X-Action-Reason', encodeURIComponent(REASON))
    .send(body);
};

let sourceId: string;
async function licence(over: Record<string, unknown> = {}): Promise<string> {
  const row = {
    licence_type: 'cc0',
    allowed_display: true,
    allowed_commercial: true,
    hotlink_only: false,
    starts_at: new Date(Date.now() - 86_400_000),
    expires_at: null as Date | null,
    attribution_required: false,
    attribution_text: null as string | null,
    ...over,
  };
  const [l] = await h.db.sql<{ id: string }[]>`
    INSERT INTO content_licences (source_id, licence_type, rights_holder, allowed_display,
                                  allowed_commercial, allowed_edit, attribution_required,
                                  attribution_text, hotlink_only, starts_at, expires_at, review_due_at)
    VALUES (${sourceId}, ${row.licence_type}, 'Test holder', ${row.allowed_display},
            ${row.allowed_commercial}, true, ${row.attribution_required}, ${row.attribution_text},
            ${row.hotlink_only}, ${row.starts_at.toISOString()}::timestamptz,
            ${row.expires_at ? row.expires_at.toISOString() : null}::timestamptz,
            now() + interval '180 days')
    RETURNING id`;
  return l!.id;
}

async function file(over: Record<string, unknown> = {}): Promise<string> {
  const f = {
    purpose: 'library_asset',
    source_kind: 'tatva_owned',
    sniffed_mime: 'image/png',
    width: 1024,
    height: 1024,
    scan_status: 'clean',
    ...over,
  };
  const [row] = await h.db.sql<{ id: string }[]>`
    INSERT INTO files (owner_user_id, purpose, storage_key, mime, sniffed_mime, size_bytes, width,
                       height, scan_status, source_kind, rights)
    VALUES (${LIBRARY_HOLDER_USER_ID}, ${f.purpose}::file_purpose, ${`test/${randomUUID()}.png`},
            'image/png', ${f.sniffed_mime}, 200000, ${f.width}, ${f.height},
            ${f.scan_status}::scan_status, ${f.source_kind},
            ${f.source_kind === 'ai_output' ? null : JSON.stringify({ licence_id: 'cc0' })}::jsonb)
    RETURNING id`;
  return row!.id;
}

let finishId: string;

beforeAll(async () => {
  h = await createHarness({ valkeyDb: 14 });
  ops = await staffSession(h, 'catf-ops@tatva.test', 'ops');
  memberToken = (await memberFactory(h, '98923')('Finish Reader', 'homeowner')).token;
  const [s] = await h.db.sql<{ id: string }[]>`
    INSERT INTO content_sources (channel, name) VALUES ('tatva_editorial', 'CC0 texture library')
    RETURNING id`;
  sourceId = s!.id;
  await h.db
    .sql`UPDATE settings SET value = '{"enabled":true}'::jsonb WHERE key = 'features.plan_catalogue'`;
});

afterAll(async () => {
  await h?.close();
});

describe('one finish list (DS-033)', () => {
  it('holds every demo material and plan swatch id, filtered by surface', async () => {
    const all = CatalogueFinishList.parse(
      (await request(server()).get('/api/v1/catalogue/finishes').expect(200)).body,
    );
    const slugs = all.data.map((f) => f.slug);
    for (const id of [...DEMO_MATERIALS.map((m) => m.id), ...PLAN_MATERIALS.map((m) => m.id)])
      expect(slugs).toContain(id);
    const floor = CatalogueFinishList.parse(
      (await request(server()).get('/api/v1/catalogue/finishes?surface=floor').expect(200)).body,
    );
    expect(floor.data.every((f) => f.surfaces.includes('floor'))).toBe(true);
    for (const m of PLAN_MATERIALS.filter((p) => p.surface === 'floor'))
      expect(floor.data.map((f) => f.slug)).toContain(m.id);
    expect(all.data.every((f) => !f.textured)).toBe(true);
  });

  it('staff create and update a finish; a taken slug is 409', async () => {
    const created = AdminCatalogueFinish.parse(
      (
        await write('post', '', {
          slug: 'tile-ivory-600',
          label: 'Ivory tile 600',
          family: 'tile',
          tone: 'light',
          swatch_hex: '#EDE6D8',
          surfaces: ['floor'],
          tile_width_mm: 600,
          tile_height_mm: 600,
          roughness: 0.4,
          sheen: 'satin',
        }).expect(201)
      ).body,
    );
    finishId = created.id;
    expect(created.tile_width_mm).toBe(600);
    const taken = await write('post', '', {
      slug: 'tile-ivory-600',
      label: 'Again',
      family: 'tile',
      tone: 'light',
      swatch_hex: '#EDE6D8',
      surfaces: ['floor'],
    }).expect(409);
    expect(errorOf(taken.body).code).toBe('FINISH_SLUG_TAKEN');
    const updated = AdminCatalogueFinish.parse(
      (await write('patch', `/${finishId}`, { finish_note: 'honed' }).expect(200)).body,
    );
    expect(updated.finish_note).toBe('honed');
    await write('patch', `/${finishId}`, { tile_width_mm: null }).expect(400);
  });
});

describe('maps and licences (DS-033 task 4)', () => {
  it('refuses a map under a licence that is ended, not started, hotlink-only or not commercial', async () => {
    const cases: [Record<string, unknown>, string][] = [
      [
        {
          starts_at: new Date(Date.now() - 10 * 86_400_000),
          expires_at: new Date(Date.now() - 86_400_000),
        },
        'expired',
      ],
      [{ starts_at: new Date(Date.now() + 86_400_000) }, 'not_started'],
      [{ hotlink_only: true }, 'hotlink_only'],
      [{ allowed_commercial: false }, 'no_commercial'],
      [{ allowed_display: false }, 'no_display'],
    ];
    const fileId = await file();
    for (const [over, reason] of cases) {
      const res = await write('post', `/${finishId}/maps/base_colour`, {
        file_id: fileId,
        licence_id: await licence(over),
      }).expect(409);
      expect(errorOf(res.body).code).toBe('FINISH_MAP_LICENCE_REFUSED');
      expect(errorOf(res.body).details).toMatchObject({ reason });
    }
    const missing = await write('post', `/${finishId}/maps/base_colour`, {
      file_id: fileId,
      licence_id: randomUUID(),
    }).expect(409);
    expect(errorOf(missing.body).details).toMatchObject({ reason: 'missing' });
  });

  it('refuses AI output, an unscanned file and a bad pixel size', async () => {
    const lic = await licence();
    await write('post', `/${finishId}/maps/normal`, {
      file_id: await file({ source_kind: 'ai_output', purpose: 'ai_output' }),
      licence_id: lic,
    }).expect(400);
    await write('post', `/${finishId}/maps/normal`, {
      file_id: await file({ scan_status: 'pending' }),
      licence_id: lic,
    }).expect(422);
    await write('post', `/${finishId}/maps/normal`, {
      file_id: await file({ width: 1000, height: 700 }),
      licence_id: lic,
    }).expect(400);
    await write('post', `/${finishId}/maps/normal`, {
      file_id: await file({ sniffed_mime: 'image/webp' }),
      licence_id: lic,
    }).expect(400);
  });

  it('accepts an active CC0 map; members see "textured" and no licence; takedown hides it', async () => {
    const lic = await licence({
      attribution_required: true,
      attribution_text: 'Texture: CC0 test',
    });
    const done = AdminCatalogueFinish.parse(
      (
        await write('post', `/${finishId}/maps/base_colour`, {
          file_id: await file(),
          licence_id: lic,
        }).expect(200)
      ).body,
    );
    expect(done.maps).toEqual([
      expect.objectContaining({ map: 'base_colour', colour_space: 'srgb', live: true }),
    ]);
    const member = async () =>
      CatalogueFinishList.parse(
        (
          await request(server())
            .get('/api/v1/catalogue/finishes?surface=floor')
            .set(bearer(memberToken))
            .expect(200)
        ).body,
      ).data.find((f) => f.slug === 'tile-ivory-600')!;
    expect(await member()).toMatchObject({ textured: true, attribution: 'Texture: CC0 test' });
    const raw = await request(server()).get('/api/v1/catalogue/finishes').expect(200);
    expect(raw.text).not.toContain(lic);
    expect(raw.text).not.toContain('licence');
    // Takedown: the licence's end moves to now (the library flow), the map is hidden at once.
    await h.db
      .sql`UPDATE content_licences SET expires_at = now() + interval '1 second' WHERE id = ${lic}`;
    await new Promise((r) => setTimeout(r, 1_200));
    expect(await member()).toMatchObject({ textured: false, attribution: null });
    const staff = AdminCatalogueFinishList.parse(
      (await request(server()).get(BASE).set('Cookie', ops).expect(200)).body,
    );
    expect(staff.data.find((f) => f.id === finishId)!.maps[0]!.live).toBe(false);
    const detached = AdminCatalogueFinish.parse(
      (await write('delete', `/${finishId}/maps/base_colour`).expect(200)).body,
    );
    expect(detached.maps).toEqual([]);
    await write('delete', `/${finishId}/maps/base_colour`).expect(404);
  });

  it('writes one audit row with the staff reason for each finish write', async () => {
    const rows = await h.db.sql<{ action: string; reason: string | null }[]>`
      SELECT action, reason FROM audit_log
       WHERE entity_type = 'catalogue_finish' AND entity_id = ${finishId}`;
    const actions = new Set(rows.map((r) => r.action));
    for (const a of [
      'catalogue.finish_create',
      'catalogue.finish_update',
      'catalogue.finish_map_attach',
      'catalogue.finish_map_detach',
    ]) {
      expect(actions.has(a)).toBe(true);
    }
    expect(rows.every((r) => typeof r.reason === 'string' && r.reason.length > 0)).toBe(true);
  });

  it('members never reach the staff finish routes', async () => {
    const res = await request(server()).get(BASE).set(bearer(memberToken));
    // W0.07 (AC-07): was [401, 403]; a member token is not a staff session, so 401 exactly.
    expect(res.status).toBe(401);
  });
});
