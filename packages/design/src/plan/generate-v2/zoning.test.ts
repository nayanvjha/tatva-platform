import { describe, expect, it } from 'vitest';
import { analysePlan } from '../analyse';
import { DEFAULT_BRIEF } from '../language';
import { provenance } from '../model';
import { nationalRuleSet, rectSite } from '../site';
import { checkBriefOnSite } from '../site-checks';
import { generatePlansV2 } from './index';
import { lPlot, trapezoid, withRoads } from '../benchmark/fixtures';
import { isSinglePiece } from './geom';
import {
  frameOuterArea,
  makeFrame,
  minFrameDepth,
  minFrameWidth,
  shrinkFrame,
  topFacingFor,
  toWorld,
  zoneRooms,
} from './zoning';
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

describe('frame shrink to the allowed footprint (BF-042, D-BF-0420)', () => {
  const brief = { ...DEFAULT_BRIEF, home: 'independent_house' as const };
  const prog = buildProgramme(brief);
  const entranceEdge = (poly: { x: number; y: number }[]) =>
    poly
      .filter((p) => p.y === 0)
      .map((p) => p.x)
      .sort((a, b) => a - b);

  function framed(site: PlanSite, cap: number | null) {
    const check = checkBriefOnSite(brief, site);
    if (!check.ok || !check.envelope?.ok) throw new Error('fixture');
    const f = makeFrame(brief, site, check.envelope, cap);
    if ('error' in f) throw new Error(f.error);
    return f;
  }

  it('cuts the rear first on the 50 mm step, keeps the entrance edge and never grows', () => {
    const site = siteWithRoad(0);
    const full = framed(site, null);
    const before = frameOuterArea(full.poly);
    const cap = before - 6_000_000;
    const f = framed(site, cap);
    expect(f.cap).toBeDefined();
    expect(f.cap!.over).toBe(false);
    expect(f.cap!.outer_mm2).toBeLessThanOrEqual(cap);
    expect(frameOuterArea(f.poly)).toBe(f.cap!.outer_mm2);
    expect(f.cap!.cut_depth_mm).toBeGreaterThan(0);
    expect(f.cap!.cut_width_mm).toBe(0);
    expect(f.cap!.cut_depth_mm % 50).toBe(0);
    expect(f.D).toBe(full.D - f.cap!.cut_depth_mm);
    expect(f.W).toBe(full.W);
    // The entrance edge (y = 0) is unchanged and the frame still maps to the same world place.
    expect(entranceEdge(f.poly)).toEqual(entranceEdge(full.poly));
    expect(toWorld(f, { x: 0, y: 0 })).toEqual(toWorld(full, { x: 0, y: 0 }));
    // One step less of a cut is over the cap: the cut is the least that fits.
    const less = shrinkFrame(full.poly, cap, 0, 0, false, false);
    expect(less.cap.cut_depth_mm).toBe(f.cap!.cut_depth_mm);
    // A cap above the frame changes nothing.
    const none = framed(site, before + 1);
    expect(none.cap).toBeUndefined();
    expect(none.poly).toEqual(full.poly);
  });

  it('stops cutting depth at minFrameDepth, then narrows from the side without a road', () => {
    const site = siteWithRoad(0);
    const full = framed(site, null);
    const minD = minFrameDepth(prog);
    expect(minD).toBeGreaterThanOrEqual(3_000 + 1_800 + 3_000);
    const cap = frameOuterArea(full.poly) * 0.55;
    const f = framed(site, cap);
    expect(f.D).toBeGreaterThanOrEqual(minD);
    expect(full.D - f.D).toBe(f.cap!.cut_depth_mm);
    expect(f.cap!.cut_width_mm).toBeGreaterThan(0);
    expect(f.cap!.cut_width_mm % 50).toBe(0);
    expect(f.cap!.cut_side).toBe('right');
    // A road on the right sends the cut to the left; the entrance edge's left end moves in.
    const s = shrinkFrame(full.poly, cap, minD, minFrameWidth(prog), false, true);
    expect(s.cap.cut_side).toBe('left');
    expect(Math.min(...s.poly.map((p) => p.x))).toBe(s.cap.cut_width_mm);
    expect(Math.min(...s.poly.map((p) => p.y))).toBe(0);
  });

  it('an L shape and a trapezoid stay one piece, never grow and keep the entrance line', () => {
    for (const plot of [lPlot(15_000, 18_000, 6_000, 7_000), trapezoid(12_000, 18_000, 3_000)]) {
      const site = withRoads(plot, [[0, 9_000]], 0);
      const full = framed(site, null);
      const before = frameOuterArea(full.poly);
      const f = framed(site, before * 0.8);
      expect(isSinglePiece(f.poly)).toBe(true);
      expect(frameOuterArea(f.poly)).toBeLessThanOrEqual(before);
      expect(f.cap!.outer_mm2).toBeLessThanOrEqual(before * 0.8);
      expect(Math.min(...f.poly.map((p) => p.y))).toBe(0);
      expect(entranceEdge(f.poly)[0]).toBe(entranceEdge(full.poly)[0]);
    }
  });

  it('with no site the cap is ignored (no-site output unchanged)', () => {
    const a = makeFrame(brief, null, null);
    const b = makeFrame(brief, null, null, 1_000_000);
    expect(b).toEqual(a);
  });
});
