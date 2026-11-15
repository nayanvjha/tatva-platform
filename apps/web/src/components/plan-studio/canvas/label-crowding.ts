/**
 * BF-062 (D-BF-0623, REVIEW): room labels on a crowded plan. A room label is two lines, the
 * name and the size. Where the two-line label would not fit inside its room, or would overlap
 * another room's label at the current zoom, the size line is hidden and only the name stays.
 * Zooming in makes the labels smaller on the plan (the canvas font follows the view width), so
 * the sizes come back. Pure: the canvas passes plan millimetres and gets the ids back.
 */

/** About this much of the font size per character (the same estimate the label sizing uses). */
const CHAR_EM = 0.55;
/** The size line is drawn at this fraction of the name's font size. */
const SIZE_EM = 0.8;
/** Clear space kept around a label, as a fraction of its font size. */
const MARGIN_EM = 0.15;

export interface LabelSpot {
  id: string;
  /** The label's anchor (the name sits just above it, the size just below). */
  x: number;
  y: number;
  roomW: number;
  roomD: number;
  name: string;
  size: string;
  /** The name's font size, in plan millimetres. */
  font: number;
}

interface Box {
  x0: number;
  x1: number;
  y0: number;
  y1: number;
}

/** The box of a two-line label (name and size), in plan millimetres. */
export function labelBox(s: LabelSpot): Box {
  const w = Math.max(s.name.length * CHAR_EM * s.font, s.size.length * CHAR_EM * SIZE_EM * s.font);
  // A small margin, so labels that only touch count as crowded too.
  const m = s.font * MARGIN_EM;
  return {
    x0: s.x - w / 2 - m,
    x1: s.x + w / 2 + m,
    y0: s.y - s.font - m,
    y1: s.y + s.font * 1.2 + m,
  };
}

const overlaps = (a: Box, b: Box) => a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1;

/** The ids of the rooms whose size line is hidden at this zoom. */
export function crowdedSizeIds(spots: readonly LabelSpot[]): Set<string> {
  const boxes = spots.map(labelBox);
  const out = new Set<string>();
  spots.forEach((s, i) => {
    const b = boxes[i]!;
    if (b.x1 - b.x0 > s.roomW || b.y1 - b.y0 > s.roomD) out.add(s.id);
    for (let j = i + 1; j < spots.length; j++) {
      if (overlaps(b, boxes[j]!)) {
        out.add(s.id);
        out.add(spots[j]!.id);
      }
    }
  });
  return out;
}
