import { FURNITURE_PARAMETER_INFO, type PartSpec, type PlanScene } from '@tatva/contracts';
import { comparePlanParts } from '../compare';
import { pieceLength, simpleUnits, type SimpleUnits } from '../display-units';
import { PART_FAMILIES } from './commands';
import { partDisplayName } from './name-map';

/**
 * AHS-P03.6: the undo toast's words for a step that changed modelled pieces, written by code from
 * `comparePlanParts` (so from `diffPartSpecs`), with lengths in the plan's own units
 * (`pieceLength`): "Table height 450 mm to 500 mm, leg section 50 mm to 35 mm". The envelope
 * (the piece's real size) gives length, depth and height; parts added or removed are named; other
 * changed params follow. At most `PART_SUMMARY_MAX` phrases per piece, then "and N more". Null
 * when no piece's spec changed, so the caller keeps its own summary.
 */
export const PART_SUMMARY_MAX = 3;

const AXES = ['length', 'depth', 'height'] as const;
/** Params the envelope already reports, so they are not said twice. */
const ENVELOPE_PARAMS = new Set([
  'overall_width',
  'overall_depth',
  'overall_height',
  'table_height',
]);

const paramLabel = (k: string): string =>
  (FURNITURE_PARAMETER_INFO[k as keyof typeof FURNITURE_PARAMETER_INFO]?.label ?? k)
    .replace(/_/g, ' ')
    .toLowerCase();

/**
 * The params as the generator read them (defaults filled), so a default that changed reads
 * "50 mm to 35 mm", not "set to 35 mm". The stored params when that generator is not current.
 */
function resolved(spec: PartSpec): Record<string, unknown> {
  const gen = PART_FAMILIES.get(spec.family);
  if (!gen || gen.version !== spec.family_version) return spec.params;
  return gen.resolve(spec.params).params ?? spec.params;
}

function phrases(before: PartSpec | undefined, after: PartSpec | undefined, u: SimpleUnits) {
  const len = (mm: number) => pieceLength(mm, u);
  if (!before) return ['made of parts'];
  if (!after) return ['parts removed'];
  const out: string[] = [];
  const axisChanged = new Set<number>();
  AXES.forEach((name, i) => {
    const a = before.envelope[i]!;
    const b = after.envelope[i]!;
    if (a !== b) {
      axisChanged.add(i);
      out.push(`${name} ${len(a)} to ${len(b)}`);
    }
  });
  const was = new Set(before.parts.map((p) => p.id));
  const now = new Set(after.parts.map((p) => p.id));
  const added = after.parts.filter((p) => !was.has(p.id)).map((p) => partDisplayName(p.id));
  const removed = before.parts.filter((p) => !now.has(p.id)).map((p) => partDisplayName(p.id));
  for (const n of added) out.push(`${n.toLowerCase()} added`);
  for (const n of removed) out.push(`${n.toLowerCase()} removed`);
  const pa = resolved(before);
  const pb = resolved(after);
  const keys = [...new Set([...Object.keys(pa), ...Object.keys(pb)])].sort();
  for (const k of keys) {
    const a = pa[k];
    const b = pb[k];
    if (a === b || (ENVELOPE_PARAMS.has(k) && axisChanged.size)) continue;
    // A param that arrived with a new part (the drawer's sizes) is said by "drawer added".
    if (a === undefined && added.length) continue;
    const unit = FURNITURE_PARAMETER_INFO[k as keyof typeof FURNITURE_PARAMETER_INFO]?.unit;
    // table@1's own keys (drawer and corner sizes) are millimetres; counts and angles are not.
    const show = (v: unknown) =>
      typeof v !== 'number'
        ? String(v)
        : unit === 'count'
          ? String(v)
          : unit === 'deg'
            ? `${v} degrees`
            : len(v);
    if (a === undefined) out.push(`${paramLabel(k)} set to ${show(b)}`);
    else if (b === undefined) out.push(`${paramLabel(k)} cleared`);
    else out.push(`${paramLabel(k)} ${show(a)} to ${show(b)}`);
  }
  if (before.family_version !== after.family_version)
    out.push(`generator ${before.family_version} to ${after.family_version}`);
  if (!out.length) out.push('finish changed');
  return out;
}

export function partChangeSummary(before: PlanScene, after: PlanScene): string | null {
  const parts = comparePlanParts(before, after);
  if (!parts.length) return null;
  const u = simpleUnits(after.display_units);
  const spec = (s: PlanScene, id: string) => s.furniture.find((f) => f.id === id)?.part_spec;
  return parts
    .map((p) => {
      const all = phrases(spec(before, p.object_id), spec(after, p.object_id), u);
      const shown = all.slice(0, PART_SUMMARY_MAX).join(', ');
      const more = all.length - PART_SUMMARY_MAX;
      return `${p.label} ${more > 0 ? `${shown} and ${more} more` : shown}`;
    })
    .join('; ');
}
