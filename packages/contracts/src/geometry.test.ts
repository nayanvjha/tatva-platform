import { describe, expect, it } from 'vitest';
import {
  DEFAULT_EXECUTOR_LIMITS,
  ExecutorLimits,
  GeometryExecutorId,
  GeometryJobInput,
  InspectionReport,
  MAX_GEOMETRY_CONTACTS,
  MAX_GEOMETRY_PARTS,
  PartInspection,
  executorAllowedIn,
} from './geometry';

const job = {
  program: '[{"op":"box","part":"top"}]',
  name_map: { top: 'Table top' },
  expected: {
    top: [
      [0, 0, 0],
      [1200, 600, 25],
    ],
  },
  limits: DEFAULT_EXECUTOR_LIMITS,
};

const part = {
  part_id: 'top',
  bbox_mm: [
    [0, 0, 0],
    [1200, 600, 25],
  ],
  volume_mm3: 18_000_000,
  watertight: true,
  non_manifold_edges: 0,
  boundary_edges: 0,
  faces: 12,
};

describe('geometry contracts (AHS-P02.1)', () => {
  it('parses a valid job and fills the default outputs', () => {
    const parsed = GeometryJobInput.parse(job);
    expect(parsed.want).toEqual({ png: false, step: false });
    expect(ExecutorLimits.parse(DEFAULT_EXECUTOR_LIMITS)).toEqual(DEFAULT_EXECUTOR_LIMITS);
  });

  it('refuses unknown keys everywhere', () => {
    expect(GeometryJobInput.safeParse({ ...job, path: '/etc/passwd' }).success).toBe(false);
    expect(ExecutorLimits.safeParse({ ...DEFAULT_EXECUTOR_LIMITS, net: true }).success).toBe(false);
    expect(PartInspection.safeParse({ ...part, extra: 1 }).success).toBe(false);
  });

  it('refuses limits out of range and bad part ids', () => {
    expect(ExecutorLimits.safeParse({ ...DEFAULT_EXECUTOR_LIMITS, mem_mb: 4096 }).success).toBe(
      false,
    );
    expect(ExecutorLimits.safeParse({ ...DEFAULT_EXECUTOR_LIMITS, wall_ms: 50 }).success).toBe(
      false,
    );
    for (const bad of ['Top', '1top', 'top-left', '../x', '']) {
      expect(GeometryJobInput.safeParse({ ...job, name_map: { [bad]: 'x' } }).success).toBe(false);
    }
  });

  it('refuses non-integer or empty expected boxes', () => {
    expect(
      GeometryJobInput.safeParse({
        ...job,
        expected: {
          top: [
            [0, 0, 0],
            [1200.5, 600, 25],
          ],
        },
      }).success,
    ).toBe(false);
    expect(
      GeometryJobInput.safeParse({
        ...job,
        expected: {
          top: [
            [0, 0, 0],
            [0, 600, 25],
          ],
        },
      }).success,
    ).toBe(false);
  });

  it('refuses arrays over the caps', () => {
    const many = Object.fromEntries(
      Array.from({ length: MAX_GEOMETRY_PARTS + 1 }, (_, i) => [
        `p${i}`,
        [
          [0, 0, 0],
          [1, 1, 1],
        ],
      ]),
    );
    expect(GeometryJobInput.safeParse({ ...job, expected: many }).success).toBe(false);
    const report = (parts: number, contacts: number) => ({
      executor_id: 'ts-box',
      executor_version: 'test',
      parts: Array.from({ length: parts }, () => part),
      contacts: Array.from({ length: contacts }, () => ({ a: 'top', b: 'leg_1', gap_mm: 0 })),
      envelope_mm: null,
    });
    expect(InspectionReport.safeParse(report(1, 1)).success).toBe(true);
    expect(InspectionReport.safeParse(report(MAX_GEOMETRY_PARTS + 1, 0)).success).toBe(false);
    expect(InspectionReport.safeParse(report(1, MAX_GEOMETRY_CONTACTS + 1)).success).toBe(false);
  });

  it('refuses non-finite measurements', () => {
    expect(PartInspection.safeParse({ ...part, volume_mm3: Number.NaN }).success).toBe(false);
    expect(
      PartInspection.safeParse({
        ...part,
        bbox_mm: [
          [0, 0, 0],
          [Infinity, 1, 1],
        ],
      }).success,
    ).toBe(false);
  });

  it('never allows the fake executor in staging or production', () => {
    expect(executorAllowedIn('fake', 'staging')).toBe(false);
    expect(executorAllowedIn('fake', 'production')).toBe(false);
    expect(executorAllowedIn('fake', 'test')).toBe(true);
    for (const id of GeometryExecutorId.options.filter((x) => x !== 'fake')) {
      expect(executorAllowedIn(id, 'production')).toBe(true);
    }
  });
});
