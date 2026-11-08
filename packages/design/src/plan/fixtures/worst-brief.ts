import type { PlanBrief, PlanSite } from '@tatva/contracts';
import { DEFAULT_BRIEF } from '../language';
import { provenance } from '../model';
import { makeSite, nationalRuleSet } from '../site';

/** The largest brief `PlanBrief` allows, and a plot at the 12-corner limit (DS-019 section 11). */
export const WORST_BRIEF: PlanBrief = {
  ...DEFAULT_BRIEF,
  home: 'independent_house',
  bedrooms: 4,
  bathrooms: 4,
  extras: ['pooja', 'study', 'utility', 'store', 'balcony', 'foyer'],
  priorities: ['elders', 'children', 'work_from_home', 'storage', 'large_living', 'large_bedrooms'],
  vastu: true,
  facing: 'east',
};

export function worstSite(): PlanSite {
  const site = makeSite(
    (
      [
        [0, 0],
        [18_000, 0],
        [18_000, 6_000],
        [21_000, 6_000],
        [21_000, 15_000],
        [18_000, 15_000],
        [18_000, 24_000],
        [9_000, 24_000],
        [9_000, 21_000],
        [3_000, 21_000],
        [3_000, 12_000],
        [0, 12_000],
      ] as [number, number][]
    ).map(([x, y]) => ({ x_mm: x, y_mm: y })),
    'user',
  );
  return {
    ...site,
    road_edges: [
      {
        edge_index: 0,
        road_width_mm: { value_mm: 12_000, provenance: provenance('user', 12_000) },
      },
    ],
    entrance_edge: 0,
    rule_set: nationalRuleSet({ front: 3_000, rear: 1_500, side: 1_000 }),
  };
}
