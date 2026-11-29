import { type PlanBrief, type PlanScene, SpatialIndex } from '@tatva/contracts';
import { describe, expect, it } from 'vitest';
import { generatePlansV2 } from '../plan/generate-v2';
import { DEFAULT_BRIEF } from '../plan/language';
import { assembleSpatialIndex } from './index-score';

/**
 * SI-002 acceptance: a confirmed sample plan returns an index 0 to 10 with a band, per-pillar
 * sub-scores, reasons, confidence and method, and per-room and per-floor roll-ups; weights come
 * from the passed config and change the overall as the shown arithmetic predicts; pillars without
 * real inputs are labelled pending; the index is never a professional assessment here.
 */

const BRIEF: PlanBrief = { ...DEFAULT_BRIEF, facing: 'north', bedrooms: 2, bathrooms: 2 };

/** A generated, north-facing scene carrying its brief (a confirmed scene for the index). */
function sampleScene(): PlanScene {
  const g = generatePlansV2({ brief: BRIEF, site: null });
  if (!g.ok) throw new Error(`generation failed: ${g.reason}`);
  const scene = g.variants[0]!.scene;
  return { ...scene, facing: 'north', brief: BRIEF };
}

describe('assembleSpatialIndex', () => {
  const scene = sampleScene();
  const index = assembleSpatialIndex(scene, { city: 'Mumbai' });

  it('returns a valid, uncalibrated index with an overall, band and pillars', () => {
    expect(SpatialIndex.safeParse(index).success).toBe(true);
    expect(index.overall).not.toBeNull();
    expect(index.overall!).toBeGreaterThanOrEqual(0);
    expect(index.overall!).toBeLessThanOrEqual(10);
    expect(index.band).not.toBeNull();
    expect(index.uncalibrated).toBe(true);
    expect(index.assessmentWordingAllowed).toBe(false);
  });

  it('every pillar has a method, confidence and reason; pending pillars have a null value', () => {
    for (const p of index.pillars) {
      expect(p.reason.length).toBeGreaterThan(3);
      expect(['measured', 'estimated', 'judged']).toContain(p.method);
      if (p.status === 'pending') expect(p.value).toBeNull();
      else expect(p.value).not.toBeNull();
    }
    // The later-phase pillars are pending, not faked.
    for (const key of [
      'furniture_storage',
      'privacy_acoustic',
      'ventilation_comfort',
      'flexibility',
    ] as const)
      expect(index.pillars.find((p) => p.key === key)?.status).toBe('pending');
    // Light and solar is assessed and estimated (Mumbai + north resolved).
    const light = index.pillars.find((p) => p.key === 'light_solar')!;
    expect(light.status).toBe('assessed');
    expect(light.method).toBe('estimated');
  });

  it('has per-room and per-floor roll-ups', () => {
    expect(index.rooms.length).toBe(scene.rooms.length);
    expect(index.floors.length).toBe(scene.levels.length);
    expect(index.rooms.some((r) => r.directSunHoursEstimate !== null)).toBe(true);
  });

  it('is deterministic (same scene, same index)', () => {
    expect(assembleSpatialIndex(scene, { city: 'Mumbai' })).toEqual(index);
  });
});

describe('weighting arithmetic', () => {
  it('the overall is the weighted mean of the assessed pillars', () => {
    const scene = sampleScene();
    const index = assembleSpatialIndex(scene, { city: 'Mumbai' });
    const assessed = index.pillars.filter((p) => p.value !== null);
    const wsum = assessed.reduce((s, p) => s + p.weight, 0);
    const expected =
      Math.round((assessed.reduce((s, p) => s + (p.value as number) * p.weight, 0) / wsum) * 10) /
      10;
    expect(index.overall).toBeCloseTo(expected, 5);
  });

  it('changing a weight changes the overall', () => {
    const scene = sampleScene();
    const a = assembleSpatialIndex(scene, { city: 'Mumbai' });
    // Put all weight on circulation; the overall then equals that pillar's value.
    const b = assembleSpatialIndex(scene, {
      city: 'Mumbai',
      weights: {
        light_solar: 0,
        functional_zoning: 0,
        circulation_access: 100,
        spatial_proportions: 0,
        sattva_harmony: 0,
        vastu: 0,
      },
    });
    const circ = b.pillars.find((p) => p.key === 'circulation_access')!;
    if (circ.value !== null) expect(b.overall).toBeCloseTo(circ.value, 5);
    expect(b.overall).not.toBe(a.overall);
  });
});

describe('pending and vastu-off behaviour', () => {
  it('a scene with no brief marks the geometry pillars pending', () => {
    const scene = sampleScene();
    const noBrief = { ...scene, brief: null };
    const index = assembleSpatialIndex(noBrief, { city: 'Mumbai' });
    expect(index.notes).toContain('no_brief');
    expect(index.pillars.find((p) => p.key === 'functional_zoning')?.status).toBe('pending');
    // Light and solar still assessed from the solar estimate.
    expect(index.pillars.find((p) => p.key === 'light_solar')?.status).toBe('assessed');
  });

  it('Vastu off: the vastu pillar is pending and its weight does not count', () => {
    const scene = sampleScene(); // BRIEF.vastu is false
    const index = assembleSpatialIndex(scene, { city: 'Mumbai' });
    const vastu = index.pillars.find((p) => p.key === 'vastu')!;
    expect(vastu.status).toBe('pending');
    expect(index.notes).toContain('vastu_off');
    // The overall is computed over the assessed pillars only (vastu excluded).
    const assessedKeys = index.pillars.filter((p) => p.value !== null).map((p) => p.key);
    expect(assessedKeys).not.toContain('vastu');
  });

  it('notes the city is unknown when it is not in the table', () => {
    const scene = sampleScene();
    const index = assembleSpatialIndex(scene, { city: 'Atlantis' });
    expect(index.notes).toContain('solar_unknown_city');
    // Light and solar then falls back to the geometric daylight component only.
    expect(index.pillars.find((p) => p.key === 'light_solar')?.confidence).toBe('low');
  });
});
