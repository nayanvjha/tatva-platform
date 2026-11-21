import { describe, expect, it } from 'vitest';
import { bedroomPlan, piece } from './__fixtures__/furniture-plans';
import { DEFAULT_LIGHTING, LIGHTING_PRESETS, lightingPreset } from './lighting';
import { compareSolids, expectedSolids, VIEW_AGREEMENT_COPY } from './view-agreement';

const plan = () => ({ ...bedroomPlan(), furniture: [piece('bed_king', 'f1', 2_000, 1_500, 90)] });

describe('EC-013 2D and 3D agreement', () => {
  it('lists every floor and piece the 2D plan places', () => {
    const list = expectedSolids(plan());
    expect(list.some((s) => s.kind === 'floor')).toBe(true);
    const bed = list.find((s) => s.id === 'furniture:f1')!;
    expect(bed).toMatchObject({ kind: 'furniture', z0: 0, z1: 450 });
    expect(Math.round(bed.max_x - bed.min_x)).toBe(2_050);
  });

  it('leaves furniture out when the 3D view draws none', () => {
    expect(expectedSolids(plan(), { furniture: false }).every((s) => s.kind === 'floor')).toBe(
      true,
    );
  });

  it('finds no difference when the 3D view measures the same boxes', () => {
    const e = expectedSolids(plan());
    const m = e.map((s) => ({ ...s, min_x: s.min_x + 0.4, max_y: s.max_y - 0.9 }));
    expect(compareSolids(e, m)).toEqual([]);
  });

  it('reports a piece that moved, one that is missing and one that is extra', () => {
    const e = expectedSolids(plan());
    const bed = e.find((s) => s.id === 'furniture:f1')!;
    const floor = e.find((s) => s.kind === 'floor')!;
    const moved = { ...bed, min_x: bed.min_x + 300, max_x: bed.max_x + 300 };
    const extra = { ...bed, id: 'furniture:ghost', label: 'Sofa' };
    const out = compareSolids(e, [moved, extra]);
    expect(out).toContainEqual(
      expect.objectContaining({ id: 'furniture:f1', problem: 'moved', off_mm: 300 }),
    );
    expect(out).toContainEqual(expect.objectContaining({ id: floor.id, problem: 'missing' }));
    expect(out).toContainEqual(
      expect.objectContaining({ id: 'furniture:ghost', problem: 'extra' }),
    );
  });

  it('checks height for furniture but not for floors', () => {
    const e = expectedSolids(plan());
    const m = e.map((s) => ({ ...s, z1: s.kind === 'floor' ? 5 : s.z1 + 100 }));
    const out = compareSolids(e, m);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ id: 'furniture:f1', problem: 'moved', off_mm: 100 });
  });

  it('says each difference in plain words', () => {
    const base = { id: 'x', kind: 'furniture' as const, label: 'Bed', off_mm: 0 };
    expect(VIEW_AGREEMENT_COPY.line({ ...base, problem: 'missing' })).toBe('Bed is missing in 3D.');
    expect(VIEW_AGREEMENT_COPY.line({ ...base, problem: 'moved' })).toBe(
      'Bed is in a different place in 3D.',
    );
  });
});

describe('EC-013 lighting presets', () => {
  it('has daylight, warm, neutral and cool, with daylight as the old scene', () => {
    expect(LIGHTING_PRESETS.map((p) => p.id)).toEqual(['day', 'warm', 'neutral', 'cool']);
    expect(lightingPreset(DEFAULT_LIGHTING)).toMatchObject({
      sky_intensity: 1.1,
      sun_intensity: 1.6,
    });
  });

  it('falls back to daylight for an unknown saved value', () => {
    expect(lightingPreset('disco').id).toBe('day');
    expect(lightingPreset(null).id).toBe('day');
  });
});
