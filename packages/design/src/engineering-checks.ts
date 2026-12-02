import {
  ENGINEERING_METHOD_VERSIONS,
  ENGINEERING_SOURCED,
  type DesignSceneAny,
  type EngineeringCheckStatus,
  type EngineeringInput,
  type EngineeringInputSource,
  type EngineeringMethodId,
  type EngineeringResult,
  type EngineeringRuleFinding,
  type EngineeringSubjectKind,
  type FurnitureParameter,
  type FurnitureSpecCategory,
  type FurnitureStoredValue,
  type MeasurementState,
  type MemberCheckItem,
  type SceneObject,
  type ShelfMaterial,
} from '@tatva/contracts';
import { beamSsUdlDeflection } from './beam';
import { furnitureParameterCheck } from './furniture-spec';
import { libraryMaterial } from './library';
import { RULES_VERSION } from './rules';
import { BENCH_ASSUMPTIONS, SEAT_PANELS, seatSpan, type SeatPanel } from './sizing';
import { ENGINE, validateScene } from './validate';

/**
 * AI3-10 (42/05 sections 3 and 5): Tatva's engineering checks, as pure functions. The API reads the
 * project (the room made from it, its furniture specs) and the member's typed items, runs these and
 * stores one `validation_records` row per outcome.
 *
 * Every figure is computed here from inputs that each carry a source (P3, P8). Constants come from
 * TATVA-DOCS/27 doc 07 and doc 06 with their reference; they are Tatva assumptions or secondary
 * sources, and every method is `draft` until an engineer approves it (D-AI2-08). So:
 * - a missing input makes the outcome `incomplete` and the figure is not computed;
 * - an estimate or a Tatva AI proposal can show a problem (`fail`) but never a `pass`
 *   (the outcome is then `incomplete`, naming that input);
 * - joints, fatigue, fixings into a wall and anything structural in a building are never computed;
 *   they are "needs an engineer".
 */

/** Stored on every record with the git release (the API adds it). */
export const ENGINEERING_CHECKS_CODE = `checks-1+${ENGINE}+${RULES_VERSION}`;

export interface EngineeringOutcome {
  subject_kind: EngineeringSubjectKind;
  subject_id: string | null;
  subject_ref: string | null;
  subject_label: string;
  subject_version: number | null;
  layer: 3 | 4;
  method_id: EngineeringMethodId;
  method_version: string;
  status: EngineeringCheckStatus;
  needs_engineer: boolean;
  inputs: EngineeringInput[];
  missing: string[];
  result: EngineeringResult;
}

// ---- Method values, each with where it comes from -------------------------------------------------

const DOC07 = 'TATVA-DOCS/27 doc 07';

/** Board stiffness E in MPa (doc 07 section 4.2 table; the plywood and MDF values are IS minimums). */
export const SHELF_MATERIAL_E: Readonly<Record<ShelfMaterial, { e_mpa: number; ref: string }>> = {
  plywood_mr: { e_mpa: 4_000, ref: `IS 303:1989 Amd 4 minimum (secondary), ${DOC07} section 4.2` },
  plywood_bwr: { e_mpa: 5_000, ref: `IS 303 BWR minimum (secondary), ${DOC07} section 4.2` },
  mdf: { e_mpa: 2_500, ref: `IS 12406:2003 minimum, ${DOC07} section 4.2` },
  teak: { e_mpa: 12_280, ref: `Wood Database, ${DOC07} section 4.2` },
  rubberwood: { e_mpa: 9_070, ref: `${DOC07} section 4.2` },
  sheesham: { e_mpa: 9_300, ref: `PROTA lower bound, ${DOC07} section 4.2` },
};

/** Shelf method values (doc 07 sections 4.3 and 4.4). */
export const SHELF_METHOD = {
  /** About 40 kg of books (392 N) spread over a 900 by 300 mm shelf, as a load per area. */
  books_n_per_mm2: 392 / (900 * 300),
  books_ref: `Tatva assumption: about 40 kg of books on a 900 by 300 mm shelf, ${DOC07} section 4.3`,
  creep_factor: 1.5,
  creep_ref: `Fine Woodworking note (secondary, F31), ${DOC07} section 4.3`,
  limit_ratio: 300,
  limit_ref: `Tatva assumption, span / 300 after creep, ${DOC07} section 4.4`,
} as const;

/** Tip-over: a storage unit taller than about twice its depth needs anchoring (doc 07 5, doc 06). */
export const STORAGE_TIP_METHOD = {
  max_ratio: 2,
  ref: `Tatva assumption: height above about twice the depth needs wall anchoring, ${DOC07} section 5 rule 2`,
} as const;

/** Chair base: an edge load on a seat that overhangs its feet (doc 07 section 5 rule 3). */
export const CHAIR_BASE_METHOD = {
  edge_load_n: 1_112,
  edge_load_ref: `ADA 2010 s903.6 bench load (verified F7, used as a published figure), ${DOC07} section 5 rule 3`,
  g: 9.81,
} as const;

const BENCH_REF = `${BENCH_ASSUMPTIONS.source}; ${DOC07} section 4.2`;

// ---- Helpers --------------------------------------------------------------------------------------

const r1 = (x: number) => Math.round(x * 10) / 10;
const r2 = (x: number) => Math.round(x * 100) / 100;

function input(
  key: string,
  label: string,
  value: number | string | null,
  unit: EngineeringInput['unit'],
  source: EngineeringInputSource | null,
  ref: string | null = null,
): EngineeringInput {
  return {
    key,
    label,
    value,
    unit,
    source: value === null ? null : source,
    ref: ref ? ref.slice(0, 200) : null,
  };
}

const isMissing = (i: EngineeringInput) => i.value === null || i.source === null;
const isWeak = (i: EngineeringInput) => !isMissing(i) && !ENGINEERING_SOURCED.includes(i.source!);

const emptyResult = (note: string): EngineeringResult => ({
  value: null,
  limit: null,
  unit: null,
  formula: null,
  note,
  findings: [],
});

interface Subject {
  subject_kind: EngineeringSubjectKind;
  subject_id: string | null;
  subject_ref: string | null;
  subject_label: string;
  subject_version: number | null;
}

/**
 * The common rule: missing inputs stop the figure; then `compute` gives the figure and whether it is
 * within the limit; a figure within the limit on an estimate or a proposal is still `incomplete`.
 */
function settle(
  subject: Subject,
  method: EngineeringMethodId,
  inputs: EngineeringInput[],
  needsEngineer: boolean,
  compute: () => { ok: boolean; result: EngineeringResult },
): EngineeringOutcome {
  const base = {
    ...subject,
    subject_label: subject.subject_label.slice(0, 80),
    layer: 4 as const,
    method_id: method,
    method_version: ENGINEERING_METHOD_VERSIONS[method],
    needs_engineer: needsEngineer,
    inputs,
  };
  const missing = inputs.filter(isMissing).map((i) => i.label);
  if (missing.length > 0) {
    return {
      ...base,
      status: 'incomplete',
      missing,
      result: emptyResult('Some inputs are missing, so Tatva did not work this out.'),
    };
  }
  const weak = inputs.filter(isWeak).map((i) => i.label);
  const { ok, result } = compute();
  if (!ok) return { ...base, status: 'fail', missing: weak, result };
  if (weak.length > 0) {
    return {
      ...base,
      status: 'incomplete',
      missing: weak,
      result: {
        ...result,
        note: `${result.note} Some sizes are estimates or Tatva AI proposals, so this cannot count until they are measured or given.`.slice(
          0,
          400,
        ),
      },
    };
  }
  return { ...base, status: 'pass', missing: [], result };
}

// ---- The indicators -------------------------------------------------------------------------------

export interface ShelfCheckInput {
  span: { value: number | null; source: EngineeringInputSource | null };
  thickness: { value: number | null; source: EngineeringInputSource | null };
  material: ShelfMaterial | null;
  mounting: 'both_ends' | 'floating';
}

/** Shelf sag (`beam.ss.udl@1`): books as a load per area, so the shelf's depth cancels out. */
export function shelfSagIndicator(subject: Subject, s: ShelfCheckInput): EngineeringOutcome {
  const m = s.material ? SHELF_MATERIAL_E[s.material] : null;
  const floating = s.mounting === 'floating';
  const inputs = [
    input('span_mm', 'Span between supports', s.span.value, 'mm', s.span.source),
    input('thickness_mm', 'Board thickness', s.thickness.value, 'mm', s.thickness.source),
    input('e_mpa', 'Board stiffness (E)', m ? m.e_mpa : null, 'mpa', 'method', m?.ref ?? null),
    input(
      'load_n_per_mm2',
      'Books load per area',
      r2(SHELF_METHOD.books_n_per_mm2 * 1e4) / 1e4,
      'n_per_mm2',
      'method',
      SHELF_METHOD.books_ref,
    ),
    input(
      'creep',
      'Creep allowance',
      SHELF_METHOD.creep_factor,
      'ratio',
      'method',
      SHELF_METHOD.creep_ref,
    ),
    input(
      'limit',
      'Limit (span over)',
      SHELF_METHOD.limit_ratio,
      'ratio',
      'method',
      SHELF_METHOD.limit_ref,
    ),
    input('mounting', 'Mounting', floating ? 'floating' : 'both ends', 'text', 'member'),
  ];
  return settle(subject, 'beam.ss.udl', inputs, floating, () => {
    const L = s.span.value!;
    const h = s.thickness.value!;
    const e = m!.e_mpa;
    const q = SHELF_METHOD.books_n_per_mm2;
    // Per millimetre of shelf depth: w = q x 1 mm, I = 1 x h^3 / 12 (the depth cancels out).
    const sag =
      beamSsUdlDeflection({ w_n_per_mm: q, span_mm: L, e_mpa: e, i_mm4: h ** 3 / 12 }) *
      SHELF_METHOD.creep_factor;
    const limit = L / SHELF_METHOD.limit_ratio;
    const ok = sag <= limit;
    const fixing = floating
      ? ' A floating shelf hangs on hidden fixings: the fixing and the wall need an engineer or the maker’s data.'
      : '';
    return {
      ok,
      result: {
        value: r1(sag),
        limit: r1(limit),
        unit: 'mm',
        formula: `5 × w × L⁴ / (384 × E × I) × ${SHELF_METHOD.creep_factor}, w = ${r2(q * 1e4) / 1e4} N/mm per mm of depth, L = ${L} mm, E = ${e} MPa, I = ${h}³ / 12 per mm of depth`,
        note: (ok
          ? `Sag with books is about ${r1(sag)} mm, inside the Tatva limit of ${r1(limit)} mm.${fixing}`
          : `Sag with books is about ${r1(sag)} mm, over the Tatva limit of ${r1(limit)} mm. Shorten the span with a divider, add a front lip, use a thicker board or a stiffer material.${fixing}`
        ).slice(0, 400),
        findings: [],
      },
    };
  });
}

/** Bench seat sag: the bench sizing's own `seatSpan`, now recorded as `beam.ss.udl@1`. */
export function benchSeatIndicator(
  subject: Subject,
  b: {
    length: { value: number; source: EngineeringInputSource };
    depth: { value: number; source: EngineeringInputSource };
    materialId: string | null;
  },
): EngineeringOutcome {
  const panel: SeatPanel =
    libraryMaterial(b.materialId)?.family === 'wood' ? 'solid_wood' : 'board';
  const p = SEAT_PANELS[panel];
  const people = Math.max(1, Math.floor(b.length.value / BENCH_ASSUMPTIONS.seat_width_tight_mm));
  const inputs = [
    input('length_mm', 'Bench length', b.length.value, 'mm', b.length.source),
    input('depth_mm', 'Seat depth', b.depth.value, 'mm', b.depth.source),
    input(
      'thickness_mm',
      'Seat board thickness',
      p.thickness_mm,
      'mm',
      'method',
      `${p.label}, ${BENCH_REF}`,
    ),
    input('e_mpa', 'Board stiffness (E)', p.e_mpa, 'mpa', 'method', BENCH_REF),
    input(
      'load_n',
      'Load per seated person',
      BENCH_ASSUMPTIONS.load_per_person_n,
      'n',
      'method',
      BENCH_REF,
    ),
    input(
      'people',
      'People seated',
      people,
      'count',
      'method',
      'Bench length over the tight seat width',
    ),
  ];
  return settle(subject, 'beam.ss.udl', inputs, false, () => {
    const s = seatSpan(b.length.value, b.depth.value, panel, people);
    return {
      ok: s.ok,
      result: {
        value: s.deflection_mm,
        limit: s.limit_mm,
        unit: 'mm',
        formula: s.formula.slice(0, 400),
        note: s.ok
          ? `Seat sag is about ${s.deflection_mm} mm, inside the Tatva limit of ${s.limit_mm} mm.`
          : `Seat sag is about ${s.deflection_mm} mm, over the Tatva limit of ${s.limit_mm} mm.${s.needs_centre_leg ? ' A centre leg brings it inside.' : ' Add an apron or a thicker seat.'}`,
        findings: [],
      },
    };
  });
}

/** Storage tipping (`storage.tip.ratio@1`): taller than twice the depth means anchor to the wall. */
export function storageTipIndicator(
  subject: Subject,
  s: {
    height: { value: number | null; source: EngineeringInputSource | null };
    depth: { value: number | null; source: EngineeringInputSource | null };
  },
): EngineeringOutcome {
  const inputs = [
    input('height_mm', 'Height', s.height.value, 'mm', s.height.source),
    input('depth_mm', 'Depth', s.depth.value, 'mm', s.depth.source),
    input(
      'max_ratio',
      'Height over depth limit',
      STORAGE_TIP_METHOD.max_ratio,
      'ratio',
      'method',
      STORAGE_TIP_METHOD.ref,
    ),
  ];
  return settle(subject, 'storage.tip.ratio', inputs, false, () => {
    const ratio = s.height.value! / s.depth.value!;
    const ok = ratio <= STORAGE_TIP_METHOD.max_ratio;
    return {
      ok,
      result: {
        value: r2(ratio),
        limit: STORAGE_TIP_METHOD.max_ratio,
        unit: 'ratio',
        formula: `${s.height.value} mm / ${s.depth.value} mm`,
        note: ok
          ? `Height is ${r2(ratio)} times the depth, inside the Tatva limit of ${STORAGE_TIP_METHOD.max_ratio}.`
          : `Height is ${r2(ratio)} times the depth. Anchor it to the wall.`,
        findings: [],
      },
    };
  });
}

/**
 * Chair base (`chair.base.overhang@1`): a seat that overhangs its feet tips when someone sits on
 * the edge unless the chair's own weight holds it. No overhang: within the limit. An overhang needs
 * the chair's mass: tips when edge load x overhang > weight x half the base.
 */
export function chairBaseIndicator(
  subject: Subject,
  c: {
    seatWidth: { value: number | null; source: EngineeringInputSource | null };
    seatDepth: { value: number | null; source: EngineeringInputSource | null };
    baseWidth: { value: number | null; source: EngineeringInputSource | null };
    baseDepth: { value: number | null; source: EngineeringInputSource | null };
    massKg: { value: number | null; source: EngineeringInputSource | null };
  },
): EngineeringOutcome {
  const geometry = [
    input('seat_width_mm', 'Seat width', c.seatWidth.value, 'mm', c.seatWidth.source),
    input('seat_depth_mm', 'Seat depth', c.seatDepth.value, 'mm', c.seatDepth.source),
    input(
      'base_width_mm',
      'Base width (outside of the feet)',
      c.baseWidth.value,
      'mm',
      c.baseWidth.source,
    ),
    input(
      'base_depth_mm',
      'Base depth (outside of the feet)',
      c.baseDepth.value,
      'mm',
      c.baseDepth.source,
    ),
    input(
      'edge_load_n',
      'Edge load',
      CHAIR_BASE_METHOD.edge_load_n,
      'n',
      'method',
      CHAIR_BASE_METHOD.edge_load_ref,
    ),
  ];
  const known = geometry.every((i) => !isMissing(i));
  const overhang = known
    ? Math.max(
        0,
        (c.seatWidth.value! - c.baseWidth.value!) / 2,
        (c.seatDepth.value! - c.baseDepth.value!) / 2,
      )
    : null;
  // The mass is only needed when the seat overhangs its feet.
  const inputs =
    overhang !== null && overhang > 0
      ? [...geometry, input('mass_kg', 'Chair mass', c.massKg.value, 'kg', c.massKg.source)]
      : geometry;
  return settle(subject, 'chair.base.overhang', inputs, false, () => {
    const o = overhang!;
    if (o === 0) {
      return {
        ok: true,
        result: {
          value: 0,
          limit: 0,
          unit: 'mm',
          formula: 'max(0, (seat - base) / 2) for width and depth',
          note: 'The seat sits inside its feet, so an edge load does not tip it in this indicator.',
          findings: [],
        },
      };
    }
    const half = Math.min(c.baseWidth.value!, c.baseDepth.value!) / 2;
    const tipping = CHAIR_BASE_METHOD.edge_load_n * o;
    const holding = c.massKg.value! * CHAIR_BASE_METHOD.g * half;
    const ok = tipping <= holding;
    return {
      ok,
      result: {
        value: r1(o),
        limit: r1((holding / CHAIR_BASE_METHOD.edge_load_n) * 10) / 10,
        unit: 'mm',
        formula: `${CHAIR_BASE_METHOD.edge_load_n} N × ${r1(o)} mm against ${c.massKg.value} kg × ${CHAIR_BASE_METHOD.g} × ${r1(half)} mm`,
        note: ok
          ? `The seat overhangs its feet by ${r1(o)} mm; the chair’s weight holds it in this indicator.`
          : `The seat overhangs its feet by ${r1(o)} mm; an edge load can tip it. Move the feet out or make the seat smaller.`,
        findings: [],
      },
    };
  });
}

// ---- Rule checks (layer 3) ------------------------------------------------------------------------

const stateSource = (s: MeasurementState | undefined): EngineeringInputSource =>
  s === 'site_verified' ? 'measured' : 'estimate';

/** The room's rule check: the editor's own validator, recorded with its rules version. */
export function roomRulesRecord(subject: Subject, scene: DesignSceneAny): EngineeringOutcome {
  const room = scene.room;
  const inputs = [
    input('width_mm', 'Room width', room.width.value_mm, 'mm', stateSource(room.width.state)),
    input('depth_mm', 'Room depth', room.depth.value_mm, 'mm', stateSource(room.depth.state)),
  ];
  const report = validateScene(scene);
  const findings: EngineeringRuleFinding[] = report.findings.slice(0, 60).map((f) => ({
    rule_id: f.rule_id.slice(0, 40),
    severity: f.severity,
    message: f.message.slice(0, 400),
  }));
  const out = settle(subject, 'rules.scene', inputs, false, () => ({
    ok: report.errors === 0,
    result: {
      value: report.errors,
      limit: 0,
      unit: 'count',
      formula: `${report.engine}, ${report.rules_version}`,
      note:
        report.errors === 0
          ? `No blocking rule finding; ${report.warnings} to look at.`
          : `${report.errors} blocking rule ${report.errors === 1 ? 'finding' : 'findings'} and ${report.warnings} to look at.`,
      findings,
    },
  }));
  return { ...out, layer: 3, result: { ...out.result, findings } };
}

const PARAM_SOURCE = (origin: FurnitureStoredValue['origin']): EngineeringInputSource =>
  origin === 'specified' ? 'member' : 'proposal';

/** A furniture spec's rule check: the AI3-09 parameter check (missing list and range rules). */
export function furnitureRulesRecord(
  subject: Subject,
  spec: { category: FurnitureSpecCategory; values: readonly FurnitureStoredValue[] },
): EngineeringOutcome {
  const check = furnitureParameterCheck({ category: spec.category, values: spec.values });
  const findings: EngineeringRuleFinding[] = check.values
    .filter((v) => v.rule && v.range && v.range !== 'within')
    .map((v) => ({
      rule_id: v.rule!.rule_id,
      severity: 'warning' as const,
      message: `${v.label} is ${v.range} the Tatva range${v.rule!.assumption ? ' (a Tatva assumption)' : ''}.`,
    }));
  const inputs = check.values.map((v) =>
    input(v.parameter, v.label, v.value, v.unit, PARAM_SOURCE(v.origin)),
  );
  const missing = check.missing.map((m) => m.label);
  const status: EngineeringCheckStatus =
    missing.length > 0
      ? 'incomplete'
      : findings.length > 0
        ? 'fail'
        : inputs.some(isWeak)
          ? 'incomplete'
          : 'pass';
  return {
    ...subject,
    subject_label: subject.subject_label.slice(0, 80),
    layer: 3,
    method_id: 'rules.furniture',
    method_version: ENGINEERING_METHOD_VERSIONS['rules.furniture'],
    status,
    needs_engineer: false,
    inputs: inputs.slice(0, 20),
    missing: [
      ...missing,
      ...(missing.length === 0 ? inputs.filter(isWeak).map((i) => i.label) : []),
    ].slice(0, 20),
    result: {
      value: findings.length,
      limit: 0,
      unit: 'count',
      formula: null,
      note:
        missing.length > 0
          ? `${missing.length} required ${missing.length === 1 ? 'value is' : 'values are'} missing before it can be made. Joints and strength need the maker’s test data.`
          : 'Joints and strength need the maker’s test data.',
      findings,
    },
  };
}

// ---- One run --------------------------------------------------------------------------------------

export interface EngineeringRoomInput {
  designProjectId: string;
  version: number;
  title: string;
  scene: DesignSceneAny;
}

export interface EngineeringSpecInput {
  id: string;
  version: number;
  title: string;
  category: FurnitureSpecCategory;
  values: readonly FurnitureStoredValue[];
}

const BENCH = new Set<SceneObject['category']>(['bench']);
const TALL_STORAGE = new Set<SceneObject['category']>(['wardrobe', 'dresser']);
const MAX_PIECES = 40;
const MAX_SPECS = 12;

/** A piece placed from a concept picture has estimated sizes; a library piece has template sizes. */
const pieceSource = (o: SceneObject): EngineeringInputSource =>
  /^concept-\d{1,2}$/.test(o.id) ? 'estimate' : 'template';

const valueOf = (values: readonly FurnitureStoredValue[], p: FurnitureParameter) => {
  const v = values.find((x) => x.parameter === p && typeof x.value === 'number');
  return v
    ? { value: v.value as number, source: PARAM_SOURCE(v.origin) }
    : { value: null, source: null };
};

const NONE = { value: null, source: null };

function memberItem(item: MemberCheckItem, index: number): EngineeringOutcome {
  const fallback = { shelf: 'Shelf', storage: 'Storage unit', chair: 'Chair' }[item.kind];
  const subject: Subject = {
    subject_kind: 'member_item',
    subject_id: null,
    subject_ref: `item-${index + 1}`,
    subject_label: item.label ?? `${fallback} ${index + 1}`,
    subject_version: null,
  };
  const given = (v: number | undefined) =>
    v === undefined ? NONE : { value: v, source: 'member' as const };
  if (item.kind === 'shelf') {
    return shelfSagIndicator(subject, {
      span: given(item.span_mm),
      thickness: given(item.thickness_mm),
      material: item.material,
      mounting: item.mounting,
    });
  }
  if (item.kind === 'storage') {
    return storageTipIndicator(subject, {
      height: given(item.height_mm),
      depth: given(item.depth_mm),
    });
  }
  return chairBaseIndicator(subject, {
    seatWidth: given(item.seat_width_mm),
    seatDepth: given(item.seat_depth_mm),
    baseWidth: given(item.base_width_mm),
    baseDepth: given(item.base_depth_mm),
    massKg: given(item.mass_kg),
  });
}

/**
 * Every check of one validate call, in a fixed order: the room's rules, its benches and tall
 * storage, each furniture spec's rules and indicator, then the member's typed items.
 */
export function runEngineeringChecks(input: {
  room: EngineeringRoomInput | null;
  specs: readonly EngineeringSpecInput[];
  items: readonly MemberCheckItem[];
}): EngineeringOutcome[] {
  const out: EngineeringOutcome[] = [];
  const room = input.room;
  if (room) {
    const roomSubject: Subject = {
      subject_kind: 'room',
      subject_id: room.designProjectId,
      subject_ref: null,
      subject_label: room.title,
      subject_version: room.version,
    };
    out.push(roomRulesRecord(roomSubject, room.scene));
    const pieces = (room.scene.objects ?? []).filter(
      (o) => BENCH.has(o.category) || TALL_STORAGE.has(o.category),
    );
    for (const o of pieces.slice(0, MAX_PIECES)) {
      const subject: Subject = {
        subject_kind: 'room_piece',
        subject_id: room.designProjectId,
        subject_ref: o.id.slice(0, 80),
        subject_label: o.label,
        subject_version: room.version,
      };
      const source = pieceSource(o);
      if (BENCH.has(o.category)) {
        out.push(
          benchSeatIndicator(subject, {
            length: { value: o.width_mm, source },
            depth: { value: o.depth_mm, source },
            materialId: o.material_id,
          }),
        );
      } else {
        out.push(
          storageTipIndicator(subject, {
            height: { value: o.height_mm, source },
            depth: { value: o.depth_mm, source },
          }),
        );
      }
    }
  }
  for (const spec of input.specs.slice(0, MAX_SPECS)) {
    const subject: Subject = {
      subject_kind: 'furniture_spec',
      subject_id: spec.id,
      subject_ref: null,
      subject_label: spec.title,
      subject_version: spec.version,
    };
    out.push(furnitureRulesRecord(subject, spec));
    if (spec.category === 'wardrobe') {
      out.push(
        storageTipIndicator(subject, {
          height: valueOf(spec.values, 'overall_height'),
          depth: valueOf(spec.values, 'overall_depth'),
        }),
      );
    } else if (spec.category === 'chair') {
      // A spec has no foot positions, so the base is missing until the member types it.
      out.push(
        chairBaseIndicator(subject, {
          seatWidth: valueOf(spec.values, 'seat_width'),
          seatDepth: valueOf(spec.values, 'seat_depth'),
          baseWidth: NONE,
          baseDepth: NONE,
          massKg: NONE,
        }),
      );
    }
  }
  input.items.slice(0, 10).forEach((item, i) => out.push(memberItem(item, i)));
  return out;
}

/** The summary the Checks panel shows. */
export function summariseEngineeringChecks(
  outcomes: readonly { status: EngineeringCheckStatus; needs_engineer: boolean }[],
) {
  return {
    pass: outcomes.filter((o) => o.status === 'pass').length,
    fail: outcomes.filter((o) => o.status === 'fail').length,
    incomplete: outcomes.filter((o) => o.status === 'incomplete').length,
    needs_engineer: outcomes.filter((o) => o.needs_engineer).length,
  };
}
