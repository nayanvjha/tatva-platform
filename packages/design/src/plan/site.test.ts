import { PlanSite } from '@tatva/contracts';
import { describe, expect, it } from 'vitest';
import { applyPlanCommand, applyPlanCommands } from './commands';
import { createBlankPlan } from './model';
import {
  buildableEnvelope,
  classifyEdges,
  COLLAPSED_ENVELOPE,
  facingForNorth,
  makeSite,
  nationalRuleSet,
  normaliseSite,
  northForEdgeFacing,
  rectSite,
  resolveSiteRules,
  siteArea,
  siteFacing,
  siteFromPlot,
  siteFromTurns,
} from './site';

const custom = (front: number, rear: number, side: number) => ({
  kind: 'custom' as const,
  setbacks_mm: { front, rear, side },
  ground_coverage_pct: null,
  far: null,
  max_height_mm: null,
  max_floors: null,
});
const withRoads = (site: PlanSite, roads: [number, number][]): PlanSite => ({
  ...site,
  road_edges: roads.map(([edge_index, w]) => ({
    edge_index,
    road_width_mm: {
      value_mm: w,
      provenance: { source: 'user', confidence: null, uncertainty_mm: 10, note: null },
    },
  })),
});
const area = (pts: { x: number; y: number }[]) =>
  Math.abs(
    pts.reduce(
      (s, p, i) => s + p.x * pts[(i + 1) % pts.length]!.y - pts[(i + 1) % pts.length]!.x * p.y,
      0,
    ),
  ) / 2;

// An L-shaped plot: 12 m by 12 m with the bottom-right 6 m by 6 m quarter missing.
const L = makeSite(
  [
    { x_mm: 0, y_mm: 0 },
    { x_mm: 12_000, y_mm: 0 },
    { x_mm: 12_000, y_mm: 6_000 },
    { x_mm: 6_000, y_mm: 6_000 },
    { x_mm: 6_000, y_mm: 12_000 },
    { x_mm: 0, y_mm: 12_000 },
  ],
  'user',
);

describe('site model (DS-018)', () => {
  it('a rectangle site is valid, starts at the top edge, and has the plot area', () => {
    const s = rectSite(9_000, 12_000, 'user');
    expect(PlanSite.safeParse(s).success).toBe(true);
    expect(s.plot[0]).toEqual({ x_mm: 0, y_mm: 0 });
    expect(s.plot[1]).toEqual({ x_mm: 9_000, y_mm: 0 });
    expect(siteArea(s)).toBe(108_000_000);
    expect(s.edges[0]!.length.source).toBe('user');
  });

  it('normalises a reversed, shifted outline and moves roads and the entrance with their edges', () => {
    const rev: PlanSite = {
      ...rectSite(9_000, 12_000, 'user'),
      plot: [
        { x_mm: 1_000, y_mm: 1_000 },
        { x_mm: 1_000, y_mm: 13_000 },
        { x_mm: 10_000, y_mm: 13_000 },
        { x_mm: 10_000, y_mm: 1_000 },
      ],
    };
    // Old edge 3 runs (10000,1000) to (1000,1000): the top edge.
    const n = normaliseSite({ ...withRoads(rev, [[3, 9_000]]), entrance_edge: 3 });
    expect(PlanSite.safeParse(n).success).toBe(true);
    const e = n.road_edges[0]!.edge_index;
    const a = n.plot[e]!;
    const b = n.plot[(e + 1) % 4]!;
    expect(a.y_mm).toBe(0);
    expect(b.y_mm).toBe(0);
    expect(n.entrance_edge).toBe(e);
  });

  it('builds a polygon from typed edges and turns, closing the last edge', () => {
    const s = siteFromTurns(
      [
        { length_mm: 9_000, turn_deg: 90 },
        { length_mm: 12_000, turn_deg: 90 },
        { length_mm: 9_000, turn_deg: 90 },
      ],
      'user',
    );
    expect(s.plot).toHaveLength(4);
    expect(siteArea(s)).toBe(108_000_000);
    expect(() =>
      siteFromTurns(
        [
          { length_mm: 9_000, turn_deg: 0 },
          { length_mm: 9_000, turn_deg: 0 },
        ],
        'user',
      ),
    ).toThrow();
  });

  it('converts the PS-1 plot rectangle only when asked, keeping its provenance', () => {
    const plan = createBlankPlan('p', { width_mm: 9_000, depth_mm: 15_000, source: 'sensor' });
    expect(plan.site).toBeUndefined();
    const s = siteFromPlot(plan)!;
    expect(siteArea(s)).toBe(135_000_000);
    expect(s.edges[0]!.length.source).toBe('sensor');
    expect(siteFromPlot(createBlankPlan('q'))).toBeNull();
  });
});

describe('edge classes', () => {
  it('road is front, the farthest edge is rear, the rest are sides', () => {
    const c = classifyEdges(withRoads(rectSite(9_000, 12_000, 'user'), [[0, 9_000]]));
    expect(c.map((e) => e.class)).toEqual(['front', 'side', 'rear', 'side']);
    expect(c.every((e) => e.class_source === 'auto')).toBe(true);
    expect(c[0]!.main_road).toBe(true);
  });

  it('a corner plot has two fronts; the rear is opposite the wider road', () => {
    const c = classifyEdges(
      withRoads(rectSite(9_000, 12_000, 'user'), [
        [0, 6_000],
        [1, 9_000],
      ]),
    );
    expect(c.map((e) => e.class)).toEqual(['front', 'front', 'side', 'rear']);
    expect(c[1]!.main_road).toBe(true);
  });

  it('with no road every edge is a side; a person override wins and is shown as user', () => {
    const s = rectSite(9_000, 12_000, 'user');
    expect(classifyEdges(s).every((e) => e.class === 'side')).toBe(true);
    let plan = applyPlanCommand(createBlankPlan('p'), { type: 'set_site', site: s });
    plan = applyPlanCommand(plan, { type: 'set_site_edge_class', edge_index: 2, class: 'front' });
    const c = classifyEdges(plan.site!);
    expect(c[2]).toMatchObject({ class: 'front', class_source: 'user' });
    plan = applyPlanCommand(plan, { type: 'set_site_edge_class', edge_index: 2, class: null });
    expect(classifyEdges(plan.site!)[2]!.class_source).toBe('auto');
  });
});

describe('buildable envelope', () => {
  it('rectangle: each edge moves in by its setback', () => {
    const s = {
      ...withRoads(rectSite(9_000, 12_000, 'user'), [[0, 9_000]]),
      rule_set: custom(3_000, 1_500, 1_000),
    };
    const e = buildableEnvelope(s);
    expect(e.ok).toBe(true);
    if (!e.ok) return;
    expect(e.rectangle).toEqual({ x_mm: 1_000, y_mm: 3_000, width_mm: 7_000, depth_mm: 7_500 });
    expect(e.area_mm2).toBeCloseTo(52_500_000, 0);
    expect(e.edges.map((x) => [x.class, x.setback_mm, x.rule_id])).toEqual([
      ['front', 3_000, 'CUSTOM-SETBACK-FRONT'],
      ['side', 1_000, 'CUSTOM-SETBACK-SIDE'],
      ['rear', 1_500, 'CUSTOM-SETBACK-REAR'],
      ['side', 1_000, 'CUSTOM-SETBACK-SIDE'],
    ]);
  });

  it('no rule set: the envelope is the plot itself', () => {
    const e = buildableEnvelope(rectSite(9_000, 12_000, 'user'));
    expect(e.ok && e.area_mm2).toBe(108_000_000);
  });

  it('L-shape: the reflex corner is mitred and every corner keeps its setback', () => {
    const s = { ...L, rule_set: custom(1_000, 1_000, 1_000) };
    const e = buildableEnvelope(s);
    expect(e.ok).toBe(true);
    if (!e.ok) return;
    expect(e.polygon).toHaveLength(6);
    // The inner (reflex) corner moves to (5000, 5000).
    expect(
      e.polygon.some((p) => Math.abs(p.x - 5_000) < 1e-6 && Math.abs(p.y - 5_000) < 1e-6),
    ).toBe(true);
    // The 10 m by 10 m inset square less the 6 m by 6 m part beyond the inner corner.
    expect(e.area_mm2).toBeCloseTo(100_000_000 - 36_000_000, 0);
    expect(e.rectangle).toBeNull();
  });

  it('trapezoid: the sloping side moves in square to itself', () => {
    const s = {
      ...makeSite(
        [
          { x_mm: 0, y_mm: 0 },
          { x_mm: 10_000, y_mm: 0 },
          { x_mm: 8_000, y_mm: 10_000 },
          { x_mm: 0, y_mm: 10_000 },
        ],
        'user',
      ),
      rule_set: custom(1_000, 1_000, 1_000),
    };
    const e = buildableEnvelope(s);
    expect(e.ok).toBe(true);
    if (!e.ok) return;
    const a = s.plot[1]!;
    const b = s.plot[2]!;
    // Every envelope corner is at least 1 m from the sloping edge's line.
    const len = Math.hypot(b.x_mm - a.x_mm, b.y_mm - a.y_mm);
    for (const p of e.polygon) {
      const d =
        Math.abs((b.x_mm - a.x_mm) * (a.y_mm - p.y) - (a.x_mm - p.x) * (b.y_mm - a.y_mm)) / len;
      expect(d).toBeGreaterThanOrEqual(999.99);
    }
    expect(e.area_mm2).toBeCloseTo(area(e.polygon), 3);
    expect(e.rectangle).toBeNull();
  });

  it('corner plot with two roads: both road edges take the front setback', () => {
    const s = {
      ...withRoads(rectSite(12_000, 15_000, 'user'), [
        [0, 9_000],
        [1, 6_000],
      ]),
      rule_set: custom(3_000, 2_000, 1_500),
    };
    const e = buildableEnvelope(s);
    expect(e.ok).toBe(true);
    if (!e.ok) return;
    expect(e.edges.map((x) => x.class)).toEqual(['front', 'front', 'rear', 'side']);
    expect(e.rectangle).toEqual({ x_mm: 1_500, y_mm: 3_000, width_mm: 7_500, depth_mm: 10_000 });
  });

  it('setbacks larger than the plot collapse with a plain reason and no polygon', () => {
    const e = buildableEnvelope({
      ...withRoads(rectSite(6_000, 6_000, 'user'), [[0, 6_000]]),
      rule_set: custom(3_000, 3_000, 1_000),
    });
    expect(e.ok).toBe(false);
    if (e.ok) return;
    expect(e.reason).toContain(COLLAPSED_ENVELOPE);
    expect(e.reason).toContain('front 3 m');
    expect('polygon' in e).toBe(false);
    const l = buildableEnvelope({ ...L, rule_set: custom(3_000, 3_000, 3_000) });
    expect(l.ok).toBe(false);
  });

  it('national guidance uses typed setbacks with the person as source', () => {
    const s = {
      ...withRoads(rectSite(9_000, 12_000, 'user'), [[0, 9_000]]),
      rule_set: nationalRuleSet({ front: 3_000, rear: 1_500, side: 0 }),
    };
    const r = resolveSiteRules(s);
    expect(r.setbacks.front).toMatchObject({ value: 3_000, basis: 'assumption' });
    const e = buildableEnvelope(s, r);
    expect(e.ok && e.rectangle).toEqual({ x_mm: 0, y_mm: 3_000, width_mm: 9_000, depth_mm: 7_500 });
  });
});

describe('facing is never guessed', () => {
  const base = applyPlanCommand(createBlankPlan('p'), {
    type: 'set_site',
    site: rectSite(9_000, 12_000, 'user'),
  });

  it('needs both a north the person set and the entrance edge', () => {
    expect(siteFacing(base).facing).toBeNull();
    const entrance = applyPlanCommand(base, { type: 'set_entrance_edge', edge_index: 0 });
    const r1 = siteFacing(entrance);
    expect(r1.facing).toBeNull();
    expect(r1.facing === null && r1.reason).toMatch(/never guesses/);
    const northOnly = applyPlanCommand(base, {
      type: 'set_north',
      north: { bearing_deg: 0, source: 'user', note: null },
    });
    expect(siteFacing(northOnly).facing).toBeNull();
    const both = applyPlanCommand(entrance, {
      type: 'set_north',
      north: { bearing_deg: 0, source: 'user', note: null },
    });
    expect(siteFacing(both)).toMatchObject({ facing: 'north', label: 'north' });
    expect(entrance.facing).toBeNull();
  });

  it('the road side answer sets north so that the entrance edge faces that way', () => {
    const plan = applyPlanCommands(base, [
      { type: 'set_entrance_edge', edge_index: 1 },
      { type: 'set_north', north: northForEdgeFacing(base.site!, 1, 'south') },
    ]);
    expect(siteFacing(plan)).toMatchObject({ facing: 'south' });
    // Edge 1 is the right side; it faces south when the top faces east.
    expect(plan.facing).toBe('east');
    expect(facingForNorth(12)).toBeNull();
  });

  it('set_north keeps a facing the person stated (BF-191, D-BF-1913, changes D-DS-145)', () => {
    // Before BF-191 a north off a quarter turn cleared the facing and a quarter turn rewrote it.
    // North and facing are now kept apart: a stored north wins for Vastu zones, and PL-NORTH-01
    // says when the two disagree.
    const stated = applyPlanCommand(base, { type: 'set_facing', facing: 'east' });
    const turned = applyPlanCommand(stated, {
      type: 'set_north',
      north: { bearing_deg: 30, source: 'user', note: null },
    });
    expect(turned.facing).toBe('east');
    expect(turned.north?.bearing_deg).toBe(30);
    const quarter = applyPlanCommand(stated, {
      type: 'set_north',
      north: { bearing_deg: 0, source: 'user', note: null },
    });
    expect(quarter.facing).toBe('east');
    expect(applyPlanCommand(turned, { type: 'set_north', north: null }).facing).toBe('east');
    expect(() =>
      applyPlanCommand(stated, {
        type: 'set_north',
        north: { bearing_deg: 360, source: 'user', note: null },
      }),
    ).toThrow('North must be 0 to 359 degrees.');
  });

  it('site commands are one step each and do not mark the plan edited', () => {
    const plan = applyPlanCommands(base, [
      { type: 'set_road_edge', edge_index: 0, road_width_mm: 9_000, source: 'user' },
      { type: 'set_rule_set', rule_set: custom(3_000, 1_500, 1_000) },
    ]);
    expect(plan.origin.edited).toBe(false);
    expect(plan.site!.road_edges).toHaveLength(1);
    expect(() =>
      applyPlanCommand(plan, {
        type: 'set_road_edge',
        edge_index: 7,
        road_width_mm: 9_000,
        source: 'user',
      }),
    ).toThrow();
    const cleared = applyPlanCommand(plan, { type: 'clear_site' });
    expect('site' in cleared).toBe(false);
  });

  it('editing an edge keeps provenance and refuses a crossing outline', () => {
    const plan = applyPlanCommand(base, {
      type: 'update_site_edge',
      edge_index: 1,
      length_mm: 14_000,
      source: 'sensor',
    });
    expect(plan.site!.edges[1]!.length.source).toBe('sensor');
    expect(plan.site!.edges[2]!.length.note).toMatch(/edge 2/);
    expect(() =>
      applyPlanCommand(base, {
        type: 'update_site_edge',
        edge_index: 1,
        angle_deg: 135,
        length_mm: 20_000,
        source: 'user',
      }),
    ).toThrow(/cross|positive|shorter/);
  });
});
