import { describe, expect, it } from 'vitest';
import { analysePlan } from '../analyse';
import { DEFAULT_BRIEF } from '../language';
import { provenance } from '../model';
import { nationalRuleSet, rectSite } from '../site';
import { checkBriefOnSite } from '../site-checks';
import { generatePlansV2 } from './index';
import { makeFrame, topFacingFor, zoneRooms } from './zoning';
import { buildProgramme } from './programme';
import type { PlanScene, PlanSite } from '@tatva/contracts';

const siteWithRoad = (edge: number): PlanSite => ({
  ...rectSite(13_000, 18_000, 'user'),
  road_edges: [
    { edge_index: edge, road_width_mm: { value_mm: 9_000, provenance: provenance('user', 9_000) } },
  ],
  entrance_edge: edge,
  rule_set: nationalRuleSet({ front: 3_000, rear: 1_500, side: 1_000 }),
});

function mainDoorSide(scene: PlanScene) {
  const an = analysePlan(scene);
  const main = an.openings.find(
    (o) => o.opening.kind === 'door' && o.sides.filter(Boolean).length === 1,
  )!;
  const xs = scene.nodes.map((n) => n.x_mm);
  const ys = scene.nodes.map((n) => n.y_mm);
  const c = main.centre!;
  const d = {
    top: Math.abs(c.y - Math.min(...ys)),
    bottom: Math.abs(c.y - Math.max(...ys)),
    left: Math.abs(c.x - Math.min(...xs)),
    right: Math.abs(c.x - Math.max(...xs)),
  };
  return (Object.entries(d) as [keyof typeof d, number][]).sort((a, b) => a[1] - b[1])[0]![0];
}

describe('generator v2 zoning (DS-019 sub-task 5)', () => {
  it('turns the layout so the entrance edge is respected', () => {
    const sides = ['top', 'right', 'bottom', 'left'] as const;
    for (let edge = 0; edge < 4; edge++) {
      const site = siteWithRoad(edge);
      const brief = { ...DEFAULT_BRIEF, home: 'independent_house' as const };
      const check = checkBriefOnSite(brief, site);
      if (!check.ok || !check.envelope?.ok) throw new Error('fixture');
      const frame = makeFrame(brief, site, check.envelope);
      if ('error' in frame) throw new Error(frame.error);
      expect(frame.quarter).toBe(edge);
      const res = generatePlansV2({ brief, site });
      expect(res.ok).toBe(true);
      if (!res.ok) continue;
      for (const v of res.variants) expect(mainDoorSide(v.scene)).toBe(sides[edge]);
    }
  });

  it('with no site the entrance is the top, as v1', () => {
    const res = generatePlansV2({ brief: DEFAULT_BRIEF, site: null });
    expect(res.ok).toBe(true);
    if (res.ok) for (const v of res.variants) expect(mainDoorSide(v.scene)).toBe('top');
  });

  it('facing null never gives compass reasoning', () => {
    const res = generatePlansV2({
      brief: { ...DEFAULT_BRIEF, vastu: true, facing: null },
      site: null,
    });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    for (const v of res.variants) {
      expect(v.scene.facing).toBeNull();
      expect(v.vastu).toBeNull();
      expect(v.reasons.some((r) => /north|south|east|west|vastu/i.test(r.text))).toBe(false);
    }
  });

  it("turns the person's entrance facing into the sheet top's facing, never inventing one", () => {
    expect(topFacingFor(null, { x: 0, y: -1 })).toBeNull();
    expect(topFacingFor('east', { x: 0, y: -1 })).toBe('east');
    // Entrance at the bottom facing north: the top faces south.
    expect(topFacingFor('north', { x: 0, y: 1 })).toBe('south');
    // Entrance on the right facing east: the top faces north.
    expect(topFacingFor('east', { x: 1, y: 0 })).toBe('north');
    const res = generatePlansV2({
      brief: { ...DEFAULT_BRIEF, home: 'independent_house', facing: 'north' },
      site: siteWithRoad(2),
    });
    expect(res.ok && res.variants.every((v) => v.scene.facing === 'south')).toBe(true);
  });

  it('puts public rooms at the front and private rooms at the back', () => {
    const p = buildProgramme({ ...DEFAULT_BRIEF, extras: ['foyer', 'utility'] });
    const a = zoneRooms(p, 'A');
    expect(a.front.map((r) => r.key)).toEqual(['foyer', 'living', 'dining']);
    expect(a.middle.map((r) => r.key)).toContain('kitchen');
    expect(a.back.every((r) => r.zone === 'private')).toBe(true);
    const b = zoneRooms(p, 'B');
    expect(b.front.map((r) => r.key)).toContain('kitchen');
  });
});
