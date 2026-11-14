import { describe, expect, it } from 'vitest';
import { analysePlan } from '../analyse';
import { ADJACENCY_RULES } from '../india';
import { DEFAULT_BRIEF } from '../language';
import { buildAdjacency, ENTRANCE, ENTRANCE_ROAD } from './adjacency';
import { generatePlansV2 } from './index';
import { buildProgramme } from './programme';

describe('generator v2 adjacency graph (DS-019 sub-task 4)', () => {
  it('every rule is an assumption or a preference with a reason, never a regulation', () => {
    for (const row of Object.values(ADJACENCY_RULES)) {
      expect(['assumption', 'preference']).toContain(row.basis);
      expect(row.reason.length).toBeGreaterThan(10);
      expect(row.reason).not.toMatch(/regulation|code|bye-law|vastu/i);
    }
  });

  it('applies the rules the brief needs', () => {
    const p = buildProgramme({
      ...DEFAULT_BRIEF,
      bedrooms: 3,
      bathrooms: 2,
      extras: ['utility', 'foyer', 'study'],
    });
    const edges = buildAdjacency(p);
    const rules = new Set(edges.map((e) => e.rule));
    for (const r of [
      'attached_bath',
      'entrance_living',
      'kitchen_dining',
      'utility_kitchen',
      'bedroom_outside',
      'wet_cluster',
      'foyer_living',
      'study_living',
      'bath_door_kitchen',
    ])
      expect(rules).toContain(r);
    const entry = edges.find((e) => e.b === ENTRANCE)!;
    expect(entry.kind).toBe('must');
    expect(entry.a).toBe('foyer');
    expect(entry.alternatives).toEqual(['living']);
    expect(edges.filter((e) => e.rule === 'bedroom_outside')).toHaveLength(3);
    // No Vastu row: new Vastu content waits on SD-13.
    expect(edges.every((e) => !/pooja/i.test(e.reason))).toBe(true);
  });

  it('must edges are satisfied in every returned layout', () => {
    for (const bedrooms of [1, 2, 3, 4]) {
      const brief = {
        ...DEFAULT_BRIEF,
        bedrooms,
        bathrooms: bedrooms,
        plot_width_mm: 8_000 + bedrooms * 1_500,
        plot_depth_mm: 10_000 + bedrooms * 2_000,
      };
      const res = generatePlansV2({ brief, site: null });
      expect(res.ok).toBe(true);
      if (!res.ok) continue;
      for (const v of res.variants) {
        expect(v.metrics.must_met).toBe(v.metrics.must_of);
        const an = analysePlan(v.scene);
        const doors = an.openings.filter((o) => o.opening.kind !== 'window');
        for (const r of buildProgramme(brief).rooms.filter((x) => x.attachedTo))
          expect(doors.some((d) => d.sides.includes(r.id) && d.sides.includes(r.attachedTo))).toBe(
            true,
          );
        // The attached bathroom opens only from its own bedroom.
        for (const r of buildProgramme(brief).rooms.filter((x) => x.attachedTo))
          expect(
            doors
              .filter((d) => d.sides.includes(r.id))
              .every((d) => d.sides.includes(r.attachedTo)),
          ).toBe(true);
      }
    }
  });
});

describe('BF-044 adjacency: car porch and elders', () => {
  it('adds the must edge to the road side and the should edge beside a hall for a porch', () => {
    const edges = buildAdjacency(buildProgramme({ ...DEFAULT_BRIEF, parking_cars: 1 }));
    const road = edges.find((e) => e.rule === 'parking_entrance')!;
    expect(road).toMatchObject({ id: 'ADJ-11', kind: 'must', a: 'parking', b: ENTRANCE_ROAD });
    const hall = edges.find((e) => e.rule === 'parking_hall')!;
    expect(hall.kind).toBe('should');
    expect(hall.alternatives).toContain('living');
    // An upper floor (no main door) never asks for the road side.
    const up = buildAdjacency(buildProgramme({ ...DEFAULT_BRIEF, parking_cars: 1 }), {
      entrance: false,
    });
    expect(up.some((e) => e.rule === 'parking_entrance')).toBe(false);
    expect(
      buildAdjacency(buildProgramme(DEFAULT_BRIEF)).some((e) => e.rule.startsWith('parking')),
    ).toBe(false);
  });

  it("adds a must edge for the elders' bedroom and its bathroom", () => {
    const p = buildProgramme({
      ...DEFAULT_BRIEF,
      bedrooms: 3,
      bathrooms: 2,
      priorities: ['elders'],
    });
    const e = buildAdjacency(p).find((x) => x.rule === 'elders_bath')!;
    expect(e).toMatchObject({ id: 'ADJ-13', kind: 'must', a: 'bed2' });
    expect(e.alternatives).toEqual(p.rooms.filter((r) => r.key === 'bath_common').map((r) => r.id));
    expect(ADJACENCY_RULES.elders_bath.kind).toBe('must');
    expect(
      buildAdjacency(buildProgramme(DEFAULT_BRIEF)).some((x) => x.rule === 'elders_bath'),
    ).toBe(false);
  });
});
