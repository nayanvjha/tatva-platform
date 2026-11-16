import type { PlanScene } from '@tatva/contracts';
import { applyPlanCommands } from '../commands';
import type { CatalogueFurnitureEntry } from '../furniture/catalogue';
import { bedroomPlan } from './furniture-plans';

/** A verified catalogue bed (sizes as a maker's spec sheet would give them; test data). */
export const VERIFIED_BED: CatalogueFurnitureEntry = {
  catalogue_id: '3b0d8c6e-6f4f-4d6b-9d55-1d6e2b9f0a11',
  product_id: '9a7f0c1e-2b3d-4e5f-8a9b-0c1d2e3f4a5b',
  brand: 'Example Maker',
  product: 'Panel bed',
  variant_label: 'Queen',
  category: 'bed',
  width_mm: 1_620,
  depth_mm: 2_100,
  height_mm: 900,
  front_access: 'none',
  verified: true,
};

/** A plan with one piece of each built kind: generic, verified product and the person's own. */
export function threeKindsPlan(): PlanScene {
  let p = bedroomPlan();
  const room = p.rooms[0]!.id;
  p = applyPlanCommands(p, [
    { type: 'add_furniture', catalogue: VERIFIED_BED, room_id: room, id: 'f-bed' },
    { type: 'add_furniture', key: 'side_table', room_id: room, id: 'f-side' },
    {
      type: 'add_furniture',
      own: {
        label: 'My old chest',
        category: 'dresser',
        width_mm: 800,
        depth_mm: 450,
        height_mm: 900,
      },
      room_id: room,
      id: 'f-own',
    },
  ]);
  return p;
}
