import { describe, expect, it } from 'vitest';
import {
  AdminEvalNextPair,
  AdminEvalRatingRequest,
  ConceptChecks,
  FAILURE_CODES,
  FAILURE_LABEL,
  OutputQualityChecks,
  ROOM_CHECK_JSON_SCHEMA,
  RoomCheckJudgement,
  RoomEvalCase,
  withoutQuality,
} from './index';

const metric = (value: number, method_version = 'edge_v1') => ({ value, method_version });

describe('ARD 12 eval contracts', () => {
  it('has the ten failure codes with a label each', () => {
    expect(FAILURE_CODES).toHaveLength(10);
    for (const c of FAILURE_CODES) expect(FAILURE_LABEL[c]).toBeTruthy();
  });

  it('the judge schema is strict and allows a null reference score', () => {
    const ok = {
      reference_adherence: null,
      instruction_following: 4,
      still_my_room: 5,
      realism: 3,
      failures: ['floating_object'],
      notes: 'Sofa floats slightly.',
    };
    expect(RoomCheckJudgement.parse(ok)).toEqual(ok);
    expect(RoomCheckJudgement.safeParse({ ...ok, realism: 6 }).success).toBe(false);
    expect(RoomCheckJudgement.safeParse({ ...ok, provider: 'x' }).success).toBe(false);
    expect((ROOM_CHECK_JSON_SCHEMA as { type?: string }).type).toBe('object');
  });

  it('withoutQuality drops only the J-43 block so the strict member checks still parse', () => {
    const quality = OutputQualityChecks.parse({
      metrics: {
        edge_drift: metric(0.2),
        edge_drift_centre: metric(0.1),
        edge_drift_protected: null,
        orientation_drift: metric(0.05, 'orient_v1'),
        aspect_diff: metric(0, 'frame_v1'),
        phash_distance: metric(12, 'phash_v1'),
        segment_iou: null,
        outside_mask: null,
      },
      method_versions: ['edge_v1'],
      computed_at: '2026-11-25T10:00:00.000Z',
      compared_with: 'input',
      failures: [],
      segmentation: 'skipped_no_key',
    });
    const stored = { size: true, aspect: true, blank: true, unchanged: true, quality };
    expect(ConceptChecks.safeParse(stored).success).toBe(false);
    expect(ConceptChecks.safeParse(withoutQuality(stored)).success).toBe(true);
    expect(withoutQuality(null)).toBeNull();
    expect(withoutQuality({ size: true })).toEqual({ size: true });
  });

  it('a case needs the right input fields for its source', () => {
    const base = {
      id: 'syn-living-1',
      kind: 'redesign',
      input: { source: 'synthetic', ref: 'synthetic:living_box:1' },
      room_type: 'living',
      brief: 'Warm and calm.',
      preservation: 'strict',
      expected_keep: ['window'],
    };
    expect(RoomEvalCase.safeParse(base).success).toBe(true);
    expect(
      RoomEvalCase.safeParse({ ...base, input: { source: 'private', ref: 'k/abc' } }).success,
    ).toBe(false);
    expect(RoomEvalCase.safeParse({ ...base, kind: 'edit' }).success).toBe(false);
  });

  it('the next pair and the rating request parse', () => {
    expect(AdminEvalNextPair.parse({ state: 'empty' })).toEqual({ state: 'empty' });
    expect(
      AdminEvalRatingRequest.safeParse({
        pair_key: 'k',
        left_ref: 'a',
        right_ref: 'b',
        choice: 'tie',
        scores: { realism: 3 },
        failures: ['mask_leak'],
      }).success,
    ).toBe(true);
  });
});
