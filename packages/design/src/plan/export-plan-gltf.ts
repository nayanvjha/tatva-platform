import type { PlanScene } from '@tatva/contracts';
import { triangulate } from '../export-gltf';
import type { Point } from '../geometry';
import { ENGINE } from '../validate';
import { analysePlan } from './analyse';
import { furnitureBoxes } from './furniture/boxes';
import { modelPlacement } from './furniture/models';
import { copyGlb, glbBounds, type GlbTarget, parseGlb } from './glb-merge';
import { wallSolids } from './outputs';
import {
  ASSEMBLY_REASON,
  assemblyMatchesSpec,
  partNodeMeta,
  type PlanGlbAssembly,
  unitScale,
} from './parts/assembly-merge';
import { checkGlb } from './parts/glb-guard';

/**
 * Scenario 2 W2.09: the plan as one binary glTF (metres, y up; plan x is glTF x and plan y is glTF
 * z, as in the 3D view). Walls are written with their thickness and are already split around doors
 * and windows (sill, lintel and pane solids), floors are each room's outline, and each piece of
 * furniture is either the variant's real model, where its right allows redistribution, or a box of
 * its true size with the reason in the node's extras (AC-07, AC-08). Every floor is written at its
 * own elevation. Deterministic: the same plan and models give the same bytes.
 *
 * AHS-P03.4: a piece with a part spec and an entry in `assemblies` (keyed by furniture id) is
 * written as its executor GLB, one node per part named `p_<part id>`, placed with `modelPlacement`
 * at scale exactly 1, or as its true-size box with the entry's reason. With no entry the piece is
 * written exactly as before, so a plan without part specs (or with the `part_model` switch off,
 * when the API passes no entries) gives the same bytes as before this change.
 */

/** One variant's model as the exporter receives it (the API reads the bytes from storage). */
export interface PlanGlbModel {
  asset_id: string;
  licence: string;
  attribution: string | null;
  /** Null when the model may not be embedded; `reason` says why. */
  bytes: Uint8Array | null;
  reason: string | null;
}

export interface PlanGlbEmbedded {
  furniture_id: string;
  variant_id: string;
  asset_id: string;
  licence: string;
}

const K = 1 / 1000;
// The colours the room GLB already writes (export-gltf.ts); no new colour values.
const WALL_FILL = '#F2ECDF';
const FLOOR_FILL = '#E9E3D7';
const BOX_FILL = '#BDB5A6';
/** The furniture box colour, also the part compiler's default when a part has no swatch (AHS-P02.3). */
export const PLAN_FURNITURE_BOX_HEX = BOX_FILL;

type Vec3 = [number, number, number];

class Prism {
  positions: number[] = [];
  normals: number[] = [];
  indices: number[] = [];
  private tri(a: Vec3, b: Vec3, c: Vec3, n: Vec3) {
    const i = this.positions.length / 3;
    for (const p of [a, b, c]) {
      this.positions.push(...p.map(round6));
      this.normals.push(...n);
    }
    this.indices.push(i, i + 1, i + 2);
  }
  /** A plan outline (mm) raised from z0 to z1 (mm above this floor) plus `base` (mm). */
  extrude(outline: readonly Point[], z0: number, z1: number, base: number) {
    const poly = counterClockwise(outline);
    const v = (p: Point, z: number): Vec3 => [p.x * K, (z + base) * K, p.y * K];
    for (const [i, j, k] of triangulate([...poly])) {
      this.tri(v(poly[i]!, z1), v(poly[k]!, z1), v(poly[j]!, z1), [0, 1, 0]);
      this.tri(v(poly[i]!, z0), v(poly[j]!, z0), v(poly[k]!, z0), [0, -1, 0]);
    }
    for (let i = 0; i < poly.length; i++) {
      const a = poly[i]!;
      const b = poly[(i + 1) % poly.length]!;
      const len = Math.hypot(b.x - a.x, b.y - a.y);
      if (len === 0) continue;
      const n: Vec3 = [round6((b.y - a.y) / len), 0, round6(-(b.x - a.x) / len)];
      this.tri(v(a, z0), v(b, z1), v(b, z0), n);
      this.tri(v(a, z0), v(a, z1), v(b, z1), n);
    }
  }
  /** A flat outline at height z (mm) plus `base`, facing up. */
  flat(outline: readonly Point[], z: number, base: number) {
    const poly = counterClockwise(outline);
    const v = (p: Point): Vec3 => [p.x * K, (z + base) * K, p.y * K];
    for (const [i, j, k] of triangulate([...poly]))
      this.tri(v(poly[i]!), v(poly[k]!), v(poly[j]!), [0, 1, 0]);
  }
  get empty() {
    return this.indices.length === 0;
  }
}

/**
 * The outline with positive shoelace area. Plan y maps to glTF z, which mirrors the plan, so the
 * caps and side walls above are written for this direction to face outward.
 */
function counterClockwise(poly: readonly Point[]): Point[] {
  const area = poly.reduce((s, p, i) => {
    const q = poly[(i + 1) % poly.length]!;
    return s + p.x * q.y - q.x * p.y;
  }, 0);
  return area < 0 ? [...poly].reverse() : [...poly];
}

/**
 * A transform value for a merged assembly, kept to 1e-12 m so a quarter turn's quaternion stays a
 * unit quaternion (round6 would leave its norm off by 6e-7, a visible 0.0007 mm at 1.2 m).
 */
function exact(n: number) {
  const r = Math.round(n * 1e12) / 1e12;
  return Object.is(r, -0) ? 0 : r;
}

function round6(n: number) {
  const r = Math.round(n * 1e6) / 1e6;
  return Object.is(r, -0) ? 0 : r;
}

function linear(hex: string): [number, number, number, number] {
  const c = (i: number) => {
    const s = parseInt(hex.slice(i, i + 2), 16) / 255;
    return round6(s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4);
  };
  return [c(1), c(3), c(5), 1];
}

const pad4 = (n: number) => (4 - (n % 4)) % 4;

export function planToGlb(
  scene: PlanScene,
  models: ReadonlyMap<string, PlanGlbModel> = new Map(),
  assemblies: ReadonlyMap<string, PlanGlbAssembly> = new Map(),
): { glb: Uint8Array; embedded: PlanGlbEmbedded[] } {
  const chunks: Uint8Array[] = [];
  let byteLength = 0;
  const addBytes = (b: Uint8Array) => {
    const at = byteLength;
    const padded = new Uint8Array(b.byteLength + pad4(b.byteLength));
    padded.set(b);
    chunks.push(padded);
    byteLength += padded.byteLength;
    return at;
  };
  const t: GlbTarget = {
    nodes: [],
    meshes: [],
    materials: [WALL_FILL, FLOOR_FILL, BOX_FILL].map((fill, i) => ({
      name: ['plan-wall', 'plan-floor', 'plan-furniture-box'][i],
      pbrMetallicRoughness: {
        baseColorFactor: linear(fill),
        metallicFactor: 0,
        roughnessFactor: 0.9,
      },
      doubleSided: true,
    })),
    accessors: [],
    bufferViews: [],
    images: [],
    samplers: [],
    textures: [],
    addBytes,
  };
  const [WALL, FLOOR, BOX] = [0, 1, 2];

  const meshNode = (name: string, p: Prism, material: number, extras: Record<string, unknown>) => {
    const view = (data: ArrayBufferView, target: number) => {
      const bytes = new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
      t.bufferViews.push({
        buffer: 0,
        byteOffset: addBytes(bytes),
        byteLength: bytes.byteLength,
        target,
      });
      return t.bufferViews.length - 1;
    };
    const vec3 = (vals: number[]) => {
      const min = [Infinity, Infinity, Infinity];
      const max = [-Infinity, -Infinity, -Infinity];
      for (let i = 0; i < vals.length; i++) {
        min[i % 3] = Math.min(min[i % 3]!, vals[i]!);
        max[i % 3] = Math.max(max[i % 3]!, vals[i]!);
      }
      t.accessors.push({
        bufferView: view(new Float32Array(vals), 34962),
        componentType: 5126,
        count: vals.length / 3,
        type: 'VEC3',
        min: min.map((v) => Math.fround(v)),
        max: max.map((v) => Math.fround(v)),
      });
      return t.accessors.length - 1;
    };
    const POSITION = vec3(p.positions);
    const NORMAL = vec3(p.normals);
    t.accessors.push({
      bufferView: view(new Uint32Array(p.indices), 34963),
      componentType: 5125,
      count: p.indices.length,
      type: 'SCALAR',
      min: [Math.min(...p.indices)],
      max: [Math.max(...p.indices)],
    });
    t.meshes.push({
      name,
      primitives: [
        { attributes: { POSITION, NORMAL }, indices: t.accessors.length - 1, material, mode: 4 },
      ],
    });
    t.nodes.push({ name, mesh: t.meshes.length - 1, extras });
    return t.nodes.length - 1;
  };

  /**
   * AHS-P03.4: merges one piece's assembly and returns its node, or the reason it cannot. The
   * file passes the strict GLB guard, must hold one node per part of the spec, and must need no
   * stretch (scale 1 within 1e-6 on every axis); nothing is flipped or scaled here.
   */
  const mergeAssembly = (
    f: PlanScene['furniture'][number],
    spec: NonNullable<PlanScene['furniture'][number]['part_spec']>,
    a: PlanGlbAssembly,
    base: number,
  ): number | string => {
    if (!a.bytes) return a.reason ?? ASSEMBLY_REASON.updating;
    try {
      checkGlb(a.bytes);
    } catch {
      return ASSEMBLY_REASON.failed;
    }
    const src = parseGlb(a.bytes);
    if (typeof src === 'string' || !assemblyMatchesSpec(src.json, spec))
      return ASSEMBLY_REASON.failed;
    const bounds = glbBounds(src.json);
    const place = bounds ? modelPlacement(f, bounds) : null;
    if (!place || !unitScale(place.scale)) return ASSEMBLY_REASON.failed;
    const roots = copyGlb(src, t, partNodeMeta(spec));
    t.nodes.push({
      name: `${f.id} parts`,
      translation: [exact(place.offset.x), exact(place.offset.y), exact(place.offset.z)],
      children: roots,
    });
    const inner = t.nodes.length - 1;
    const h = place.rotation_y / 2;
    t.nodes.push({
      name: f.id,
      translation: [
        exact(place.position.x),
        exact(place.position.y + base * K),
        exact(place.position.z),
      ],
      rotation: [0, exact(Math.sin(h)), 0, exact(Math.cos(h))],
      children: [inner],
      extras: {
        kind: 'furniture',
        furniture_id: f.id,
        model: true,
        assembly: true,
        spec_hash: a.spec_hash,
      },
    });
    return t.nodes.length - 1;
  };

  const embedded: PlanGlbEmbedded[] = [];
  const parsed = new Map<string, ReturnType<typeof parseGlb>>();
  const levelNodes: number[] = [];
  for (const level of scene.levels) {
    const base = level.elevation.value_mm;
    const an = analysePlan(scene, level.id);
    const children: number[] = [];
    for (const s of wallSolids(scene, an, level.id)) {
      const p = new Prism();
      p.extrude(s.polygon, s.z0, s.z1, base);
      if (p.empty) continue;
      children.push(
        meshNode(`${s.wall_id} ${s.kind}`, p, WALL, {
          kind: s.kind,
          wall_id: s.wall_id,
          wall_kind: s.wall_kind,
        }),
      );
    }
    for (const r of an.rooms) {
      if (!r.polygon) continue;
      const p = new Prism();
      p.flat(r.polygon, 0, base);
      if (p.empty) continue;
      children.push(
        meshNode(`${r.room.id} floor`, p, FLOOR, {
          kind: 'floor',
          room_id: r.room.id,
          room: r.room.name,
        }),
      );
    }
    for (const b of furnitureBoxes(scene, level.id)) {
      const f = scene.furniture.find((x) => x.id === b.id)!;
      const a = f.part_spec ? assemblies.get(f.id) : undefined;
      if (a && f.part_spec) {
        const merged = mergeAssembly(f, f.part_spec, a, base);
        if (typeof merged === 'number') {
          children.push(merged);
          continue;
        }
        const p = new Prism();
        p.extrude(b.polygon, b.z0, b.z1, base);
        children.push(
          meshNode(b.label, p, BOX, {
            kind: 'furniture',
            furniture_id: f.id,
            model: false,
            width_mm: b.width_mm,
            depth_mm: b.depth_mm,
            height_mm: b.height_mm,
            spec_hash: a.spec_hash,
            reason: merged,
          }),
        );
        continue;
      }
      const variant = f.item.kind === 'catalogue' ? (f.item.variant_ref ?? null) : null;
      const m = variant ? models.get(variant) : undefined;
      let reason: string | null = m
        ? m.reason
        : variant
          ? 'No usable 3D model for this product.'
          : null;
      if (m?.bytes && variant) {
        let src = parsed.get(m.asset_id);
        if (!src) parsed.set(m.asset_id, (src = parseGlb(m.bytes)));
        const bounds = typeof src === 'string' ? null : glbBounds(src.json);
        const place = bounds ? modelPlacement(f, bounds) : null;
        if (typeof src === 'string') reason = src;
        else if (!place) reason = 'The model has no size to place.';
        else {
          const roots = copyGlb(src, t);
          t.nodes.push({
            name: `${b.label} model`,
            translation: [
              round6(place.offset.x * place.scale.x),
              round6(place.offset.y * place.scale.y),
              round6(place.offset.z * place.scale.z),
            ],
            scale: [round6(place.scale.x), round6(place.scale.y), round6(place.scale.z)],
            children: roots,
          });
          const inner = t.nodes.length - 1;
          const h = place.rotation_y / 2;
          t.nodes.push({
            name: b.label,
            translation: [
              round6(place.position.x),
              round6(place.position.y + base * K),
              round6(place.position.z),
            ],
            rotation: [0, round6(Math.sin(h)), 0, round6(Math.cos(h))],
            children: [inner],
            extras: {
              kind: 'furniture',
              furniture_id: f.id,
              model: true,
              variant_id: variant,
              asset_id: m.asset_id,
              licence: m.licence,
              attribution: m.attribution,
            },
          });
          children.push(t.nodes.length - 1);
          embedded.push({
            furniture_id: f.id,
            variant_id: variant,
            asset_id: m.asset_id,
            licence: m.licence,
          });
          continue;
        }
      }
      const p = new Prism();
      p.extrude(b.polygon, b.z0, b.z1, base);
      children.push(
        meshNode(b.label, p, BOX, {
          kind: 'furniture',
          furniture_id: f.id,
          model: false,
          width_mm: b.width_mm,
          depth_mm: b.depth_mm,
          height_mm: b.height_mm,
          ...(variant ? { variant_id: variant } : {}),
          ...(m ? { asset_id: m.asset_id, licence: m.licence } : {}),
          ...(reason ? { reason } : {}),
        }),
      );
    }
    t.nodes.push({
      name: level.name,
      children,
      extras: { kind: 'level', level_id: level.id, elevation_mm: base },
    });
    levelNodes.push(t.nodes.length - 1);
  }

  const gltf: Record<string, unknown> = {
    asset: { version: '2.0', generator: `Tatva plan ${ENGINE}` },
    scene: 0,
    scenes: [
      {
        name: 'Plan',
        nodes: levelNodes,
        extras: { units: 'metres', embedded_models: embedded },
      },
    ],
    nodes: t.nodes,
    meshes: t.meshes,
    materials: t.materials,
    accessors: t.accessors,
    bufferViews: t.bufferViews,
    buffers: [{ byteLength }],
  };
  if (t.images.length) gltf.images = t.images;
  if (t.samplers.length) gltf.samplers = t.samplers;
  if (t.textures.length) gltf.textures = t.textures;

  const json = new TextEncoder().encode(JSON.stringify(gltf));
  const jsonLength = json.length + pad4(json.length);
  const total = 12 + 8 + jsonLength + (byteLength > 0 ? 8 + byteLength : 0);
  const out = new Uint8Array(total);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, 0x46546c67, true);
  dv.setUint32(4, 2, true);
  dv.setUint32(8, total, true);
  dv.setUint32(12, jsonLength, true);
  dv.setUint32(16, 0x4e4f534a, true);
  out.set(json, 20);
  out.fill(0x20, 20 + json.length, 20 + jsonLength);
  if (byteLength > 0) {
    const at = 20 + jsonLength;
    dv.setUint32(at, byteLength, true);
    dv.setUint32(at + 4, 0x004e4942, true);
    let off = at + 8;
    for (const c of chunks) {
      out.set(c, off);
      off += c.byteLength;
    }
  }
  return { glb: out, embedded };
}
