import type { Point } from '../geometry';
import { blockName, type DxfBlock, type DxfWriter, num } from './writer';

/**
 * Furniture as DXF blocks (DS-062 step 12, D-DS-215): one BLOCK per distinct kind and footprint,
 * then one INSERT per object with its rotation, and its name as a TEXT on FURNITURE. A CAD user
 * can then select every instance of a sofa, or swap a block for their own symbol.
 */

export interface DxfFurnitureItem {
  id: string;
  /** What it is, for the block name (a catalogue or template reference, else its category). */
  kind: string;
  label: string;
  /** Centre of the footprint, plan coordinates (y down). */
  x_mm: number;
  y_mm: number;
  /** Clockwise on the plan, as `SceneObject` and `PlanFurniture`. */
  rotation_deg: number;
  width_mm: number;
  depth_mm: number;
}

const size = (mm: number) => num(mm).replace('.', 'P');

/** `FURN_<KIND>_<W>X<D>`: `[A-Z0-9_]` only, at most 31 characters, the size always kept whole
 * (the kind is shortened first). Two kinds that shorten to the same text share a block, which is
 * harmless: a block holds only the footprint, and the size is in the name. */
export function furnitureBlockName(item: Pick<DxfFurnitureItem, 'kind' | 'width_mm' | 'depth_mm'>) {
  const suffix = `_${size(item.width_mm)}X${size(item.depth_mm)}`;
  const room = Math.max(1, 31 - 'FURN_'.length - suffix.length);
  const kind = blockName(item.kind, room) || 'ITEM';
  return blockName(`FURN_${kind}${suffix}`);
}

const byId = (a: { id: string }, b: { id: string }) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/**
 * The blocks and the inserts for these objects. `P` maps a plan point to DXF (y flipped), so a
 * clockwise plan rotation r becomes the counter-clockwise DXF rotation 360 - r. Blocks are drawn
 * in their own frame centred on the origin: width along x, depth along y.
 */
export function furnitureBlocks(
  items: readonly DxfFurnitureItem[],
  P: (p: Point) => Point,
  textHeight: number,
): { blocks: DxfBlock[]; draw: (w: DxfWriter) => void } {
  const sorted = [...items].sort(byId);
  const blocks = new Map<string, DxfBlock>();
  for (const o of sorted) {
    const name = furnitureBlockName(o);
    if (blocks.has(name)) continue;
    const hw = o.width_mm / 2;
    const hd = o.depth_mm / 2;
    blocks.set(name, {
      name,
      layer: 'FURNITURE',
      draw: (w) =>
        w.polygon('FURNITURE', [
          { x: -hw, y: -hd },
          { x: hw, y: -hd },
          { x: hw, y: hd },
          { x: -hw, y: hd },
        ]),
    });
  }
  return {
    blocks: [...blocks.values()].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0)),
    draw: (w) => {
      for (const o of sorted) {
        const at = P({ x: o.x_mm, y: o.y_mm });
        w.insert('FURNITURE', furnitureBlockName(o), at, (360 - o.rotation_deg) % 360);
        w.text('FURNITURE', at, o.label, textHeight);
      }
    },
  };
}
