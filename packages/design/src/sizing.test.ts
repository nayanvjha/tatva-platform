import type { DesignScene } from '@tatva/contracts';
import { describe, expect, it } from 'vitest';
import {
  applyCommand,
  createBlankScene,
  measurement,
  objectFromLibrary,
  parseEdit,
  proposeBenchOptions,
  seatSpan,
  validateScene,
} from './index';

/** 4.2 × 5.5 m living room: door on the south wall, sofa against the north wall, coffee table. */
function livingRoom(source: 'tape' | 'photo_estimate' = 'tape'): DesignScene {
  const scene = createBlankScene({
    name: 'Living',
    roomType: 'living',
    width: measurement(4_200, source),
    depth: measurement(5_500, source),
    ceilingHeight: measurement(2_900, source),
  });
  scene.room.openings.push({
    id: 'door-1',
    kind: 'door',
    wall: 'south',
    offset_mm: 300,
    width: measurement(900, source),
    height_mm: 2_100,
    sill_mm: 0,
    swing: 'in_right',
  });
  scene.objects.push(
    objectFromLibrary('sofa-3-seat', 'sofa-1', 2_100, 450),
    objectFromLibrary('coffee-table-round', 'table-1', 2_100, 1_400),
  );
  return scene;
}

describe('bench sizing (doc 06 §4)', () => {
  it('offers 3 ft, 4 ft and a custom length, each placed clear of the room and explained', () => {
    const scene = livingRoom();
    const p = proposeBenchOptions(scene, { wall: 'west', users: 2 });
    expect(p.options.map((o) => [o.key, o.length_mm])).toEqual([
      ['A', 914],
      ['B', 1_219],
      ['C', 1_067],
    ]);
    expect(p.free_run_mm).toBe(2_400);
    for (const o of p.options) {
      expect(o.object).not.toBeNull();
      expect(o.findings.filter((f) => f.severity === 'error')).toEqual([]);
      expect(o.front_clear_mm).toBe(600);
      expect(o.reasons.length).toBeGreaterThan(1);
      expect(o.quantities[0]).toMatchObject({
        item: 'Seat top',
        formula: `${o.length_mm} × 400 mm`,
      });
      // The bench itself passes the same validator the editor uses.
      const report = validateScene({ ...scene, objects: [...scene.objects, o.object!] });
      expect(report.errors).toBe(0);
    }
    expect(p.options.filter((o) => o.recommended).map((o) => o.key)).toEqual(['B']);
  });

  it('a 4 ft solid wood top needs a centre leg for two people; 3 ft does not', () => {
    const p = proposeBenchOptions(livingRoom(), { wall: 'west', users: 2 });
    const [a, b] = p.options;
    expect(a!.span).toMatchObject({ ok: true, deflection_mm: 2.7, limit_mm: 4.1 });
    expect(b!.span).toMatchObject({ ok: false, needs_centre_leg: true, limit_mm: 5.6 });
    expect(b!.warnings.join(' ')).toMatch(/add a centre leg/);
    expect(b!.quantities.find((q) => q.item === 'Legs')!.quantity).toBe(6);
  });

  it('works the deflection out by formula, and an 18 mm board needs more support than wood', () => {
    // 5 × (2 × 1000 / 914) × 814⁴ / (384 × 9000 × 400 × 25³ / 12) = 2.67 mm
    expect(seatSpan(914, 400, 'solid_wood', 2).deflection_mm).toBeCloseTo(2.7, 1);
    const board = seatSpan(914, 400, 'board', 2);
    expect(board.ok).toBe(false);
    expect(board.needs_centre_leg).toBe(true);
    const p = proposeBenchOptions(livingRoom(), {
      wall: 'west',
      users: 2,
      material_id: 'white-laminate',
    });
    expect(p.options[0]!.span.panel).toBe('18 mm plywood top');
    expect(p.options[0]!.span.needs_centre_leg).toBe(true);
  });

  it('sizes the custom bench from the people when the wall allows it', () => {
    const p = proposeBenchOptions(livingRoom(), { wall: 'west', users: 3 });
    const c = p.options[2]!;
    expect(c).toMatchObject({ length_mm: 1_800, seats_comfortable: 3, recommended: true });
    expect(c.reasons.join(' ')).toMatch(/Sized from your 3 people/);
  });

  it('on a short wall the 4 ft bench does not fit cleanly and a shorter one is picked', () => {
    const scene = createBlankScene({
      name: 'Small living',
      roomType: 'living',
      width: measurement(2_200, 'tape'),
      depth: measurement(3_500, 'tape'),
      ceilingHeight: measurement(2_900, 'tape'),
    });
    scene.objects.push(objectFromLibrary('dresser-4-drawer', 'dresser-1', 500, 225));
    const p = proposeBenchOptions(scene, { wall: 'north', users: 2 });
    const [, b, c] = p.options;
    expect(p.free_run_mm).toBeGreaterThanOrEqual(1_067);
    expect(p.free_run_mm).toBeLessThan(1_219);
    expect(b!.findings.some((f) => f.severity === 'error')).toBe(true);
    expect(c).toMatchObject({ length_mm: 1_067, recommended: true });
  });

  it('an estimated room keeps every option a concept', () => {
    const p = proposeBenchOptions(livingRoom('photo_estimate'), { wall: 'west', users: 2 });
    for (const o of p.options) {
      expect(o.depends_on_state).toBe('estimated');
      expect(o.warnings.join(' ')).toMatch(/concept: measure before ordering/);
    }
  });

  it('"make this bench 6 inches shorter" changes only the length, then the room is rechecked', () => {
    const scene = livingRoom();
    const p = proposeBenchOptions(scene, { wall: 'west', users: 2 });
    const bench = { ...p.options[1]!.object!, id: 'bench-1' };
    const withBench = { ...scene, objects: [...scene.objects, bench] };
    const edit = parseEdit('Make this bench 6 inches shorter', bench);
    expect(edit).toMatchObject({
      ok: true,
      commands: [{ type: 'resize', id: 'bench-1', width_mm: 1_067 }],
    });
    if (!edit.ok) return;
    const after = applyCommand(withBench, edit.commands[0]!);
    const edited = after.objects.find((o) => o.id === 'bench-1')!;
    expect([edited.width_mm, edited.depth_mm, edited.height_mm]).toEqual([1_067, 400, 450]);
    expect([edited.x_mm, edited.y_mm, edited.material_id]).toEqual([
      bench.x_mm,
      bench.y_mm,
      bench.material_id,
    ]);
    expect(validateScene(after).errors).toBe(0);
    expect(parseEdit('10 cm deeper', bench)).toMatchObject({
      commands: [{ type: 'resize', depth_mm: 500 }],
    });
  });
});
