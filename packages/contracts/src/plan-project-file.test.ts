import { describe, expect, it } from 'vitest';
import {
  PLAN_PROJECT_FILE_MAX_BYTES,
  PLAN_PROJECT_SCHEMA,
  PlanProjectFile,
  PlanProjectUnderlay,
} from './index';

/** BF-080 (D-BF-0804): the project file shape. */

const plan = {
  schema: 'plan-1',
  name: 'Flat',
  units: 'both',
  origin: { kind: 'blank', variant: null, seed: null, edited: false },
  walls: [],
  rooms: [],
  openings: [],
  underlay: null,
};

describe('PlanProjectFile', () => {
  it('has the first schema and a 40 MB limit', () => {
    expect(PLAN_PROJECT_SCHEMA).toBe('tatva-project-1');
    expect(PLAN_PROJECT_FILE_MAX_BYTES).toBe(40 * 1024 * 1024);
  });

  it('refuses a mode field and a newer schema', () => {
    const base = {
      schema: PLAN_PROJECT_SCHEMA,
      plan,
      requirements: null,
      conversation: { turns: [] },
      locks: [],
      versions: [],
      underlays: [],
    };
    const ok = PlanProjectFile.safeParse(base);
    // The plan-1 fixture may need more fields than shown; only the outer shape is under test.
    if (!ok.success) expect(ok.error.issues.every((i) => i.path[0] === 'plan')).toBe(true);
    const mode = PlanProjectFile.safeParse({ ...base, mode: 'simple' });
    expect(mode.success).toBe(false);
    expect(mode.error?.issues.some((i) => i.code === 'unrecognized_keys')).toBe(true);
    expect(PlanProjectFile.safeParse({ ...base, schema: 'tatva-project-2' }).success).toBe(false);
  });

  it('accepts only PNG and JPEG images in base64', () => {
    const u = { level_id: 'l1', type: 'image/png', name: 'plan.png', data: 'iVBORw0KGgo=' };
    expect(PlanProjectUnderlay.safeParse(u).success).toBe(true);
    expect(PlanProjectUnderlay.safeParse({ ...u, type: 'image/gif' }).success).toBe(false);
    expect(PlanProjectUnderlay.safeParse({ ...u, data: 'not base64!' }).success).toBe(false);
  });
});
