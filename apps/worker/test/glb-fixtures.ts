import { Document, NodeIO } from '@gltf-transform/core';

/**
 * Small GLB files built in test code (Scenario 2 W0.06): no downloaded or third-party model is
 * ever committed. Sizes are in millimetres; glTF stores metres.
 */
export interface BoxOptions {
  width_mm: number;
  height_mm: number;
  depth_mm: number;
  /** Extra triangles drawn as one strip (counted, not shown), to cross a polygon cap cheaply. */
  extraTriangles?: number;
  /** Stand the box on Z = 0 (an un-converted Z-up export) instead of Y = 0. */
  zUp?: boolean;
  /** Textures to embed, each a PNG of this long side in pixels (header only is read). */
  textures?: number[];
}

/** A minimal PNG: the signature and an IHDR chunk with the size (enough for getSize()). */
function pngOfSize(px: number): Uint8Array {
  const b = Buffer.alloc(33);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b, 0);
  b.writeUInt32BE(13, 8);
  b.write('IHDR', 12, 'ascii');
  b.writeUInt32BE(px, 16);
  b.writeUInt32BE(px, 20);
  b[24] = 8;
  b[25] = 6;
  return new Uint8Array(b);
}

export async function boxGlb(o: BoxOptions): Promise<Uint8Array> {
  const doc = new Document();
  const buffer = doc.createBuffer();
  const w = o.width_mm / 1000;
  const h = o.height_mm / 1000;
  const d = o.depth_mm / 1000;
  // Y up: x across, y up from the floor, z deep, centred on x and z. Z up: y and z swap roles.
  const corners: number[][] = [];
  for (const x of [-w / 2, w / 2])
    for (const up of [0, h])
      for (const deep of [-d / 2, d / 2]) corners.push(o.zUp ? [x, deep, up] : [x, up, deep]);
  const position = doc
    .createAccessor()
    .setType('VEC3')
    .setArray(new Float32Array(corners.flat()))
    .setBuffer(buffer);
  // Twelve triangles of a box.
  const faces = [
    0, 1, 3, 0, 3, 2, 4, 6, 7, 4, 7, 5, 0, 4, 5, 0, 5, 1, 2, 3, 7, 2, 7, 6, 0, 2, 6, 0, 6, 4, 1, 5,
    7, 1, 7, 3,
  ];
  const mesh = doc.createMesh('box');
  mesh.addPrimitive(
    doc
      .createPrimitive()
      .setAttribute('POSITION', position)
      .setIndices(
        doc.createAccessor().setType('SCALAR').setArray(new Uint16Array(faces)).setBuffer(buffer),
      ),
  );
  if (o.extraTriangles) {
    const strip = new Uint32Array(o.extraTriangles + 2);
    for (let i = 0; i < strip.length; i++) strip[i] = i % 8;
    mesh.addPrimitive(
      doc
        .createPrimitive()
        .setMode(5)
        .setAttribute('POSITION', position)
        .setIndices(doc.createAccessor().setType('SCALAR').setArray(strip).setBuffer(buffer)),
    );
  }
  if (o.textures?.length) {
    const material = doc.createMaterial('m');
    o.textures.forEach((px, i) => {
      const tex = doc.createTexture(`t${i}`).setMimeType('image/png').setImage(pngOfSize(px));
      if (i === 0) material.setBaseColorTexture(tex);
    });
    for (const p of mesh.listPrimitives()) p.setMaterial(material);
  }
  const node = doc.createNode('box').setMesh(mesh);
  doc.createScene('scene').addChild(node);
  return new NodeIO().writeBinary(doc);
}
