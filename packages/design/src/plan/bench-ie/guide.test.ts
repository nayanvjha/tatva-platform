import { describe, expect, it } from 'vitest';
import { BENCH_IE_HOME, BENCH_IE_ROOMS } from './index';
import { BENCH_EYE_MM, benchGuideRoom } from './guide';

/** IE-M5 step 2: the benchmark camera per room and its visible-line drawing. */
describe('bench-ie guide rooms', () => {
  const size = { width_px: 1024, height_px: 683 };

  it('makes a walk camera at eye height looking at the door for every bench room', () => {
    for (const spec of [...BENCH_IE_ROOMS, BENCH_IE_HOME]) {
      const g = benchGuideRoom(spec);
      expect(g.camera.kind).toBe('walk');
      expect(g.camera.eye?.z_mm).toBe(BENCH_EYE_MM);
      expect(g.doors).toBeGreaterThan(0);
      expect(g.room_type).toMatch(/^[a-z_]+$/);
      expect(g.width_mm).toBeGreaterThan(0);
      expect(g.depth_mm).toBeGreaterThan(0);
      const d = g.draw(size);
      // The door the camera faces is in the drawing, and so are walls.
      expect(d.lines.some((l) => l.kind === 'opening')).toBe(true);
      expect(d.lines.some((l) => l.kind === 'wall')).toBe(true);
    }
  });

  it('is deterministic: the same spec gives the same camera and lines', () => {
    const spec = BENCH_IE_ROOMS.find((r) => r.id === 'ie-04-master-bedroom')!;
    const a = benchGuideRoom(spec);
    const b = benchGuideRoom(spec);
    expect(a.camera).toEqual(b.camera);
    expect(a.draw(size)).toEqual(b.draw(size));
  });

  it('stands across a single room from its south door and looks roughly south at it', () => {
    const g = benchGuideRoom(BENCH_IE_ROOMS.find((r) => r.id === 'ie-04-master-bedroom')!);
    // Door on the south wall (y = 3,900); the eye stands near the north wall.
    expect(g.camera.eye!.y_mm).toBeLessThan(1_000);
    // Yaw 0 looks along plan +y (south).
    expect(Math.abs(g.camera.yaw_deg)).toBeLessThan(45);
    expect(g.camera_note).toContain('south');
  });
});
