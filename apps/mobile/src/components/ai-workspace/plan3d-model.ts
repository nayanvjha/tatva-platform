/*
 * T2-7 (09-TATVA-2/T2-7-SPATIAL-PLAN.md): the pure words of "Plan this room in 3D" on the phone.
 * The server sends measured gaps (rounded down to 50 mm) and fine or tight; the phone writes them
 * as plain lines, each marked "estimate" while sizes are approximate. No standard clearance figure
 * is ever written: the server does not send one.
 */

import type {
  FurnitureCategory,
  SceneClearanceLine,
  SceneConceptPiece,
  WorkspaceSceneSizes,
} from '@tatva/contracts';
import { sizeIn, type SizeKey, type TypedSize } from './approximate-model';
import { t, type WsKey } from './workspace-copy';

export const pieceWord = (c: FurnitureCategory | null): string =>
  t(`ws.plan3d.piece.${c ?? 'other'}` as WsKey);

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** One clearance line in plain words ("Beside the bed: about 600 mm, fine (estimate)"). */
export function clearanceText(l: SceneClearanceLine): string {
  const verdict = t(l.verdict === 'fine' ? 'ws.plan3d.fine' : 'ws.plan3d.tight');
  const gap =
    l.measured_mm === null
      ? ''
      : t(l.at_least ? 'ws.plan3d.gap_at_least' : 'ws.plan3d.gap', {
          mm: l.measured_mm.toLocaleString('en-IN'),
        });
  const piece = pieceWord(l.category);
  let line: string;
  switch (l.kind) {
    case 'walkway':
      line =
        l.verdict === 'fine'
          ? t('ws.plan3d.line.walkway_fine')
          : l.category
            ? t('ws.plan3d.line.walkway_piece', { piece })
            : t('ws.plan3d.line.walkway_blocked');
      break;
    case 'bed_side':
      line = t('ws.plan3d.line.bed_side', { gap, verdict });
      break;
    case 'bed_foot':
      line = t('ws.plan3d.line.bed_foot', { gap, verdict });
      break;
    case 'sofa_table':
      line = t('ws.plan3d.line.sofa_table', { gap, verdict });
      break;
    default:
      line = t('ws.plan3d.line.front', { piece, gap, verdict });
  }
  return l.estimate
    ? t('ws.plan3d.with_estimate', { line, estimate: t('ws.plan3d.estimate') })
    : line;
}

/** One concept piece: placed ("Low platform bed, estimated size") or not placed. */
export function pieceText(p: SceneConceptPiece): string {
  const words = cap(p.words);
  return p.state === 'placed'
    ? t('ws.plan3d.piece_placed', { piece: words })
    : t('ws.plan3d.piece_not_placed', { piece: words });
}

/** The sheet's first sizes: what the member typed for the last room, in metres; else empty. */
export function prefilledSizes(
  sizes: WorkspaceSceneSizes['sizes'] | null | undefined,
): Record<SizeKey, TypedSize> | null {
  if (!sizes) return null;
  return {
    width: sizeIn('m', sizes.width_mm),
    depth: sizeIn('m', sizes.depth_mm),
    height: sizeIn('m', sizes.ceiling_height_mm),
  };
}
