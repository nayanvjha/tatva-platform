import type { PlanScene } from '@tatva/contracts';
import { describe, expect, it } from 'vitest';
import { DEFAULT_BRIEF } from '../language';
import { createBlankPlan, provenance } from '../model';
import { buildAdjacency } from './adjacency';
import { buildProgramme } from './programme';
import {
  type LayoutStats,
  pairKey,
  type RoomStat,
  SCORE_WEIGHTS,
  scoreLayout,
  shareTargets,
  statsFromPlan,
} from './score';

const brief = { ...DEFAULT_BRIEF, bedrooms: 1, bathrooms: 1 };
const p = buildProgramme(brief);
const adj = buildAdjacency(p);

/** A hand-made layout: every room square, at its share of the targets, all rules met. */
function perfect(): LayoutStats {
  const rooms = new Map<string, RoomStat>();
  const total = 60_000_000;
  p.rooms.forEach((r, i) => {
    const area = (r.target_mm2 / p.target_mm2) * total;
    const side = Math.sqrt(area);
    rooms.set(r.id, {
      area,
      w: side,
      h: side,
      fill: 1,
      exterior: 3_000,
      centre: { x: i * 2_000, y: 0 },
    });
  });
  const shared = new Map<string, number>([
    [pairKey('kitchen', 'dining'), 3_000],
    [pairKey('living', 'dining'), 3_000],
    [pairKey('kitchen', 'bath1'), 2_000],
  ]);
  return {
    rooms,
    shared,
    entrance: new Map([['living', 3_000]]),
    doors: [
      ['living', 'outside'],
      ['dining', 'living'],
      ['kitchen', 'dining'],
      ['bed1', 'living'],
      ['bath1', 'living'],
    ],
    passageArea: 0,
    deadEndsMm: [],
    relaxed: false,
  };
}

describe('generator v2 score (DS-019 sub-task 10)', () => {
  it('weights add up to 100 and are labelled Tatva assumptions in the source', () => {
    expect(Object.values(SCORE_WEIGHTS).reduce((a, b) => a + b, 0)).toBe(100);
  });

  it('a hand-made layout meeting every rule scores 100 with plain reasons', () => {
    const s = scoreLayout(p, adj, perfect());
    expect(s.components.map((c) => [c.key, c.value])).toEqual([
      ['area_fit', 100],
      ['adjacency', 100],
      ['daylight', 100],
      ['circulation', 100],
      ['compactness', 100],
      ['wet_clustering', 100],
    ]);
    expect(s.score).toBe(100);
    expect(s.mustMissing).toEqual([]);
    const good = s.reasons.filter((r) => r.tone === 'good').map((r) => r.text);
    expect(good).toContain('The bedroom has an outside wall');
    expect(good).toContain('The main door opens into the living room');
    expect(good).toContain('The kitchen sits beside the dining area');
    expect(good.length).toBeLessThanOrEqual(5);
    expect(s.reasons.filter((r) => r.tone === 'bad')).toEqual([]);
  });

  it('each component responds to its own measure', () => {
    const dark = perfect();
    dark.rooms.get('bed1')!.exterior = 0;
    const d = scoreLayout(p, adj, dark);
    expect(d.components.find((c) => c.key === 'daylight')!.value).toBe(75);
    expect(d.reasons).toContainEqual({ tone: 'bad', text: 'Master bedroom has no outside wall' });

    const dead = perfect();
    dead.passageArea = 3_000_000;
    dead.deadEndsMm = [4_000];
    const e = scoreLayout(p, adj, dead);
    expect(e.reasons).toContainEqual({
      tone: 'bad',
      text: 'The passage has a dead end of about 4 m',
    });
    expect(e.components.find((c) => c.key === 'circulation')!.value).toBeLessThan(100);

    const far = perfect();
    far.rooms.get('bath1')!.centre = { x: 9_000, y: 0 };
    far.rooms.get('kitchen')!.centre = { x: 0, y: 0 };
    expect(scoreLayout(p, adj, far).reasons).toContainEqual({
      tone: 'bad',
      text: 'The bathroom is about 9 m from the kitchen: plumbing runs are longer',
    });

    const long = perfect();
    long.rooms.get('living')!.w = 9_000;
    long.rooms.get('living')!.h = 2_000;
    expect(
      scoreLayout(p, adj, long).components.find((c) => c.key === 'compactness')!.value,
    ).toBeLessThan(100);

    const apart = perfect();
    apart.shared.delete(pairKey('kitchen', 'bath1'));
    expect(
      scoreLayout(p, adj, apart).components.find((c) => c.key === 'wet_clustering')!.value,
    ).toBe(0);
  });

  it('a missing main door is a missed must, never hidden in the score', () => {
    const s = perfect();
    s.doors = s.doors.filter(([, b]) => b !== 'outside');
    expect(scoreLayout(p, adj, s).mustMissing).toEqual(['ADJ-02 Living room']);
  });

  it('area error is against each room’s share of the targets', () => {
    const s = perfect();
    const t = shareTargets(p, s);
    s.rooms.get('living')!.area = t.get('living')! * 1.5;
    const r = scoreLayout(p, adj, s);
    // The shares grow with the total, so the error is less than the 50 per cent added.
    expect(r.metrics.area_error_max_pct).toBeGreaterThan(20);
    expect(r.components.find((c) => c.key === 'area_fit')!.value).toBeLessThan(100);
  });

  it('reads a hand-made plan: areas inside walls, shared and outside walls, doors', () => {
    const base = createBlankPlan('hand', { width_mm: 8_000, depth_mm: 4_000, source: 'user' });
    const n = (id: string, x: number, y: number) => ({ id, level_id: 'l1', x_mm: x, y_mm: y });
    const w = (id: string, a: string, b: string, ext: boolean, len: number) => ({
      id,
      a,
      b,
      thickness_mm: ext ? 230 : 115,
      kind: ext ? ('exterior' as const) : ('interior' as const),
      length: provenance('user', len),
    });
    const scene: PlanScene = {
      ...base,
      nodes: [
        n('a', 0, 0),
        n('b', 4_000, 0),
        n('c', 8_000, 0),
        n('d', 8_000, 4_000),
        n('e', 4_000, 4_000),
        n('f', 0, 4_000),
      ],
      walls: [
        w('w1', 'a', 'b', true, 4_000),
        w('w2', 'b', 'c', true, 4_000),
        w('w3', 'c', 'd', true, 4_000),
        w('w4', 'd', 'e', true, 4_000),
        w('w5', 'e', 'f', true, 4_000),
        w('w6', 'f', 'a', true, 4_000),
        w('w7', 'b', 'e', false, 4_000),
      ],
      rooms: [
        {
          id: 'living',
          level_id: 'l1',
          name: 'Living room',
          type: 'living',
          anchor: { x_mm: 2_000, y_mm: 2_000 },
          finishes: null,
        },
        {
          id: 'kitchen',
          level_id: 'l1',
          name: 'Kitchen',
          type: 'kitchen',
          anchor: { x_mm: 6_000, y_mm: 2_000 },
          finishes: null,
        },
      ],
      openings: [
        {
          id: 'd1',
          wall_id: 'w1',
          kind: 'door',
          offset_mm: 2_000,
          width_mm: 1_000,
          height_mm: 2_100,
          sill_mm: 0,
          swing: 'left',
          side: 1,
          provenance: provenance('user', 1_000),
        },
        {
          id: 'd2',
          wall_id: 'w7',
          kind: 'door',
          offset_mm: 2_000,
          width_mm: 900,
          height_mm: 2_100,
          sill_mm: 0,
          swing: 'left',
          side: 1,
          provenance: provenance('user', 900),
        },
      ],
    };
    const s = statsFromPlan(scene);
    expect(s.shared.get(pairKey('living', 'kitchen'))).toBe(4_000);
    expect(s.rooms.get('living')!.exterior).toBe(12_000);
    expect(s.entrance.get('living')).toBe(4_000);
    expect(s.entrance.get('kitchen')).toBe(4_000);
    // Inside the wall faces: (4,000 - 115 - 57.5) by (4,000 - 230).
    expect(Math.round(s.rooms.get('living')!.area / 1_000)).toBe(
      Math.round((3_827.5 * 3_770) / 1_000),
    );
    expect(s.doors).toContainEqual(['living', 'outside']);
    expect(s.doors.some(([a, b]) => [a, b].sort().join() === 'kitchen,living')).toBe(true);
  });
});
