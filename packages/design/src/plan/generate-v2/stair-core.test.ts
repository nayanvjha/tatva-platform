import type { PlanBrief, PlanFloorBrief } from '@tatva/contracts';
import { describe, expect, it } from 'vitest';
import { analysePlan } from '../analyse';
import { polygonOverlapArea } from '../offset';
import { stairGeometry } from '../stairs';
import { validatePlan } from '../validate';
import { pointInPolygon } from './geom';
import { generatePlansMultiFloor, STAIR_ROOM_NAME } from './multifloor';
import {
  carveHall,
  chooseStair,
  coreCandidates,
  FLOOR_TO_FLOOR_MM,
  HALL_MARGIN_MM,
  STAIR_GOING_MM,
  STAIR_WIDTH_MM,
  stairIssues,
  stripEdges,
} from './stair-core';

const base: PlanBrief = {
  home: 'independent_house',
  plot_width_mm: 9_000,
  plot_depth_mm: 15_000,
  facing: null,
  bedrooms: 4,
  bathrooms: 4,
  kitchen: 'closed',
  extras: [],
  priorities: [],
  vastu: false,
  budget: 'unknown',
};
const fl = (b: number, t: number, k: PlanFloorBrief['kitchen']): PlanFloorBrief => ({
  bedrooms: b,
  bathrooms: t,
  kitchen: k,
  extras: [],
});

describe('stair choice (DS-021 sub-task 5)', () => {
  it('uses the verified minimum width and going and DS-015 default floor height', () => {
    expect(STAIR_WIDTH_MM).toBe(1_000);
    expect(STAIR_GOING_MM).toBe(250);
    expect(FLOOR_TO_FLOOR_MM).toBe(3_000);
  });

  it('drops a straight stair that fails a regulation check and takes the U stair', () => {
    const { spec, tried } = chooseStair(3_000);
    expect(tried[0]!.kind).toBe('straight');
    // 16 risers in one flight is over the 12 allowed (PL-STAIR-05, MBBL 2016 4.17.4.1).
    expect(tried[0]!.issues.map((i) => i.rule_id)).toContain('PL-STAIR-05');
    expect(spec!.kind).toBe('dog_leg');
    expect(spec!.risers).toBe(16);
    expect(stairIssues('dog_leg', 3_000)).toEqual([]);
  });

  it('a low floor height lets the straight stair pass', () => {
    const { spec } = chooseStair(2_200);
    expect(spec!.kind).toBe('straight');
  });
});

describe('stair cores', () => {
  const { spec } = chooseStair(3_000);
  const W = 9_000;
  const D = 15_000;
  const all = (['internal', 'external'] as const).flatMap((k) =>
    (['entrance', 'centre', 'rear'] as const).flatMap((f) => coreCandidates(W, D, spec!, k, f)),
  );

  it('offers candidates for every family and kind', () => {
    for (const k of ['internal', 'external'])
      for (const f of ['entrance', 'centre', 'rear'])
        expect(all.some((c) => c.kind === k && c.family === f)).toBe(true);
  });

  it('puts the stair inside its hall clear of the walls, foot and head on the landing strip', () => {
    const levels = [
      { id: 'l1', elevation: { value_mm: 0, provenance: null } },
      { id: 'l2', elevation: { value_mm: 3_000, provenance: null } },
    ] as never;
    for (const c of all) {
      expect(c.hall.x0 === 0 || c.hall.x1 === W).toBe(true);
      const g = stairGeometry(
        {
          id: 's',
          from_level_id: 'l1',
          to_level_id: 'l2',
          kind: c.spec.kind,
          x_mm: c.x_mm,
          y_mm: c.y_mm,
          rotation_deg: c.rotation_deg,
          width: { value_mm: STAIR_WIDTH_MM, provenance: null } as never,
          run: { value_mm: 1, provenance: null } as never,
          risers: c.spec.risers,
          riser_mm: 188,
          tread_mm: STAIR_GOING_MM,
        },
        levels,
      );
      for (const p of g.footprint) {
        expect(p.x).toBeGreaterThanOrEqual(c.hall.x0 + HALL_MARGIN_MM - 1);
        expect(p.x).toBeLessThanOrEqual(c.hall.x1 + 1);
        expect(p.y).toBeGreaterThanOrEqual(c.hall.y0 - 1);
        expect(p.y).toBeLessThanOrEqual(c.hall.y1 + 1);
      }
      const inside = (p: { x: number; y: number }, r: typeof c.footStrip) =>
        p.x > r.x0 && p.x < r.x1 && p.y > r.y0 && p.y < r.y1;
      expect(inside(g.foot, c.footStrip), c.key).toBe(true);
      expect(inside(g.head, c.headStrip), c.key).toBe(true);
      // An internal stair's strip opens into the home; an external one's has an outer edge.
      const e = stripEdges(c, c.footStrip, W, D);
      if (c.kind === 'internal') expect(e.inner.length).toBeGreaterThan(0);
      else expect(e.outer.length).toBeGreaterThan(0);
    }
  });

  it('carves the hall out of the floor as one ring with the hall area removed', () => {
    for (const c of all) {
      const ring = carveHall(W, D, c.hall);
      let a = 0;
      for (let i = 0; i < ring.length; i++) {
        const p = ring[i]!;
        const q = ring[(i + 1) % ring.length]!;
        a += p.x * q.y - q.x * p.y;
      }
      const hallArea = (c.hall.x1 - c.hall.x0) * (c.hall.y1 - c.hall.y0);
      expect(Math.abs(a) / 2).toBe(W * D - hallArea);
    }
  });
});

describe('generated stairs (sub-tasks 5, 11 and 12)', () => {
  const briefs: [string, PlanBrief][] = [
    [
      'G+1 internal',
      {
        ...base,
        kind: 'g_plus',
        stair: 'internal',
        floors: [fl(2, 2, 'closed'), fl(2, 2, 'closed')],
      },
    ],
    [
      'G+1 external',
      {
        ...base,
        kind: 'g_plus',
        stair: 'external',
        floors: [fl(2, 2, 'closed'), fl(2, 2, 'closed')],
      },
    ],
    [
      'G+2',
      {
        ...base,
        plot_width_mm: 10_000,
        plot_depth_mm: 16_000,
        floors: [fl(2, 2, 'closed'), fl(2, 2, 'none'), fl(2, 2, 'none')],
      },
    ],
  ];
  it.each(briefs)(
    '%s: stairs pass the regulation checks, voids are linked, the footprint is reserved on every floor',
    (_n, brief) => {
      const r = generatePlansMultiFloor({ brief, site: null });
      if (!r.ok) throw new Error(r.reason);
      expect(r.variants.length).toBeGreaterThanOrEqual(1);
      for (const v of r.variants) {
        const s = v.scene;
        expect(s.stairs).toHaveLength(s.levels.length - 1);
        const f = validatePlan(s);
        expect(f.filter((x) => x.severity === 'error')).toEqual([]);
        expect(f.filter((x) => /^PL-STAIR-0[1-5]$/.test(x.rule_id))).toEqual([]);
        expect(f.some((x) => x.rule_id === 'PL-VOID-01' || x.rule_id === 'PL-VOID-02')).toBe(false);
        expect(f.some((x) => x.rule_id === 'PL-GEO-04')).toBe(false);
        for (const st of s.stairs) {
          const v1 = s.voids.filter((x) => x.stair_id === st.id);
          expect(v1).toHaveLength(1);
          expect(v1[0]!.level_id).toBe(st.to_level_id);
          expect(st.width.provenance.source).toBe('ai_estimate');
        }
        // Every stair has the same footprint (it lines up), and on every floor no room other than
        // the stair hall covers it.
        const fp = (st: (typeof s.stairs)[number]) => stairGeometry(st, s.levels).footprint;
        const first = fp(s.stairs[0]!);
        for (const st of s.stairs)
          expect(fp(st).map((p) => [Math.round(p.x), Math.round(p.y)])).toEqual(
            first.map((p) => [Math.round(p.x), Math.round(p.y)]),
          );
        for (const l of s.levels) {
          const an = analysePlan(s, l.id);
          const hall = an.rooms.find((g) => g.room.name === STAIR_ROOM_NAME);
          expect(hall?.polygon, l.name).toBeTruthy();
          const c = first.reduce(
            (acc, p) => ({ x: acc.x + p.x / first.length, y: acc.y + p.y / first.length }),
            { x: 0, y: 0 },
          );
          expect(pointInPolygon(c, hall!.polygon!)).toBe(true);
          for (const g of an.rooms)
            if (g.room.name !== STAIR_ROOM_NAME && g.polygon)
              expect(polygonOverlapArea(g.polygon, first), `${l.name} ${g.room.name}`).toBeLessThan(
                1,
              );
        }
      }
    },
  );
});
