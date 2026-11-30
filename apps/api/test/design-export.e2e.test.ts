import { randomUUID } from 'node:crypto';
import { DesignExport, type DesignScene, type DesignSceneAny } from '@tatva/contracts';
import { ENGINE, createBlankScene, measurement, upgradeScene } from '@tatva/design';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { conversationKit, errorOf } from './conversations';
import { createHarness, type Harness } from './harness';
import { bearer } from './member';

/**
 * TB-10 exports (TB10.2; D-TB-92, D-TB-93) against the real database: the saved scene as a DXF
 * plan drawing and a glTF binary model, base64 in JSON. Both decode, sizes match the saved room,
 * estimated sizes are counted, owner only (another member 404), an unknown format 400, a v1 scene
 * exports the same bytes as its upgrade, and the design switch off answers 404 like every route.
 */

let h: Harness;
let k: ReturnType<typeof conversationKit>;
let ho: { token: string; userId: string };
let other: { token: string; userId: string };

const BASE = '/api/v1/design';
const V2 = { 'x-tatva-scene-versions': '1,2' };
const server = () => k.server();
const setFlag = (key: string, enabled: boolean) =>
  h.db.sql`UPDATE settings SET value = ${JSON.stringify({ enabled })}::jsonb WHERE key = ${key}`;
const exportOf = (token: string, id: string, format: string, headers: object = {}) =>
  request(server())
    .get(`${BASE}/projects/${id}/export`)
    .query({ format })
    .set(bearer(token))
    .set(headers as Record<string, string>);

function bedroom(source: 'tape' | 'photo_estimate' = 'tape'): DesignScene {
  const m = (mm: number) => measurement(mm, source, { onSite: source === 'tape' });
  const scene = createBlankScene({
    name: 'Our bedroom',
    roomType: 'bedroom',
    width: m(3_600),
    depth: m(4_200),
    ceilingHeight: m(2_900),
  });
  scene.room.openings.push({
    id: 'door-1',
    kind: 'door',
    wall: 'south',
    offset_mm: 2_300,
    width: m(900),
    height_mm: 2_100,
    sill_mm: 0,
    swing: 'in_right',
  });
  return scene;
}

async function project(
  scene: DesignSceneAny | null,
  title = 'Our Bedroom: Final!',
  token = ho.token,
): Promise<string> {
  const res = await request(server())
    .post(`${BASE}/projects`)
    .set(bearer(token))
    .set('Idempotency-Key', randomUUID())
    .send({ title, room_type: 'bedroom' })
    .expect(201);
  const id = res.body.id as string;
  if (scene) {
    await request(server())
      .put(`${BASE}/projects/${id}/scene`)
      .set(bearer(token))
      .set(scene.schema_version === 2 ? V2 : {})
      .send({ base_version: 0, scene })
      .expect(200);
  }
  return id;
}

const decode = (body: unknown) => {
  const file = DesignExport.parse(body);
  const data = Buffer.from(file.data_base64, 'base64');
  expect(data.length).toBe(file.bytes);
  return { file, data };
};

/** DXF group-code pairs; TEXT values on one layer. */
function dxfTexts(text: string, layer: string): string[] {
  const lines = text.split('\n');
  if (lines[lines.length - 1] === '') lines.pop();
  expect(lines.length % 2).toBe(0);
  const out: string[] = [];
  let type = '';
  let codes: Record<number, string> = {};
  const flush = () => {
    if (type === 'TEXT' && codes[8] === layer && codes[1] !== undefined) out.push(codes[1]);
  };
  for (let i = 0; i < lines.length; i += 2) {
    const code = Number(lines[i]!.trim());
    const value = lines[i + 1]!;
    if (code === 0) {
      flush();
      type = value;
      codes = {};
    } else codes[code] = value;
  }
  flush();
  return out;
}

interface Gltf {
  meshes: { primitives: { attributes: { POSITION: number } }[] }[];
  accessors: { min?: number[]; max?: number[] }[];
  nodes: { name?: string; extras?: Record<string, unknown> }[];
}

function readGlb(bytes: Buffer): Gltf {
  expect(bytes.subarray(0, 4).toString('latin1')).toBe('glTF');
  expect(bytes.readUInt32LE(4)).toBe(2);
  expect(bytes.readUInt32LE(8)).toBe(bytes.length);
  const jsonLength = bytes.readUInt32LE(12);
  expect(bytes.readUInt32LE(16)).toBe(0x4e4f534a);
  const gltf = JSON.parse(bytes.subarray(20, 20 + jsonLength).toString('utf8')) as Gltf;
  const binAt = 20 + jsonLength;
  expect(bytes.readUInt32LE(binAt + 4)).toBe(0x004e4942);
  expect(binAt + 8 + bytes.readUInt32LE(binAt)).toBe(bytes.length);
  return gltf;
}

function bounds(gltf: Gltf) {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (const m of gltf.meshes) {
    for (const p of m.primitives) {
      const a = gltf.accessors[p.attributes.POSITION]!;
      for (let i = 0; i < 3; i++) {
        min[i] = Math.min(min[i]!, a.min![i]!);
        max[i] = Math.max(max[i]!, a.max![i]!);
      }
    }
  }
  return { min, max };
}

beforeAll(async () => {
  h = await createHarness({ valkeyDb: 12 });
  k = conversationKit(h, '9892');
  await setFlag('features.design_studio', true);
  ho = await k.homeowner('Ritu Kapoor', 'homeowner');
  other = await k.homeowner('Dev Anand', 'homeowner');
});

afterAll(async () => {
  await h?.close();
});

describe('design exports (TB10.2)', () => {
  it('1. DXF: decodes, names the file from the title, wall sizes from the room, ends with EOF', async () => {
    const id = await project(bedroom());
    const { file, data } = decode((await exportOf(ho.token, id, 'dxf').expect(200)).body);
    expect(file).toMatchObject({
      format: 'dxf',
      filename: 'our-bedroom-final.dxf',
      content_type: 'application/dxf',
      units: 'mm',
      estimated_count: 0,
      engine: ENGINE,
    });
    expect(Date.parse(file.generated_at)).not.toBeNaN();
    const text = data.toString('utf8');
    expect(text.trimEnd().endsWith('0\nEOF')).toBe(true);
    // W1.05: DXF 2000 with the millimetre header, so CAD tools open it at true size.
    expect(text.startsWith('0\nSECTION\n2\nHEADER\n9\n$ACADVER\n1\nAC1015\n')).toBe(true);
    expect(text).toContain('\n9\n$INSUNITS\n70\n4\n');
    const dims = dxfTexts(text, 'DIMS');
    expect(dims).toContain('3600');
    expect(dims).toContain('4200');
    expect(dims.some((d) => d.endsWith(' est.'))).toBe(false);
  });

  it('2. glTF: header ok and the bounds are the room in metres', async () => {
    const id = await project(bedroom());
    const { file, data } = decode((await exportOf(ho.token, id, 'glb').expect(200)).body);
    expect(file).toMatchObject({
      format: 'glb',
      filename: 'our-bedroom-final.glb',
      content_type: 'model/gltf-binary',
      units: 'm',
      estimated_count: 0,
    });
    const { min, max } = bounds(readGlb(data));
    for (const v of min) expect(Math.abs(v)).toBeLessThanOrEqual(0.001);
    expect(Math.abs(max[0]! - 3.6)).toBeLessThanOrEqual(0.001);
    expect(Math.abs(max[1]! - 2.9)).toBeLessThanOrEqual(0.001);
    expect(Math.abs(max[2]! - 4.2)).toBeLessThanOrEqual(0.001);
  });

  it('3. an estimated room counts its estimates and marks them est.', async () => {
    const id = await project(bedroom('photo_estimate'), 'Guessed room');
    const dxf = decode((await exportOf(ho.token, id, 'dxf').expect(200)).body);
    expect(dxf.file.estimated_count).toBe(4);
    expect(dxf.file.filename).toBe('guessed-room.dxf');
    const dims = dxfTexts(dxf.data.toString('utf8'), 'DIMS');
    expect(dims).toContain('3600 est.');
    expect(dims).toContain('4200 est.');
    const glb = decode((await exportOf(ho.token, id, 'glb').expect(200)).body);
    expect(glb.file.estimated_count).toBe(4);
  });

  it('4. a v1 scene exports the same bytes as its upgrade, whatever the client reads', async () => {
    const v1 = bedroom();
    const a = await project(v1, 'Same');
    const b = await project(upgradeScene(v1), 'Same');
    for (const format of ['dxf', 'glb']) {
      const fromV1 = decode((await exportOf(ho.token, a, format).expect(200)).body).file;
      const fromV2 = decode((await exportOf(ho.token, b, format, V2).expect(200)).body).file;
      const fromV1AsV2 = decode((await exportOf(ho.token, a, format, V2).expect(200)).body).file;
      expect(fromV2.data_base64).toBe(fromV1.data_base64);
      expect(fromV1AsV2.data_base64).toBe(fromV1.data_base64);
    }
  });

  it("5. another member's project is 404, and a project with no room is 422", async () => {
    const id = await project(bedroom());
    const res = await exportOf(other.token, id, 'dxf').expect(404);
    expect(errorOf(res.body).code).toBe('DESIGN_PROJECT_NOT_FOUND');
    const empty = await project(null, 'Empty');
    expect(errorOf((await exportOf(ho.token, empty, 'glb').expect(422)).body).code).toBe(
      'DESIGN_ROOM_REQUIRED',
    );
    expect((await request(server()).get(`${BASE}/projects/${id}/export?format=dxf`)).status).toBe(
      401,
    );
  });

  it('6. an unknown or missing format is 400 VALIDATION_FAILED', async () => {
    const id = await project(bedroom());
    for (const format of ['pdf', 'DXF', '']) {
      const res = await exportOf(ho.token, id, format).expect(400);
      expect(errorOf(res.body).code).toBe('VALIDATION_FAILED');
    }
    const none = await request(server()).get(`${BASE}/projects/${id}/export`).set(bearer(ho.token));
    expect(none.status).toBe(400);
  });

  it('7. follows the design switch: off answers 404 like the other design routes', async () => {
    const id = await project(bedroom());
    await setFlag('features.design_studio', false);
    try {
      const res = await exportOf(ho.token, id, 'dxf');
      expect(res.status).toBe(404);
      const get = await request(server()).get(`${BASE}/projects/${id}`).set(bearer(ho.token));
      expect(errorOf(res.body).code).toBe(errorOf(get.body).code);
    } finally {
      await setFlag('features.design_studio', true);
    }
  });
});
