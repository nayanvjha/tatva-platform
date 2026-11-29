import type { PlanCamera } from '@tatva/contracts';
import { describe, expect, it } from 'vitest';
import { bedroomPlan, piece } from './__fixtures__/furniture-plans';
import { BENCH_IE_ROOMS, buildBenchPlan } from './bench-ie';
import { applyPlanCommands } from './commands';
import { furnishRoom } from './furniture/furnish';
import { cameraPose, lineImageSvg, sceneLineImage } from './scene-lines';

// Walls on centre lines: the room runs 0..4,000 in x and 0..3,500 in y; the door is on y = 3,500.
const walk = (yaw_deg: number): PlanCamera => ({
  name: 'Test',
  level_id: null,
  kind: 'walk',
  target: { x_mm: 2_000, y_mm: 0, z_mm: 1_500 },
  yaw_deg,
  pitch_deg: 0,
  distance_mm: null,
  eye: { x_mm: 2_000, y_mm: 2_900, z_mm: 1_500 },
});

describe('IE-M5 step 1: a line drawing of a plan from a saved camera', () => {
  it('a walk camera at yaw 180 looks along plan -y (scene -z)', () => {
    const { forward } = cameraPose(walk(180));
    expect(forward.x).toBeCloseTo(0, 9);
    expect(forward.y).toBeCloseTo(0, 9);
    expect(forward.z).toBeCloseTo(-1, 9);
  });

  it('puts the far wall where the arithmetic says', () => {
    const img = sceneLineImage(bedroomPlan(), walk(180), { width_px: 800, height_px: 600 });
    // Far wall (y = 0) is 2,900 mm ahead; its floor line is 1,500 mm below the eye.
    const f = 300 / Math.tan((70 * Math.PI) / 360);
    const floorY = 300 + (f * 1_500) / 2_900;
    const ceilY = 300 - (f * (2_700 - 1_500)) / 2_900;
    const horiz = img.lines.filter((l) => l.kind === 'wall' && Math.abs(l.y1 - l.y2) < 0.2);
    expect(horiz.some((l) => Math.abs(l.y1 - floorY) < 0.2)).toBe(true);
    // The far wall's two corners are 2,000 mm either side of the eye.
    const cornerX = (f * 2_000) / 2_900;
    const verticals = img.lines.filter((l) => l.kind === 'wall' && Math.abs(l.x1 - l.x2) < 0.2);
    expect(verticals.some((l) => Math.abs(l.x1 - (400 - cornerX)) < 0.2)).toBe(true);
    expect(verticals.some((l) => Math.abs(l.x1 - (400 + cornerX)) < 0.2)).toBe(true);
    expect(img.fov_deg).toBe(70);
    expect(Number.isFinite(ceilY)).toBe(true);
  });

  it('draws the door behind the camera only when turned to face it', () => {
    const plan = bedroomPlan();
    const ahead = sceneLineImage(plan, walk(180), { width_px: 800, height_px: 600 });
    // Stand 2,500 mm from the door wall so the door (850 to 1,750 mm right of the eye) is in view.
    const back = { ...walk(0), eye: { x_mm: 2_000, y_mm: 1_000, z_mm: 1_500 } };
    const behind = sceneLineImage(plan, back, { width_px: 800, height_px: 600 });
    expect(ahead.lines.some((l) => l.kind === 'opening')).toBe(false);
    expect(behind.lines.some((l) => l.kind === 'opening')).toBe(true);
  });

  it('never returns a non-finite coordinate and is deterministic', () => {
    const plan = bedroomPlan();
    const a = sceneLineImage(plan, walk(135), { width_px: 640, height_px: 480 });
    const b = sceneLineImage(plan, walk(135), { width_px: 640, height_px: 480 });
    expect(a).toEqual(b);
    for (const l of a.lines) expect([l.x1, l.y1, l.x2, l.y2].every(Number.isFinite)).toBe(true);
  });

  it('writes a standalone SVG', () => {
    const svg = lineImageSvg(
      sceneLineImage(bedroomPlan(), walk(180), { width_px: 320, height_px: 240 }),
    );
    expect(svg.startsWith('<svg')).toBe(true);
    expect(svg).toContain('<line ');
  });

  it('writes a sample drawing of a furnished benchmark room when asked (IE_LINES_OUT)', async () => {
    const out = process.env.IE_LINES_OUT;
    if (!out) return;
    let plan = buildBenchPlan(BENCH_IE_ROOMS.find((r) => r.id === 'ie-04-master-bedroom')!);
    const room = plan.rooms[0]!;
    plan = applyPlanCommands(
      plan,
      furnishRoom(plan, room.id, 'standard', undefined, { preferClearance: true }).commands,
    );
    const xs = plan.nodes.map((n) => n.x_mm);
    const ys = plan.nodes.map((n) => n.y_mm);
    const cam: PlanCamera = {
      ...walk(180),
      eye: {
        x_mm: (Math.min(...xs) + Math.max(...xs)) / 2,
        y_mm: Math.max(...ys) - 300,
        z_mm: 1_500,
      },
    };
    const { writeFileSync } = await import('node:fs');
    writeFileSync(out, lineImageSvg(sceneLineImage(plan, cam, { width_px: 1024, height_px: 768 })));
    const vis = sceneLineImage(plan, cam, { width_px: 1024, height_px: 768, mode: 'visible' });
    writeFileSync(out.replace(/\.svg$/, '-visible.svg'), lineImageSvg(vis));
    writeFileSync(out.replace(/\.svg$/, '-visible.json'), JSON.stringify(vis));
  });

  describe('visible mode (the IE-M5 step 3 reference)', () => {
    const opts = { width_px: 800, height_px: 600, mode: 'visible' as const };

    it('draws the far wall on its inside face, not its centre line', () => {
      const plan = bedroomPlan();
      const half = plan.walls[0]!.thickness_mm / 2;
      const img = sceneLineImage(plan, walk(180), opts);
      const f = 300 / Math.tan((70 * Math.PI) / 360);
      // The far inside face is at y = half; the eye is at y = 2,900.
      const floorY = 300 + (f * 1_500) / (2_900 - half);
      const horiz = img.lines.filter((l) => l.kind === 'wall' && Math.abs(l.y1 - l.y2) < 0.2);
      expect(horiz.some((l) => Math.abs(l.y1 - floorY) < 0.3)).toBe(true);
      expect(img.lines.some((l) => l.kind === 'floor')).toBe(false);
    });

    it('cuts the far wall where a wardrobe stands in front of it', () => {
      const base = bedroomPlan();
      const level = base.levels[0]!.id;
      const withBox = {
        ...base,
        furniture: [piece('wardrobe_2door', 'w1', 2_000, 1_500, 0, level)],
      };
      const f = 300 / Math.tan((70 * Math.PI) / 360);
      const half = base.walls[0]!.thickness_mm / 2;
      const floorY = 300 + (f * 1_500) / (2_900 - half);
      const farFloor = (lines: ReturnType<typeof sceneLineImage>['lines']) =>
        lines.filter(
          (l) =>
            l.kind === 'wall' && Math.abs(l.y1 - floorY) < 0.5 && Math.abs(l.y2 - floorY) < 0.5,
        );
      const open = farFloor(sceneLineImage(base, walk(180), opts).lines);
      const cut = farFloor(sceneLineImage(withBox, walk(180), opts).lines);
      // Unblocked, one run crosses the middle of the picture; behind the wardrobe it is in two parts
      // and none of them crosses the middle.
      expect(open.some((l) => Math.min(l.x1, l.x2) < 400 && Math.max(l.x1, l.x2) > 400)).toBe(true);
      expect(cut.length).toBeGreaterThanOrEqual(2);
      expect(cut.some((l) => Math.min(l.x1, l.x2) < 400 && Math.max(l.x1, l.x2) > 400)).toBe(false);
    });

    it('keeps the door frame when facing the door, on the inside face', () => {
      const plan = bedroomPlan();
      const back = { ...walk(0), eye: { x_mm: 2_000, y_mm: 1_000, z_mm: 1_500 } };
      const img = sceneLineImage(plan, back, opts);
      expect(img.lines.some((l) => l.kind === 'opening')).toBe(true);
    });

    it('in a 2BHK, hides the rooms behind a solid wall', () => {
      const spec = BENCH_IE_ROOMS.find((r) => r.id === 'ie-09-indian-2bhk')!;
      const plan = buildBenchPlan(spec);
      const id = (name: string) => plan.rooms.find((r) => r.name === name)!.id;
      // Stand at the west end of Bedroom 1 and look east, at the solid wall shared with the bathroom.
      const cam: PlanCamera = { ...walk(90), eye: { x_mm: 300, y_mm: 6_000, z_mm: 1_500 } };
      const all = sceneLineImage(plan, cam, { width_px: 800, height_px: 600 });
      const vis = sceneLineImage(plan, cam, opts);
      expect(vis.lines.length).toBeLessThan(all.lines.length);
      const ids = new Set(vis.lines.map((l) => l.element_id));
      expect(ids.has(id('Bedroom 1'))).toBe(true);
      expect(ids.has(id('Bathroom'))).toBe(false);
      expect(ids.has(id('Bedroom 2'))).toBe(false);
      expect(sceneLineImage(plan, cam, opts)).toEqual(vis);
      for (const l of vis.lines) expect([l.x1, l.y1, l.x2, l.y2].every(Number.isFinite)).toBe(true);
    });

    it('draws no corner line where a partition meets a straight face from the other side', () => {
      const spec = BENCH_IE_ROOMS.find((r) => r.id === 'ie-09-indian-2bhk')!;
      const plan = buildBenchPlan(spec);
      const living = plan.rooms.find((r) => r.name === 'Living')!.id;
      // Stand in the Living room and look south at the bedroom wall (y = 4,200). The bedroom and
      // bathroom partitions meet it from the far side at x = 3,600 and 5,400.
      const cam: PlanCamera = { ...walk(0), eye: { x_mm: 4_500, y_mm: 600, z_mm: 1_500 } };
      const img = sceneLineImage(plan, cam, opts);
      const f = 300 / Math.tan((70 * Math.PI) / 360);
      const half = plan.walls[0]!.thickness_mm / 2;
      const depth = 4_200 - half - 600;
      const xs = [3_600, 5_400].map((x) => 400 + (f * (x - 4_500)) / depth);
      const verticals = img.lines.filter(
        (l) => l.element_id === living && l.kind === 'wall' && Math.abs(l.x1 - l.x2) < 0.2,
      );
      for (const x of xs) expect(verticals.some((l) => Math.abs(l.x1 - x) < 1)).toBe(false);
      expect(img.lines.some((l) => l.element_id === living)).toBe(true);
    });
  });
});
