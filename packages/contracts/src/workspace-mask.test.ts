import { describe, expect, it } from 'vitest';
import {
  EditRegionRequest,
  HIT_GRID_COLS,
  MaskSelection,
  RedesignVersionKind,
  StartSegmentsRequest,
  WorkspaceEdit,
  coverageEstimate,
  decodeHitGrid,
  editStage,
  encodeHitGrid,
  hitGridRows,
  hitTest,
  selectionBounds,
  selectionCovers,
  selectionToSvg,
  validateSelection,
} from './index';

/** ARD 09: the shared mask geometry (prompt 09 E.contracts 2 to 4, test I.3). */

const id = '7d0c4c56-63a4-4a2e-9a39-5e4b6b8d1f10';
const nonce = 'n'.repeat(20);

const box = (x: number, y: number, w: number, h: number, mode: 'paint' | 'erase' = 'paint') =>
  ({ kind: 'box', x, y, w, h, mode }) as const;

describe('MaskSelection schema', () => {
  it('accepts every kind and a composite in order', () => {
    const sel = {
      kind: 'composite',
      parts: [
        {
          kind: 'brush',
          strokes: [
            {
              mode: 'paint',
              width: 0.05,
              points: [
                [0.1, 0.1],
                [0.4, 0.4],
              ],
            },
          ],
        },
        box(0.2, 0.2, 0.1, 0.1, 'erase'),
        {
          kind: 'lasso',
          points: [
            [0.5, 0.5],
            [0.9, 0.5],
            [0.7, 0.9],
          ],
          mode: 'paint',
        },
        { kind: 'segment', segment_run_id: id, label: 'sofa' },
      ],
    };
    expect(MaskSelection.safeParse(sel).success).toBe(true);
  });

  it('refuses coordinates outside 0 to 1, a too thin or wide brush and too many points', () => {
    expect(MaskSelection.safeParse(box(1.2, 0, 0.1, 0.1)).success).toBe(false);
    const stroke = (width: number, points: number[][]) => ({
      kind: 'brush',
      strokes: [{ mode: 'paint', width, points }],
    });
    expect(
      MaskSelection.safeParse(
        stroke(0.001, [
          [0, 0],
          [1, 1],
        ]),
      ).success,
    ).toBe(false);
    expect(
      MaskSelection.safeParse(
        stroke(0.3, [
          [0, 0],
          [1, 1],
        ]),
      ).success,
    ).toBe(false);
    expect(
      MaskSelection.safeParse(
        stroke(0.05, [
          [-0.1, 0],
          [1, 1],
        ]),
      ).success,
    ).toBe(false);
    expect(
      MaskSelection.safeParse(
        stroke(
          0.05,
          Array.from({ length: 2001 }, () => [0.5, 0.5]),
        ),
      ).success,
    ).toBe(false);
    expect(
      MaskSelection.safeParse({
        kind: 'lasso',
        points: [
          [0, 0],
          [1, 1],
        ],
        mode: 'paint',
      }).success,
    ).toBe(false);
  });
});

describe('EditRegionRequest', () => {
  const base = { base_version_id: id, kind: 'colour', instruction: 'make it olive', nonce };
  it('takes a selection or a mask file, never both', () => {
    expect(EditRegionRequest.safeParse({ ...base, selection: box(0, 0, 0.5, 0.5) }).success).toBe(
      true,
    );
    expect(EditRegionRequest.safeParse({ ...base, mask_file_id: id }).success).toBe(true);
    const both = EditRegionRequest.safeParse({
      ...base,
      selection: box(0, 0, 0.5, 0.5),
      mask_file_id: id,
    });
    expect(both.success).toBe(false);
    expect(JSON.stringify(both.error?.issues)).toContain('one_mask_source');
  });
  it('allows neither (the API decides lighting, a segment label, or selection_required)', () => {
    expect(EditRegionRequest.safeParse({ ...base, kind: 'lighting' }).success).toBe(true);
  });
  it('refuses an empty instruction, a short nonce and two references', () => {
    expect(EditRegionRequest.safeParse({ ...base, instruction: '  ' }).success).toBe(false);
    expect(EditRegionRequest.safeParse({ ...base, nonce: 'short' }).success).toBe(false);
    expect(EditRegionRequest.safeParse({ ...base, reference_ids: [id, id] }).success).toBe(false);
  });
});

describe('validateSelection', () => {
  it('passes a painted box and finds nothing wrong', () => {
    expect(validateSelection(box(0.1, 0.1, 0.3, 0.3))).toEqual([]);
  });
  it('calls an erase-only or fully erased selection empty', () => {
    expect(validateSelection(box(0.1, 0.1, 0.3, 0.3, 'erase'))[0]?.rule).toBe('mask_empty');
    const erased: MaskSelection = {
      kind: 'composite',
      parts: [box(0.1, 0.1, 0.3, 0.3), box(0, 0, 1, 1, 'erase')],
    };
    expect(validateSelection(erased)[0]?.rule).toBe('mask_empty');
    expect(validateSelection(box(0.1, 0.1, 0, 0.3))[0]?.rule).toBe('mask_empty');
  });
  it('refuses a box that runs off the picture', () => {
    expect(validateSelection(box(0.8, 0.1, 0.5, 0.3))[0]?.rule).toBe('out_of_range');
  });
  it('never calls a fine line empty', () => {
    const line: MaskSelection = {
      kind: 'brush',
      strokes: [
        {
          mode: 'paint',
          width: 0.002,
          points: [
            [0.1, 0.5],
            [0.9, 0.5],
          ],
        },
      ],
    };
    expect(validateSelection(line)).toEqual([]);
  });
});

describe('selectionToSvg', () => {
  it('draws a black ground, then parts in order: paint white, erase black', () => {
    const svg = selectionToSvg(
      {
        kind: 'composite',
        parts: [
          {
            kind: 'brush',
            strokes: [
              {
                mode: 'paint',
                width: 0.1,
                points: [
                  [0.1, 0.1],
                  [0.5, 0.5],
                ],
              },
              {
                mode: 'erase',
                width: 0.02,
                points: [
                  [0.3, 0.3],
                  [0.31, 0.31],
                ],
              },
            ],
          },
          box(0.6, 0.6, 0.2, 0.2),
          {
            kind: 'lasso',
            points: [
              [0, 0],
              [0.1, 0],
              [0, 0.1],
            ],
            mode: 'erase',
          },
        ],
      },
      400,
      300,
    );
    expect(svg.startsWith('<svg')).toBe(true);
    expect(svg).toContain('width="400" height="300"');
    const order = ['fill="#000000"/>', 'stroke="#ffffff" stroke-width="30"', 'stroke="#000000"'];
    let at = 0;
    for (const o of order) {
      const i = svg.indexOf(o, at);
      expect(i).toBeGreaterThanOrEqual(at);
      at = i;
    }
    expect(svg).toContain('<rect x="240" y="180" width="80" height="60" fill="#ffffff"/>');
    expect(svg).toContain('<polygon points="0,0 40,0 0,30" fill="#000000"/>');
  });
  it('draws a segment part from its picture, or skips it without one', () => {
    const seg = { kind: 'segment', segment_run_id: id, label: 'sofa' } as const;
    expect(selectionToSvg(seg, 10, 10)).not.toContain('<image');
    expect(selectionToSvg(seg, 10, 10, { href: () => 'data:image/png;base64,AA' })).toContain(
      'href="data:image/png;base64,AA"',
    );
  });
});

describe('bounds and coverage', () => {
  it('bounds the painted parts only', () => {
    const b = selectionBounds({
      kind: 'composite',
      parts: [box(0.1, 0.2, 0.2, 0.2), box(0, 0, 1, 1, 'erase'), box(0.5, 0.5, 0.1, 0.1)],
    });
    expect(b).toEqual({ x0: 0.1, y0: 0.2, x1: 0.6, y1: 0.6 });
    expect(selectionBounds(box(0, 0, 0.5, 0.5, 'erase'))).toBeNull();
  });
  it('estimates coverage and erases a hole', () => {
    expect(coverageEstimate(box(0, 0, 1, 1))).toBe(1);
    expect(coverageEstimate(box(0, 0, 0.5, 1))).toBeCloseTo(0.5, 1);
    const holed: MaskSelection = {
      kind: 'composite',
      parts: [box(0, 0, 1, 1), box(0.25, 0.25, 0.5, 0.5, 'erase')],
    };
    expect(coverageEstimate(holed)).toBeCloseTo(0.75, 1);
    expect(selectionCovers(holed, 0.5, 0.5)).toBe(false);
    expect(selectionCovers(holed, 0.1, 0.1)).toBe(true);
  });
});

describe('hit grid', () => {
  it('round-trips run-length encoding and hit tests', () => {
    const cols = HIT_GRID_COLS;
    const rows = hitGridRows(4 / 3);
    expect(rows).toBe(72);
    const bits = new Uint8Array(cols * rows);
    for (let r = 10; r < 20; r++) bits.fill(1, r * cols + 5, r * cols + 30);
    const grid = encodeHitGrid(bits, cols, rows);
    expect(Array.from(decodeHitGrid(grid))).toEqual(Array.from(bits));
    expect(hitTest(grid, 10 / cols, 15 / rows)).toBe(true);
    expect(hitTest(grid, 50 / cols, 15 / rows)).toBe(false);
    expect(hitTest(grid, 2, 0)).toBe(false);
    // A grid that starts on: the first run is 0.
    expect(encodeHitGrid([1, 1, 0], 3, 1).runs).toEqual([0, 2, 1]);
  });
});

describe('payload types', () => {
  it('has ai_edit versions, edit stages and a segments body', () => {
    expect(RedesignVersionKind.options).toContain('ai_edit');
    expect(editStage('running', 'compositing')).toBe('compositing');
    expect(editStage('running', 'storing')).toBe('saving');
    expect(editStage('blocked_policy', undefined)).toBe('failed');
    expect(editStage(null, undefined)).toBe('queued');
    expect(StartSegmentsRequest.safeParse({ version_id: id }).success).toBe(true);
    expect(
      StartSegmentsRequest.safeParse({ version_id: id, labels: Array(33).fill('a') }).success,
    ).toBe(false);
    expect(
      WorkspaceEdit.safeParse({
        id,
        base_version_id: id,
        kind: 'remove',
        scope: 'local',
        instruction: 'remove the lamp',
        status: 'failed',
        stage: 'failed',
        run_id: id,
        result_version_id: null,
        failure_code: 'CHECK_FAILED',
        use_returned: true,
        current_moved: false,
        created_at: '2026-11-24T10:00:00.000Z',
      }).success,
    ).toBe(true);
  });
});
