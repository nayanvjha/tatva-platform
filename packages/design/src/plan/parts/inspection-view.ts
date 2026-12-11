import {
  type GeometryBBoxMm,
  type InspectionReport,
  PART_PREVIEW_LABEL,
  type PartCheckReport,
  type PartFinding,
  type PartInspectionFinding,
  type PartInspectionRow,
  type PartInspectionSummary,
  type PartInspectionView,
  type PartSpec,
  type PlanScene,
} from '@tatva/contracts';
import {
  CHECK_STATUS_ORDER,
  findingStatus,
  partFindingSentence,
  partRuleLine,
} from '../checks-view';
import { analyticVolume, expectedBoxes, PART_CHECK_TOLERANCES, partChecks } from './checks';
import { PART_FAMILIES } from './commands';
import { declaredJoins, nearPairs, partPairKey } from './contacts';

/**
 * AHS-P03.3: the part checks of one piece made readable (doc 12 section 1, doc 20 layers 1 to 3).
 * Pure: it reads AHS-P02.8's `PartCheckReport` and the same inspection the checks read, and never
 * runs a second checker. Per part: its size (whole mm), volume, closed or not, the parts it shares
 * a face with and the parts it overlaps, from the same `contacts.ts` box sums and tolerances as G-06
 * and G-07. Every sentence is written by code from rule text (`checks-view.ts`, parts section).
 * The label "Geometry preview, not manufacturing-ready" travels with every view; a pass never says
 * a piece is strong, stable, buildable or safe (P5). Sculta lint is never read.
 */

/** Short part-id words a family generator uses, written out. */
const ID_WORDS: Readonly<Record<string, string>> = {
  fl: 'front left',
  fr: 'front right',
  bl: 'back left',
  br: 'back right',
  l: 'left',
  r: 'right',
  f: 'front',
  b: 'back',
  t: 'top',
};

/**
 * A part's name in plain words, from its id only (never member text): `leg_fl` is "Leg front
 * left", `drawer_1_box` "Drawer 1 box".
 */
export function partPlainName(partId: string): string {
  const words = partId
    .split('_')
    .filter(Boolean)
    .map((w) => ID_WORDS[w] ?? w)
    .join(' ');
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : 'Part';
}

const SUMMARY_WORDS: Readonly<Record<PartInspectionSummary, string>> = {
  pass: 'No problems found in the shape checks of this piece.',
  could_not_check:
    'The parts list and the plan were checked. The 3D preview of this piece has not been built yet, so its parts were not measured.',
  needs_attention: '',
};

/** The summary line: "1 thing to look at." or the pass and could-not-check words. */
export function partSummaryText(summary: PartInspectionSummary, count: number): string {
  if (summary !== 'needs_attention') return SUMMARY_WORDS[summary];
  return count === 1 ? '1 thing to look at.' : `${count} things to look at.`;
}

/** The three words of one piece, from its report status and its own findings. */
export function partSummary(
  status: PartCheckReport['status'],
  findings: readonly PartFinding[],
): PartInspectionSummary {
  if (findings.some((f) => f.severity !== 'info')) return 'needs_attention';
  return status === 'pass' ? 'pass' : 'could_not_check';
}

const sizeOf = (b: GeometryBBoxMm): [number, number, number] =>
  [0, 1, 2].map((i) => Math.max(0, Math.round(b[1][i]! - b[0][i]!))) as [number, number, number];

/** The per-part rows: from the inspection when given, else from the spec's own boxes. */
function partRows(spec: PartSpec, inspection: InspectionReport | null): PartInspectionRow[] {
  const T = PART_CHECK_TOLERANCES;
  const byId = new Map(spec.parts.map((p) => [p.id, p]));
  const measured = new Map(inspection?.parts.map((p) => [p.part_id, p]) ?? []);
  const boxes: (readonly [string, GeometryBBoxMm])[] = inspection
    ? inspection.parts.filter((p) => byId.has(p.part_id)).map((p) => [p.part_id, p.bbox_mm])
    : [...expectedBoxes(spec)];
  const joints = new Set(
    declaredJoins(
      PART_FAMILIES.get(spec.family)?.joins,
      boxes.map(([id]) => id),
    )
      .filter((j) => j.kind === 'joint')
      .map((j) => partPairKey(j.a, j.b)),
  );
  const contacts = new Map<string, string[]>(boxes.map(([id]) => [id, []]));
  const overlaps = new Map<string, PartInspectionRow['intersections']>(
    boxes.map(([id]) => [id, []]),
  );
  for (const { a, b, meeting } of nearPairs(boxes, T.contact_gap_mm, T.contact_gap_mm)) {
    if (meeting.face_contact) {
      contacts.get(a)!.push(b);
      contacts.get(b)!.push(a);
    }
    if (meeting.intersection_mm3 > T.intersection_mm3) {
      const joint = joints.has(partPairKey(a, b));
      const v = meeting.intersection_mm3;
      overlaps.get(a)!.push({ part_id: b, volume_mm3: v, joint });
      overlaps.get(b)!.push({ part_id: a, volume_mm3: v, joint });
    }
  }
  return boxes.map(([id, box]) => {
    const part = byId.get(id)!;
    const got = measured.get(id);
    return {
      part_id: id,
      name: partPlainName(id),
      role: part.role,
      size_mm: sizeOf(box),
      volume_mm3: got ? got.volume_mm3 : analyticVolume(part),
      watertight: got
        ? got.watertight && got.non_manifold_edges === 0 && got.boundary_edges === 0
        : null,
      contacts: contacts.get(id)!,
      intersections: overlaps.get(id)!,
    };
  });
}

const STATUS_RANK = new Map(CHECK_STATUS_ORDER.map((s, i) => [s, i]));

/**
 * `inspectionView(report, inspection, spec)`: one piece's view. `report` is the `partChecks`
 * report that names the piece (its findings for other pieces are ignored); `inspection` is the
 * one the report read, or null when no preview of this spec was built. Findings are listed worst
 * first, in report order within a status.
 */
export function inspectionView(
  report: PartCheckReport,
  inspection: InspectionReport | null,
  spec: PartSpec,
  objectId: string,
): PartInspectionView {
  const piece = report.pieces.find((p) => p.object_id === objectId);
  const own = report.findings.filter((f) => f.object_id === objectId);
  const summary = partSummary(piece?.status ?? 'incomplete', own);
  const findings: PartInspectionFinding[] = own
    .map((f, i) => ({ f, i, status: findingStatus(f) }))
    .sort((x, y) => STATUS_RANK.get(x.status)! - STATUS_RANK.get(y.status)! || x.i - y.i)
    .map(({ f, status }) => ({
      id: f.id,
      rule_id: f.rule_id,
      layer: f.layer,
      severity: f.severity,
      status: status === 'not_checked' ? 'needs_attention' : status,
      part_id: f.part_id,
      other_part_id: f.other_part_id,
      measured: f.measured,
      allowed: f.allowed,
      unit: f.unit,
      basis: f.basis,
      sentence: partFindingSentence(f, partPlainName).slice(0, 240),
      rule_line: partRuleLine(f).slice(0, 240),
    }));
  return {
    object_id: objectId,
    summary,
    summary_text: partSummaryText(summary, own.filter((f) => f.severity !== 'info').length),
    label: PART_PREVIEW_LABEL,
    checks_version: report.checks_version,
    measured_from: inspection ? 'preview' : 'spec',
    layers: piece?.layers ?? [],
    parts: partRows(spec, inspection),
    findings,
  };
}

/**
 * The views of the named pieces of one plan version that carry a part spec, by object id. Runs
 * `partChecks` in groups of 20 (its report holds at most 20 pieces), so a plan with more pieces
 * loses none. `inspections` are the built previews' inspections of each piece's current spec.
 */
export function pieceInspectionViews(
  scene: PlanScene,
  objectIds: readonly string[],
  inspections: Readonly<Record<string, InspectionReport | null | undefined>> = {},
): Map<string, PartInspectionView> {
  const out = new Map<string, PartInspectionView>();
  const ids = objectIds.filter((id) => scene.furniture.some((f) => f.id === id && f.part_spec));
  for (let i = 0; i < ids.length; i += 20) {
    const group = ids.slice(i, i + 20);
    const report = partChecks({ scene, objectIds: group, inspections });
    for (const id of group) {
      const spec = scene.furniture.find((f) => f.id === id)!.part_spec!;
      out.set(id, inspectionView(report, inspections[id] ?? null, spec, id));
    }
  }
  return out;
}
