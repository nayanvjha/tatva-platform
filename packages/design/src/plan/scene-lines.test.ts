import type { PlanCamera } from '@tatva/contracts';
import { describe, expect, it } from 'vitest';
import { bedroomPlan } from './__fixtures__/furniture-plans';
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
  });
});
