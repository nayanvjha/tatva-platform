import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { DEFAULT_EXECUTOR_LIMITS, GeometryJobInput, InspectionReport } from '@tatva/contracts';
import type { GeometryBBoxMmInt, GeometryResult } from '@tatva/contracts';
import { boxGap, createGeometryExecutor, createTsBoxExecutor, programHash } from './index';

/**
 * AHS-P02.1 acceptance 2 and 3. Fixtures:
 * - a: `R/GEOMETRY-FIXTURES/a_box_accuracy.sculta` (1234.5 x 678.9 x 42.1) re-expressed in integer
 *   mm as 1234 x 679 x 42, as AHS-P01.4 RT-1 did, because `expected` boxes are integer mm.
 * - c: the five part boxes of `R/BENCHMARK-OUTPUTS/sculta/c_table_1200x600x750.observation.json`
 *   (SHA-256 e9e16ec1...), copied here in Sculta frame S and reflected to frame L (y -> -y, doc 19
 *   section 4) before use.
 */
const TABLE_S: Record<string, [[number, number, number], [number, number, number], number]> = {
  leg1: [[525, 225, 0], [575, 275, 725], 1812500],
  leg2: [[-575, 225, 0], [-525, 275, 725], 1812500],
  leg3: [[525, -275, 0], [575, -225, 725], 1812500],
  leg4: [[-575, -275, 0], [-525, -225, 725], 1812500],
  top: [[-600, -300, 725], [600, 300, 750], 18000000],
};
const sToL = ([[x0, y0, z0], [x1, y1, z1]]: [
  [number, number, number],
  [number, number, number],
]): GeometryBBoxMmInt => [
  [x0, -y1, z0],
  [x1, -y0, z1],
];
const job = (expected: Record<string, GeometryBBoxMmInt>) =>
  GeometryJobInput.parse({
    program: JSON.stringify({ parts: Object.keys(expected) }),
    name_map: Object.fromEntries(Object.keys(expected).map((k) => [k, k.toUpperCase()])),
    expected,
    limits: DEFAULT_EXECUTOR_LIMITS,
  });
const BOX: Record<string, GeometryBBoxMmInt> = {
  box: [
    [0, 0, 0],
    [1234, 679, 42],
  ],
};
const TABLE = Object.fromEntries(Object.entries(TABLE_S).map(([k, v]) => [k, sToL([v[0], v[1]])]));

/** Minimal GLB reader: per node, glTF positions and indices. */
function readGlb(bytes: Uint8Array) {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  expect(dv.getUint32(0, true)).toBe(0x46546c67);
  expect(dv.getUint32(8, true)).toBe(bytes.byteLength);
  const jsonLen = dv.getUint32(12, true);
  interface GltfJson {
    accessors: { bufferView: number; componentType: number }[];
    bufferViews: { byteOffset: number; byteLength: number }[];
    nodes: { name: string; mesh: number }[];
    meshes: { primitives: { attributes: { POSITION: number }; indices: number }[] }[];
  }
  const json = JSON.parse(new TextDecoder().decode(bytes.subarray(20, 20 + jsonLen))) as GltfJson;
  const binAt = 20 + jsonLen + 8;
  const view = (acc: number) => {
    const a = json.accessors[acc]!;
    const v = json.bufferViews[a.bufferView]!;
    const start = bytes.byteOffset + binAt + v.byteOffset;
    return a.componentType === 5126
      ? new Float32Array(bytes.buffer.slice(start, start + v.byteLength))
      : new Uint32Array(bytes.buffer.slice(start, start + v.byteLength));
  };
  return json.nodes.map((n) => {
    const prim = json.meshes[n.mesh]!.primitives[0]!;
    return { name: n.name, pos: view(prim.attributes.POSITION), idx: view(prim.indices) };
  });
}

/** Signed volume in glTF space (m^3) and the edge-use count check for winding consistency. */
function solidCheck(pos: Float32Array | Uint32Array, idx: Float32Array | Uint32Array) {
  const key = (i: number) => [pos[3 * i], pos[3 * i + 1], pos[3 * i + 2]].join(',');
  const edges = new Map<string, number>();
  let vol = 0;
  for (let t = 0; t < idx.length; t += 3) {
    const [a, b, c] = [idx[t]!, idx[t + 1]!, idx[t + 2]!];
    const p = [a, b, c].map((i) => [pos[3 * i]!, pos[3 * i + 1]!, pos[3 * i + 2]!]);
    const [p0, p1, p2] = p as [number[], number[], number[]];
    vol +=
      (p0[0]! * (p1[1]! * p2[2]! - p1[2]! * p2[1]!) -
        p0[1]! * (p1[0]! * p2[2]! - p1[2]! * p2[0]!) +
        p0[2]! * (p1[0]! * p2[1]! - p1[1]! * p2[0]!)) /
      6;
    for (const [u, v] of [
      [a, b],
      [b, c],
      [c, a],
    ] as const) {
      const e = `${key(u)}>${key(v)}`;
      edges.set(e, (edges.get(e) ?? 0) + 1);
    }
  }
  // Consistent winding on a closed surface: every directed edge appears once and its reverse once.
  let consistent = true;
  for (const [e, n] of edges) {
    const [u, v] = e.split('>');
    if (n !== 1 || edges.get(`${v}>${u}`) !== 1) consistent = false;
  }
  return { vol, consistent };
}

describe('ts-box executor (AHS-P02.1)', () => {
  for (const [name, expected] of [
    ['a box', BOX],
    ['c table', TABLE],
  ] as const) {
    it(`${name}: bbox and volume exact, GLB nodes named and outward`, async () => {
      const res = await createTsBoxExecutor().evaluate(job(expected));
      expect(res.ok).toBe(true);
      const report = InspectionReport.parse(res.inspection);
      for (const p of report.parts) {
        const e = expected[p.part_id]!;
        expect(p.bbox_mm).toEqual(e);
        const analytic = (e[1][0] - e[0][0]) * (e[1][1] - e[0][1]) * (e[1][2] - e[0][2]);
        expect(p.volume_mm3).toBe(analytic);
        if (name === 'c table') expect(p.volume_mm3).toBe(TABLE_S[p.part_id]![2]);
      }
      const nodes = readGlb(res.outputs.glb!);
      expect(nodes.map((n) => n.name)).toEqual(Object.keys(expected).sort());
      for (const n of nodes) {
        const e = expected[n.name]!;
        const analytic_m3 = ((e[1][0] - e[0][0]) * (e[1][1] - e[0][1]) * (e[1][2] - e[0][2])) / 1e9;
        const { vol, consistent } = solidCheck(n.pos, n.idx);
        expect(consistent).toBe(true);
        // Signed volume equals the analytic volume (float32 positions), not a third of it.
        expect(Math.abs(vol - analytic_m3) / analytic_m3).toBeLessThan(1e-5);
        // Tatva glTF convention (x, z, y) / 1000; bbox back in L within float32 precision.
        const xs = [0, 1, 2].map((a) => [...n.pos].filter((_, i) => i % 3 === a));
        const back = [
          [Math.min(...xs[0]!), Math.min(...xs[2]!), Math.min(...xs[1]!)],
          [Math.max(...xs[0]!), Math.max(...xs[2]!), Math.max(...xs[1]!)],
        ].map((v) => v.map((m) => m * 1000));
        for (let k = 0; k < 2; k++)
          for (let a = 0; a < 3; a++)
            expect(Math.abs(back[k]![a]! - e[k]![a]!)).toBeLessThan(0.0001);
      }
    });
  }

  it('same input gives an identical GLB SHA-256 in 20 of 20 runs', async () => {
    const ex = createTsBoxExecutor();
    const hashes = new Set<string>();
    for (let i = 0; i < 20; i++) {
      const res = await ex.evaluate(job(TABLE));
      hashes.add(createHash('sha256').update(res.outputs.glb!).digest('hex'));
    }
    expect(hashes.size).toBe(1);
  });

  it('reports the table top touching each leg and the legs apart', async () => {
    const res = await createTsBoxExecutor().evaluate(job(TABLE));
    const pairs = res.inspection!.contacts.map((c) => `${c.a}-${c.b}:${c.gap_mm}`).sort();
    expect(pairs).toEqual(['leg1-top:0', 'leg2-top:0', 'leg3-top:0', 'leg4-top:0']);
    expect(res.inspection!.envelope_mm).toEqual([
      [-600, -300, 0],
      [600, 300, 750],
    ]);
    expect(
      boxGap(
        [
          [0, 0, 0],
          [10, 10, 10],
        ],
        [
          [5, 5, 5],
          [20, 20, 20],
        ],
      ),
    ).toBe(-5);
    expect(
      boxGap(
        [
          [0, 0, 0],
          [10, 10, 10],
        ],
        [
          [13, 14, 0],
          [20, 20, 10],
        ],
      ),
    ).toBe(5);
  });

  it('refuses PNG or STEP requests and honours an aborted signal', async () => {
    const ex = createTsBoxExecutor();
    const want = await ex.evaluate({ ...job(BOX), want: { png: true, step: false } });
    expect(want.error_code).toBe('GEOMETRY_FAILED');
    const ac = new AbortController();
    ac.abort();
    expect((await ex.evaluate(job(BOX), ac.signal)).error_code).toBe('CANCELLED');
  });
});

describe('fake executor and registry (AHS-P02.1)', () => {
  it('returns scripted results by program hash and fails otherwise', async () => {
    const j = job(BOX);
    const scripted: GeometryResult = {
      ok: true,
      exit_code: 0,
      error_code: null,
      outputs: {},
      inspection: null,
      metrics: { wall_ms: 1, cpu_ms: null, peak_rss_kb: null },
    };
    const ex = createGeometryExecutor('fake', 'test', {
      fakeScript: new Map([[await programHash(j.program), scripted]]),
    });
    expect(await ex.evaluate(j)).toEqual(scripted);
    expect((await ex.evaluate({ ...j, program: 'other' })).error_code).toBe('GEOMETRY_FAILED');
    expect(await programHash('abc')).toBe(createHash('sha256').update('abc').digest('hex'));
  });

  it('refuses fake in staging and production', () => {
    expect(() => createGeometryExecutor('fake', 'staging')).toThrow(/not allowed in staging/);
    expect(() => createGeometryExecutor('fake', 'production')).toThrow(/not allowed in production/);
    expect(createGeometryExecutor('ts-box', 'production').id).toBe('ts-box');
    expect(() => createGeometryExecutor('manifold', 'test')).toThrow(/not available yet/);
  });
});
