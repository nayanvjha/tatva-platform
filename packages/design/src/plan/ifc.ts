import { PLAN_PRECISION_SENTENCE, type PlanScene, type PlanStairKind } from '@tatva/contracts';
import type { Point } from '../geometry';
import { analysePlan, type PlanAnalysis, pointAt, type WallGeom } from './analyse';
import { type WallFace, wallFaces } from './faces';
import { furnitureBoxes } from './furniture/boxes';
import { focusLevel, levelsByElevation } from './levels';
import { levelWallHeight } from './model';
import { stairSolids, stairsStartingOn } from './stairs';

/**
 * G-23 task 2 (D-G-08, decided under 8.1): IFC4 from the plan, written as STEP text in TypeScript with
 * no runtime dependency, so it runs in the browser beside the DXF and SVG exports (the plan never has
 * to leave the device). `web-ifc` (MPL-2.0) reads the result back in the worker's tests; it is not
 * shipped. Entities:
 * - IfcProject, IfcSite, IfcBuilding, one IfcBuildingStorey per floor at its elevation.
 * - IfcWall per wall, the floor's clear height. W1.06: its body is the joined wall outline the 2D
 *   drawings use (`wallFaces`, DS-014), one extruded solid per wall piece in the wall's own frame,
 *   so footprints meet cleanly at L, T, X and star joins with no overlap and no gap. A piece whose
 *   join could not be resolved keeps the square-ended band (PL-GEO-06) and the wall's
 *   Pset_TatvaProvenance says `Join` = `fallback` (else `resolved`). Each wall has an
 *   IfcOpeningElement per door and window and the hosted IfcDoor or IfcWindow filling it.
 * - IfcRelConnectsPathElements for each pair of walls meeting at a corner (ATSTART, ATEND or
 *   ATPATH), metadata only: the geometry is already joined.
 * - IfcStair per straight, dog-leg, L or U stair from its treads and landings (`stairSolids`), in
 *   the storey of its lower level; spiral stairs are not exported.
 * - IfcSpace per closed room (name, type as long name, net floor area in a quantity set).
 * - IfcSlab per room floor (150 mm, a drawing convention).
 * - IfcFurnishingElement boxes for furniture.
 * - Pset_TatvaProvenance on walls and openings: where the length came from and how sure it is.
 * Units are millimetres. The precision sentence is in the file header. No IDS validation is claimed.
 */
export const IFC_SLAB_MM = 150;

/** Deterministic IFC GlobalId (22 characters of IFC base64) from a text key. */
export function ifcGuid(key: string): string {
  // Two 64-bit FNV-1a style hashes make 128 bits; IFC compresses them into 22 characters.
  let h1 = 0xcbf29ce484222325n;
  let h2 = 0x84222325cbf29ce4n;
  const P = 0x100000001b3n;
  const M = (1n << 64n) - 1n;
  for (let i = 0; i < key.length; i++) {
    const c = BigInt(key.charCodeAt(i));
    h1 = ((h1 ^ c) * P) & M;
    h2 = ((h2 ^ (c + 31n)) * P) & M;
  }
  let n = (h1 << 64n) | h2;
  const chars = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz_$';
  let out = '';
  for (let i = 0; i < 22; i++) {
    out = chars[Number(n & 63n)]! + out;
    n >>= 6n;
  }
  // The first character carries only 2 bits.
  return chars[chars.indexOf(out[0]!) & 3]! + out.slice(1);
}

/** STEP text: apostrophes doubled, non-ASCII as \X2\ hex escapes. */
export function stepString(s: string): string {
  let out = '';
  for (const ch of s.replace(/'/g, "''").replace(/\\/g, '\\\\')) {
    const code = ch.codePointAt(0)!;
    out +=
      code < 0x20
        ? ' '
        : code < 0x7f
          ? ch
          : `\\X2\\${code.toString(16).toUpperCase().padStart(4, '0')}\\X0\\`;
  }
  return `'${out}'`;
}

const real = (n: number) => {
  const r = Math.round(n * 1000) / 1000;
  return Number.isInteger(r) ? `${r}.` : String(r);
};

export interface PlanIfcOptions {
  /** ISO time for the header (the engine has no clock). */
  generated_at: string;
  /** "Not confirmed" goes into the header when the plan has not passed the confirm gate. */
  confirmed?: boolean;
}

/** IFC4 stair types for the plan's stair kinds (spiral stairs are not exported). */
const STAIR_TYPE: Record<PlanStairKind, string> = {
  straight: 'STRAIGHT_RUN_STAIR',
  dog_leg: 'HALF_TURN_STAIR',
  l_turn: 'QUARTER_TURN_STAIR',
  u_turn: 'HALF_TURN_STAIR',
  spiral: 'SPIRAL_STAIR',
};

/** Faces grouped by wall, pieces in order along the wall. */
function facesByWall(faces: readonly WallFace[]): Map<string, WallFace[]> {
  const out = new Map<string, WallFace[]>();
  for (const f of faces) out.set(f.wall_id, [...(out.get(f.wall_id) ?? []), f]);
  for (const list of out.values()) list.sort((a, b) => a.t0 - b.t0);
  return out;
}

/**
 * W1.06: a plan point in the wall's IFC frame. The wall is placed at node a with its x axis along
 * a to b and the plan's y mirrored, so a point is (distance along the wall from a, distance across
 * the wall in the mirrored frame).
 */
export function ifcWallFrame(w: Pick<WallGeom, 'a' | 'dir'>): (p: Point) => Point {
  return (p) => {
    const dx = p.x - w.a.x;
    const dy = p.y - w.a.y;
    return { x: dx * w.dir.x + dy * w.dir.y, y: dx * w.dir.y - dy * w.dir.x };
  };
}

export type IfcConnectionType = 'ATSTART' | 'ATEND' | 'ATPATH';

/** W1.06: a pair of walls meeting at one vertex, and where on each wall they meet. */
export interface WallConnection {
  vertex: string;
  a: { wall_id: string; type: IfcConnectionType };
  b: { wall_id: string; type: IfcConnectionType };
}

/** Every pair of different walls that meet at a vertex, in a stable order (by vertex, then wall
 * ids), from the analysis pieces. A wall's end at the vertex is ATSTART (node a), ATEND (node b)
 * or ATPATH (the vertex lies along it, a T). */
export function wallConnections(an: PlanAnalysis): WallConnection[] {
  const at = new Map<string, Map<string, IfcConnectionType>>();
  const note = (key: string, wallId: string) => {
    const g = an.walls.get(wallId);
    const p = an.vertexPoints.get(key);
    if (!g || !p) return;
    const near = (q: Point) => Math.hypot(q.x - p.x, q.y - p.y) < 1;
    const type: IfcConnectionType = near(g.a)
      ? 'ATSTART'
      : near(pointAt(g, g.length_mm))
        ? 'ATEND'
        : 'ATPATH';
    const walls = at.get(key) ?? new Map<string, IfcConnectionType>();
    walls.set(wallId, type);
    at.set(key, walls);
  };
  for (const e of an.pieces) {
    note(e.u, e.wall_id);
    note(e.v, e.wall_id);
  }
  const out: WallConnection[] = [];
  for (const key of [...at.keys()].sort()) {
    const walls = [...at.get(key)!.entries()].sort(([x], [y]) => (x < y ? -1 : x > y ? 1 : 0));
    for (let i = 0; i < walls.length; i++)
      for (let j = i + 1; j < walls.length; j++)
        out.push({
          vertex: key,
          a: { wall_id: walls[i]![0], type: walls[i]![1] },
          b: { wall_id: walls[j]![0], type: walls[j]![1] },
        });
  }
  return out;
}

export function planIfc(scene: PlanScene, o: PlanIfcOptions): string {
  const lines: string[] = [];
  let next = 1;
  const add = (body: string): string => {
    const id = `#${next++}`;
    lines.push(`${id}=${body};`);
    return id;
  };
  const pt3 = (x: number, y: number, z: number) =>
    add(`IFCCARTESIANPOINT((${real(x)},${real(y)},${real(z)}))`);
  const pt2 = (x: number, y: number) => add(`IFCCARTESIANPOINT((${real(x)},${real(y)}))`);
  const dir3 = (x: number, y: number, z: number) =>
    add(`IFCDIRECTION((${real(x)},${real(y)},${real(z)}))`);
  const zAxis = dir3(0, 0, 1);
  const xAxis = dir3(1, 0, 0);
  const origin = pt3(0, 0, 0);
  const worldPlace = add(`IFCAXIS2PLACEMENT3D(${origin},${zAxis},${xAxis})`);
  const ctx = add(`IFCGEOMETRICREPRESENTATIONCONTEXT($,'Model',3,1.E-05,${worldPlace},$)`);
  const body = add(
    `IFCGEOMETRICREPRESENTATIONSUBCONTEXT('Body','Model',*,*,*,*,${ctx},$,.MODEL_VIEW.,$)`,
  );
  const units = add(
    `IFCUNITASSIGNMENT((${add('IFCSIUNIT(*,.LENGTHUNIT.,.MILLI.,.METRE.)')},${add('IFCSIUNIT(*,.AREAUNIT.,$,.SQUARE_METRE.)')},${add('IFCSIUNIT(*,.PLANEANGLEUNIT.,$,.RADIAN.)')}))`,
  );
  const name = stepString(scene.name);
  const project = add(
    `IFCPROJECT('${ifcGuid('project')}',$,${name},${stepString('Tatva Plan Studio concept plan')},$,$,$,(${ctx}),${units})`,
  );
  const place = (rel: string | null, x = 0, y = 0, z = 0, dx = 1, dy = 0) =>
    add(
      `IFCLOCALPLACEMENT(${rel ?? '$'},${add(`IFCAXIS2PLACEMENT3D(${pt3(x, y, z)},${zAxis},${dir3(dx, dy, 0)})`)})`,
    );
  const sitePlace = place(null);
  const site = add(
    `IFCSITE('${ifcGuid('site')}',$,'Site',$,$,${sitePlace},$,$,.ELEMENT.,$,$,$,$,$)`,
  );
  const bldgPlace = place(sitePlace);
  const building = add(
    `IFCBUILDING('${ifcGuid('building')}',$,${name},$,$,${bldgPlace},$,$,.ELEMENT.,$,$,$)`,
  );
  add(`IFCRELAGGREGATES('${ifcGuid('agg:project')}',$,$,$,${project},(${site}))`);
  add(`IFCRELAGGREGATES('${ifcGuid('agg:site')}',$,$,$,${site},(${building}))`);

  /** A box shape: a rectangle profile (centred) extruded up, placed in the element's frame. */
  const box = (cx: number, cy: number, w: number, d: number, h: number, z0 = 0) => {
    const profPlace = add(`IFCAXIS2PLACEMENT2D(${pt2(cx, cy)},$)`);
    const prof = add(
      `IFCRECTANGLEPROFILEDEF(.AREA.,$,${profPlace},${real(Math.max(1, w))},${real(Math.max(1, d))})`,
    );
    const solidPlace = add(`IFCAXIS2PLACEMENT3D(${pt3(0, 0, z0)},$,$)`);
    const solid = add(
      `IFCEXTRUDEDAREASOLID(${prof},${solidPlace},${zAxis},${real(Math.max(1, h))})`,
    );
    return add(
      `IFCPRODUCTDEFINITIONSHAPE($,$,(${add(`IFCSHAPEREPRESENTATION(${body},'Body','SweptSolid',(${solid}))`)}))`,
    );
  };
  const prism = (poly: { x: number; y: number }[], h: number, z0 = 0) => {
    const pts = [...poly, poly[0]!].map((p) => pt2(p.x, p.y));
    const curve = add(`IFCPOLYLINE((${pts.join(',')}))`);
    const prof = add(`IFCARBITRARYCLOSEDPROFILEDEF(.AREA.,$,${curve})`);
    const solidPlace = add(`IFCAXIS2PLACEMENT3D(${pt3(0, 0, z0)},$,$)`);
    const solid = add(
      `IFCEXTRUDEDAREASOLID(${prof},${solidPlace},${zAxis},${real(Math.max(1, h))})`,
    );
    return add(
      `IFCPRODUCTDEFINITIONSHAPE($,$,(${add(`IFCSHAPEREPRESENTATION(${body},'Body','SweptSolid',(${solid}))`)}))`,
    );
  };
  /** W1.06: several outlines, each extruded from its own base, as one body (wall pieces, stair
   * treads and landings). */
  const prisms = (
    parts: readonly { poly: { x: number; y: number }[]; h: number; z0: number }[],
  ) => {
    const solids = parts.map(({ poly, h, z0 }) => {
      const pts = [...poly, poly[0]!].map((p) => pt2(p.x, p.y));
      const curve = add(`IFCPOLYLINE((${pts.join(',')}))`);
      const prof = add(`IFCARBITRARYCLOSEDPROFILEDEF(.AREA.,$,${curve})`);
      const solidPlace = add(`IFCAXIS2PLACEMENT3D(${pt3(0, 0, z0)},$,$)`);
      return add(`IFCEXTRUDEDAREASOLID(${prof},${solidPlace},${zAxis},${real(Math.max(1, h))})`);
    });
    return add(
      `IFCPRODUCTDEFINITIONSHAPE($,$,(${add(`IFCSHAPEREPRESENTATION(${body},'Body','SweptSolid',(${solids.join(',')}))`)}))`,
    );
  };
  const provenance = (
    key: string,
    elem: string,
    source: string,
    confidence: number | null,
    join?: 'resolved' | 'fallback',
  ) => {
    const props = [
      add(`IFCPROPERTYSINGLEVALUE('Source',$,IFCLABEL(${stepString(source)}),$)`),
      ...(confidence === null
        ? []
        : [add(`IFCPROPERTYSINGLEVALUE('Confidence',$,IFCREAL(${real(confidence)}),$)`)]),
      ...(join ? [add(`IFCPROPERTYSINGLEVALUE('Join',$,IFCLABEL('${join}'),$)`)] : []),
    ];
    const pset = add(
      `IFCPROPERTYSET('${ifcGuid(`pset:${key}`)}',$,'Pset_TatvaProvenance',$,(${props.join(',')}))`,
    );
    add(`IFCRELDEFINESBYPROPERTIES('${ifcGuid(`relpset:${key}`)}',$,$,$,(${elem}),${pset})`);
  };

  const storeys: string[] = [];
  for (const level of levelsByElevation(scene)) {
    const lp = focusLevel(scene, level.id);
    const an = analysePlan(lp);
    const H = levelWallHeight(scene, level.id).value_mm;
    const elev = level.elevation.value_mm;
    const sPlace = place(bldgPlace, 0, 0, elev);
    const storey = add(
      `IFCBUILDINGSTOREY('${ifcGuid(`storey:${level.id}`)}',$,${stepString(level.name)},$,$,${sPlace},$,$,.ELEMENT.,${real(elev)})`,
    );
    storeys.push(storey);
    const contained: string[] = [];

    // W1.06: the joined wall outlines of this level, the same build the drawings use (cached).
    const faces = facesByWall(wallFaces(lp, an).faces);
    const wallIds = new Map<string, string>();
    for (const w of an.walls.values()) {
      if (w.length_mm <= 0) continue;
      // Plan y grows down the sheet; IFC y grows up, so y is mirrored and the wall runs a to b.
      const wPlace = place(sPlace, w.a.x, -w.a.y, 0, w.dir.x, -w.dir.y);
      const pieces = faces.get(w.wall.id) ?? [];
      const shape = pieces.length
        ? prisms(pieces.map((f) => ({ poly: f.polygon.map(ifcWallFrame(w)), h: H, z0: 0 })))
        : box(w.length_mm / 2, 0, w.length_mm, w.wall.thickness_mm, H);
      const join = pieces.some((f) => f.fallback) ? 'fallback' : 'resolved';
      const wall = add(
        `IFCWALL('${ifcGuid(`wall:${level.id}:${w.wall.id}`)}',$,${stepString(`Wall ${w.wall.id}`)},$,$,${wPlace},${shape},$,${w.wall.kind === 'exterior' ? '.SOLIDWALL.' : '.PARTITIONING.'})`,
      );
      contained.push(wall);
      wallIds.set(w.wall.id, wall);
      provenance(
        `wall:${level.id}:${w.wall.id}`,
        wall,
        w.wall.length.source,
        w.wall.length.confidence,
        join,
      );
      for (const og of an.openings.filter((x) => x.wall?.wall.id === w.wall.id)) {
        const op = og.opening;
        const key = `${level.id}:${op.id}`;
        const oPlace = place(wPlace, op.offset_mm, 0, op.sill_mm);
        const hole = add(
          `IFCOPENINGELEMENT('${ifcGuid(`open:${key}`)}',$,${stepString(`Opening ${op.id}`)},$,$,${oPlace},${box(0, 0, op.width_mm, w.wall.thickness_mm + 20, op.height_mm)},$,.OPENING.)`,
        );
        add(`IFCRELVOIDSELEMENT('${ifcGuid(`void:${key}`)}',$,$,$,${wall},${hole})`);
        if (op.kind === 'opening') continue;
        const fPlace = place(oPlace);
        const fill =
          op.kind === 'door'
            ? add(
                `IFCDOOR('${ifcGuid(`door:${key}`)}',$,${stepString(`Door ${op.id}`)},$,$,${fPlace},${box(0, 0, op.width_mm, 40, op.height_mm)},$,${real(op.height_mm)},${real(op.width_mm)},.DOOR.,$,$)`,
              )
            : add(
                `IFCWINDOW('${ifcGuid(`window:${key}`)}',$,${stepString(`Window ${op.id}`)},$,$,${fPlace},${box(0, 0, op.width_mm, 60, op.height_mm)},$,${real(op.height_mm)},${real(op.width_mm)},.WINDOW.,$,$)`,
              );
        add(`IFCRELFILLSELEMENT('${ifcGuid(`fill:${key}`)}',$,$,$,${hole},${fill})`);
        contained.push(fill);
        provenance(`op:${key}`, fill, op.provenance.source, op.provenance.confidence);
      }
    }

    // W1.06: which walls meet at which corner, as IFC path connections.
    for (const c of wallConnections(an)) {
      const [a, b] = [wallIds.get(c.a.wall_id), wallIds.get(c.b.wall_id)];
      if (!a || !b) continue;
      add(
        `IFCRELCONNECTSPATHELEMENTS('${ifcGuid(`connect:${level.id}:${c.vertex}:${c.a.wall_id}:${c.b.wall_id}`)}',$,$,$,$,${a},${b},(),(),.${c.b.type}.,.${c.a.type}.)`,
      );
    }

    // W1.06: stairs going up from this level, from their treads and landings (spiral skipped).
    for (const st of [...stairsStartingOn(scene, level.id)].sort((a, b) =>
      a.id < b.id ? -1 : a.id > b.id ? 1 : 0,
    )) {
      const parts = stairSolids(st, scene.levels);
      if (!parts.length) continue;
      const shape = prisms(
        parts.map((p) => ({
          poly: p.polygon.map((q) => ({ x: q.x, y: -q.y })),
          h: p.z1 - p.z0,
          z0: p.z0,
        })),
      );
      contained.push(
        add(
          `IFCSTAIR('${ifcGuid(`stair:${level.id}:${st.id}`)}',$,${stepString(`Stair ${st.id}`)},$,$,${place(sPlace)},${shape},$,.${STAIR_TYPE[st.kind]}.)`,
        ),
      );
    }

    const spaces: string[] = [];
    for (const r of an.rooms) {
      if (!r.polygon || r.polygon.length < 3) continue;
      const poly = r.polygon.map((p) => ({ x: p.x, y: -p.y }));
      const key = `${level.id}:${r.room.id}`;
      const space = add(
        `IFCSPACE('${ifcGuid(`space:${key}`)}',$,${stepString(r.room.name)},$,$,${place(sPlace)},${prism(poly, H)},${stepString(r.room.type)},.ELEMENT.,.SPACE.,$)`,
      );
      spaces.push(space);
      const area = (r.net_area_mm2 ?? r.area_mm2) / 1_000_000;
      const q = add(`IFCQUANTITYAREA('NetFloorArea',$,$,${real(area)},$)`);
      const qset = add(
        `IFCELEMENTQUANTITY('${ifcGuid(`qset:${key}`)}',$,'Qto_SpaceBaseQuantities',$,$,(${q}))`,
      );
      add(`IFCRELDEFINESBYPROPERTIES('${ifcGuid(`relq:${key}`)}',$,$,$,(${space}),${qset})`);
      const slab = add(
        `IFCSLAB('${ifcGuid(`slab:${key}`)}',$,${stepString(`Floor of ${r.room.name}`)},$,$,${place(sPlace)},${prism(poly, IFC_SLAB_MM, -IFC_SLAB_MM)},$,.FLOOR.)`,
      );
      contained.push(slab);
    }
    if (spaces.length)
      add(
        `IFCRELAGGREGATES('${ifcGuid(`agg:storey:${level.id}`)}',$,$,$,${storey},(${spaces.join(',')}))`,
      );

    for (const b of furnitureBoxes(lp)) {
      const poly = [...b.polygon].map((p) => ({ x: p.x, y: -p.y }));
      const f = add(
        `IFCFURNISHINGELEMENT('${ifcGuid(`furn:${level.id}:${b.id}`)}',$,${stepString(b.label)},$,$,${place(sPlace)},${prism(poly, b.z1 - b.z0, b.z0)},$)`,
      );
      contained.push(f);
    }
    if (contained.length)
      add(
        `IFCRELCONTAINEDINSPATIALSTRUCTURE('${ifcGuid(`contain:${level.id}`)}',$,$,$,(${contained.join(',')}),${storey})`,
      );
  }
  if (storeys.length)
    add(`IFCRELAGGREGATES('${ifcGuid('agg:building')}',$,$,$,${building},(${storeys.join(',')}))`);

  const status =
    o.confirmed === false ? ' Not confirmed: the plan has not passed the confirm step.' : '';
  return [
    'ISO-10303-21;',
    'HEADER;',
    `FILE_DESCRIPTION(('ViewDefinition [ReferenceView]',${stepString(`${PLAN_PRECISION_SENTENCE}${status}`)}),'2;1');`,
    `FILE_NAME(${stepString(`${scene.name}.ifc`)},${stepString(o.generated_at.slice(0, 19))},(''),('Tatva'),'Tatva Plan Studio','Tatva Plan Studio','');`,
    "FILE_SCHEMA(('IFC4'));",
    'ENDSEC;',
    'DATA;',
    ...lines,
    'ENDSEC;',
    'END-ISO-10303-21;',
    '',
  ].join('\n');
}
