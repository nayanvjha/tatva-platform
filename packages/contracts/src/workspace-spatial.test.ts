import { describe, expect, it } from 'vitest';
import { buildOpenApiDocument } from './openapi/document';
import {
  ApproximateSceneCheck,
  ApproximateSceneRequest,
  ApproximateSceneResult,
  FromThisDesignQuery,
  WorkspaceProject,
} from './index';

const U = '00000000-0000-4000-8000-000000000001';
const body = {
  source_version_id: null,
  room_type: 'bedroom',
  name: 'Bedroom',
  dimensions: { width_mm: 3600, depth_mm: 3000, ceiling_height_mm: 2900 },
  entered_unit: 'm',
  camera_wall: 'north',
  openings: [],
  furniture: [],
};

describe('T2-7 contracts', () => {
  it('the scene request without source_output_id reads exactly as before', () => {
    const r = ApproximateSceneRequest.parse(body);
    expect(r).not.toHaveProperty('source_output_id');
    expect(ApproximateSceneRequest.parse({ ...body, source_output_id: U }).source_output_id).toBe(
      U,
    );
    expect(ApproximateSceneRequest.safeParse({ ...body, source_output_id: 'x' }).success).toBe(
      false,
    );
  });

  it('adds no field to the payloads installed phones parse strictly', () => {
    expect(Object.keys(ApproximateSceneResult.shape).sort()).toEqual(
      ['design_project_id', 'labels', 'not_placed', 'placed', 'readiness'].sort(),
    );
    expect(Object.keys(WorkspaceProject.shape)).not.toContain('source_output_id');
  });

  it('a check carries no rule figure and at most three lines', () => {
    const line = {
      kind: 'bed_side',
      category: 'bed',
      measured_mm: 600,
      at_least: false,
      verdict: 'fine',
      estimate: true,
      rule_id: 'BED-01',
    };
    const check = {
      design_project_id: U,
      source_output_id: null,
      pieces: [],
      lines: [line, line, line],
      labels: { estimate: true },
    };
    expect(ApproximateSceneCheck.safeParse(check).success).toBe(true);
    expect(
      ApproximateSceneCheck.safeParse({ ...check, lines: [line, line, line, line] }).success,
    ).toBe(false);
    expect(
      ApproximateSceneCheck.safeParse({ ...check, lines: [{ ...line, required_mm: 600 }] }).success,
    ).toBe(false);
    expect(
      ApproximateSceneCheck.safeParse({ ...check, lines: [{ ...line, source: 'x' }] }).success,
    ).toBe(false);
  });

  it('from-design takes exactly one of board_id and design_project_id', () => {
    expect(FromThisDesignQuery.safeParse({ board_id: U }).success).toBe(true);
    expect(FromThisDesignQuery.safeParse({ design_project_id: U }).success).toBe(true);
    expect(FromThisDesignQuery.safeParse({}).success).toBe(false);
    expect(FromThisDesignQuery.safeParse({ board_id: U, design_project_id: U }).success).toBe(
      false,
    );
  });

  it('documents the three new routes', () => {
    const paths = Object.keys(buildOpenApiDocument().paths ?? {});
    expect(paths).toEqual(
      expect.arrayContaining([
        '/workspace/projects/{id}/scene-sizes',
        '/workspace/projects/{id}/scenes/{designId}/check',
        '/workspace/from-design',
      ]),
    );
  });
});
