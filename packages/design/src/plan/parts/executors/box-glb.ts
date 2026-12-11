import type { GeometryBBoxMmInt } from '@tatva/contracts';

/**
 * AHS-P02.1: a small GLB writer for axis-aligned boxes, one node per part. It is separate from
 * `planToGlb` on purpose: when AHS-P02.1 was built, that writer's `Prism.extrude` had a winding
 * defect (AHS-P01.3 section 4), fixed since in `export-plan-gltf.ts`. Every triangle
 * here is wound counter-clockwise seen from outside, so the signed volume equals the box volume.
 *
 * Frame: part local frame L in mm (x, y, z up) is written with Tatva's glTF convention
 * `(x, z, y) / 1000` (doc 19 section 4, AHS-P01.4 `planToTatvaGltf`). That map is a reflection,
 * so the box is built directly in glTF space and wound there.
 */

export interface BoxPart {
  id: string;
  label: string;
  bbox: GeometryBBoxMmInt;
}

const K = 1 / 1000;
const pad4 = (n: number) => (4 - (n % 4)) % 4;

/** Six faces in glTF space, each as 4 corners (indices into the 8 corners) and an outward normal. */
const FACES: ReadonlyArray<{ c: [number, number, number, number]; n: [number, number, number] }> = [
  // corner index bits: x = bit 0, y = bit 1, z = bit 2 (0 = min, 1 = max), glTF axes
  { c: [1, 3, 7, 5], n: [1, 0, 0] },
  { c: [0, 4, 6, 2], n: [-1, 0, 0] },
  { c: [2, 6, 7, 3], n: [0, 1, 0] },
  { c: [0, 1, 5, 4], n: [0, -1, 0] },
  { c: [4, 5, 7, 6], n: [0, 0, 1] },
  { c: [0, 2, 3, 1], n: [0, 0, -1] },
];

export function boxesToGlb(parts: readonly BoxPart[]): Uint8Array {
  const positions: number[] = [];
  const normals: number[] = [];
  const indices: number[] = [];
  const nodes: Record<string, unknown>[] = [];
  const meshes: Record<string, unknown>[] = [];
  const accessors: Record<string, unknown>[] = [];
  const bufferViews: Record<string, unknown>[] = [];
  const blobs: Uint8Array[] = [];
  let byteLength = 0;
  const addView = (bytes: Uint8Array, target: number) => {
    const padded = new Uint8Array(bytes.byteLength + pad4(bytes.byteLength));
    padded.set(bytes);
    bufferViews.push({ buffer: 0, byteOffset: byteLength, byteLength: bytes.byteLength, target });
    blobs.push(padded);
    byteLength += padded.byteLength;
    return bufferViews.length - 1;
  };

  for (const part of parts) {
    positions.length = 0;
    normals.length = 0;
    indices.length = 0;
    const [[x0, y0, z0], [x1, y1, z1]] = part.bbox;
    // glTF min and max: (x, z, y) / 1000
    const lo = [x0 * K, z0 * K, y0 * K];
    const hi = [x1 * K, z1 * K, y1 * K];
    const corner = (i: number) => [
      i & 1 ? hi[0]! : lo[0]!,
      i & 2 ? hi[1]! : lo[1]!,
      i & 4 ? hi[2]! : lo[2]!,
    ];
    for (const f of FACES) {
      const base = positions.length / 3;
      for (const ci of f.c) {
        positions.push(...corner(ci));
        normals.push(...f.n);
      }
      indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
    }
    const pos = new Float32Array(positions);
    const min = [0, 1, 2].map((a) => Math.fround(lo[a]!));
    const max = [0, 1, 2].map((a) => Math.fround(hi[a]!));
    accessors.push({
      bufferView: addView(new Uint8Array(pos.buffer), 34962),
      componentType: 5126,
      count: pos.length / 3,
      type: 'VEC3',
      min,
      max,
    });
    const P = accessors.length - 1;
    const nrm = new Float32Array(normals);
    accessors.push({
      bufferView: addView(new Uint8Array(nrm.buffer), 34962),
      componentType: 5126,
      count: nrm.length / 3,
      type: 'VEC3',
    });
    const N = accessors.length - 1;
    const idx = new Uint32Array(indices);
    accessors.push({
      bufferView: addView(new Uint8Array(idx.buffer), 34963),
      componentType: 5125,
      count: idx.length,
      type: 'SCALAR',
      min: [0],
      max: [23],
    });
    meshes.push({
      name: part.id,
      primitives: [
        {
          attributes: { POSITION: P, NORMAL: N },
          indices: accessors.length - 1,
          material: 0,
          mode: 4,
        },
      ],
    });
    nodes.push({
      name: part.id,
      mesh: meshes.length - 1,
      extras: { part_id: part.id, label: part.label },
    });
  }

  const json = {
    asset: { version: '2.0', generator: 'tatva ts-box (AHS-P02.1)' },
    scene: 0,
    scenes: [{ nodes: nodes.map((_, i) => i) }],
    nodes,
    meshes,
    materials: [
      {
        name: 'geometry-preview',
        pbrMetallicRoughness: {
          baseColorFactor: [0.51, 0.46, 0.38, 1],
          metallicFactor: 0,
          roughnessFactor: 0.9,
        },
      },
    ],
    accessors,
    bufferViews,
    buffers: [{ byteLength }],
  };
  const jsonBytes = new TextEncoder().encode(JSON.stringify(json));
  const jsonPad = pad4(jsonBytes.byteLength);
  const total = 12 + 8 + jsonBytes.byteLength + jsonPad + 8 + byteLength;
  const out = new Uint8Array(total);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, 0x46546c67, true);
  dv.setUint32(4, 2, true);
  dv.setUint32(8, total, true);
  dv.setUint32(12, jsonBytes.byteLength + jsonPad, true);
  dv.setUint32(16, 0x4e4f534a, true);
  out.set(jsonBytes, 20);
  out.fill(0x20, 20 + jsonBytes.byteLength, 20 + jsonBytes.byteLength + jsonPad);
  let at = 20 + jsonBytes.byteLength + jsonPad;
  dv.setUint32(at, byteLength, true);
  dv.setUint32(at + 4, 0x004e4942, true);
  at += 8;
  for (const b of blobs) {
    out.set(b, at);
    at += b.byteLength;
  }
  return out;
}
