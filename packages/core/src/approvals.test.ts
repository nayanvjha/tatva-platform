import { describe, expect, it } from 'vitest';
import {
  APPROVAL_SUBJECT_KINDS,
  canonicalJson,
  estimateSnapshot,
  GENERIC_APPROVAL_KINDS,
  redesignSnapshot,
} from './approvals';

/** Scenario 2 W0.04: one canonical form, so the API and the worker hash the same bytes. */
describe('canonical JSON', () => {
  it('sorts keys at every level, keeps array order and drops undefined', () => {
    expect(canonicalJson({ b: 1, a: { d: [2, 1], c: undefined }, e: null })).toBe(
      '{"a":{"d":[2,1]},"b":1,"e":null}',
    );
    expect(canonicalJson({ x: 1, y: 2 })).toBe(canonicalJson({ y: 2, x: 1 }));
  });
});

describe('snapshot builders', () => {
  it('normalise driver types: numbers from strings, ids lower case', () => {
    const a = estimateSnapshot({
      job_id: 'AAAAAAAA-0000-4000-8000-000000000001',
      version: '2',
      total_paise: '120000',
      design_project_id: null,
      design_version: null,
      board_id: null,
    });
    const b = estimateSnapshot({
      job_id: 'aaaaaaaa-0000-4000-8000-000000000001',
      version: 2,
      total_paise: 120000,
      design_project_id: null,
      design_version: null,
      board_id: null,
    });
    expect(canonicalJson(a)).toBe(canonicalJson(b));
    expect(a).toMatchObject({ kind: 'estimate', version: 2, total_paise: 120000, design: null });
  });

  it('carries no timestamps, so a backfilled snapshot equals a live one', () => {
    const s = redesignSnapshot({
      design_project_id: 'b',
      version_id: 'c',
      number: 1,
      file_id: null,
    });
    expect(Object.keys(s).sort()).toEqual([
      'design_project_id',
      'file_id',
      'kind',
      'number',
      'version_id',
    ]);
  });

  it('the generic kinds are a subset of the subject kinds', () => {
    for (const k of GENERIC_APPROVAL_KINDS) expect(APPROVAL_SUBJECT_KINDS).toContain(k);
  });
});
