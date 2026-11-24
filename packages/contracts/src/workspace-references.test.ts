import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  AddWorkspaceReference,
  CitePath,
  PatchWorkspaceReference,
  REFERENCE_ANALYSIS_RUN_JSON_SCHEMA,
  REFERENCE_ROLE_ORDER,
  ReferenceAnalysis,
  ReferenceAnalysisRun,
  ReferenceRole,
  SpecReference,
  WorkspaceReference,
  sortReferences,
} from './index';

/** ARD 08: member reference pictures (prompt 08 section E tasks 1 to 4). */

const ok = {
  palette: ['#c8a27a', '#8b5a2b'],
  materials: ['teak', 'cane'],
  furniture: ['sofa'],
  lighting: ['warm-lamps'],
  style_words: ['warm'],
  style_match: 'japandi',
  composition: { view: 'wide', height: 'eye_level' },
  mood: ['cosy'],
  contains_people: false,
  contains_text: false,
  contains_logo_or_brand: false,
  refusal: null,
  notes: [],
  flags: { injection_suspected: false },
};
const FID = '00000000-0000-4000-8000-000000000001';

describe('ReferenceAnalysis', () => {
  it('accepts a reading and refuses bad shapes', () => {
    expect(ReferenceAnalysis.parse(ok)).toEqual(ok);
    expect(ReferenceAnalysis.safeParse({ ...ok, palette: ['#c8a27a'] }).success).toBe(false);
    expect(ReferenceAnalysis.safeParse({ ...ok, palette: ['#C8A27A', '#000000'] }).success).toBe(
      false,
    );
    expect(ReferenceAnalysis.safeParse({ ...ok, style_match: 'boho' }).success).toBe(false);
    expect(ReferenceAnalysis.safeParse({ ...ok, materials: ['Teak Wood'] }).success).toBe(false);
    expect(ReferenceAnalysis.safeParse({ ...ok, notes: ['x'.repeat(121)] }).success).toBe(false);
    expect(ReferenceAnalysis.safeParse({ ...ok, extra: 1 }).success).toBe(false);
    expect(ReferenceAnalysis.safeParse({ ...ok, refusal: 'not_a_room' }).success).toBe(false);
  });

  it('a run holds 1 to 3 items', () => {
    expect(ReferenceAnalysisRun.safeParse({ items: [] }).success).toBe(false);
    const item = { file_id: FID, analysis: ok };
    expect(ReferenceAnalysisRun.safeParse({ items: [item, item, item] }).success).toBe(true);
    expect(ReferenceAnalysisRun.safeParse({ items: [item, item, item, item] }).success).toBe(false);
  });

  it('seed 065 stores the run schema', () => {
    const sql = readFileSync(
      join(__dirname, '..', '..', 'db', 'seeds', '065_ard_reference_images.sql'),
      'utf8',
    );
    const m = /'reference_analysis', 'p1',[\s\S]*?\n {3}'(\{"\$schema"[\s\S]*?\})', false\)/.exec(
      sql,
    );
    expect(JSON.parse(m![1]!.replace(/''/g, "'"))).toEqual(REFERENCE_ANALYSIS_RUN_JSON_SCHEMA);
  });
});

describe('reference routes and payload', () => {
  it('roles are the six canonical names, in the send order', () => {
    expect(ReferenceRole.options).toEqual([...REFERENCE_ROLE_ORDER]);
  });
  it('add and patch bodies', () => {
    expect(AddWorkspaceReference.safeParse({ file_id: FID, role: 'colour' }).success).toBe(true);
    expect(AddWorkspaceReference.safeParse({ file_id: FID }).success).toBe(false);
    expect(PatchWorkspaceReference.safeParse({}).success).toBe(false);
    expect(PatchWorkspaceReference.safeParse({ role: 'layout' }).success).toBe(true);
    expect(PatchWorkspaceReference.safeParse({ retry: true }).success).toBe(true);
    expect(PatchWorkspaceReference.safeParse({ retry: false }).success).toBe(false);
  });
  it('the payload row carries a typed reading', () => {
    const row = {
      id: FID,
      file_id: FID,
      role: 'style',
      status: 'ready',
      analysis: ok,
      created_at: '2026-11-24T10:00:00.000Z',
    };
    expect(WorkspaceReference.parse(row)).toEqual(row);
    expect(WorkspaceReference.safeParse({ ...row, analysis: { x: 1 } }).success).toBe(false);
  });
  it('03C spec references still parse; 08 adds the frozen reading', () => {
    expect(SpecReference.safeParse({ reference_id: FID, role: 'style' }).success).toBe(true);
    expect(
      SpecReference.safeParse({
        reference_id: FID,
        role: 'style',
        file_id: FID,
        analysis: ok,
        as_image: false,
      }).success,
    ).toBe(true);
  });
  it('sorts by role order, then oldest first', () => {
    const s = sortReferences([
      { role: 'layout' as const, created_at: '1' },
      { role: 'colour' as const, created_at: '2' },
      { role: 'colour' as const, created_at: '1' },
    ]);
    expect(s.map((r) => `${r.role}${r.created_at}`)).toEqual(['colour1', 'colour2', 'layout1']);
  });
  it('cites may point at a reference reading', () => {
    expect(CitePath.safeParse('reference[0].palette').success).toBe(true);
    expect(CitePath.safeParse('reference[3].palette').success).toBe(false);
  });
});
