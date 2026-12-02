import { ErrorEnvelope, PlanDetail, type PlanScene } from '@tatva/contracts';
import { applyPlanCommand, createBlankPlan, elevationWallIds, provenance } from '@tatva/design';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from './harness';
import { bearer, memberFactory } from './member';

/**
 * Scenario 2 W2.05: `GET /plans/:id/versions/:v/views/elevation` serves one wall elevation of a saved
 * version as SVG. AC-06 a saved version keeps its own window position after version 2 moves it,
 * AC-07 a wall that does not bound the room is 404, AC-08 a stranger gets the same answer as the
 * version read.
 */
let h: Harness;
const PREFIX = '97564';
let owner: { token: string; userId: string };
let stranger: { token: string; userId: string };
const server = () => h.app.getHttpServer();
const as = (t: string) => ({
  get: (p: string) => request(server()).get(p).set(bearer(t)),
  post: (p: string, b: object) => request(server()).post(p).set(bearer(t)).send(b),
  put: (p: string, b: object) => request(server()).put(p).set(bearer(t)).send(b),
});
/** The body as text: the SVG route answers bytes, which the test client keeps as a Buffer. */
const textOf = (r: { body: unknown; text?: string }) =>
  Buffer.isBuffer(r.body) ? r.body.toString('utf8') : String(r.text ?? '');
const codeOf = (r: { body: unknown; text?: string }) => {
  const body: unknown = Buffer.isBuffer(r.body) ? JSON.parse(textOf(r)) : r.body;
  return ErrorEnvelope.parse(body).error.code;
};

function scene(): PlanScene {
  const p = createBlankPlan('Elevation home');
  return applyPlanCommand(p, {
    type: 'add_rect_room',
    x_mm: 0,
    y_mm: 0,
    w_mm: 4_000,
    h_mm: 3_000,
    name: 'Living',
    room_type: 'living',
  });
}
const withWindow = (s: PlanScene, wallId: string, offset: number): PlanScene => ({
  ...s,
  openings: [
    {
      id: 'win1',
      wall_id: wallId,
      kind: 'window',
      offset_mm: offset,
      width_mm: 1200,
      height_mm: 1200,
      sill_mm: 1050,
      swing: 'none',
      side: 1,
      provenance: provenance('user', 1200),
    },
  ],
});

let planId: string;
let roomId: string;
let wallId: string;
const LINE = 'sec1';

beforeAll(async () => {
  h = await createHarness({ valkeyDb: 9 });
  const make = memberFactory(h, PREFIX);
  owner = await make('Asha Rao', 'homeowner');
  await h.valkey.flushdb();
  stranger = await make('Ravi Kumar', 'homeowner');
  await h.valkey.flushdb();
  await h.db
    .sql`UPDATE settings SET value = '{"enabled":true}'::jsonb WHERE key = 'features.plan_studio'`;
  const base = scene();
  roomId = base.rooms[0]!.id;
  wallId = elevationWallIds(base, roomId)[0]!;
  const v1 = PlanDetail.parse(
    (
      await as(owner.token)
        .post('/api/v1/plans', { scene: withWindow(base, wallId, 1500) })
        .expect(201)
    ).body,
  );
  planId = v1.id;
  // Version 2 moves the window and adds a section line across the room (W2.06).
  const v2 = applyPlanCommand(withWindow(base, wallId, 2500), {
    type: 'add_section_line',
    level_id: base.levels[0]!.id,
    a: { x_mm: 2_000, y_mm: -1_000 },
    b: { x_mm: 2_000, y_mm: 4_000 },
    id: LINE,
  });
  await as(owner.token).put(`/api/v1/plans/${planId}`, { base_version: 1, scene: v2 }).expect(200);
});

afterAll(async () => {
  await h?.close();
});

const view = (token: string, version: number, room: string, wall: string) =>
  as(token).get(
    `/api/v1/plans/${planId}/versions/${version}/views/elevation?room=${room}&wall=${wall}`,
  );
const windowX = (svg: string) => Number(/class="opening window"[^>]* x="(\d+)"/.exec(svg)?.[1]);

describe('W2.05 elevation view', () => {
  it('serves SVG; AC-06: version 1 keeps its window where it was saved', async () => {
    const one = await view(owner.token, 1, roomId, wallId).expect(200);
    expect(one.headers['content-type']).toMatch(/^image\/svg\+xml/);
    const two = await view(owner.token, 2, roomId, wallId).expect(200);
    const x1 = windowX(textOf(one));
    const x2 = windowX(textOf(two));
    expect(Number.isFinite(x1) && Number.isFinite(x2)).toBe(true);
    expect(Math.abs(x2 - x1)).toBe(1000);
    expect(textOf(one)).toContain('Wall finish: Not chosen');
  });

  it('AC-07: a wall that does not bound the room, or an unknown room, is 404', async () => {
    const r = await view(owner.token, 1, roomId, 'no-such-wall').expect(404);
    expect(codeOf(r)).toBe('NOT_FOUND');
    await view(owner.token, 1, 'no-such-room', wallId).expect(404);
  });

  it('AC-08: a stranger gets the same answer as the version read', async () => {
    const read = await as(stranger.token).get(`/api/v1/plans/${planId}/versions/1`);
    const r = await view(stranger.token, 1, roomId, wallId);
    expect(r.status).toBe(read.status);
    expect(codeOf(r)).toBe(codeOf(read));
  });
});

describe('W2.06 section view', () => {
  const section = (token: string, version: number, line: string) =>
    as(token).get(`/api/v1/plans/${planId}/versions/${version}/views/section?line=${line}`);

  it('serves the section of the version that holds the line', async () => {
    const r = await section(owner.token, 2, LINE).expect(200);
    expect(r.headers['content-type']).toMatch(/^image\/svg\+xml/);
    expect(textOf(r)).toContain('class="cut"');
    expect(textOf(r)).toContain('class="ceiling"');
  });

  it('AC-05: a line that is not in the requested version is 404 with no SVG', async () => {
    const r = await section(owner.token, 1, LINE).expect(404);
    expect(codeOf(r)).toBe('NOT_FOUND');
  });

  it('a stranger gets the same answer as the version read', async () => {
    const read = await as(stranger.token).get(`/api/v1/plans/${planId}/versions/2`);
    const r = await section(stranger.token, 2, LINE);
    expect(r.status).toBe(read.status);
  });
});
