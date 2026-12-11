import sharp from 'sharp';

/**
 * AHS-P02.4 output checks (AHS research doc 27 section 7, prompt section 19). Every executor's
 * output passes here before it is stored, whichever executor made it:
 *
 * - GLB: at most 64 MB; magic `glTF`, version 2, the header length equal to the bytes; a JSON
 *   chunk then at most one BIN chunk, each inside the file; buffers without a `uri` (nothing
 *   external, nothing embedded as a data URI) and no images at all; every buffer view inside its
 *   buffer; every accessor inside its view; extensions only from `GLB_EXTENSIONS` (none today).
 * - PNG: decoded by `sharp` under its pixel limit; the true format must be PNG.
 */
export const MAX_GLB_BYTES = 64 * 1024 * 1024;
export const MAX_PNG_PIXELS = 4096 * 4096;
/** Extensions a preview may use. None today: the runner writes plain glTF 2.0. */
export const GLB_EXTENSIONS: ReadonlySet<string> = new Set();

export class GlbRefused extends Error {
  constructor(readonly reason: string) {
    super(`GLB refused: ${reason}`);
    this.name = 'GlbRefused';
  }
}

const MAGIC = 0x46546c67;
const JSON_CHUNK = 0x4e4f534a;
const BIN_CHUNK = 0x004e4942;
const COMPONENT_BYTES: Record<number, number> = {
  5120: 1,
  5121: 1,
  5122: 2,
  5123: 2,
  5125: 4,
  5126: 4,
};
const TYPE_COUNT: Record<string, number> = {
  SCALAR: 1,
  VEC2: 2,
  VEC3: 3,
  VEC4: 4,
  MAT2: 4,
  MAT3: 9,
  MAT4: 16,
};

const nonNegInt = (v: unknown): v is number => Number.isInteger(v) && (v as number) >= 0;
const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

function list(json: Record<string, unknown>, key: string): Record<string, unknown>[] {
  const v = json[key];
  if (v === undefined) return [];
  if (!Array.isArray(v) || !v.every(isObj)) throw new GlbRefused(`${key} is not a list of objects`);
  return v;
}

export interface GlbFacts {
  bytes: number;
  nodes: number;
  meshes: number;
  /** Node names in file order (part ids for a preview). */
  node_names: string[];
}

/** Checks a GLB strictly; throws `GlbRefused` with a short reason, never the content. */
export function checkGlb(glb: Uint8Array): GlbFacts {
  if (glb.byteLength > MAX_GLB_BYTES) throw new GlbRefused('over 64 MB');
  if (glb.byteLength < 20) throw new GlbRefused('too short');
  const dv = new DataView(glb.buffer, glb.byteOffset, glb.byteLength);
  if (dv.getUint32(0, true) !== MAGIC) throw new GlbRefused('bad magic');
  if (dv.getUint32(4, true) !== 2) throw new GlbRefused('not version 2');
  if (dv.getUint32(8, true) !== glb.byteLength) throw new GlbRefused('length mismatch');
  const jsonLen = dv.getUint32(12, true);
  if (dv.getUint32(16, true) !== JSON_CHUNK) throw new GlbRefused('first chunk is not JSON');
  if (jsonLen % 4 !== 0 || 20 + jsonLen > glb.byteLength)
    throw new GlbRefused('JSON chunk outside the file');
  let at = 20 + jsonLen;
  let binLen: number | null = null;
  if (at < glb.byteLength) {
    if (at + 8 > glb.byteLength) throw new GlbRefused('truncated chunk header');
    binLen = dv.getUint32(at, true);
    if (dv.getUint32(at + 4, true) !== BIN_CHUNK) throw new GlbRefused('second chunk is not BIN');
    at += 8;
    if (at + binLen !== glb.byteLength) throw new GlbRefused('BIN chunk does not end the file');
  }
  let json: unknown;
  try {
    json = JSON.parse(
      new TextDecoder('utf-8', { fatal: true }).decode(glb.subarray(20, 20 + jsonLen)),
    );
  } catch {
    throw new GlbRefused('JSON chunk does not parse');
  }
  if (!isObj(json)) throw new GlbRefused('JSON chunk is not an object');
  if (!isObj(json.asset) || json.asset.version !== '2.0') throw new GlbRefused('asset.version');
  const used: unknown = json.extensionsUsed ?? [];
  const required: unknown = json.extensionsRequired ?? [];
  if (!Array.isArray(used) || !Array.isArray(required)) throw new GlbRefused('extensions list');
  for (const e of [...(used as unknown[]), ...(required as unknown[])])
    if (typeof e !== 'string' || !GLB_EXTENSIONS.has(e))
      throw new GlbRefused('extension not allowed');
  if (list(json, 'images').length) throw new GlbRefused('images are not allowed');
  const buffers = list(json, 'buffers');
  if (buffers.length > 1) throw new GlbRefused('more than one buffer');
  for (const b of buffers) {
    if ('uri' in b) throw new GlbRefused('external or data uri');
    if (!nonNegInt(b.byteLength) || binLen === null || b.byteLength > binLen)
      throw new GlbRefused('buffer outside the BIN chunk');
  }
  const views = list(json, 'bufferViews');
  for (const v of views) {
    const buf = nonNegInt(v.buffer) ? buffers[v.buffer] : undefined;
    const off = v.byteOffset ?? 0;
    if (!buf || !nonNegInt(off) || !nonNegInt(v.byteLength))
      throw new GlbRefused('buffer view fields');
    if (off + v.byteLength > (buf.byteLength as number))
      throw new GlbRefused('buffer view outside its buffer');
    if (v.byteStride !== undefined && (!nonNegInt(v.byteStride) || v.byteStride > 252))
      throw new GlbRefused('buffer view stride');
  }
  for (const a of list(json, 'accessors')) {
    if ('sparse' in a) throw new GlbRefused('sparse accessors are not allowed');
    const size = COMPONENT_BYTES[a.componentType as number];
    const n = TYPE_COUNT[a.type as string];
    if (!size || !n || !nonNegInt(a.count) || a.count < 1) throw new GlbRefused('accessor fields');
    if (a.bufferView === undefined) continue;
    const view = nonNegInt(a.bufferView) ? views[a.bufferView] : undefined;
    const off = a.byteOffset ?? 0;
    if (!view || !nonNegInt(off)) throw new GlbRefused('accessor view');
    const elem = size * n;
    const stride = (view.byteStride as number | undefined) ?? elem;
    if (off + stride * (a.count - 1) + elem > (view.byteLength as number))
      throw new GlbRefused('accessor outside its buffer view');
  }
  const meshes = list(json, 'meshes');
  const nodes = list(json, 'nodes');
  for (const m of meshes)
    for (const p of Array.isArray(m.primitives) ? m.primitives : [])
      if (isObj(p) && 'extensions' in p) throw new GlbRefused('primitive extensions');
  return {
    bytes: glb.byteLength,
    nodes: nodes.length,
    meshes: meshes.length,
    node_names: nodes.map((n) => (typeof n.name === 'string' ? n.name : '')),
  };
}

/** Checks a PNG by decoding it under `sharp`'s pixel limit; throws on anything else. */
export async function checkPng(png: Uint8Array): Promise<{ width: number; height: number }> {
  const meta = await sharp(png, { limitInputPixels: MAX_PNG_PIXELS, failOn: 'error' }).metadata();
  if (meta.format !== 'png' || !meta.width || !meta.height) throw new Error('not a PNG');
  // Decode the pixels too: a header alone can lie.
  await sharp(png, { limitInputPixels: MAX_PNG_PIXELS, failOn: 'error' }).raw().toBuffer();
  return { width: meta.width, height: meta.height };
}
