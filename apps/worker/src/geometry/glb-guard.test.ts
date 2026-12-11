import { compilePart, createTsBoxExecutor } from '@tatva/design';
import sharp from 'sharp';
import { beforeAll, describe, expect, it } from 'vitest';
import { checkGlb, checkPng, GlbRefused } from './glb-guard';

/** AHS-P02.4: the output guard every executor's GLB passes before it is stored (doc 27 section 7). */
let glb: Uint8Array;
beforeAll(async () => {
  const job = compilePart(
    {
      kind: 'family',
      family: 'table',
      params: { overall_width: 1200, overall_depth: 600, table_height: 750 },
    },
    'ts-box',
  ).job!;
  const r = await createTsBoxExecutor().evaluate(job);
  glb = r.outputs.glb!;
});

function split(g: Uint8Array) {
  const dv = new DataView(g.buffer, g.byteOffset, g.byteLength);
  const len = dv.getUint32(12, true);
  const json = JSON.parse(new TextDecoder().decode(g.subarray(20, 20 + len))) as Record<
    string,
    unknown
  >;
  return { json, bin: g.subarray(20 + len) };
}
/** Rebuilds a GLB with an edited JSON chunk and the same binary chunk. */
function withJson(g: Uint8Array, edit: (j: Record<string, unknown>) => void): Uint8Array {
  const { json, bin } = split(g);
  edit(json);
  let text = new TextEncoder().encode(JSON.stringify(json));
  const pad = (4 - (text.length % 4)) % 4;
  text = new Uint8Array([...text, ...new Array<number>(pad).fill(0x20)]);
  const out = new Uint8Array(12 + 8 + text.length + bin.length);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, 0x46546c67, true);
  dv.setUint32(4, 2, true);
  dv.setUint32(8, out.length, true);
  dv.setUint32(12, text.length, true);
  dv.setUint32(16, 0x4e4f534a, true);
  out.set(text, 20);
  out.set(bin, 20 + text.length);
  return out;
}

describe('checkGlb', () => {
  it('accepts an executor GLB and reads its node names', () => {
    expect(checkGlb(glb).node_names.length).toBeGreaterThan(0);
    // The rebuilder itself keeps a valid file valid.
    expect(() => checkGlb(withJson(glb, () => undefined))).not.toThrow();
  });

  const refused: Array<[string, () => Uint8Array]> = [
    ['a wrong magic', () => Object.assign(new Uint8Array(glb), { 0: 0 })],
    ['a truncated file', () => glb.subarray(0, glb.length - 4)],
    [
      'an extension',
      () => withJson(glb, (j) => void (j.extensionsUsed = ['KHR_draco_mesh_compression'])),
    ],
    [
      'an image',
      () => withJson(glb, (j) => void (j.images = [{ uri: 'https://example.invalid/x.png' }])),
    ],
    [
      'an external buffer',
      () =>
        withJson(
          glb,
          (j) => void ((j.buffers as { uri?: string }[])[0]!.uri = 'file:///etc/passwd'),
        ),
    ],
    [
      'a view past the buffer',
      () =>
        withJson(
          glb,
          (j) => void ((j.bufferViews as { byteLength: number }[])[0]!.byteLength = 1e9),
        ),
    ],
    [
      'a sparse accessor',
      () =>
        withJson(
          glb,
          (j) => void ((j.accessors as Record<string, unknown>[])[0]!.sparse = { count: 1 }),
        ),
    ],
    [
      'glTF 1.0',
      () => withJson(glb, (j) => void ((j.asset as { version: string }).version = '1.0')),
    ],
  ];
  it.each(refused)('refuses %s', (_why, make) => {
    expect(() => checkGlb(make())).toThrow(GlbRefused);
  });
});

describe('checkPng', () => {
  it('accepts a small PNG and refuses a JPEG or a pixel bomb', async () => {
    const png = await sharp({ create: { width: 8, height: 8, channels: 3, background: '#F9F6EE' } })
      .png()
      .toBuffer();
    expect(await checkPng(png)).toEqual({ width: 8, height: 8 });
    const jpg = await sharp(png).jpeg().toBuffer();
    await expect(checkPng(jpg)).rejects.toThrow();
    const big = await sharp({
      create: { width: 5000, height: 5000, channels: 3, background: '#000000' },
    })
      .png({ compressionLevel: 9 })
      .toBuffer();
    await expect(checkPng(big)).rejects.toThrow();
  });
});
