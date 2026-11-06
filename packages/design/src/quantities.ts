import type { DesignSceneAny } from '@tatva/contracts';
import { notchesOf, outlineArea } from './outline';
import { weakestState } from './validate';

/**
 * Preliminary quantities from the scene geometry (master prompt §6 stage 7). Quantities only:
 * no rates, because Tatva has no verified rate source yet and invented market rates are banned
 * (A10 rule: "Qty, Rate and Amount" come from the professional; D-AID-09). Each line shows its
 * formula and the measurement state it rests on. Wastage is not added.
 */
export interface QuantityLine {
  id: string;
  item: string;
  quantity: number;
  unit: 'm²' | 'm' | 'nos';
  formula: string;
  depends_on_state: 'estimated' | 'calibrated' | 'site_verified' | null;
}

const m2 = (mm2: number) => Math.round(mm2 / 10_000) / 100;
const m = (mm: number) => Math.round(mm / 10) / 100;

export function quantities(scene: DesignSceneAny): QuantityLine[] {
  const { room, ceiling } = scene;
  const W = room.width.value_mm;
  const D = room.depth.value_mm;
  const H = room.ceiling_height.value_mm;
  const plan = weakestState([room.width.state, room.depth.state]);
  const all = weakestState([
    room.width.state,
    room.depth.state,
    room.ceiling_height.state,
    ...room.openings.map((o) => o.width.state),
  ]);
  const openingArea = room.openings.reduce((a, o) => a + o.width.value_mm * o.height_mm, 0);
  const doorWidths = room.openings
    .filter((o) => o.kind === 'door')
    .reduce((a, o) => a + o.width.value_mm, 0);
  // TB-8: notches are not floor. The perimeter of a rectangle with corner notches is the same as
  // the rectangle's, so the wall and skirting lines below need no change.
  const notches = notchesOf(scene);
  const notchArea = W * D - outlineArea(scene);
  const lines: QuantityLine[] = [
    {
      id: 'floor',
      item: 'Floor finish area',
      quantity: m2(W * D - notchArea),
      unit: 'm²',
      formula: notches.length ? `${W} × ${D} − cut-outs ${notchArea} mm²` : `${W} × ${D} mm`,
      depends_on_state: notches.length
        ? weakestState([
            room.width.state,
            room.depth.state,
            ...notches.flatMap((n) => [n.width.state, n.depth.state]),
          ])
        : plan,
    },
    {
      id: 'walls',
      item: 'Wall paint area, net of openings',
      quantity: m2(2 * (W + D) * H - openingArea),
      unit: 'm²',
      formula: `2 × (${W} + ${D}) × ${H} − openings ${openingArea} mm²`,
      depends_on_state: all,
    },
    {
      id: 'skirting',
      item: 'Skirting length, less door widths',
      quantity: m(2 * (W + D) - doorWidths),
      unit: 'm',
      formula: `2 × (${W} + ${D}) − doors ${doorWidths} mm`,
      depends_on_state: all,
    },
  ];
  if (ceiling.style !== 'none' && ceiling.band_mm > 0) {
    const inner = Math.max(0, W - 2 * ceiling.band_mm) * Math.max(0, D - 2 * ceiling.band_mm);
    lines.push(
      {
        id: 'ceiling-band',
        item: 'False ceiling band, soffit area',
        quantity: m2(W * D - inner),
        unit: 'm²',
        formula: `${W} × ${D} − (${W} − 2 × ${ceiling.band_mm}) × (${D} − 2 × ${ceiling.band_mm}); corner radius not deducted`,
        depends_on_state: plan,
      },
      {
        id: 'ceiling-drop',
        item: 'False ceiling inner edge (drop face) length',
        quantity: m(
          2 * (Math.max(0, W - 2 * ceiling.band_mm) + Math.max(0, D - 2 * ceiling.band_mm)),
        ),
        unit: 'm',
        formula: `perimeter of the inner opening, ${ceiling.drop_mm} mm drop`,
        depends_on_state: plan,
      },
    );
  }
  const counts = new Map<string, number>();
  for (const o of scene.objects) counts.set(o.label, (counts.get(o.label) ?? 0) + 1);
  for (const [label, n] of counts) {
    lines.push({
      id: `item:${label}`,
      item: label,
      quantity: n,
      unit: 'nos',
      formula: 'count of placed objects',
      depends_on_state: null,
    });
  }
  return lines;
}
