import { randomUUID } from 'node:crypto';
import {
  AdaptResult,
  DesignLibrary,
  DesignProject,
  DesignProjectList,
  DesignStatus,
  DesignVersionList,
  ShareDesignResult,
  SharedDesign,
  type DesignScene,
} from '@tatva/contracts';
import { applyCommand, createBlankScene, measurement, objectFromLibrary } from '@tatva/design';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { conversationKit, errorOf } from './conversations';
import { createHarness, type Harness } from './harness';
import { bearer } from './member';

/**
 * AI design slice (26-AI-DESIGN-PLATFORM doc 03 §5, doc 07 §3) against the real database:
 * inspiration, room project, dimensions with their state, adapt, edit, server-side validation,
 * versions, save and share. Every miss is a 404; the server's validation report is the one kept.
 */

let h: Harness;
let k: ReturnType<typeof conversationKit>;
let ho: { token: string; userId: string };
let other: { token: string; userId: string };
let ideaId: string;

const BASE = '/api/v1/design';
const server = () => k.server();
const setFlag = (key: string, enabled: boolean) =>
  h.db.sql`UPDATE settings SET value = ${JSON.stringify({ enabled })}::jsonb WHERE key = ${key}`;
const get = (token: string, path: string) => request(server()).get(path).set(bearer(token));
const create = (token: string, body: object, key: string = randomUUID()) =>
  request(server())
    .post(`${BASE}/projects`)
    .set(bearer(token))
    .set('Idempotency-Key', key)
    .send(body);
const save = (token: string, id: string, body: object) =>
  request(server()).put(`${BASE}/projects/${id}/scene`).set(bearer(token)).send(body);

function room(source: 'tape' | 'photo_estimate' = 'tape'): DesignScene {
  // A tape room is one the member measured on site (the room form's tape choice, D-TB-03).
  const m = (mm: number) => measurement(mm, source, { onSite: source === 'tape' });
  const scene = createBlankScene({
    name: 'Our bedroom',
    roomType: 'bedroom',
    width: m(3_600),
    depth: m(4_200),
    ceilingHeight: m(2_900),
  });
  return {
    ...scene,
    room: {
      ...scene.room,
      openings: [
        {
          id: 'door-1',
          kind: 'door',
          wall: 'south',
          offset_mm: 2_300,
          width: m(900),
          height_mm: 2_100,
          sill_mm: 0,
          swing: 'in_right',
        },
        {
          id: 'window-1',
          kind: 'window',
          wall: 'north',
          offset_mm: 1_000,
          width: m(1_500),
          height_mm: 1_200,
          sill_mm: 900,
          swing: null,
        },
      ],
    },
  };
}

beforeAll(async () => {
  h = await createHarness({ valkeyDb: 12 });
  k = conversationKit(h, '9855');
  await setFlag('features.canvas', true);
  await setFlag('features.design_studio', true);
  ho = await k.homeowner('Priya Mehta', 'homeowner');
  other = await k.homeowner('Asha Verma', 'homeowner');
  const pro = await k.verifiedPro('Meera Shah');
  const project = await k.kit.published(pro.token, 1, 'Calm bedroom');
  ideaId = project.images[0]!.id;
  await h.db.sql`UPDATE styles SET status = 'active' WHERE slug = 'japandi'`;
  const [style] = await h.db.sql<{ id: string }[]>`SELECT id FROM styles WHERE slug = 'japandi'`;
  await k.kit.patch(pro.token, project.id, { style_ids: [style!.id] }).expect(200);
  const [img] = await h.db.sql<{ file_id: string }[]>`
    SELECT file_id FROM portfolio_images WHERE id = ${ideaId}`;
  // One professional-confirmed material and one model suggestion that must not count.
  await h.db.sql`
    INSERT INTO file_tags (file_id, tag_id, source)
    SELECT ${img!.file_id}, id, 'professional' FROM tags WHERE kind = 'material' AND slug = 'oak'`;
  await h.db.sql`
    INSERT INTO file_tags (file_id, tag_id, source, confidence)
    SELECT ${img!.file_id}, id, 'model_suggested', 0.9 FROM tags WHERE kind = 'material' AND slug = 'marble'`;
});

afterAll(async () => {
  await h?.close();
});

describe('design studio slice', () => {
  it('1. answers 404 everywhere but status while the switch is off', async () => {
    await setFlag('features.design_studio', false);
    try {
      expect(
        DesignStatus.parse((await request(server()).get(`${BASE}/status`).expect(200)).body),
      ).toEqual({
        enabled: false,
      });
      expect((await get(ho.token, `${BASE}/projects`)).status).toBe(404);
      expect((await create(ho.token, { title: 'x', room_type: 'bedroom' })).status).toBe(404);
    } finally {
      await setFlag('features.design_studio', true);
    }
  });

  it('2. needs a session for projects, but not for status', async () => {
    expect((await request(server()).get(`${BASE}/projects`)).status).toBe(401);
    expect((await request(server()).get(`${BASE}/status`)).status).toBe(200);
  });

  it('3. serves the demo library, labelled as templates', async () => {
    const lib = DesignLibrary.parse((await get(ho.token, `${BASE}/library`).expect(200)).body);
    expect(lib.items.length).toBeGreaterThan(5);
    expect(lib.items.every((i) => i.verification === 'demo_template')).toBe(true);
  });

  let projectId: string;

  it('4. creates a project from an idea, saved before any dimension is known', async () => {
    const key = randomUUID();
    const res = await create(
      ho.token,
      { title: 'Our bedroom', room_type: 'bedroom', source_idea_id: ideaId },
      key,
    ).expect(201);
    const p = DesignProject.parse(res.body);
    projectId = p.id;
    expect(p).toMatchObject({ version: 0, scene: null, validation: null, visibility: 'private' });
    expect(p.attribution).toMatchObject({ idea_id: ideaId, professional_name: 'Meera Shah' });
    expect(p.attribution?.line).toContain('did not make it');
    const again = await create(
      ho.token,
      { title: 'Our bedroom', room_type: 'bedroom', source_idea_id: ideaId },
      key,
    ).expect(201);
    expect(again.headers['idempotent-replayed']).toBe('true');
    expect(again.body.id).toBe(p.id);
  });

  it('5. refuses an idea the member cannot see', async () => {
    const res = await create(ho.token, {
      title: 'X',
      room_type: 'bedroom',
      source_idea_id: randomUUID(),
    });
    expect(errorOf(res.body).code).toBe('IDEA_NOT_FOUND');
  });

  it('6. asks for the room before adapting', async () => {
    const res = await request(server())
      .post(`${BASE}/projects/${projectId}/adapt`)
      .set(bearer(ho.token))
      .send({});
    expect(errorOf(res.body).code).toBe('DESIGN_ROOM_REQUIRED');
  });

  it('7. saves estimated dimensions as a concept only', async () => {
    const res = await save(ho.token, projectId, {
      base_version: 0,
      scene: room('photo_estimate'),
    }).expect(200);
    const p = DesignProject.parse(res.body);
    expect(p.version).toBe(1);
    expect(p.validation?.readiness).toBe('concept_only');
    expect(p.validation?.findings.some((f) => f.rule_id === 'MEAS-01')).toBe(true);
    expect(p.scene?.origin).toMatchObject({ kind: 'adapted_from_idea', idea_id: ideaId });
  });

  it('8. replaces them with tape measurements and refuses a stale base version', async () => {
    const ok = await save(ho.token, projectId, { base_version: 1, scene: room('tape') }).expect(
      200,
    );
    expect(DesignProject.parse(ok.body).validation?.readiness).toBe('ready_for_review');
    const stale = await save(ho.token, projectId, { base_version: 1, scene: room('tape') });
    expect(stale.status).toBe(409);
    expect(errorOf(stale.body)).toMatchObject({
      code: 'DESIGN_VERSION_CONFLICT',
      details: { current_version: 2 },
    });
  });

  it('9. adapts the idea to the room with Design DNA and explainable picks', async () => {
    const res = await request(server())
      .post(`${BASE}/projects/${projectId}/adapt`)
      .set(bearer(ho.token))
      .send({})
      .expect(200);
    const out = AdaptResult.parse(res.body);
    expect(out.method).toBe('rule_based_layout_v1');
    expect(out.dna).toMatchObject({
      styles: { values: ['japandi'], basis: 'professional_tagged' },
      materials: { values: ['oak'], basis: 'professional_tagged' },
      dimensions: { basis: 'unknown' },
    });
    expect(out.candidates.length).toBeGreaterThanOrEqual(2);
    for (const c of out.candidates) expect(c.validation.errors).toBe(0);
    // Picking a candidate is a save: the client sends the scene; nothing was stored by adapt.
    const p = DesignProject.parse(
      (await get(ho.token, `${BASE}/projects/${projectId}`).expect(200)).body,
    );
    expect(p.version).toBe(2);
    const picked = await save(ho.token, projectId, {
      base_version: 2,
      scene: out.candidates[0]!.scene,
    }).expect(200);
    expect(DesignProject.parse(picked.body).scene?.objects.length).toBeGreaterThan(2);
  });

  it('10. re-validates every save on the server and catches a collision', async () => {
    const p = DesignProject.parse(
      (await get(ho.token, `${BASE}/projects/${projectId}`).expect(200)).body,
    );
    const bed = p.scene!.objects.find((o) => o.category === 'bed')!;
    const clash = applyCommand(p.scene!, {
      type: 'add_item',
      catalog_id: 'side-table-round',
      id: 'clash-1',
      x_mm: bed.x_mm,
      y_mm: bed.y_mm,
    });
    const res = await save(ho.token, projectId, { base_version: p.version, scene: clash }).expect(
      200,
    );
    const after = DesignProject.parse(res.body);
    expect(after.validation?.errors).toBeGreaterThan(0);
    expect(after.validation?.findings.find((f) => f.rule_id === 'COL-01')?.object_ids).toContain(
      'clash-1',
    );
    expect(after.validation?.readiness).toBe('needs_site_verification');
  });

  it('11. rejects a malformed scene and keeps the server origin', async () => {
    const p = DesignProject.parse(
      (await get(ho.token, `${BASE}/projects/${projectId}`).expect(200)).body,
    );
    const bad = {
      ...p.scene!,
      objects: [objectFromLibrary('bed-queen-panel', 'door-1', 1_000, 1_000)],
    };
    expect((await save(ho.token, projectId, { base_version: p.version, scene: bad })).status).toBe(
      400,
    );
    const spoof = { ...p.scene!, origin: { kind: 'blank', idea_id: null, strategy: null } };
    const res = await save(ho.token, projectId, { base_version: p.version, scene: spoof }).expect(
      200,
    );
    expect(DesignProject.parse(res.body).scene?.origin.idea_id).toBe(ideaId);
  });

  it('12. lists versions newest first and the project in the member list', async () => {
    const versions = DesignVersionList.parse(
      (await get(ho.token, `${BASE}/projects/${projectId}/versions`).expect(200)).body,
    );
    expect(versions.items.map((v) => v.version)).toEqual([5, 4, 3, 2, 1]);
    const list = DesignProjectList.parse(
      (await get(ho.token, `${BASE}/projects`).expect(200)).body,
    );
    expect(list.items[0]).toMatchObject({ id: projectId, version: 5, source_idea_id: ideaId });
  });

  it('13. keeps projects private: another member gets 404 on every route', async () => {
    expect((await get(other.token, `${BASE}/projects/${projectId}`)).status).toBe(404);
    expect((await save(other.token, projectId, { base_version: 5, scene: room() })).status).toBe(
      404,
    );
    expect((await get(other.token, `${BASE}/projects`).expect(200)).body.items).toEqual([]);
    expect((await get(ho.token, `${BASE}/projects/not-a-uuid`)).status).toBe(404);
  });

  it('14. shares a read-only link without the owner, then revokes it', async () => {
    const res = await request(server())
      .put(`${BASE}/projects/${projectId}/share`)
      .set(bearer(ho.token))
      .send({ visibility: 'link' })
      .expect(200);
    const { token } = ShareDesignResult.parse(res.body);
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const [row] = await h.db.sql<{ share_token_hash: string }[]>`
      SELECT share_token_hash FROM design_projects WHERE id = ${projectId}`;
    expect(row!.share_token_hash).not.toContain(token!);
    const shared = await request(server()).get(`${BASE}/shared/${token}`).expect(200);
    const view = SharedDesign.parse(shared.body);
    expect(view.attribution?.professional_name).toBe('Meera Shah');
    expect(JSON.stringify(shared.body)).not.toContain(ho.userId);
    await request(server())
      .put(`${BASE}/projects/${projectId}/share`)
      .set(bearer(ho.token))
      .send({ visibility: 'private' })
      .expect(200);
    const gone = await request(server()).get(`${BASE}/shared/${token}`);
    expect(errorOf(gone.body).code).toBe('DESIGN_SHARE_NOT_FOUND');
  });

  it('15. enforces projects_per_user and deletes softly', async () => {
    await h.db
      .sql`UPDATE settings SET value = value || '{"projects_per_user":2}' WHERE key = 'limits.design'`;
    try {
      const second = await create(ho.token, { title: 'Study', room_type: 'study' }).expect(201);
      const third = await create(ho.token, { title: 'Kids', room_type: 'kids_bedroom' });
      expect(errorOf(third.body)).toMatchObject({
        code: 'DESIGN_LIMIT_REACHED',
        details: { limit: 2 },
      });
      await request(server())
        .delete(`${BASE}/projects/${second.body.id}`)
        .set(bearer(ho.token))
        .expect(204);
      expect((await get(ho.token, `${BASE}/projects/${second.body.id}`)).status).toBe(404);
      await create(ho.token, { title: 'Kids', room_type: 'kids_bedroom' }).expect(201);
    } finally {
      await h.db
        .sql`UPDATE settings SET value = value || '{"projects_per_user":20}' WHERE key = 'limits.design'`;
    }
  });

  it('16. refuses a scene whose room type differs from the project', async () => {
    const res = await save(ho.token, projectId, {
      base_version: 5,
      scene: { ...room(), room: { ...room().room, room_type: 'kitchen' } },
    });
    expect(errorOf(res.body).code).toBe('VALIDATION_FAILED');
  });

  it('17. never stores "site verified" without the on-site confirmation (D-TB-03)', async () => {
    const current = DesignProject.parse(
      (await get(ho.token, `${BASE}/projects/${projectId}`).expect(200)).body,
    );
    const scan = (confirmed: boolean) => {
      const base = room('tape');
      const width = {
        ...base.room.width,
        source: 'lidar_scan' as const,
        state: 'site_verified' as const,
      };
      return {
        ...base,
        room: {
          ...base.room,
          width: confirmed
            ? { ...width, on_site_confirmed: true }
            : { ...width, on_site_confirmed: undefined },
        },
      };
    };
    const claimed = await save(ho.token, projectId, {
      base_version: current.version,
      scene: scan(false),
    }).expect(200);
    const p1 = DesignProject.parse(claimed.body);
    expect(p1.scene?.room.width.state).toBe('estimated');
    expect(p1.validation?.readiness).not.toBe('ready_for_review');
    const confirmed = await save(ho.token, projectId, {
      base_version: p1.version,
      scene: scan(true),
    }).expect(200);
    expect(DesignProject.parse(confirmed.body).scene?.room.width.state).toBe('site_verified');
  });
});
