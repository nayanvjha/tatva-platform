import { describe, expect, it } from 'vitest';
import { DesignScene, DesignSceneV2, SceneOrigin } from './design';
import {
  type APPROXIMATE_ROOM_BOUNDS,
  ApproximateSceneRequest,
  ApproximateSceneResult,
  WorkspaceProject,
  readingRefs,
  toMillimetres,
} from './workspace';

// ARD 11: the approximate room request, result, origin and payload fields.

const base = {
  source_version_id: '7d5b0c8e-8f43-4c55-9b3b-1f0c3b1c2a10',
  room_type: 'bedroom',
  name: 'Bedroom from photo',
  dimensions: { width_mm: 3600, depth_mm: 3000, ceiling_height_mm: 2900 },
  entered_unit: 'm',
  camera_wall: 'north',
  openings: [{ analysis_ref: 'window-0', wall: 'north', include: true }],
  furniture: [{ analysis_ref: 'furniture-0', include: true }],
};

describe('ApproximateSceneRequest', () => {
  it('accepts a full request and defaults on_site_confirmed to false', () => {
    const r = ApproximateSceneRequest.parse(base);
    expect(r.on_site_confirmed).toBe(false);
  });

  it('requires dimensions', () => {
    const { dimensions: _d, ...rest } = base;
    expect(ApproximateSceneRequest.safeParse(rest).success).toBe(false);
  });

  it('keeps sizes inside the sanity bounds, integers only', () => {
    const at = (k: keyof typeof APPROXIMATE_ROOM_BOUNDS, v: number) =>
      ApproximateSceneRequest.safeParse({ ...base, dimensions: { ...base.dimensions, [k]: v } })
        .success;
    expect(at('width_mm', 1000)).toBe(true);
    expect(at('width_mm', 999)).toBe(false);
    expect(at('width_mm', 20001)).toBe(false);
    expect(at('depth_mm', 20000)).toBe(true);
    expect(at('ceiling_height_mm', 2099)).toBe(false);
    expect(at('ceiling_height_mm', 6001)).toBe(false);
    expect(at('width_mm', 3600.5)).toBe(false);
  });

  it('limits openings to 12 and furniture to 30, and refs to the reading pattern', () => {
    const many = (n: number) =>
      Array.from({ length: n }, (_, i) => ({
        analysis_ref: `door-${i}`,
        wall: 'east',
        include: true,
      }));
    expect(ApproximateSceneRequest.safeParse({ ...base, openings: many(12) }).success).toBe(true);
    expect(ApproximateSceneRequest.safeParse({ ...base, openings: many(13) }).success).toBe(false);
    expect(
      ApproximateSceneRequest.safeParse({
        ...base,
        furniture: [{ analysis_ref: 'sofa', include: true }],
      }).success,
    ).toBe(false);
    expect(
      ApproximateSceneRequest.safeParse({
        ...base,
        openings: [{ analysis_ref: 'window-0', wall: 'not_in_room', include: true }],
      }).success,
    ).toBe(true);
  });

  it('takes a null version (the project photo before any version)', () => {
    expect(ApproximateSceneRequest.safeParse({ ...base, source_version_id: null }).success).toBe(
      true,
    );
  });

  it('is strict', () => {
    expect(ApproximateSceneRequest.safeParse({ ...base, width_mm: 3600 }).success).toBe(false);
  });
});

describe('ApproximateSceneResult', () => {
  it('always carries the approximate label', () => {
    const ok = {
      design_project_id: base.source_version_id,
      readiness: 'concept_only',
      placed: ['furniture-0'],
      not_placed: [],
      labels: { approximate: true },
    };
    expect(ApproximateSceneResult.safeParse(ok).success).toBe(true);
    expect(
      ApproximateSceneResult.safeParse({ ...ok, labels: { approximate: false } }).success,
    ).toBe(false);
  });
});

describe('SceneOrigin from_photo (v1 and v2 scenes share it)', () => {
  const origin = { kind: 'from_photo', idea_id: null, strategy: 'approximate_from_photo' };
  it('parses on its own', () => {
    expect(SceneOrigin.parse(origin).kind).toBe('from_photo');
  });
  it('is the same schema on both scene versions', () => {
    expect(DesignScene.shape.origin).toBe(SceneOrigin);
    expect(DesignSceneV2.shape.origin).toBe(SceneOrigin);
  });
});

describe('helpers', () => {
  it('converts typed units to integer millimetres', () => {
    expect(toMillimetres('m', 3.6)).toBe(3600);
    expect(toMillimetres('cm', 290)).toBe(2900);
    expect(toMillimetres('mm', 3000.4)).toBe(3000);
    expect(toMillimetres('ft_in', 10, 6)).toBe(3200); // 126 in x 25.4 = 3200.4
  });
  it('names reading refs in order', () => {
    expect(readingRefs({ windows: [1, 2], doors: [1], furniture: [1] })).toEqual({
      windows: ['window-0', 'window-1'],
      doors: ['door-0'],
      furniture: ['furniture-0'],
    });
  });
  it('payload scene fields are optional', () => {
    expect(WorkspaceProject.shape.scene_state.isOptional()).toBe(true);
    expect(WorkspaceProject.shape.scene_projects.isOptional()).toBe(true);
  });
});
