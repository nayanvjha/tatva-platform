import type { DesignSceneAny, Measurement } from '@tatva/contracts';
import { footprint, type Point, type Polygon } from './geometry';
import { libraryMaterial } from './library';
import { beamRect, beamsOf, columnRect, columnsOf, rectPolygon, upgradeScene } from './outline';
import { outlineSegments, estimatedMeasurementCount } from './export-dxf';
import { RULES_VERSION } from './rules';
import { ENGINE } from './validate';
import { STRUCTURE_FILL } from './view3d';

/**
 * 3D model export (TB-10, D-TB-91): binary glTF 2.0 (.glb) written here in TypeScript from the
 * same geometry as view3d.ts: the floor inside the outline, the walls at the real ceiling height,
 * columns and beams as boxes, and each object as a box of its footprint and height. Metres, Y up,
 * as glTF asks: plan x (east) is X, height is Y, plan y (south) is Z, which keeps the axes
 * right-handed. Walls are the inner wall faces (zero thickness, both sides drawn), because the plan
 * is measured from the inner faces; so the model's bounds are exactly the room. Openings are cut
 * out of the walls. One node per piece, named with its id and name; `extras` carry the id, the
 * kind and whether a size it depends on is estimated. Colours come from the library swatches.
 * Pure and deterministic: the same scene gives the same bytes.
 */

const DEFAULT_OBJECT_FILL = '#BDB5A6';
const DEFAULT_FLOOR_FILL = '#E9E3D7';
const DEFAULT_WALL_FILL = '#F2ECDF';

const M = (mm: number) => mm / 1000;
const isEstimated = (m: Measurement) => m.state === 'estimated';

type Vec3 = [number, number, number];

/** Flat-shaded triangles: three vertices each, a normal per vertex. */
class MeshBuilder {
  readonly positions: number[] = [];
  readonly normals: number[] = [];
  readonly indices: number[] = [];

  /** A triangle facing `normal`; the winding is turned to match it (glTF front faces are
   * anticlockwise seen from outside). */
  tri(a: Vec3, b: Vec3, c: Vec3, normal: Vec3) {
    const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    const n = [
      u[1]! * v[2]! - u[2]! * v[1]!,
      u[2]! * v[0]! - u[0]! * v[2]!,
      u[0]! * v[1]! - u[1]! * v[0]!,
    ];
    const dot = n[0]! * normal[0] + n[1]! * normal[1] + n[2]! * normal[2];
    if (dot === 0) return; // degenerate
    const [p, q, r] = dot > 0 ? [a, b, c] : [a, c, b];
    const base = this.positions.length / 3;
    for (const pt of [p, q, r]) {
      this.positions.push(...pt);
      this.normals.push(...normal);
    }
    this.indices.push(base, base + 1, base + 2);
  }
  quad(a: Vec3, b: Vec3, c: Vec3, d: Vec3, normal: Vec3) {
    this.tri(a, b, c, normal);
    this.tri(a, c, d, normal);
  }
  /** A prism over a convex plan polygon from height z0 to z1 (millimetres in, metres out). */
  prism(poly: Polygon, z0: number, z1: number) {
    const at = (p: Point, z: number): Vec3 => [M(p.x), M(z), M(p.y)];
    const cx = poly.reduce((s, p) => s + p.x, 0) / poly.length;
    const cy = poly.reduce((s, p) => s + p.y, 0) / poly.length;
    for (let i = 1; i + 1 < poly.length; i++) {
      this.tri(at(poly[0]!, z1), at(poly[i]!, z1), at(poly[i + 1]!, z1), [0, 1, 0]);
      this.tri(at(poly[0]!, z0), at(poly[i]!, z0), at(poly[i + 1]!, z0), [0, -1, 0]);
    }
    poly.forEach((a, i) => {
      const b = poly[(i + 1) % poly.length]!;
      let nx = b.y - a.y;
      let nz = -(b.x - a.x);
      const len = Math.hypot(nx, nz) || 1;
      nx /= len;
      nz /= len;
      // Point the side normal away from the centre whichever way the polygon runs.
      const mx = (a.x + b.x) / 2 - cx;
      const mz = (a.y + b.y) / 2 - cy;
      if (nx * mx + nz * mz < 0) {
        nx = -nx;
        nz = -nz;
      }
      this.quad(at(a, z0), at(b, z0), at(b, z1), at(a, z1), [round6(nx), 0, round6(nz)]);
    });
  }
  get empty() {
    return this.indices.length === 0;
  }
}

const round6 = (n: number) => {
  const r = Math.round(n * 1e6) / 1e6;
  return Object.is(r, -0) ? 0 : r;
};

/** Ear clipping for a simple polygon (the outline has only right angles, so this is plenty). */
export function triangulate(poly: Polygon): [number, number, number][] {
  const area = poly.reduce((s, p, i) => {
    const q = poly[(i + 1) % poly.length]!;
    return s + p.x * q.y - q.x * p.y;
  }, 0);
  const sign = area >= 0 ? 1 : -1;
  const idx = poly.map((_, i) => i);
  const out: [number, number, number][] = [];
  const cross = (a: Point, b: Point, c: Point) =>
    (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
  const inside = (p: Point, a: Point, b: Point, c: Point) => {
    const d1 = cross(a, b, p) * sign;
    const d2 = cross(b, c, p) * sign;
    const d3 = cross(c, a, p) * sign;
    return d1 > 0 && d2 > 0 && d3 > 0;
  };
  let guard = 0;
  while (idx.length > 3 && guard++ < 10_000) {
    let clipped = false;
    for (let k = 0; k < idx.length; k++) {
      const i0 = idx[(k + idx.length - 1) % idx.length]!;
      const i1 = idx[k]!;
      const i2 = idx[(k + 1) % idx.length]!;
      const [a, b, c] = [poly[i0]!, poly[i1]!, poly[i2]!];
      const turn = cross(a, b, c) * sign;
      if (turn < 0) continue; // reflex
      if (turn === 0) {
        idx.splice(k, 1); // collinear point adds no area
        clipped = true;
        break;
      }
      if (idx.some((j) => j !== i0 && j !== i1 && j !== i2 && inside(poly[j]!, a, b, c))) continue;
      out.push([i0, i1, i2]);
      idx.splice(k, 1);
      clipped = true;
      break;
    }
    if (!clipped) break;
  }
  if (idx.length === 3) out.push([idx[0]!, idx[1]!, idx[2]!]);
  return out;
}

interface NodeSpec {
  name: string;
  mesh: MeshBuilder;
  fill: string;
  materialName: string;
  extras: Record<string, unknown>;
}

/** sRGB hex to the linear factors glTF's baseColorFactor expects. */
function linearColour(hex: string): [number, number, number, number] {
  const v = /^#?([0-9a-f]{6})$/i.exec(hex)?.[1] ?? 'BDB5A6';
  const ch = (i: number) => {
    const c = parseInt(v.slice(i, i + 2), 16) / 255;
    const lin = c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    return Math.round(lin * 1e6) / 1e6;
  };
  return [ch(0), ch(2), ch(4), 1];
}

/** UTF-8 bytes of a string, without relying on TextEncoder being present. */
function utf8(s: string): number[] {
  const out: number[] = [];
  for (const ch of s) {
    const c = ch.codePointAt(0)!;
    if (c < 0x80) out.push(c);
    else if (c < 0x800) out.push(0xc0 | (c >> 6), 0x80 | (c & 63));
    else if (c < 0x10000) out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
    else
      out.push(0xf0 | (c >> 18), 0x80 | ((c >> 12) & 63), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
  }
  return out;
}

const pad4 = (n: number) => (4 - (n % 4)) % 4;

/** The scene as a binary glTF 2.0 file (D-TB-91). v1 scenes are upgraded first. */
export function sceneToGlb(input: DesignSceneAny): Uint8Array {
  const scene = upgradeScene(input);
  const { room } = scene;
  const W = room.width.value_mm;
  const D = room.depth.value_mm;
  const H = room.ceiling_height.value_mm;
  const planEstimated = isEstimated(room.width) || isEstimated(room.depth);
  const nodes: NodeSpec[] = [];

  // Floor: the outline, triangulated.
  const segments = outlineSegments(scene);
  const outline = segments.map((s) => s.a);
  const floor = new MeshBuilder();
  for (const [i, j, k] of triangulate(outline)) {
    const v = (p: Point): Vec3 => [M(p.x), 0, M(p.y)];
    floor.tri(v(outline[i]!), v(outline[j]!), v(outline[k]!), [0, 1, 0]);
  }
  const floorMaterial = libraryMaterial(room.floor_material_id);
  nodes.push({
    name: `${room.id}-floor Floor`,
    mesh: floor,
    fill: floorMaterial?.swatch_hex ?? DEFAULT_FLOOR_FILL,
    materialName: floorMaterial?.id ?? 'floor-default',
    extras: {
      object_id: `${room.id}-floor`,
      kind: 'floor',
      estimated: planEstimated || segments.some((s) => s.depends.some(isEstimated)),
    },
  });

  // Walls: the inner face of each outline edge, full height, with the openings on it cut out.
  const wallMaterial = libraryMaterial(room.wall_material_id);
  segments.forEach((s, i) => {
    const horizontal = s.a.y === s.b.y;
    const wall = horizontal
      ? s.a.y === 0
        ? 'north'
        : s.a.y === D
          ? 'south'
          : null
      : s.a.x === 0
        ? 'west'
        : s.a.x === W
          ? 'east'
          : null;
    // Position along the edge in the wall's own coordinate (x for north and south, y for east and
    // west), so openings can be placed by their offset.
    const t0 = Math.min(horizontal ? s.a.x : s.a.y, horizontal ? s.b.x : s.b.y);
    const t1 = Math.max(horizontal ? s.a.x : s.a.y, horizontal ? s.b.x : s.b.y);
    const fixed = horizontal ? s.a.y : s.a.x;
    const pt = (t: number, z: number): Vec3 =>
      horizontal ? [M(t), M(z), M(fixed)] : [M(fixed), M(z), M(t)];
    // The room lies to the left of each outline edge on the plan (x east, y south): the inward
    // normal is (-dy, dx), with plan y as Z.
    const len = s.length_mm || 1;
    const normal: Vec3 = [round6(-(s.b.y - s.a.y) / len), 0, round6((s.b.x - s.a.x) / len)];
    const openings = wall
      ? room.openings
          .filter((o) => o.wall === wall)
          .map((o) => ({
            o,
            a: Math.max(t0, o.offset_mm),
            b: Math.min(t1, o.offset_mm + o.width.value_mm),
          }))
          .filter((x) => x.b > x.a)
          .sort((x, y) => x.a - y.a || x.b - y.b)
      : [];
    const mesh = new MeshBuilder();
    const rect = (a: number, b: number, z0: number, z1: number) => {
      if (b <= a || z1 <= z0) return;
      mesh.quad(pt(a, z0), pt(b, z0), pt(b, z1), pt(a, z1), normal);
    };
    let cursor = t0;
    for (const { o, a, b } of openings) {
      const start = Math.max(cursor, a);
      rect(cursor, start, 0, H);
      const top = Math.min(H, o.sill_mm + o.height_mm);
      rect(start, b, 0, Math.min(H, o.sill_mm));
      rect(start, b, top, H);
      cursor = Math.max(cursor, b);
    }
    rect(cursor, t1, 0, H);
    nodes.push({
      name: `${room.id}-wall-${i + 1} Wall ${i + 1}${wall ? ` (${wall})` : ''}`,
      mesh,
      fill: wallMaterial?.swatch_hex ?? DEFAULT_WALL_FILL,
      materialName: wallMaterial?.id ?? 'wall-default',
      extras: {
        object_id: `${room.id}-wall-${i + 1}`,
        kind: 'wall',
        length_mm: s.length_mm,
        height_mm: H,
        openings: openings.map((x) => x.o.id),
        estimated: s.depends.some(isEstimated) || isEstimated(room.ceiling_height),
      },
    });
  });

  for (const c of columnsOf(scene)) {
    const mesh = new MeshBuilder();
    mesh.prism(rectPolygon(columnRect(c)), 0, H);
    nodes.push({
      name: `${c.id} Column`,
      mesh,
      fill: STRUCTURE_FILL,
      materialName: 'structure',
      extras: {
        object_id: c.id,
        kind: 'column',
        estimated: [c.width, c.depth, room.ceiling_height].some(isEstimated),
      },
    });
  }
  for (const b of beamsOf(scene)) {
    const mesh = new MeshBuilder();
    mesh.prism(rectPolygon(beamRect(scene, b)), Math.max(0, H - b.depth_below.value_mm), H);
    nodes.push({
      name: `${b.id} Beam`,
      mesh,
      fill: STRUCTURE_FILL,
      materialName: 'structure',
      extras: {
        object_id: b.id,
        kind: 'beam',
        estimated: [
          b.depth_below,
          room.ceiling_height,
          b.axis === 'x' ? room.width : room.depth,
        ].some(isEstimated),
      },
    });
  }
  for (const o of scene.objects) {
    const mesh = new MeshBuilder();
    mesh.prism(footprint(o), o.elevation_mm, o.elevation_mm + o.height_mm);
    const material = libraryMaterial(o.material_id);
    nodes.push({
      name: `${o.id} ${o.label}`,
      mesh,
      fill: material?.swatch_hex ?? DEFAULT_OBJECT_FILL,
      materialName: material?.id ?? 'object-default',
      extras: {
        object_id: o.id,
        kind: o.category,
        catalog_id: o.catalog_id,
        // The object's own size is the catalogue size; its place is measured from the walls, so it
        // is marked estimated when the room plan is.
        estimated: planEstimated,
      },
    });
  }

  // Materials: one per colour, in order of first use.
  const materials: { name: string; fill: string }[] = [];
  const materialIndex = new Map<string, number>();
  for (const n of nodes) {
    const key = n.fill.toUpperCase();
    if (!materialIndex.has(key)) {
      materialIndex.set(key, materials.length);
      materials.push({ name: n.materialName, fill: key });
    }
  }

  // Buffers: per mesh, POSITION, NORMAL and indices, each in its own 4-byte aligned view.
  const chunks: Uint8Array[] = [];
  let byteLength = 0;
  const bufferViews: Record<string, unknown>[] = [];
  const accessors: Record<string, unknown>[] = [];
  const addView = (bytes: Uint8Array, target: number) => {
    const view = { buffer: 0, byteOffset: byteLength, byteLength: bytes.length, target };
    chunks.push(bytes);
    byteLength += bytes.length;
    const pad = pad4(bytes.length);
    if (pad) {
      chunks.push(new Uint8Array(pad));
      byteLength += pad;
    }
    bufferViews.push(view);
    return bufferViews.length - 1;
  };
  const vec3Accessor = (values: number[]) => {
    const f = new Float32Array(values);
    const min = [Infinity, Infinity, Infinity];
    const max = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < f.length; i++) {
      const axis = i % 3;
      min[axis] = Math.min(min[axis]!, f[i]!);
      max[axis] = Math.max(max[axis]!, f[i]!);
    }
    const view = addView(new Uint8Array(f.buffer), 34962);
    accessors.push({
      bufferView: view,
      componentType: 5126,
      count: f.length / 3,
      type: 'VEC3',
      min,
      max,
    });
    return accessors.length - 1;
  };
  const indexAccessor = (values: number[]) => {
    const max = values.reduce((m, v) => Math.max(m, v), 0);
    const wide = max > 65_535;
    const arr = wide ? new Uint32Array(values) : new Uint16Array(values);
    const view = addView(new Uint8Array(arr.buffer), 34963);
    accessors.push({
      bufferView: view,
      componentType: wide ? 5125 : 5123,
      count: values.length,
      type: 'SCALAR',
      min: [values.reduce((m, v) => Math.min(m, v), Infinity)],
      max: [max],
    });
    return accessors.length - 1;
  };

  const meshes: Record<string, unknown>[] = [];
  const gltfNodes: Record<string, unknown>[] = [];
  for (const n of nodes) {
    const node: Record<string, unknown> = { name: n.name };
    if (!n.mesh.empty) {
      const position = vec3Accessor(n.mesh.positions);
      const normal = vec3Accessor(n.mesh.normals);
      const indices = indexAccessor(n.mesh.indices);
      meshes.push({
        name: n.name,
        primitives: [
          {
            attributes: { POSITION: position, NORMAL: normal },
            indices,
            material: materialIndex.get(n.fill.toUpperCase())!,
            mode: 4,
          },
        ],
      });
      node.mesh = meshes.length - 1;
    }
    node.extras = n.extras;
    gltfNodes.push(node);
  }
  // A root node for the room, holding every piece.
  gltfNodes.push({
    name: `${room.id} ${room.name}`,
    children: nodes.map((_, i) => i),
    extras: {
      kind: 'room',
      units: 'metres',
      engine: ENGINE,
      rules_version: RULES_VERSION,
      width_mm: W,
      depth_mm: D,
      ceiling_height_mm: H,
      estimated_count: estimatedMeasurementCount(scene),
      note: 'Sizes marked estimated are estimates.',
    },
  });

  const gltf = {
    asset: { version: '2.0', generator: `Tatva design ${ENGINE}` },
    scene: 0,
    scenes: [{ name: room.name, nodes: [gltfNodes.length - 1] }],
    nodes: gltfNodes,
    meshes,
    materials: materials.map((m) => ({
      name: m.name,
      pbrMetallicRoughness: {
        baseColorFactor: linearColour(m.fill),
        metallicFactor: 0,
        roughnessFactor: 0.9,
      },
      doubleSided: true,
    })),
    accessors,
    bufferViews,
    buffers: [{ byteLength }],
  };

  const json = utf8(JSON.stringify(gltf));
  const jsonPad = pad4(json.length);
  const jsonLength = json.length + jsonPad;
  const binLength = byteLength; // views are already padded to 4 bytes
  const total = 12 + 8 + jsonLength + (binLength > 0 ? 8 + binLength : 0);
  const out = new Uint8Array(total);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, 0x46546c67, true); // "glTF"
  dv.setUint32(4, 2, true);
  dv.setUint32(8, total, true);
  dv.setUint32(12, jsonLength, true);
  dv.setUint32(16, 0x4e4f534a, true); // "JSON"
  out.set(json, 20);
  out.fill(0x20, 20 + json.length, 20 + jsonLength);
  if (binLength > 0) {
    const at = 20 + jsonLength;
    dv.setUint32(at, binLength, true);
    dv.setUint32(at + 4, 0x004e4942, true); // "BIN\0"
    let offset = at + 8;
    for (const c of chunks) {
      out.set(c, offset);
      offset += c.length;
    }
  }
  return out;
}
