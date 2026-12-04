import { describe, expect, it } from 'vitest';
import {
  APPROVAL_SUBJECT_KINDS,
  canonicalJson,
  estimateSnapshot,
  GENERIC_APPROVAL_KINDS,
  handoverAcceptWording,
  handoverSnapshot,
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

describe('W4.03 handover acceptance', () => {
  const A = 'AAAAAAAA-0000-4000-8000-000000000001';
  const B = 'bbbbbbbb-0000-4000-8000-000000000002';
  it('takes handover as a subject kind the generic route does not', () => {
    expect(APPROVAL_SUBJECT_KINDS).toContain('handover');
    expect(GENERIC_APPROVAL_KINDS as readonly string[]).not.toContain('handover');
  });

  it('builds one snapshot whatever the order, listing not-done lines again', () => {
    const one = handoverSnapshot({
      job_id: A,
      estimate_version: 2,
      lines: [
        { line_key: B, result: 'not_done' },
        { line_key: A, result: 'as_agreed' },
      ],
      issues: [{ id: B, status: 'accepted' }],
      milestones: [{ id: A, status: 'confirmed' }],
      pack_content_hash: 'A'.repeat(64),
    });
    const two = handoverSnapshot({
      job_id: A.toLowerCase(),
      estimate_version: 2,
      lines: [
        { line_key: A.toLowerCase(), result: 'as_agreed' },
        { line_key: B, result: 'not_done' },
      ],
      issues: [{ id: B, status: 'accepted' }],
      milestones: [{ id: A, status: 'confirmed' }],
      pack_content_hash: 'a'.repeat(64),
    });
    expect(canonicalJson(one)).toBe(canonicalJson(two));
    expect(one.not_done).toEqual([B]);
    expect(one.lines.map((l) => l.line_key)).toEqual([A.toLowerCase(), B]);
  });

  it('states the not-done count and ends with the fixed no-money line, no dashes', () => {
    const none = handoverAcceptWording('Kitchen', 'Ankit Sharma', 0);
    expect(none).toBe(
      'I accept handover of Kitchen and close the job. Tatva records what you and Ankit Sharma agreed. Tatva does not collect, hold or release money.',
    );
    expect(handoverAcceptWording('Kitchen', 'Ankit Sharma', 1)).toContain(
      'I have seen the line marked not done.',
    );
    expect(handoverAcceptWording('Kitchen', 'Ankit Sharma', 3)).toContain(
      'I have seen the 3 lines marked not done.',
    );
    expect(handoverAcceptWording('K'.repeat(80), 'A'.repeat(120), 300).length).toBeLessThan(600);
    expect(none).not.toMatch(/[\u2013\u2014]/);
  });
});
