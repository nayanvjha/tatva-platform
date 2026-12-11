import type { PlanCommand } from '../../commands';

/**
 * AHS-P03.6: nl-trial steps 1 to 5 as plan commands on `table_1` (the same params as
 * `commands.test.ts`): the table, a drawer, rounded top corners, a higher table, thinner legs.
 */
export const NL_TRIAL_STEPS: readonly PlanCommand[] = [
  {
    type: 'set_part_spec',
    furniture_id: 'table_1',
    family: 'table',
    params: { overall_width: 1200, overall_depth: 600, table_height: 450 },
  },
  {
    type: 'edit_part_params',
    furniture_id: 'table_1',
    params: { drawer_width: 500, drawer_depth: 500, drawer_height: 100, drawer_wall: 12 },
  },
  { type: 'edit_part_params', furniture_id: 'table_1', params: { corner_radius: 30 } },
  { type: 'edit_part_params', furniture_id: 'table_1', params: { table_height: 500 } },
  { type: 'edit_part_params', furniture_id: 'table_1', params: { leg_section: 35 } },
];
