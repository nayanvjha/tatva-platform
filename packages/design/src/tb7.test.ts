import type { DesignScene, WallSide } from '@tatva/contracts';
import { describe, expect, it } from 'vitest';
import {
  adaptRoom,
  benchSpanFinding,
  createBlankScene,
  measurement,
  objectFromLibrary,
  proposeBenchOptions,
  validateScene,
} from './index';

// TB-7 (D-TB-46 to D-TB-51): the living-room proposer, the bench on part of a wall, misfits never
// offered, the span check on a material change, the ceiling rules and photo-only capture, against
// the cases in TATVA-DOCS/27-AI-DESIGN-RESEARCH-BLUEPRINT/17-MVP-ACCEPTANCE-AND-TEST-CASES.md.

function living(w = 4_200, d = 5_500, source: 'tape' | 'photo_estimate' = 'tape'): DesignScene {
  const scene = createBlankScene({
    name: 'Living',
    roomType: 'living',
    width: measurement(w, source),
    depth: measurement(d, source),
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
  return scene;
}

/** A TV unit on the east wall covering y from `from` to `from + 1,800` (TC-03, TC-04). */
function withTv(from: number): DesignScene {
  const scene = living();
  const tv = objectFromLibrary('tv-unit-1800', 'tv-1', 4_200 - 200, from + 900);
  scene.objects.push({ ...tv, rotation_deg: 90 });
  return scene;
}

describe('living-room proposer (M-6, D-TB-48)', () => {
  it('proposes sofa, coffee table and TV unit in a 4.2 x 5.5 m room with no errors', () => {
    const candidates = adaptRoom(living());
    expect(candidates.length).toBeGreaterThanOrEqual(1);
    for (const c of candidates) {
      expect(c.validation.errors).toBe(0);
      const cats = c.scene.objects.map((o) => o.category);
      expect(cats).toEqual(expect.arrayContaining(['sofa', 'coffee_table']));
      const ids = validateScene(c.scene).findings.map((f) => f.rule_id);
      expect(ids).not.toContain('LIV-01');
    }
  });

  it('gives no candidate when the sofa cannot fit, rather than an invalid one', () => {
    expect(adaptRoom(living(1_800, 1_800))).toEqual([]);
  });
});

describe('bench on part of a wall (TC-03, TC-04, D-TB-47)', () => {
  const east: WallSide = 'east';

  it('TC-03: north of a TV at y 1,300 to 3,100, 3 ft fits, 4 ft fits, custom sits between', () => {
    const p = proposeBenchOptions(withTv(1_300), {
      wall: east,
      users: 2,
      segment: { from_mm: 0, to_mm: 1_300 },
    });
    expect(p.wall_length_mm).toBe(1_300);
    const [a, b, c] = p.options;
    expect(a!.object).not.toBeNull();
    expect(a!.shortfall_mm).toBeNull();
    // 4 ft (1,219 mm) in a 1,300 mm run leaves 81 mm: placed, but warned or refused, never silent.
    expect(b!.object === null ? b!.shortfall_mm! > 0 : b!.warnings.length > 0).toBe(true);
    expect(c!.length_mm).toBeGreaterThanOrEqual(914);
    expect(c!.length_mm).toBeLessThanOrEqual(1_300);
  });

  it('TC-04: in an 850 mm run neither 3 ft nor 4 ft is offered, each says by how much', () => {
    const p = proposeBenchOptions(withTv(850), {
      wall: east,
      users: 2,
      segment: { from_mm: 0, to_mm: 850 },
    });
    const [a, b] = p.options;
    expect(a!.object).toBeNull();
    expect(b!.object).toBeNull();
    expect(a!.shortfall_mm).toBe(64);
    expect(b!.shortfall_mm).toBe(369);
    expect(a!.recommended).toBe(false);
    expect(b!.recommended).toBe(false);
    expect(a!.warnings[0]).toContain('64 mm longer than the clear run');
  });
});

describe('span check on a material change (AC-16, TC-11, D-TB-49)', () => {
  it('solid oak to a veneered board reruns the check and reports both, geometry unchanged', () => {
    const bench = objectFromLibrary('bench-4ft-rounded', 'bench-1', 1_000, 500);
    const r = benchSpanFinding(bench, 'oak-natural', 'ash-veneer')!;
    expect(r.before.panel).toContain('solid wood');
    expect(r.after.panel).not.toBe(r.before.panel);
    expect(r.after.deflection_mm).toBeGreaterThan(r.before.deflection_mm);
    expect(r.changed).toBe(true);
    expect(r.message).toContain('A screening check, not an engineering approval.');
    expect(bench.width_mm).toBe(1_219);
  });

  it('is null for something that is not a bench, or an unknown material', () => {
    const sofa = objectFromLibrary('sofa-3-seat', 'sofa-1', 1_000, 500);
    expect(benchSpanFinding(sofa, 'linen-oat', 'oak-natural')).toBeNull();
    const bench = objectFromLibrary('bench-3ft-rounded', 'bench-1', 1_000, 500);
    expect(benchSpanFinding(bench, 'oak-natural', 'steel-unknown')).toBeNull();
  });
});

describe('ceiling rules (TC-07, TC-08)', () => {
  it('TC-07: a band of 1,800 mm in a 3.6 m room is an error asking at most 1,799 mm', () => {
    const scene = living(3_600, 4_000);
    scene.ceiling = { ...scene.ceiling, style: 'rectangular', drop_mm: 300, band_mm: 1_800 };
    const f = validateScene(scene).findings.find((x) => x.rule_id === 'CEIL-02');
    expect(f?.severity).toBe('error');
    expect(f?.required_mm).toBe(1_799);
  });

  it('TC-08: rounded corners of 450 mm on a 300 mm band warn, measured 450, required 300', () => {
    const scene = living();
    scene.ceiling = {
      ...scene.ceiling,
      style: 'rounded_corners',
      drop_mm: 300,
      band_mm: 300,
      corner_radius_mm: 450,
    };
    const f = validateScene(scene).findings.find((x) => x.rule_id === 'CEIL-03');
    expect(f?.severity).toBe('warning');
    expect(f?.measured_mm).toBe(450);
    expect(f?.required_mm).toBe(300);
  });
});

describe('photo-only capture (AC-18, TC-14, D-TB-51)', () => {
  it('stays estimated and concept only until a tape measurement arrives', () => {
    const photo = living(4_200, 5_500, 'photo_estimate');
    expect(photo.room.width.state).toBe('estimated');
    expect(validateScene(photo).readiness).toBe('concept_only');
    // A tape value not yet confirmed on site is still an estimate; the scale-reference prompt asks
    // for one confirmed tape measurement (D-TB-51).
    expect(measurement(4_200, 'tape').state).toBe('estimated');
    const taped = measurement(4_200, 'tape', { onSite: true });
    expect(taped.state).toBe('site_verified');
  });
});
