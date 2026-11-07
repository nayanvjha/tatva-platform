import { describe, expect, it } from 'vitest';
import type { LabelWall, RecognitionLabel } from './labels';
import {
  type RecognitionPrediction,
  openingRecall,
  scaleError,
  wallIoU,
  wallMatch,
} from './metrics';

const size = { width: 400, height: 300 };
const box: LabelWall[] = [
  { x1: 50, y1: 50, x2: 350, y2: 50, thickness_px: 10 },
  { x1: 350, y1: 50, x2: 350, y2: 250, thickness_px: 10 },
  { x1: 350, y1: 250, x2: 50, y2: 250, thickness_px: 10 },
  { x1: 50, y1: 250, x2: 50, y2: 50, thickness_px: 10 },
];

const label = (walls: LabelWall[], extra: Partial<RecognitionLabel> = {}): RecognitionLabel => ({
  version: 'recognition-label-1',
  id: 't',
  image: { file: 't.png', ...size, sha256: '0'.repeat(64), hash_of: 'grey_pixels' },
  licence: {
    kind: 'tatva_drawn',
    holder: 'Tatva',
    licence_name: 'test',
    licence_url: 'rights note',
    read_on: '2026-11-08',
    commercial_use: true,
    notes: '',
  },
  scale: { mm_per_px: 1, how: 'drawn' },
  walls,
  openings: [],
  dimension_texts: [],
  tags: ['synthetic'],
  ...extra,
});

const pred = (
  walls: LabelWall[],
  openings: RecognitionPrediction['openings'] = [],
): RecognitionPrediction => ({ walls, openings, mm_per_px: null });

describe('wallIoU', () => {
  it('is 1 for identical sets and 0 for disjoint sets', () => {
    expect(wallIoU(label(box), pred(box), size)).toBe(1);
    const far: LabelWall[] = [{ x1: 120, y1: 150, x2: 280, y2: 150, thickness_px: 10 }];
    expect(wallIoU(label(box), pred(far), size)).toBe(0);
  });

  it('is symmetric and between 0 and 1 for a shifted copy', () => {
    const shifted = box.map((w) => ({ ...w, x1: w.x1 + 4, x2: w.x2 + 4 }));
    const a = wallIoU(label(box), pred(shifted), size);
    const b = wallIoU(label(shifted), pred(box), size);
    expect(a).toBeGreaterThan(0);
    expect(a).toBeLessThan(1);
    expect(a).toBeCloseTo(b, 10);
  });

  it('is 1 when both sets are empty', () => {
    expect(wallIoU(label([]), pred([]), size)).toBe(1);
  });
});

describe('wallMatch', () => {
  const diagonal: LabelWall = { x1: 100, y1: 100, x2: 300, y2: 200, thickness_px: 8 };

  it('matches a diagonal wall within the tolerance, either end first', () => {
    const near: LabelWall = { x1: 302, y1: 203, x2: 98, y2: 101, thickness_px: 6 };
    const r = wallMatch(label([diagonal]), pred([near]));
    expect(r.matched).toBe(1);
    expect(r.precision).toBe(1);
    expect(r.recall).toBe(1);
    expect(r.f1).toBe(1);
  });

  it('rejects a wall beyond the angle tolerance even with ends inside a loose end tolerance', () => {
    // Rotated about 10 degrees around the same centre.
    const cx = 200;
    const cy = 150;
    const t = (10 * Math.PI) / 180;
    const rot = (x: number, y: number) => [
      cx + (x - cx) * Math.cos(t) - (y - cy) * Math.sin(t),
      cy + (x - cx) * Math.sin(t) + (y - cy) * Math.cos(t),
    ];
    const [x1, y1] = rot(100, 100);
    const [x2, y2] = rot(300, 200);
    const turned: LabelWall = { x1: x1!, y1: y1!, x2: x2!, y2: y2!, thickness_px: 8 };
    const loose = wallMatch(label([diagonal]), pred([turned]), { endTolPx: 100 });
    expect(loose.matched).toBe(0);
    expect(loose.recall).toBe(0);
    const wide = wallMatch(label([diagonal]), pred([turned]), { endTolPx: 100, angleTolDeg: 15 });
    expect(wide.matched).toBe(1);
  });

  it('is one-to-one: a duplicate prediction lowers precision', () => {
    const r = wallMatch(label([box[0]!]), pred([box[0]!, box[0]!]));
    expect(r.matched).toBe(1);
    expect(r.precision).toBe(0.5);
    expect(r.recall).toBe(1);
  });
});

describe('openingRecall', () => {
  const lab = label(box, {
    openings: [
      { kind: 'door', wall_index: 0, centre_px: [200, 50], width_px: 40, swing: 'left' },
      { kind: 'window', wall_index: 1, centre_px: [350, 150], width_px: 60, swing: 'none' },
    ],
  });

  it('counts a door on the right wall and ignores a window labelled as a door', () => {
    // Predicted walls in another order: label wall 0 is predicted wall 2, label wall 1 is 3.
    const pw = [box[2]!, box[3]!, box[0]!, box[1]!];
    const r = openingRecall(
      lab,
      pred(pw, [
        { kind: 'door', wall_index: 2, centre_px: [210, 52], width_px: 40 },
        { kind: 'door', wall_index: 3, centre_px: [350, 150], width_px: 60 },
      ]),
    );
    expect(r.labelled).toBe(2);
    expect(r.matched).toBe(1);
    expect(r.recall).toBe(0.5);
  });

  it('does not count a door on an unmatched wall or too far along', () => {
    const r1 = openingRecall(
      lab,
      pred([box[0]!], [{ kind: 'door', wall_index: 0, centre_px: [240, 50], width_px: 40 }]),
    );
    expect(r1.matched).toBe(0);
    const r2 = openingRecall(
      lab,
      pred([box[1]!], [{ kind: 'door', wall_index: 0, centre_px: [200, 50], width_px: 40 }]),
    );
    expect(r2.matched).toBe(0);
  });

  it('is null when nothing is labelled', () => {
    expect(openingRecall(label(box), pred(box)).recall).toBeNull();
  });
});

describe('scaleError', () => {
  it('returns 10 for 1.1 against 1.0 and null for no prediction', () => {
    expect(scaleError(label(box), 1.1)).toBeCloseTo(10, 10);
    expect(scaleError(label(box), null)).toBeNull();
    expect(scaleError(label(box, { scale: { mm_per_px: null, how: 'unknown' } }), 2)).toBeNull();
  });
});
