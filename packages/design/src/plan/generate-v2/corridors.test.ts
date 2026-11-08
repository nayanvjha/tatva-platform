import { describe, expect, it } from 'vitest';
import { analysePlan } from '../analyse';
import { PASSAGE_MM } from '../india';
import { DEFAULT_BRIEF } from '../language';
import { DOOR_ALONG_MM, deadEnds, trimRun } from './corridors';
import { generatePlansV2 } from './index';

describe('generator v2 corridors (DS-019 sub-task 7)', () => {
  it('trims a strip to the rooms it serves and keeps the connector', () => {
    // Rooms at 0-4000, 4000-8000, 8000-12000 along a 12 m strip; connector at 5000-6050.
    const run = trimRun(
      0,
      12_000,
      [
        [0, 4_000],
        [4_000, 8_000],
        [8_000, 12_000],
      ],
      [[5_000, 6_050]],
    );
    expect(run).toEqual([2_700, 9_300]);
    expect(run![0]).toBeLessThanOrEqual(4_000 - DOOR_ALONG_MM);
    expect(
      trimRun(
        0,
        4_000,
        [
          [0, 2_000],
          [2_000, 4_000],
        ],
        [],
      ),
    ).toEqual([700, 3_300]);
    // Nothing to trim when the rooms need the whole strip.
    expect(
      trimRun(
        0,
        2_600,
        [
          [0, 1_300],
          [1_300, 2_600],
        ],
        [],
      ),
    ).toBeNull();
  });

  it('measures dead ends beyond the last door', () => {
    const cells = [{ x0: 0, x1: 10_000, y0: 0, y1: 1_050 }];
    const ends = deadEnds(cells, [{ cell: 0, lo: 0, hi: 2_000 }]);
    // Door centre at 1,000: 500 mm before it and a dead end from 1,500 to 10,000.
    expect(ends).toEqual([500, 8_500]);
    expect(deadEnds(cells, [])).toEqual([]);
  });

  it('corridors are at least the passage width and the circulation ratio is reported', () => {
    const res = generatePlansV2({
      brief: { ...DEFAULT_BRIEF, bedrooms: 3, plot_width_mm: 11_000, plot_depth_mm: 14_000 },
      site: null,
    });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    for (const v of res.variants) {
      const passage = analysePlan(v.scene).rooms.find((r) => r.room.id === 'passage');
      expect(passage).toBeDefined();
      // Least width is measured inside the wall faces: the centre-line width less one inner wall.
      expect(passage!.least_width_mm).toBeGreaterThanOrEqual(PASSAGE_MM - 115 - 1);
      expect(v.metrics.circulation_ratio).toBeGreaterThan(0);
      expect(v.metrics.circulation_ratio).toBeLessThan(0.3);
    }
  });
});
