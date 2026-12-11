/**
 * Scenario 2 W2.09: read a validated model GLB so its meshes, materials and textures can be copied
 * into the plan's exported GLB. Small and strict on purpose: a file that needs an extension, points
 * at outside files, or is not a plain glTF 2.0 binary is refused with a reason, and the exporter
 * draws the piece as a box instead.
 */

type Json = Record<string, unknown>;

export interface ParsedGlb {
  json: Json;
  bin: Uint8Array;
}

const GLB_MAGIC = 0x46546c67;
const CHUNK_JSON = 0x4e4f534a;
const CHUNK_BIN = 0x004e4942;

/** Parses a GLB, or returns the reason it cannot be embedded. */
export function parseGlb(bytes: Uint8Array): ParsedGlb | string {
  if (bytes.byteLength < 20) return 'The model file is too short to be a GLB.';
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (dv.getUint32(0, true) !== GLB_MAGIC || dv.getUint32(4, true) !== 2)
    return 'The model file is not a glTF 2.0 binary.';
  const jsonLen = dv.getUint32(12, true);
  if (dv.getUint32(16, true) !== CHUNK_JSON || 20 + jsonLen > bytes.byteLength)
    return 'The model file has no readable description.';
  let json: Json;
  try {
    json = JSON.parse(new TextDecoder().decode(bytes.subarray(20, 20 + jsonLen))) as Json;
  } catch {
    return 'The model file has no readable description.';
  }
  let bin: Uint8Array = new Uint8Array(0);
  const at = 20 + jsonLen;
  if (at + 8 <= bytes.byteLength && dv.getUint32(at + 4, true) === CHUNK_BIN) {
    const len = dv.getUint32(at, true);
    bin = bytes.subarray(at + 8, Math.min(at + 8 + len, bytes.byteLength));
  }
  const required = json.extensionsRequired as unknown[] | undefined;
  if (required && required.length > 0)
    return `The model needs ${required.join(', ')}, which the export does not copy.`;
  const buffers = (json.buffers as Json[] | undefined) ?? [];
  if (buffers.length > 1 || buffers.some((b) => b.uri !== undefined))
    return 'The model points at outside files.';
  const images = (json.images as Json[] | undefined) ?? [];
  if (images.some((i) => i.uri !== undefined)) return 'The model points at outside images.';
  return { json, bin };
}

/** A column-major 4 x 4 matrix. */
export type Mat4 = number[];
export const MAT4_IDENTITY: Mat4 = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

export function mulMat4(a: Mat4, b: Mat4): Mat4 {
  const o = new Array<number>(16).fill(0);
  for (let c = 0; c < 4; c++)
    for (let r = 0; r < 4; r++)
      for (let k = 0; k < 4; k++) o[c * 4 + r]! += a[k * 4 + r]! * b[c * 4 + k]!;
  return o;
}

/** A node's local matrix (column-major), from `matrix` or translation, rotation and scale. */
export function nodeMatrix(n: Json): Mat4 {
  if (Array.isArray(n.matrix) && n.matrix.length === 16) return n.matrix as number[];
  const [tx, ty, tz] = (n.translation as number[] | undefined) ?? [0, 0, 0];
  const [x, y, z, w] = (n.rotation as number[] | undefined) ?? [0, 0, 0, 1];
  const [sx, sy, sz] = (n.scale as number[] | undefined) ?? [1, 1, 1];
  return [
    (1 - 2 * (y! * y! + z! * z!)) * sx!,
    2 * (x! * y! + z! * w!) * sx!,
    2 * (x! * z! - y! * w!) * sx!,
    0,
    2 * (x! * y! - z! * w!) * sy!,
    (1 - 2 * (x! * x! + z! * z!)) * sy!,
    2 * (y! * z! + x! * w!) * sy!,
    0,
    2 * (x! * z! + y! * w!) * sz!,
    2 * (y! * z! - x! * w!) * sz!,
    (1 - 2 * (x! * x! + y! * y!)) * sz!,
    0,
    tx!,
    ty!,
    tz!,
    1,
  ];
}

/** The scene's root nodes (default scene, else the first; else every node no other node holds). */
export function rootNodes(json: Json): number[] {
  const scenes = (json.scenes as Json[] | undefined) ?? [];
  const s = scenes[(json.scene as number | undefined) ?? 0];
  if (s && Array.isArray(s.nodes)) return s.nodes as number[];
  const nodes = (json.nodes as Json[] | undefined) ?? [];
  const held = new Set(nodes.flatMap((n) => (n.children as number[] | undefined) ?? []));
  return nodes.map((_, i) => i).filter((i) => !held.has(i));
}

/**
 * The model's bounding box in its own units, from each POSITION accessor's min and max (required
 * by glTF 2.0) carried through the node transforms. Null when nothing has geometry.
 */
export function glbBounds(
  json: Json,
): { min: { x: number; y: number; z: number }; max: { x: number; y: number; z: number } } | null {
  const nodes = (json.nodes as Json[] | undefined) ?? [];
  const meshes = (json.meshes as Json[] | undefined) ?? [];
  const accessors = (json.accessors as Json[] | undefined) ?? [];
  const lo = [Infinity, Infinity, Infinity];
  const hi = [-Infinity, -Infinity, -Infinity];
  const seen = new Set<number>();
  const walk = (i: number, parent: Mat4) => {
    if (seen.has(i) || !nodes[i]) return;
    seen.add(i);
    const n = nodes[i];
    const m = mulMat4(parent, nodeMatrix(n));
    const mesh = typeof n.mesh === 'number' ? meshes[n.mesh] : undefined;
    for (const p of (mesh?.primitives as Json[] | undefined) ?? []) {
      const a = accessors[(p.attributes as Json)?.POSITION as number];
      const amin = a?.min as number[] | undefined;
      const amax = a?.max as number[] | undefined;
      if (!amin || !amax) continue;
      for (let c = 0; c < 8; c++) {
        const v = [
          c & 1 ? amax[0]! : amin[0]!,
          c & 2 ? amax[1]! : amin[1]!,
          c & 4 ? amax[2]! : amin[2]!,
        ];
        for (let r = 0; r < 3; r++) {
          const w = m[r]! * v[0]! + m[4 + r]! * v[1]! + m[8 + r]! * v[2]! + m[12 + r]!;
          lo[r] = Math.min(lo[r]!, w);
          hi[r] = Math.max(hi[r]!, w);
        }
      }
    }
    for (const c of (n.children as number[] | undefined) ?? []) walk(c, m);
  };
  for (const r of rootNodes(json)) walk(r, MAT4_IDENTITY);
  if (!Number.isFinite(lo[0]!)) return null;
  return { min: { x: lo[0]!, y: lo[1]!, z: lo[2]! }, max: { x: hi[0]!, y: hi[1]!, z: hi[2]! } };
}

/** The target the copied parts go into: the exporter's own arrays and binary chunks. */
export interface GlbTarget {
  nodes: Json[];
  meshes: Json[];
  materials: Json[];
  accessors: Json[];
  bufferViews: Json[];
  images: Json[];
  samplers: Json[];
  textures: Json[];
  /** Adds bytes to the one binary buffer (padded to 4) and returns their offset. */
  addBytes: (b: Uint8Array) => number;
}

const TEXTURE_SLOTS = ['normalTexture', 'occlusionTexture', 'emissiveTexture'] as const;
const PBR_SLOTS = ['baseColorTexture', 'metallicRoughnessTexture'] as const;

/**
 * What a copied node is called and which extras it carries (AHS-P03.4). Null keeps the source
 * name and writes no extras, which is what every copy did before.
 */
export type GlbNodeMeta = (node: Json) => { name: string; extras?: Json } | null;

/**
 * Copies a parsed model into the target and returns the indices of its root nodes there. Skins,
 * animations and cameras are left out (a still model only). Node extras are dropped, except what
 * `meta` writes for a node (AHS-P03.4: the part assembly allow-list, `assembly-merge.ts`).
 */
export function copyGlb(src: ParsedGlb, t: GlbTarget, meta?: GlbNodeMeta): number[] {
  const j = src.json;
  const list = (k: string) => (j[k] as Json[] | undefined) ?? [];
  const base = {
    node: t.nodes.length,
    mesh: t.meshes.length,
    material: t.materials.length,
    accessor: t.accessors.length,
    view: t.bufferViews.length,
    image: t.images.length,
    sampler: t.samplers.length,
    texture: t.textures.length,
  };
  for (const v of list('bufferViews')) {
    const off = (v.byteOffset as number | undefined) ?? 0;
    const len = v.byteLength as number;
    const at = t.addBytes(src.bin.subarray(off, off + len));
    const out: Json = { buffer: 0, byteOffset: at, byteLength: len };
    if (v.byteStride !== undefined) out.byteStride = v.byteStride;
    if (v.target !== undefined) out.target = v.target;
    t.bufferViews.push(out);
  }
  for (const a of list('accessors')) {
    const out: Json = { ...a };
    delete out.sparse;
    if (typeof a.bufferView === 'number') out.bufferView = a.bufferView + base.view;
    t.accessors.push(out);
  }
  for (const im of list('images'))
    t.images.push({ mimeType: im.mimeType, bufferView: (im.bufferView as number) + base.view });
  for (const s of list('samplers')) t.samplers.push({ ...s });
  for (const tx of list('textures')) {
    const out: Json = {};
    if (typeof tx.source === 'number') out.source = tx.source + base.image;
    if (typeof tx.sampler === 'number') out.sampler = tx.sampler + base.sampler;
    t.textures.push(out);
  }
  const retex = (info: unknown) => {
    if (!info || typeof info !== 'object') return info;
    const i = { ...(info as Json) };
    delete i.extensions;
    i.index = (i.index as number) + base.texture;
    return i;
  };
  for (const m of list('materials')) {
    const out: Json = { ...m };
    delete out.extensions;
    for (const k of TEXTURE_SLOTS) if (out[k]) out[k] = retex(out[k]);
    if (out.pbrMetallicRoughness) {
      const p = { ...(out.pbrMetallicRoughness as Json) };
      for (const k of PBR_SLOTS) if (p[k]) p[k] = retex(p[k]);
      out.pbrMetallicRoughness = p;
    }
    t.materials.push(out);
  }
  for (const me of list('meshes')) {
    const prims = ((me.primitives as Json[] | undefined) ?? []).map((p) => {
      const attributes: Json = {};
      for (const [k, v] of Object.entries((p.attributes as Json) ?? {}))
        if (!k.startsWith('JOINTS_') && !k.startsWith('WEIGHTS_'))
          attributes[k] = (v as number) + base.accessor;
      const out: Json = { attributes, mode: p.mode ?? 4 };
      if (typeof p.indices === 'number') out.indices = p.indices + base.accessor;
      if (typeof p.material === 'number') out.material = p.material + base.material;
      return out;
    });
    t.meshes.push({ name: me.name, primitives: prims });
  }
  for (const n of list('nodes')) {
    const out: Json = {};
    const m = meta?.(n) ?? null;
    if (m) out.name = m.name;
    else if (n.name !== undefined) out.name = n.name;
    for (const k of ['matrix', 'translation', 'rotation', 'scale'] as const)
      if (n[k] !== undefined) out[k] = n[k];
    if (typeof n.mesh === 'number') out.mesh = n.mesh + base.mesh;
    const kids = (n.children as number[] | undefined) ?? [];
    if (kids.length) out.children = kids.map((c) => c + base.node);
    if (m?.extras) out.extras = m.extras;
    t.nodes.push(out);
  }
  return rootNodes(j).map((r) => r + base.node);
}
