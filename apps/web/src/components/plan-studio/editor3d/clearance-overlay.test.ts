import type { PlanFurniture, PlanScene } from '@tatva/contracts';
import {
  analysePlan,
  applyPlanCommands,
  BENCH_IE_HOME,
  BENCH_IE_ROOMS,
  BENCH_IE_SET,
  buildBenchPlan,
  clearanceZones,
  DEFAULT_RULES,
  doorSweeps,
  furnishRoom,
  furnitureBlocksFloor,
  furnitureClearDepth,
  furnitureFootprint,
  genericFurniture,
  genericPiece,
  PLAN_RULES_VERSION,
  roomAt,
  validatePlan,
  zonePolygon,
} from '@tatva/design';
import { describe, expect, it } from 'vitest';
import { clearancePlan } from '../fixture';
import { clearanceOverlay, tagWords } from './clearance-overlay';
import { moveCommand } from './gizmo-map';

/** A bench-ie-v0 plan furnished with the standard sets, as `runBenchRoom` does. */
function furnished(spec: (typeof BENCH_IE_ROOMS)[number]): PlanScene {
  let plan = buildBenchPlan(spec);
  for (const r of plan.rooms)
    plan = applyPlanCommands(plan, furnishRoom(plan, r.id, 'standard').commands);
  return plan;
}

/**
 * An independent reading of one shortfall: the engine's own clear depth for that zone, worked out
 * here from `furnitureClearDepth` with the room and the other floor-standing pieces.
 */
function clearDepthOf(plan: PlanScene, f: PlanFurniture, ruleId: string, need: number) {
  const an = analysePlan(plan, f.level_id);
  const room = roomAt(an, { x: f.x_mm, y: f.y_mm })!;
  const others = plan.furniture
    .filter((o) => o.id !== f.id && o.level_id === f.level_id && furnitureBlocksFloor(o))
    .map((o) => ({ f: o, poly: furnitureFootprint(o) }));
  const zones = clearanceZones(f).filter((z) => z.rule.id === ruleId && z.need_mm === need);
  return zones.map((z) => furnitureClearDepth(f, z, room, others));
}

describe('AHS-P05.5 clearance overlay equals the clearance engine', () => {
  const plans = [...BENCH_IE_ROOMS, BENCH_IE_HOME].map((s) => ({ id: s.id, plan: furnished(s) }));

  it(`reads ${BENCH_IE_SET}`, () => {
    expect(plans.length).toBeGreaterThan(5);
    expect(plans.some((p) => p.plan.furniture.length > 0)).toBe(true);
  });

  it('draws exactly the zones clearanceZones gives, at zonePolygon, for every floor-standing piece', () => {
    for (const { plan } of plans) {
      const o = clearanceOverlay(plan);
      const expected = plan.furniture
        .filter((f) => furnitureBlocksFloor(f))
        .flatMap((f) =>
          clearanceZones(f).map((z) => ({
            piece_id: f.id,
            rule_id: z.rule.id,
            need_mm: z.need_mm,
            polygon: zonePolygon(f, z),
          })),
        );
      const got = o.zones.map(({ piece_id, rule_id, need_mm, polygon }) => ({
        piece_id,
        rule_id,
        need_mm,
        polygon,
      }));
      const key = (z: { piece_id: string; rule_id: string; need_mm: number }) =>
        `${z.piece_id}|${z.rule_id}|${z.need_mm}`;
      expect([...got].sort((a, b) => key(a).localeCompare(key(b)))).toEqual(
        [...expected].sort((a, b) => key(a).localeCompare(key(b))),
      );
      expect(o.rules_version).toBe(PLAN_RULES_VERSION);
    }
  });

  it('tags every PL-FURN-04 the checks list has, with the engine numbers in whole mm', () => {
    let tags = 0;
    for (const { id, plan } of plans) {
      const o = clearanceOverlay(plan);
      const listed = validatePlan(plan)
        .filter((f) => f.rule_id === 'PL-FURN-04')
        .map((f) => f.message)
        .sort();
      const clearance = o.tags.filter((t) => t.kind === 'clearance');
      expect(clearance.map((t) => t.message).sort(), id).toEqual(listed);
      for (const t of clearance) {
        tags += 1;
        expect(Number.isInteger(t.measured_mm)).toBe(true);
        expect(Number.isInteger(t.required_mm)).toBe(true);
        expect(t.measured_mm!).toBeLessThan(t.required_mm!);
        // The sentence carries the same numbers ("has 540 mm clear ...; 600 mm proposed").
        expect(t.message).toContain(`${t.measured_mm!.toLocaleString('en-IN')} mm clear`);
        expect(t.message).toContain(`${t.required_mm!.toLocaleString('en-IN')} mm proposed`);
        // An independent reading of the same zone gives the same clear depth (LIV-01, the sofa to
        // coffee table gap, has no zone of its own and is checked through the message above).
        const f = plan.furniture.find((x) => x.id === t.piece_id)!;
        if (t.rule_id !== DEFAULT_RULES.sofa_table_min.id) {
          const depths = clearDepthOf(plan, f, t.rule_id!, t.required_mm!);
          expect(depths).toContain(t.measured_mm);
          // Its zone is marked short.
          expect(
            o.zones.some(
              (z) =>
                z.piece_id === t.piece_id &&
                z.rule_id === t.rule_id &&
                z.need_mm === t.required_mm &&
                z.short,
            ),
          ).toBe(true);
        }
      }
      // No zone is marked short without a tag.
      for (const z of o.zones.filter((x) => x.short))
        expect(clearance.some((t) => t.piece_id === z.piece_id && t.rule_id === z.rule_id)).toBe(
          true,
        );
    }
    expect(tags).toBeGreaterThan(0);
  });

  it('tags a piece standing in a door swing (PL-FURN-03), in words, with no invented number', () => {
    const spec = BENCH_IE_ROOMS.find((s) => (s.doors_between ?? []).length > 0)!;
    const plan = buildBenchPlan(spec);
    const sweep = doorSweeps(analysePlan(plan))[0]!;
    const c = sweep.poly.reduce((a, p) => ({ x: a.x + p.x, y: a.y + p.y }), { x: 0, y: 0 });
    const at = { x_mm: c.x / sweep.poly.length, y_mm: c.y / sweep.poly.length, rotation_deg: 0 };
    const item = genericFurniture('side_table')!;
    const withPiece = {
      ...plan,
      furniture: [genericPiece(item, 'in_swing', plan.levels[0]!.id, at)],
    };
    const o = clearanceOverlay(withPiece);
    const door = o.tags.filter((t) => t.kind === 'door');
    expect(door).toHaveLength(
      validatePlan(withPiece).filter((f) => f.rule_id === 'PL-FURN-03').length,
    );
    expect(door.length).toBeGreaterThan(0);
    expect(door[0]!.measured_mm).toBeNull();
    expect(tagWords(door[0]!, 'metric')).toBe('A piece blocks a door');
  });

  it('builds the benchmark home overlay quickly (recorded, an estimate on this machine)', () => {
    const home = plans.find((p) => p.id === BENCH_IE_HOME.id)!.plan;
    clearanceOverlay(home);
    const runs = Array.from({ length: 5 }, () => clearanceOverlay(home).build_ms).sort(
      (a, b) => a - b,
    );
    // The prompt proposes under 50 ms on the founder's laptop; this only guards a large regression.
    expect(runs[2]!).toBeLessThan(250);
  });
});

describe('AHS-P05.5 clearance fixture', () => {
  it('has no warning where the sofa stands, and a path shortfall once it moves near the wall', () => {
    const p = clearancePlan();
    expect(clearanceOverlay(p).tags).toEqual([]);
    expect(clearanceOverlay(p).zones.map((z) => z.rule_id)).toEqual([DEFAULT_RULES.path_width.id]);
    // The same command the 3D view's typed move (G, Y, 1300, Enter) sends.
    const moved = applyPlanCommands(p, [moveCommand('sofa_1', 0, 1_300)!]);
    const o = clearanceOverlay(moved);
    expect(o.tags).toHaveLength(1);
    const t = o.tags[0]!;
    expect(t.piece_id).toBe('sofa_1');
    expect(t.required_mm).toBe(DEFAULT_RULES.path_width.value_mm);
    expect(t.measured_mm).toBeLessThan(DEFAULT_RULES.path_width.value_mm);
    expect(o.zones[0]!.short).toBe(true);
    expect(tagWords(t, 'metric')).toBe(
      `${t.measured_mm!.toLocaleString('en-IN')} mm clear, needs ${t.required_mm!.toLocaleString('en-IN')} mm`,
    );
  });
});
