import type { GeometryJobInput, InspectionReport } from '@tatva/contracts';
import { PART_EXPORT_LABELS } from '@tatva/contracts';
import { parseGlb } from '../glb-merge';
import { checkGlb, GlbRefused } from './glb-guard';
import { worldMeshNodes, type Vec3m } from './winding';

/**
 * AHS-P03.5: the files of one piece export, made from the piece's built and checked 3D preview
 * (a cached Manifold GLB, never recomputed). Pure: the worker reads and stores, this makes bytes.
 *
 * - `layer2Findings`: the layer 2 checks a preview must pass before anything is exported (AHS
 *   research doc 20 section 3: G-02 watertight with no open or non-manifold edge, G-03 every part's
 *   box equals the compiler's `expected` within 0.01 mm, and exactly the spec's parts).
 * - `labelPartGlb`: the preview with "Geometry preview, not manufacturing-ready" in `asset.extras`
 *   (glTF 2.0 allows extras on `asset`); nothing else in the file changes.
 * - `stepDraftFromGlb`: an ISO 10303-21 file (AP214 `AUTOMOTIVE_DESIGN`) with one faceted solid per
 *   part in millimetres, its header `FILE_DESCRIPTION` holding the `step_draft` label.
 *   Triangles only: no exact curves, no CAD kernel. Nobody has opened one in a CAD tool yet, so
 *   nothing here claims that it opens.
 *
 * Frame: the preview GLB is Tatva's glTF convention `(x, z, y) / 1000` of the part's local frame L
 * (`box-glb.ts`). That map is a reflection, so going back to frame L each triangle is reversed to
 * stay wound outward.
 */

/** G-03 (doc 20, proposed): a part's measured box against the spec's promise, per face. */
export const LAYER2_BBOX_TOL_MM = 0.01;

type Expected = GeometryJobInput['expected'];

/** The reasons a preview fails layer 2, in plain words (empty when it passes). */
export function layer2Findings(inspection: InspectionReport, expected: Expected): string[] {
  const out: string[] = [];
  const want = Object.keys(expected).sort();
  const got = inspection.parts.map((p) => p.part_id).sort();
  if (JSON.stringify(got) !== JSON.stringify(want))
    out.push('the preview does not hold exactly the parts of the spec');
  for (const p of inspection.parts) {
    if (!p.watertight || p.boundary_edges !== 0 || p.non_manifold_edges !== 0)
      out.push(`${p.part_id} is not a closed solid`);
    const e = expected[p.part_id];
    if (!e) continue;
    const off = p.bbox_mm.flat().some((v, i) => Math.abs(v - e.flat()[i]!) > LAYER2_BBOX_TOL_MM);
    if (off) out.push(`${p.part_id} is not the size the spec promises`);
  }
  return out;
}

const pad4 = (n: number) => (4 - (n % 4)) % 4;

/**
 * The GLB with `asset.extras` set to `extras` (merged over any it had). The JSON chunk is padded
 * with spaces as glTF requires; the binary chunk is copied unchanged. The result passes `checkGlb`.
 */
export function withAssetExtras(glb: Uint8Array, extras: Record<string, string>): Uint8Array {
  checkGlb(glb);
  const parsed = parseGlb(glb);
  if (typeof parsed === 'string') throw new GlbRefused(parsed);
  const json = parsed.json;
  const asset = json.asset as Record<string, unknown>;
  const had = (asset.extras as Record<string, unknown> | undefined) ?? {};
  json.asset = { ...asset, extras: { ...had, ...extras } };
  const text = new TextEncoder().encode(JSON.stringify(json));
  const jsonLen = text.byteLength + pad4(text.byteLength);
  const dv0 = new DataView(glb.buffer, glb.byteOffset, glb.byteLength);
  const oldJson = dv0.getUint32(12, true);
  const tail = glb.subarray(20 + oldJson);
  const out = new Uint8Array(20 + jsonLen + tail.byteLength);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, 0x46546c67, true);
  dv.setUint32(4, 2, true);
  dv.setUint32(8, out.byteLength, true);
  dv.setUint32(12, jsonLen, true);
  dv.setUint32(16, 0x4e4f534a, true);
  out.set(text, 20);
  out.fill(0x20, 20 + text.byteLength, 20 + jsonLen);
  out.set(tail, 20 + jsonLen);
  checkGlb(out);
  return out;
}

/** The `part_glb` file: the checked preview with its label in `asset.extras`. */
export function labelPartGlb(
  glb: Uint8Array,
  ids: { object_id: string; spec_hash: string },
): Uint8Array {
  return withAssetExtras(glb, {
    tatva_label: PART_EXPORT_LABELS.part_glb,
    tatva_object_id: ids.object_id,
    tatva_spec_hash: ids.spec_hash,
  });
}

/** A world-space GLB point (metres, glTF axes) in the part's frame L (millimetres, z up). */
export const glbToFrameLmm = (p: Vec3m): Vec3m => [p[0] * 1000, p[2] * 1000, p[1] * 1000];

/** Each named mesh node's triangles in frame L, wound outward (the reflection undone). */
export function partTrianglesMm(glb: Uint8Array): Map<string, Vec3m[][]> {
  const out = new Map<string, Vec3m[][]>();
  for (const n of worldMeshNodes(glb)) {
    const tris = out.get(n.name) ?? [];
    for (const t of n.tris) {
      const [a, b, c] = t.v.map(glbToFrameLmm) as [Vec3m, Vec3m, Vec3m];
      tris.push([a, c, b]);
    }
    out.set(n.name, tris);
  }
  return out;
}

/** Each named part's box in frame L (mm), from its triangles: the re-import side of G-03. */
export function partBoxesMm(glb: Uint8Array): Map<string, [Vec3m, Vec3m]> {
  const out = new Map<string, [Vec3m, Vec3m]>();
  for (const [name, tris] of partTrianglesMm(glb)) {
    const lo: Vec3m = [Infinity, Infinity, Infinity];
    const hi: Vec3m = [-Infinity, -Infinity, -Infinity];
    for (const t of tris)
      for (const v of t)
        for (let i = 0; i < 3; i++) {
          lo[i] = Math.min(lo[i]!, v[i]!);
          hi[i] = Math.max(hi[i]!, v[i]!);
        }
    out.set(name, [lo, hi]);
  }
  return out;
}

export class StepTooLarge extends Error {
  constructor() {
    super('the STEP draft is over its size cap');
    this.name = 'StepTooLarge';
  }
}

export interface StepDraftOptions {
  /** The download name written in `FILE_NAME` (code-built from ids, never member text). */
  fileName: string;
  /** `FILE_NAME` time stamp, ISO 8601 without zone. The caller passes the export's own time, so
   * the same piece and time give the same bytes (no clock is read here). */
  timestamp: string;
  /** The product's name (code-built: the piece id). */
  productName: string;
  /** The parts to write, in this order; each must be a mesh node of the GLB. */
  partIds: readonly string[];
  /** The largest file allowed (the executor's file limit). */
  maxBytes: number;
}

/** STEP strings here are built from ids only; anything else is replaced, so no escaping is needed. */
const stepText = (s: string) => s.replace(/[^A-Za-z0-9 _.,()-]/g, '_');

/** An ISO 10303-21 REAL: always a decimal point, at most 4 decimals of a millimetre. */
export function stepReal(v: number, places = 4): string {
  const s = v.toFixed(places).replace(/0+$/, '');
  return /^-0\.?$/.test(s) ? '0.' : s;
}

const sub = (a: Vec3m, b: Vec3m): Vec3m => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a: Vec3m, b: Vec3m): Vec3m => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const unit = (a: Vec3m): Vec3m | null => {
  const l = Math.hypot(a[0], a[1], a[2]);
  return l > 1e-12 ? [a[0] / l, a[1] / l, a[2] / l] : null;
};

/**
 * The `step_draft` file. Each part is a `FACETED_BREP` (a `CLOSED_SHELL` of planar `FACE_SURFACE`
 * triangles bounded by `POLY_LOOP`s) in one `FACETED_BREP_SHAPE_REPRESENTATION` in millimetres.
 * Points are merged at 0.0001 mm so neighbouring triangles share their corners; a triangle that
 * collapses there is left out. Throws `StepTooLarge` past `maxBytes`, `GlbRefused` for a bad file.
 */
export function stepDraftFromGlb(glb: Uint8Array, opts: StepDraftOptions): Uint8Array {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/.test(opts.timestamp))
    throw new TypeError('timestamp must be YYYY-MM-DDTHH:MM:SS');
  checkGlb(glb);
  const parts = partTrianglesMm(glb);
  const lines: string[] = [];
  let size = 0;
  let next = 1;
  const add = (body: string): number => {
    const id = next++;
    const line = `#${id}=${body};`;
    size += line.length + 1;
    if (size > opts.maxBytes) throw new StepTooLarge();
    lines.push(line);
    return id;
  };
  const ref = (ids: readonly number[]) => ids.map((i) => `#${i}`).join(',');
  const vec = (v: Vec3m, places: number) => `(${v.map((c) => stepReal(c, places)).join(',')})`;
  const name = stepText(opts.productName);
  const label = PART_EXPORT_LABELS.step_draft;

  const ctx = add("APPLICATION_CONTEXT('core data for automotive mechanical design processes')");
  add(`APPLICATION_PROTOCOL_DEFINITION('international standard','automotive_design',2000,#${ctx})`);
  const pctx = add(`PRODUCT_CONTEXT('',#${ctx},'mechanical')`);
  const product = add(`PRODUCT('${name}','${name}','${label}',(#${pctx}))`);
  const formation = add(`PRODUCT_DEFINITION_FORMATION('','',#${product})`);
  const dctx = add(`PRODUCT_DEFINITION_CONTEXT('part definition',#${ctx},'design')`);
  const pdef = add(`PRODUCT_DEFINITION('design','${label}',#${formation},#${dctx})`);
  const pshape = add(`PRODUCT_DEFINITION_SHAPE('','',#${pdef})`);
  add(`PRODUCT_RELATED_PRODUCT_CATEGORY('part','',(#${product}))`);
  const mm = add('(LENGTH_UNIT()NAMED_UNIT(*)SI_UNIT(.MILLI.,.METRE.))');
  const rad = add('(NAMED_UNIT(*)PLANE_ANGLE_UNIT()SI_UNIT($,.RADIAN.))');
  const sr = add('(NAMED_UNIT(*)SI_UNIT($,.STERADIAN.)SOLID_ANGLE_UNIT())');
  const unc = add(
    `UNCERTAINTY_MEASURE_WITH_UNIT(LENGTH_MEASURE(1.E-04),#${mm},'distance_accuracy_value','')`,
  );
  const geo = add(
    `(GEOMETRIC_REPRESENTATION_CONTEXT(3)GLOBAL_UNCERTAINTY_ASSIGNED_CONTEXT((#${unc}))GLOBAL_UNIT_ASSIGNED_CONTEXT((#${mm},#${rad},#${sr}))REPRESENTATION_CONTEXT('',''))`,
  );
  const origin = add("CARTESIAN_POINT('',(0.,0.,0.))");
  const zDir = add("DIRECTION('',(0.,0.,1.))");
  const xDir = add("DIRECTION('',(1.,0.,0.))");
  const world = add(`AXIS2_PLACEMENT_3D('',#${origin},#${zDir},#${xDir})`);

  const breps: number[] = [];
  for (const partId of opts.partIds) {
    const tris = parts.get(partId);
    if (!tris) throw new GlbRefused('a part is missing from the preview');
    const points = new Map<string, number>();
    const point = (v: Vec3m): [number, string] => {
      const key = v.map((c) => stepReal(c)).join(',');
      let id = points.get(key);
      if (id === undefined) {
        id = add(`CARTESIAN_POINT('',(${key}))`);
        points.set(key, id);
      }
      return [id, key];
    };
    const faces: number[] = [];
    for (const t of tris) {
      const corners = t.map(point);
      if (new Set(corners.map((c) => c[1])).size < 3) continue;
      const n = unit(cross(sub(t[1]!, t[0]!), sub(t[2]!, t[0]!)));
      const x = unit(sub(t[1]!, t[0]!));
      if (!n || !x) continue;
      const loop = add(`POLY_LOOP('',(${ref(corners.map((c) => c[0]))}))`);
      const bound = add(`FACE_OUTER_BOUND('',#${loop},.T.)`);
      const nd = add(`DIRECTION('',${vec(n, 9)})`);
      const xd = add(`DIRECTION('',${vec(x, 9)})`);
      const axis = add(`AXIS2_PLACEMENT_3D('',#${corners[0]![0]},#${nd},#${xd})`);
      const plane = add(`PLANE('',#${axis})`);
      faces.push(add(`FACE_SURFACE('',(#${bound}),#${plane},.T.)`));
    }
    const shell = add(`CLOSED_SHELL('',(${ref(faces)}))`);
    breps.push(add(`FACETED_BREP('${stepText(partId)}',#${shell})`));
  }
  const rep = add(
    `FACETED_BREP_SHAPE_REPRESENTATION('${name}',(${ref([world, ...breps])}),#${geo})`,
  );
  add(`SHAPE_DEFINITION_REPRESENTATION(#${pshape},#${rep})`);

  const header = [
    'ISO-10303-21;',
    'HEADER;',
    `FILE_DESCRIPTION(('${label}','Tatva piece export: one triangulated faceted solid per part, millimetres. Not checked in a CAD tool.'),'2;1');`,
    `FILE_NAME('${stepText(opts.fileName)}','${opts.timestamp}',(''),(''),'Tatva piece export','Tatva','');`,
    "FILE_SCHEMA(('AUTOMOTIVE_DESIGN { 1 0 10303 214 1 1 1 1 }'));",
    'ENDSEC;',
    'DATA;',
  ];
  const text = [...header, ...lines, 'ENDSEC;', 'END-ISO-10303-21;', ''].join('\n');
  if (text.length > opts.maxBytes) throw new StepTooLarge();
  return new TextEncoder().encode(text);
}
