import { randomUUID } from 'node:crypto';
import {
  AdaptResult,
  AdaptResultV2,
  BenchProposal,
  DesignProject,
  DesignProjectV2,
  HEADER,
  type DesignScene,
  type DesignSceneV2,
  type RuleOverride,
  SharedDesign,
  SharedDesignV2,
  ShareDesignResult,
} from '@tatva/contracts';
import { createBlankScene, measurement, objectFromLibrary, upgradeScene } from '@tatva/design';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { conversationKit, errorOf } from './conversations';
import { createHarness, type Harness } from './harness';
import { bearer } from './member';

/**
 * TB-8 scene versions on the wire (TB8.2; D-TB-56, D-TB-57, D-TB-61) against the real database:
 * an app that does not send `x-tatva-scene-versions: 2` reads v1 scenes only (null for an L-shaped
 * room), a v1 save over a v2-only scene is 409, overrides of non-assumption rules are 422 and the
 * server stamps the rest, and stored v1 rows read as v2 for a new app.
 */

let h: Harness;
let k: ReturnType<typeof conversationKit>;
let ho: { token: string; userId: string };
let other: { token: string; userId: string };

const BASE = '/api/v1/design';
const V2 = { [HEADER.sceneVersions]: '1,2' };
const server = () => k.server();
const setFlag = (key: string, enabled: boolean) =>
  h.db.sql`UPDATE settings SET value = ${JSON.stringify({ enabled })}::jsonb WHERE key = ${key}`;
const tape = (mm: number) => measurement(mm, 'tape', { onSite: true });
const read = (id: string, v2 = false) =>
  request(server())
    .get(`${BASE}/projects/${id}`)
    .set(bearer(ho.token))
    .set(v2 ? V2 : {});
const save = (id: string, base: number, scene: object, v2 = false) =>
  request(server())
    .put(`${BASE}/projects/${id}/scene`)
    .set(bearer(ho.token))
    .set(v2 ? V2 : {})
    .send({ base_version: base, scene });

function living(): DesignScene {
  const scene = createBlankScene({
    name: 'Our living room',
    roomType: 'living',
    width: tape(4_200),
    depth: tape(5_500),
    ceilingHeight: tape(2_900),
  });
  scene.room.openings.push({
    id: 'door-1',
    kind: 'door',
    wall: 'south',
    offset_mm: 300,
    width: tape(900),
    height_mm: 2_100,
    sill_mm: 0,
    swing: 'in_right',
  });
  return scene;
}

/** 4.2 x 5.5 m with a 1.5 x 1.5 m notch at the north-east corner and a column on the west wall. */
function lShaped(): DesignSceneV2 {
  const v2 = upgradeScene(living());
  return {
    ...v2,
    room: {
      ...v2.room,
      shape: 'l_shape',
      notches: [{ corner: 'ne', width: tape(1_500), depth: tape(1_500) }],
    },
    structure: [
      { id: 'col-1', kind: 'column', x_mm: 150, y_mm: 3_000, width: tape(300), depth: tape(300) },
    ],
  };
}

/** A queen bed 400 mm from the west wall of a 3.6 x 4.2 m bedroom: BED-01 fires at 600. */
function bedroomAt400(): DesignSceneV2 {
  const scene = createBlankScene({
    name: 'Master bedroom',
    roomType: 'master_bedroom',
    width: tape(3_600),
    depth: tape(4_200),
    ceilingHeight: tape(2_900),
  });
  return {
    ...upgradeScene(scene),
    objects: [objectFromLibrary('bed-queen-panel', 'bed-1', 1_210, 1_050)],
  };
}

const bedOverride = (over: Partial<RuleOverride> = {}): RuleOverride => ({
  rule_id: 'BED-01',
  values: { value_mm: 400 },
  reason: 'The wall side is only for making the bed',
  by_user_id: null,
  at: null,
  ...over,
});

async function project(roomType = 'living'): Promise<string> {
  const res = await request(server())
    .post(`${BASE}/projects`)
    .set(bearer(ho.token))
    .set('Idempotency-Key', randomUUID())
    .send({ title: 'Room', room_type: roomType })
    .expect(201);
  return res.body.id as string;
}

beforeAll(async () => {
  h = await createHarness({ valkeyDb: 12 });
  k = conversationKit(h, '9889');
  await setFlag('features.design_studio', true);
  ho = await k.homeowner('Nisha Kapoor', 'homeowner');
  other = await k.homeowner('Dev Arora', 'homeowner');
});

afterAll(async () => {
  await h?.close();
});

describe('scene versions on reads and saves (D-TB-56)', () => {
  it('a v1 save reads as v1 for an old app and as v2 for a new one, and is stored as v2', async () => {
    const id = await project();
    const saved = DesignProject.parse((await save(id, 0, living()).expect(200)).body);
    expect(saved.scene!.schema_version).toBe(1);
    const old = DesignProject.parse((await read(id).expect(200)).body);
    expect(old.scene!.schema_version).toBe(1);
    expect(old.scene).toEqual(saved.scene);
    const fresh = DesignProjectV2.parse((await read(id, true).expect(200)).body);
    expect(fresh.scene!.schema_version).toBe(2);
    expect(fresh.scene!.room.shape).toBe('rectangle');
    expect(fresh.validation).toEqual(old.validation);
    const [row] = await h.db.sql<{ scene: { schema_version: number } }[]>`
      SELECT scene FROM design_versions WHERE project_id = ${id} AND version = 1`;
    expect(row!.scene.schema_version).toBe(2);
    // A header without 2 is an old app.
    const only1 = await request(server())
      .get(`${BASE}/projects/${id}`)
      .set(bearer(ho.token))
      .set(HEADER.sceneVersions, '1')
      .expect(200);
    expect(DesignProject.parse(only1.body).scene!.schema_version).toBe(1);
  });

  it('an L-shaped room with a column reads as null for an old app, and a v1 save over it is 409', async () => {
    const id = await project();
    const saved = DesignProjectV2.parse((await save(id, 0, lShaped(), true).expect(200)).body);
    expect(saved.scene!.room.notches).toHaveLength(1);
    expect(saved.scene!.structure).toHaveLength(1);
    const old = DesignProject.parse((await read(id).expect(200)).body);
    expect(old.scene).toBeNull();
    expect(old.version).toBe(1);
    expect(old.validation).not.toBeNull();
    const fresh = DesignProjectV2.parse((await read(id, true).expect(200)).body);
    expect(fresh.scene).toEqual(saved.scene);
    const newer = await save(id, 1, living()).expect(409);
    expect(errorOf(newer.body).code).toBe('DESIGN_SCENE_NEWER');
    // A stale old app gets the newer error, not the version conflict.
    const stale = await save(id, 0, living()).expect(409);
    expect(errorOf(stale.body).code).toBe('DESIGN_SCENE_NEWER');
    // A new app saving v1 over it is refused the same way; v2 still saves.
    expect(errorOf((await save(id, 1, living(), true).expect(409)).body).code).toBe(
      'DESIGN_SCENE_NEWER',
    );
    await save(id, 1, lShaped(), true).expect(200);
    expect(errorOf((await save(id, 1, lShaped(), true).expect(409)).body).code).toBe(
      'DESIGN_VERSION_CONFLICT',
    );
  });

  it('a plain v2 save reads as v1 for an old app, and a v1 save over it is accepted', async () => {
    const id = await project();
    const plain = upgradeScene(living());
    const saved = DesignProject.parse((await save(id, 0, plain).expect(200)).body);
    expect(saved.scene!.schema_version).toBe(1);
    await save(id, 1, living()).expect(200);
  });

  it('a stored raw v1 row reads as v2 for a new app', async () => {
    const id = await project();
    const v1 = living();
    await save(id, 0, v1).expect(200);
    // Rows saved before TB-8 hold the v1 scene as sent: put one back as it was.
    await h.db.sql`
      UPDATE design_versions SET scene = ${JSON.stringify(v1)}::jsonb
       WHERE project_id = ${id} AND version = 1`;
    const [row] = await h.db.sql<{ scene: { schema_version: number } }[]>`
      SELECT scene FROM design_versions WHERE project_id = ${id} AND version = 1`;
    expect(row!.scene.schema_version).toBe(1);
    const fresh = DesignProjectV2.parse((await read(id, true).expect(200)).body);
    expect(fresh.scene!.schema_version).toBe(2);
    expect(fresh.scene!.room.notches).toEqual([]);
    expect(fresh.scene!.objects).toEqual(v1.objects);
    const old = DesignProject.parse((await read(id).expect(200)).body);
    expect(old.scene).toEqual(v1);
  });
});

describe('overrides (D-TB-61)', () => {
  it('refuses an override of a regulation rule with 422', async () => {
    const id = await project('master_bedroom');
    const scene = {
      ...bedroomAt400(),
      rule_overrides: [bedOverride({ rule_id: 'RM-01', values: { value_mm: 2_000 } })],
    };
    const res = await save(id, 0, scene, true).expect(422);
    const err = errorOf(res.body);
    expect(err.code).toBe('DESIGN_OVERRIDE_NOT_ALLOWED');
    expect(JSON.stringify(res.body)).toContain('RM-01');
    expect(DesignProject.parse((await read(id).expect(200)).body).version).toBe(0);
  });

  it('saves a BED-01 override with a reason, stamped by the server, and the finding quotes it', async () => {
    const id = await project('master_bedroom');
    const plain = DesignProjectV2.parse((await save(id, 0, bedroomAt400(), true).expect(200)).body);
    expect(plain.validation!.findings.filter((f) => f.rule_id === 'BED-01')).toHaveLength(1);

    const scene = {
      ...bedroomAt400(),
      rule_overrides: [bedOverride({ values: { value_mm: 500 } })],
    };
    const first = DesignProjectV2.parse((await save(id, 1, scene, true).expect(200)).body);
    const stamp = first.scene!.rule_overrides[0]!;
    expect(stamp.by_user_id).toBe(ho.userId);
    expect(stamp.at).not.toBeNull();
    const bed = first.validation!.findings.filter((f) => f.rule_id === 'BED-01');
    expect(bed).toHaveLength(1);
    expect(bed[0]!.source).toContain('Reason: "The wall side is only for making the bed"');
    // An old app cannot hold the override: scene null.
    expect(DesignProject.parse((await read(id).expect(200)).body).scene).toBeNull();

    // Unchanged, the stored stamp stays whatever the client claims.
    const forged = {
      ...scene,
      rule_overrides: [
        bedOverride({
          values: { value_mm: 500 },
          by_user_id: other.userId,
          at: '2020-01-01T00:00:00.000Z',
        }),
      ],
    };
    const kept = DesignProjectV2.parse((await save(id, 2, forged, true).expect(200)).body);
    expect(kept.scene!.rule_overrides[0]).toMatchObject({ by_user_id: ho.userId, at: stamp.at });

    // A changed reason is a new override: stamped again, now.
    const changed = {
      ...scene,
      rule_overrides: [
        bedOverride({
          values: { value_mm: 500 },
          reason: 'Only the left side is used to get in',
          by_user_id: other.userId,
        }),
      ],
    };
    const again = DesignProjectV2.parse((await save(id, 3, changed, true).expect(200)).body);
    const restamp = again.scene!.rule_overrides[0]!;
    expect(restamp.by_user_id).toBe(ho.userId);
    expect(Date.parse(restamp.at!)).toBeGreaterThanOrEqual(Date.parse(stamp.at!));
  });
});

describe('adapt, bench and the shared link on v2 (D-TB-65, D-TB-56)', () => {
  it('adapt on an L-shaped room gives v2 candidates with no GEO-03 to a new app, none to an old one', async () => {
    const id = await project();
    await save(id, 0, lShaped(), true).expect(200);
    const adapt = (v2: boolean) =>
      request(server())
        .post(`${BASE}/projects/${id}/adapt`)
        .set(bearer(ho.token))
        .set(v2 ? V2 : {})
        .send({});
    const fresh = AdaptResultV2.parse((await adapt(true).expect(200)).body);
    expect(fresh.candidates.length).toBeGreaterThanOrEqual(1);
    for (const c of fresh.candidates) {
      expect(c.scene.room.shape).toBe('l_shape');
      expect(c.validation.findings.map((f) => f.rule_id)).not.toContain('GEO-03');
    }
    const old = AdaptResult.parse((await adapt(false).expect(200)).body);
    expect(old.candidates).toEqual([]);
  });

  it('adapt on a plain room still gives v1 candidates to an old app', async () => {
    const id = await project();
    await save(id, 0, living()).expect(200);
    const old = AdaptResult.parse(
      (
        await request(server())
          .post(`${BASE}/projects/${id}/adapt`)
          .set(bearer(ho.token))
          .send({})
          .expect(200)
      ).body,
    );
    expect(old.candidates.length).toBeGreaterThanOrEqual(1);
    for (const c of old.candidates) expect(c.scene.schema_version).toBe(1);
  });

  it('bench options work on an L-shaped room', async () => {
    const id = await project();
    await save(id, 0, lShaped(), true).expect(200);
    const p = BenchProposal.parse(
      (
        await request(server())
          .post(`${BASE}/projects/${id}/bench-options`)
          .set(bearer(ho.token))
          .send({ wall: 'south', users: 2 })
          .expect(200)
      ).body,
    );
    expect(p.options.map((o) => o.key)).toEqual(['A', 'B', 'C']);
  });

  it('a shared link reads v1 or v2 by the header, and 409 for an old app on an L-shaped room', async () => {
    const id = await project();
    await save(id, 0, living()).expect(200);
    const share = ShareDesignResult.parse(
      (
        await request(server())
          .put(`${BASE}/projects/${id}/share`)
          .set(bearer(ho.token))
          .send({ visibility: 'link' })
          .expect(200)
      ).body,
    );
    const view = (v2: boolean) =>
      request(server())
        .get(`${BASE}/shared/${share.token}`)
        .set(v2 ? V2 : {});
    expect(SharedDesign.parse((await view(false).expect(200)).body).scene.schema_version).toBe(1);
    expect(SharedDesignV2.parse((await view(true).expect(200)).body).scene.schema_version).toBe(2);
    await save(id, 1, lShaped(), true).expect(200);
    expect(errorOf((await view(false).expect(409)).body).code).toBe('DESIGN_SCENE_NEWER');
    const fresh = SharedDesignV2.parse((await view(true).expect(200)).body);
    expect(fresh.scene.room.shape).toBe('l_shape');
    expect(JSON.stringify(fresh)).not.toContain(ho.userId);
  });
});
