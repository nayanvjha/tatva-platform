import { type PlanFurniture, type PlanScene } from '@tatva/contracts';
import {
  applyPlanCommands,
  type CutoutShape,
  type MirrorAxis,
  PART_OP_DEFS,
  PartSpecError,
  type PartOpKey,
  type PartOpValues,
  partOpValues,
  type PlanCommand,
  PlanCommandError,
  type SelectionSet,
} from '@tatva/design';
import { len, type Units } from '../format';
import { INSPECTOR_COPY, plainMessage } from './inspector3d';

/**
 * AHS-P05.6 (doc 23 section 5.7): the words and pure rules of the Operations panel. Each operation
 * is a typed form whose fields are family params (`op_*`, ranges from `PART_OP_DEFS`), sent as one
 * `edit_part_params`: one PlanCommand, one undo step, 2D and 3D in step. Raw executor operations
 * (booleans, shell, loft, sweep, script text) are never offered.
 */
export const OPS_COPY = {
  title: 'Modelling operations',
  none: 'Select a modelled piece (one with parts) to round its edges, repeat it, cut a hole in its top or mirror it.',
  plain:
    'This piece is a plain block. Modelling operations need a modelled piece, one built from parts.',
  locked: 'This piece is locked. Unlock it to change its operations.',
  viewOnly: 'View only: operations are for the plan owner and editors.',
  round: 'Round edges',
  roundRadius: 'Radius',
  roundHint: '0 keeps square edges. Rounds the upright edges of every board and leg.',
  array: 'Array',
  arrayCount: 'Copies in a row',
  arrayGap: 'Gap between copies',
  arrayHint: '1 is the piece alone. Copies stand side by side along its width.',
  cutout: 'Cut-out',
  cutoutShape: 'Shape',
  cutoutWidth: 'Width',
  cutoutDiameter: 'Diameter',
  cutoutDepth: 'Depth',
  cutoutX: 'Centre from the left edge',
  cutoutY: 'Centre from the back edge',
  cutoutHint: 'A hole through the top. Leave the centre empty to cut it in the middle.',
  mirror: 'Mirror',
  mirrorAxis: 'Mirror',
  apply: 'Apply',
  applied: (what: string) => `${what} applied. One undo takes it back.`,
  rule: (id: string) => `Rule ${id}`,
  previewLabel: 'Geometry preview, not manufacturing-ready',
  previewNote:
    'This view draws each part as a true-size block. Rounded edges and cut-outs show in the detailed 3D preview and the 3D model download.',
  current: 'On this piece',
  nothingApplied: 'No operations yet.',
} as const;

export const SHAPE_WORDS: Record<CutoutShape, string> = {
  none: 'None',
  rectangle: 'Rectangle',
  round: 'Round',
};
export const MIRROR_WORDS: Record<MirrorAxis, string> = {
  none: 'Not mirrored',
  x: 'Left to right',
  y: 'Front to back',
};

/** A key's range from the one source (`PART_OP_DEFS`). */
export function opRange(key: PartOpKey): { min: number; max: number } {
  const d = PART_OP_DEFS.find((x) => x.key === key)!;
  return { min: d.min ?? 0, max: d.max ?? 0 };
}

/** The piece's operations in one line each, for the panel and the inspector's Modifiers. */
export function opsSummary(f: PlanFurniture, units: Units): string[] {
  if (!f.part_spec) return [];
  const v: PartOpValues = partOpValues(f.part_spec.params);
  const out: string[] = [];
  if (v.round_mm > 0) out.push(`Round edges ${len(v.round_mm, units)}`);
  if (v.array_count > 1) out.push(`Array of ${v.array_count}, ${len(v.array_gap_mm, units)} apart`);
  if (v.cutout)
    out.push(
      v.cutout.shape === 'round'
        ? `Round cut-out ${len(v.cutout.width_mm, units)} across`
        : `Cut-out ${len(v.cutout.width_mm, units)} by ${len(v.cutout.depth_mm, units)}`,
    );
  if (v.mirror !== 'none') out.push(`Mirrored ${MIRROR_WORDS[v.mirror].toLowerCase()}`);
  return out;
}

/** The reason a change would be refused, and its rule id when it has one; null when it applies. */
export function opRefusal(
  plan: PlanScene,
  cmd: PlanCommand,
): { message: string; rule: string | null } | null {
  try {
    applyPlanCommands(plan, [cmd]);
    return null;
  } catch (e) {
    if (e instanceof PartSpecError) {
      const rule = /^(PS|G|AS)-\d\d$/.test(e.rule) ? e.rule : null;
      return { message: plainMessage(e.message.split('; ')[0]!, []), rule };
    }
    return {
      message: e instanceof PlanCommandError ? plainMessage(e.message, []) : INSPECTOR_COPY.refused,
      rule: null,
    };
  }
}

/** The piece the Operations tab works on: one selected piece, or the piece of one selected part. */
export function opsPieceOf(selection: SelectionSet): string | null {
  if (selection.items.length !== 1) return null;
  const it = selection.items[0]!;
  return it.kind === 'furniture' || it.kind === 'part' ? it.id : null;
}
