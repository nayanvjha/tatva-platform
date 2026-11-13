import type { PlanBrief, PlanSite } from '@tatva/contracts';
import { DEFAULT_BRIEF } from '../language';
import { provenance } from '../model';
import { makeSite, nationalRuleSet, rectSite } from '../site';
import { checkBriefOnSite } from '../site-checks';

/**
 * Plan generator benchmark fixtures (DS-019 sub-task 15). Synthetic briefs: a regression set, not
 * a measure of homeowner satisfaction. Every size, setback and road width here is made up for
 * the test (a Tatva assumption), chosen to span bedrooms 1 to 4; rectangle, L-shaped, trapezoid
 * and corner plots; facing unknown and each of the four values; Vastu on and off; every extra and
 * priority at least twice; and near-limit briefs that should be refused.
 */

export const PLAN_FIXTURE_SET = 'plan-v2';
export const PLAN_FIXTURE_LABEL =
  'synthetic briefs: a regression set, not a measure of homeowner satisfaction';

export interface PlanFixture {
  id: string;
  description: string;
  brief: PlanBrief;
  site: PlanSite | null;
  shape: 'none' | 'rectangle' | 'l_shape' | 'trapezoid' | 'corner';
  /** True when both engines should refuse the brief. */
  expect_refusal: boolean;
}

const brief = (p: Partial<PlanBrief>): PlanBrief => ({ ...DEFAULT_BRIEF, ...p });

const SETBACKS = { front: 3_000, rear: 1_500, side: 1_000 };

/** A site with roads on the given edges, an entrance edge and national rules (exported for BF-041). */
export function withRoads(
  site: PlanSite,
  roads: [number, number][],
  entrance: number | null,
  setbacks: { front: number; rear: number; side: number } = SETBACKS,
): PlanSite {
  return {
    ...site,
    road_edges: roads.map(([edge_index, w]) => ({
      edge_index,
      road_width_mm: { value_mm: w, provenance: provenance('user', w) },
    })),
    entrance_edge: entrance,
    rule_set: nationalRuleSet(setbacks),
  };
}

const rect = (w: number, d: number) => rectSite(w, d, 'user');
const poly = (pts: [number, number][]) =>
  makeSite(
    pts.map(([x, y]) => ({ x_mm: x, y_mm: y })),
    'user',
  );

/** An L-shaped plot: a rectangle with its back right corner cut away. */
export const lPlot = (w: number, d: number, cutW: number, cutD: number) =>
  poly([
    [0, 0],
    [w, 0],
    [w, d - cutD],
    [w - cutW, d - cutD],
    [w - cutW, d],
    [0, d],
  ]);

/** A plot whose right side is splayed outwards by `splay` at the back. */
export const trapezoid = (w: number, d: number, splay: number) =>
  poly([
    [0, 0],
    [w, 0],
    [w + splay, d],
    [0, d],
  ]);

export function planFixtures(): PlanFixture[] {
  const out: PlanFixture[] = [];
  const add = (
    id: string,
    description: string,
    b: Partial<PlanBrief>,
    site: PlanSite | null = null,
    shape: PlanFixture['shape'] = site ? 'rectangle' : 'none',
    expect_refusal = false,
  ) => {
    let full = brief(b);
    // As the wizard does: with a rectangular buildable area, the outer size is pre-filled with
    // the largest that fits (v1 needs it; v2 fills the buildable area itself).
    if (site) {
      const c = checkBriefOnSite(full, site);
      if (c.ok && c.outer)
        full = { ...full, plot_width_mm: c.outer.width_mm, plot_depth_mm: c.outer.depth_mm };
    }
    out.push({ id, description, brief: full, site, shape, expect_refusal });
  };

  // No site: the brief's outer size is the buildable area (v1's convention).
  add('r01-1bhk-small', '1BHK, 7.5 m by 9 m, facing unknown', {
    bedrooms: 1,
    bathrooms: 1,
    plot_width_mm: 7_500,
    plot_depth_mm: 9_000,
  });
  add('r02-1bhk-open', '1BHK open kitchen with balcony, east facing', {
    bedrooms: 1,
    bathrooms: 1,
    kitchen: 'open',
    plot_width_mm: 8_000,
    plot_depth_mm: 10_000,
    facing: 'east',
    extras: ['balcony'],
  });
  add('r03-2bhk-default', '2BHK, 9 m by 12 m, the wizard default', {});
  add('r04-2bhk-vastu-n', '2BHK, north facing, Vastu on, pooja', {
    facing: 'north',
    vastu: true,
    extras: ['pooja'],
  });
  add('r05-2bhk-elders', '2BHK with elders at home and utility', {
    priorities: ['elders'],
    extras: ['utility'],
    plot_width_mm: 9_500,
    plot_depth_mm: 12_500,
  });
  add('r06-2bhk-wide', '2BHK on a wide shallow plot, south facing', {
    plot_width_mm: 14_000,
    plot_depth_mm: 9_000,
    facing: 'south',
  });
  add('r07-2bhk-narrow', '2BHK on a narrow deep plot, west facing', {
    plot_width_mm: 7_000,
    plot_depth_mm: 16_000,
    facing: 'west',
  });
  add('r08-3bhk-default', '3BHK, 10 m by 14 m, pooja and utility', {
    bedrooms: 3,
    bathrooms: 2,
    plot_width_mm: 10_000,
    plot_depth_mm: 14_000,
    extras: ['pooja', 'utility'],
  });
  add('r09-3bhk-vastu-e', '3BHK, east facing, Vastu on, children, 3 baths', {
    bedrooms: 3,
    bathrooms: 3,
    plot_width_mm: 11_000,
    plot_depth_mm: 15_000,
    facing: 'east',
    vastu: true,
    priorities: ['children'],
    extras: ['pooja'],
  });
  add('r10-3bhk-wfh', '3BHK with study, work from home and storage', {
    bedrooms: 3,
    bathrooms: 2,
    plot_width_mm: 12_000,
    plot_depth_mm: 15_000,
    extras: ['study', 'store'],
    priorities: ['work_from_home', 'storage'],
  });
  add('r11-3bhk-large', '3BHK with bigger living and bedrooms, foyer, south facing', {
    bedrooms: 3,
    bathrooms: 3,
    plot_width_mm: 12_000,
    plot_depth_mm: 16_000,
    facing: 'south',
    extras: ['foyer', 'balcony'],
    priorities: ['large_living', 'large_bedrooms'],
  });
  add('r12-3bhk-open-vastu-w', '3BHK open kitchen, west facing, Vastu on', {
    bedrooms: 3,
    bathrooms: 2,
    kitchen: 'open',
    plot_width_mm: 11_000,
    plot_depth_mm: 14_000,
    facing: 'west',
    vastu: true,
    extras: ['pooja', 'utility'],
  });
  add('r13-4bhk', '4BHK, 4 baths, foyer, study, store and balcony', {
    bedrooms: 4,
    bathrooms: 4,
    plot_width_mm: 13_000,
    plot_depth_mm: 18_000,
    extras: ['foyer', 'study', 'store', 'balcony'],
  });
  add('r14-4bhk-family', '4BHK, 3 baths, elders and children, north facing', {
    bedrooms: 4,
    bathrooms: 3,
    plot_width_mm: 13_000,
    plot_depth_mm: 17_000,
    facing: 'north',
    priorities: ['elders', 'children'],
    extras: ['pooja', 'utility'],
  });
  add('r15-4bhk-vastu-s', '4BHK, south facing, Vastu on, every extra', {
    bedrooms: 4,
    bathrooms: 4,
    plot_width_mm: 15_000,
    plot_depth_mm: 20_000,
    facing: 'south',
    vastu: true,
    extras: ['pooja', 'study', 'utility', 'store', 'balcony', 'foyer'],
  });
  add('r16-4bhk-large', '4BHK with every priority, east facing', {
    bedrooms: 4,
    bathrooms: 4,
    plot_width_mm: 15_000,
    plot_depth_mm: 20_000,
    facing: 'east',
    priorities: [
      'elders',
      'children',
      'work_from_home',
      'storage',
      'large_living',
      'large_bedrooms',
    ],
    extras: ['study'],
  });
  add('r17-1bhk-vastu-s', '1BHK, south facing, Vastu on, pooja and store', {
    bedrooms: 1,
    bathrooms: 1,
    plot_width_mm: 8_500,
    plot_depth_mm: 10_000,
    facing: 'south',
    vastu: true,
    extras: ['pooja', 'store'],
  });
  add('r18-2bhk-foyer-w', '2BHK with foyer and store, large living, west facing', {
    plot_width_mm: 10_000,
    plot_depth_mm: 13_000,
    facing: 'west',
    extras: ['foyer', 'store'],
    priorities: ['large_living'],
  });
  add('r19-3bhk-children-n', '3BHK, north facing, children, balcony, utility', {
    bedrooms: 3,
    bathrooms: 2,
    plot_width_mm: 10_500,
    plot_depth_mm: 15_000,
    facing: 'north',
    priorities: ['children', 'large_bedrooms'],
    extras: ['balcony', 'utility'],
  });
  add('r20-2bhk-house', '2BHK independent house, study, work from home', {
    home: 'independent_house',
    plot_width_mm: 10_000,
    plot_depth_mm: 13_500,
    extras: ['study'],
    priorities: ['work_from_home', 'storage'],
  });

  // Rectangle sites with setbacks and the road on each side.
  add(
    's01-rect-top',
    '2BHK on a 12 m by 18 m plot, road at the top',
    { home: 'independent_house' },
    withRoads(rect(12_000, 18_000), [[0, 9_000]], 0),
  );
  add(
    's02-rect-right',
    '3BHK on a 15 m by 16 m plot, road on the right, east facing',
    { home: 'independent_house', bedrooms: 3, bathrooms: 2, facing: 'east', extras: ['pooja'] },
    withRoads(rect(15_000, 16_000), [[1, 9_000]], 1),
  );
  add(
    's03-rect-bottom',
    '3BHK on a 13 m by 18 m plot, road at the bottom, Vastu on, north facing',
    {
      home: 'independent_house',
      bedrooms: 3,
      bathrooms: 3,
      facing: 'north',
      vastu: true,
      extras: ['pooja', 'utility'],
    },
    withRoads(rect(13_000, 18_000), [[2, 12_000]], 2),
  );
  add(
    's04-rect-left',
    '2BHK on a 16 m by 12 m plot, road on the left, west facing',
    { home: 'independent_house', facing: 'west', extras: ['balcony'] },
    withRoads(rect(16_000, 12_000), [[3, 9_000]], 3),
  );
  add(
    's05-rect-noroad',
    '1BHK on a 10 m by 13 m plot, no road set',
    { home: 'independent_house', bedrooms: 1, bathrooms: 1, extras: ['utility'] },
    {
      ...rect(10_000, 13_000),
      rule_set: nationalRuleSet({ front: 1_500, rear: 1_000, side: 1_000 }),
    },
  );
  add(
    's06-rect-4bhk',
    '4BHK on a 18 m by 24 m plot, road at the top, foyer and study',
    {
      home: 'independent_house',
      bedrooms: 4,
      bathrooms: 4,
      extras: ['foyer', 'study', 'store'],
      priorities: ['elders'],
    },
    withRoads(rect(18_000, 24_000), [[0, 12_000]], 0),
  );

  // L-shaped plots.
  add(
    'l01-lshape-2bhk',
    '2BHK on an L-shaped plot (15 m by 18 m less 6 m by 7 m at the back right)',
    { home: 'independent_house' },
    withRoads(lPlot(15_000, 18_000, 6_000, 7_000), [[0, 9_000]], 0),
    'l_shape',
  );
  add(
    'l02-lshape-3bhk-vastu',
    '3BHK on an L-shaped plot, Vastu on, east facing',
    {
      home: 'independent_house',
      bedrooms: 3,
      bathrooms: 2,
      facing: 'east',
      vastu: true,
      extras: ['pooja'],
    },
    withRoads(lPlot(16_000, 20_000, 6_000, 8_000), [[0, 12_000]], 0),
    'l_shape',
  );
  add(
    'l03-lshape-1bhk',
    '1BHK on a small L-shaped plot, facing unknown',
    { home: 'independent_house', bedrooms: 1, bathrooms: 1, extras: ['store'] },
    withRoads(lPlot(12_000, 14_000, 4_000, 5_000), [[0, 9_000]], 0),
    'l_shape',
  );
  add(
    'l04-lshape-3bhk',
    '3BHK on a wide L-shaped plot with study, south facing',
    {
      home: 'independent_house',
      bedrooms: 3,
      bathrooms: 3,
      facing: 'south',
      extras: ['study', 'utility'],
    },
    withRoads(lPlot(20_000, 18_000, 7_000, 6_000), [[0, 12_000]], 0),
    'l_shape',
  );

  // Trapezoid plots (one splayed side).
  add(
    't01-trap-2bhk',
    '2BHK on a plot whose right side splays out by 2 m',
    { home: 'independent_house', facing: 'north', extras: ['utility'] },
    withRoads(trapezoid(12_000, 16_000, 2_000), [[0, 9_000]], 0),
    'trapezoid',
  );
  add(
    't02-trap-3bhk',
    '3BHK on a plot whose right side splays out by 3 m, Vastu on, west facing',
    {
      home: 'independent_house',
      bedrooms: 3,
      bathrooms: 2,
      facing: 'west',
      vastu: true,
      extras: ['pooja'],
    },
    withRoads(trapezoid(13_000, 18_000, 3_000), [[0, 12_000]], 0),
    'trapezoid',
  );
  add(
    't03-trap-narrowing',
    '2BHK on a plot whose right side narrows by 1.5 m',
    { home: 'independent_house', extras: ['balcony'] },
    withRoads(trapezoid(13_500, 16_000, -1_500), [[0, 9_000]], 0),
    'trapezoid',
  );
  add(
    't04-trap-4bhk',
    '4BHK on a large splayed plot, east facing',
    {
      home: 'independent_house',
      bedrooms: 4,
      bathrooms: 3,
      facing: 'east',
      extras: ['foyer', 'utility'],
      priorities: ['children'],
    },
    withRoads(trapezoid(17_000, 22_000, 3_000), [[0, 12_000]], 0),
    'trapezoid',
  );

  // Corner plots with two roads.
  add(
    'c01-corner-2bhk',
    '2BHK on a corner plot, roads at the top (9 m) and right (12 m)',
    { home: 'independent_house', facing: 'east' },
    withRoads(
      rect(13_000, 16_000),
      [
        [0, 9_000],
        [1, 12_000],
      ],
      null,
      { front: 3_000, rear: 1_500, side: 1_500 },
    ),
    'corner',
  );
  add(
    'c02-corner-3bhk',
    '3BHK on a corner plot, entrance on the top road, Vastu on, north facing',
    {
      home: 'independent_house',
      bedrooms: 3,
      bathrooms: 3,
      facing: 'north',
      vastu: true,
      extras: ['pooja', 'balcony'],
    },
    withRoads(
      rect(15_000, 18_000),
      [
        [0, 12_000],
        [3, 9_000],
      ],
      0,
    ),
    'corner',
  );
  add(
    'c03-corner-1bhk',
    '1BHK on a small corner plot, roads at the top and left',
    { home: 'independent_house', bedrooms: 1, bathrooms: 1, extras: ['foyer'] },
    withRoads(
      rect(11_000, 13_000),
      [
        [0, 9_000],
        [3, 9_000],
      ],
      0,
      { front: 2_000, rear: 1_000, side: 1_000 },
    ),
    'corner',
  );
  add(
    'c04-corner-4bhk',
    '4BHK on a large corner plot, entrance on the bottom road',
    {
      home: 'independent_house',
      bedrooms: 4,
      bathrooms: 4,
      extras: ['foyer', 'study', 'balcony'],
      priorities: ['storage'],
    },
    withRoads(
      rect(19_000, 24_000),
      [
        [1, 9_000],
        [2, 12_000],
      ],
      2,
    ),
    'corner',
  );

  // Near-limit briefs that should be refused.
  add(
    'x01-too-narrow',
    'Outer size 5.5 m by 9 m: under the 6 m least side',
    { bedrooms: 1, bathrooms: 1, plot_width_mm: 5_500, plot_depth_mm: 9_000 },
    null,
    'none',
    true,
  );
  add(
    'x02-too-many-rooms',
    '4BHK with 4 baths in 8 m by 9 m',
    { bedrooms: 4, bathrooms: 4, plot_width_mm: 8_000, plot_depth_mm: 9_000 },
    null,
    'none',
    true,
  );
  add(
    'x03-setbacks-collapse',
    'Setbacks of 4 m on an 8 m by 9 m plot leave nothing to build on',
    { home: 'independent_house', bedrooms: 1, bathrooms: 1 },
    withRoads(rect(8_000, 9_000), [[0, 9_000]], 0, { front: 4_000, rear: 4_000, side: 4_000 }),
    'rectangle',
    true,
  );
  add(
    'x04-site-too-small',
    '3BHK on a 9 m by 10 m plot with setbacks',
    { home: 'independent_house', bedrooms: 3, bathrooms: 2 },
    withRoads(rect(9_000, 10_000), [[0, 9_000]], 0, { front: 3_000, rear: 2_000, side: 1_500 }),
    'rectangle',
    true,
  );
  return out;
}
