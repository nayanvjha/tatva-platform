import { describe, expect, it } from 'vitest';
import { FEATURE_FLAGS } from './feature-flags';
import { RoomType } from './portfolio';
import {
  WORKSPACE_ROOM_TYPE_LABELS,
  WorkspaceRoomType,
  fromRoomType,
  toRoomType,
  workspaceRoomTypeList,
} from './room-types';
import {
  CreateWorkspaceProject,
  GENERATION_SPEC_VERSION,
  GenerateConceptsRequest,
  GenerationSpec,
  MaskSelection,
  UpdateWorkspaceSettings,
  WorkspaceProject,
  WorkspaceSettings,
  resolveWorkspaceSettings,
  workspaceRunStage,
} from './workspace';

const uuid = '0b6f4f5e-2c4b-4c1e-9a3e-6a1f0d2b3c4d';
const uuid2 = '1c7a5a6f-3d5c-4d2f-8b4f-7b2a1e3c4d5e';

const spec = {
  spec_version: 1,
  room_type: 'living',
  style_id: null,
  preservation: 'strict',
  prompt_text: 'Warm and calm, more plants',
  lighting: { time_of_day: 'auto', fixtures: 'auto' },
  colour_mood: 'auto',
  furnishing: 'auto',
  plants: 'auto',
  accessories: 'auto',
  materials: { floor: null, walls: null },
  camera: { mode: 'auto' },
  references: [],
  concepts: 3,
  directions: [],
  seed: null,
  nonce: 'a'.repeat(32),
} as const;

describe('room types (canonical amendment 4, R-04)', () => {
  it('holds the 14 values in their fixed order with a label each', () => {
    expect(WorkspaceRoomType.options).toEqual([
      'auto',
      'living',
      'bedroom_master',
      'bedroom_kids',
      'bedroom_guest',
      'kitchen_modular',
      'dining',
      'pooja',
      'study_home_office',
      'balcony',
      'utility',
      'bathroom',
      'foyer',
      'multi_purpose',
    ]);
    const list = workspaceRoomTypeList().items;
    expect(list.map((i) => i.order)).toEqual(list.map((_, i) => i));
    for (const v of WorkspaceRoomType.options) expect(WORKSPACE_ROOM_TYPE_LABELS[v]).toBeTruthy();
    expect(Object.values(WORKSPACE_ROOM_TYPE_LABELS).join(' ')).not.toMatch(/—/);
  });

  it('maps to the existing RoomType as the amendment says', () => {
    expect(toRoomType('bedroom_master')).toBe('master_bedroom');
    expect(toRoomType('bedroom_kids')).toBe('kids_bedroom');
    expect(toRoomType('bedroom_guest')).toBe('bedroom');
    expect(toRoomType('kitchen_modular')).toBe('kitchen');
    expect(toRoomType('study_home_office')).toBe('study');
    expect(toRoomType('multi_purpose')).toBe('other');
    expect(toRoomType('auto')).toBe('other');
    for (const v of [
      'living',
      'dining',
      'pooja',
      'balcony',
      'utility',
      'bathroom',
      'foyer',
    ] as const)
      expect(toRoomType(v)).toBe(v);
    for (const v of WorkspaceRoomType.options)
      expect(RoomType.safeParse(toRoomType(v)).success).toBe(true);
    // Every stored room type has a workspace value, and it maps back to itself (except other).
    for (const r of RoomType.options) {
      if (r === 'other') expect(fromRoomType(r)).toBe('auto');
      else expect(toRoomType(fromRoomType(r))).toBe(r);
    }
  });
});

describe('GenerationSpec v1', () => {
  it('round-trips and has spec_version 1 plus the fifteen content fields', () => {
    expect(GENERATION_SPEC_VERSION).toBe(1);
    const parsed = GenerationSpec.parse(spec);
    expect(GenerationSpec.parse(JSON.parse(JSON.stringify(parsed)))).toEqual(parsed);
    const content = Object.keys(GenerationSpec.shape).filter(
      // ARD 06: reading_run_id, source and explanation_summary are provenance, not content.
      (k) =>
        ![
          'spec_version',
          'directions',
          'flags',
          'reading_run_id',
          'source',
          'explanation_summary',
          // ARD 07: the style slug and preferences are resolved by the server, not controls.
          'style_slug',
          'preferences',
        ].includes(k),
    );
    expect(content.sort()).toEqual(
      [
        'room_type',
        'style_id',
        'preservation',
        'prompt_text',
        'lighting',
        'colour_mood',
        'furnishing',
        'plants',
        'accessories',
        'materials',
        'camera',
        'references',
        'concepts',
        'seed',
        'nonce',
      ].sort(),
    );
  });

  it('is strict and keeps the limits', () => {
    expect(GenerationSpec.safeParse({ ...spec, extra: 1 }).success).toBe(false);
    expect(GenerationSpec.safeParse({ ...spec, spec_version: 2 }).success).toBe(false);
    expect(GenerationSpec.safeParse({ ...spec, concepts: 5 }).success).toBe(false);
    expect(GenerationSpec.safeParse({ ...spec, concepts: 0 }).success).toBe(false);
    expect(GenerationSpec.safeParse({ ...spec, prompt_text: 'x'.repeat(1001) }).success).toBe(
      false,
    );
    expect(GenerationSpec.safeParse({ ...spec, prompt_text: '<b>bold</b>' }).success).toBe(false);
    expect(GenerationSpec.safeParse({ ...spec, nonce: 'short' }).success).toBe(false);
    expect(GenerationSpec.safeParse({ ...spec, seed: 1_000_000_000_000_000 }).success).toBe(false);
    expect(GenerationSpec.safeParse({ ...spec, seed: 999_999_999_999_999 }).success).toBe(true);
    expect(
      GenerationSpec.safeParse({
        ...spec,
        references: [1, 2, 3, 4].map(() => ({ reference_id: uuid, role: 'style' })),
      }).success,
    ).toBe(false);
    expect(
      GenerationSpec.safeParse({ ...spec, lighting: { time_of_day: 'noon', fixtures: 'auto' } })
        .success,
    ).toBe(false);
    expect(
      GenerationSpec.safeParse({ ...spec, camera: { mode: 'manual', direction: 'front' } }).success,
    ).toBe(false);
    expect(
      GenerationSpec.safeParse({
        ...spec,
        camera: { mode: 'manual', direction: 'back', height: 'eye', lens: 'wide' },
      }).success,
    ).toBe(true);
    expect(
      GenerationSpec.safeParse({ ...spec, directions: [{ index: 1, label: 'x' }] }).success,
    ).toBe(false);
    expect(
      GenerationSpec.safeParse({ ...spec, directions: [{ index: 1, label: 'x'.repeat(33) }] })
        .success,
    ).toBe(false);
  });
});

describe('settings draft and requests', () => {
  it('accepts an empty draft and fills every default', () => {
    expect(WorkspaceSettings.parse({})).toEqual({});
    const r = resolveWorkspaceSettings({});
    expect(r).toMatchObject({
      room_type: 'auto',
      style_id: null,
      preservation: 'strict',
      prompt_text: '',
      lighting: { time_of_day: 'auto', fixtures: 'auto' },
      materials: { floor: null, walls: null },
      camera: { mode: 'auto' },
      concepts: 3,
      seed: null,
    });
    expect(
      GenerationSpec.safeParse({ ...r, spec_version: 1, directions: [], nonce: 'n'.repeat(16) })
        .success,
    ).toBe(true);
  });

  it('is strict: no nonce, no directions, no unknown keys', () => {
    expect(WorkspaceSettings.safeParse({ nonce: 'x'.repeat(20) }).success).toBe(false);
    expect(WorkspaceSettings.safeParse({ directions: [] }).success).toBe(false);
    expect(WorkspaceSettings.safeParse({ prompt_text: 'hi' }).success).toBe(false);
    expect(WorkspaceSettings.safeParse({ materials: { floor: 'carpet' } }).success).toBe(false);
    expect(WorkspaceSettings.safeParse({ materials: { floor: 'marble' } }).success).toBe(true);
  });

  it('needs exactly one source to create a project', () => {
    expect(CreateWorkspaceProject.safeParse({}).success).toBe(false);
    expect(CreateWorkspaceProject.safeParse({ source_photo_set_id: uuid }).success).toBe(true);
    expect(CreateWorkspaceProject.safeParse({ source_file_id: uuid }).success).toBe(true);
    expect(CreateWorkspaceProject.safeParse({ from_redesign_run_id: uuid }).success).toBe(true);
    expect(
      CreateWorkspaceProject.safeParse({ source_photo_set_id: uuid, source_file_id: uuid2 })
        .success,
    ).toBe(false);
    expect(
      CreateWorkspaceProject.safeParse({ source_file_id: uuid, title: 'x'.repeat(81) }).success,
    ).toBe(false);
    // G-12 gap: an optional home project, never with a hand-off.
    expect(
      CreateWorkspaceProject.safeParse({ source_photo_set_id: uuid, home_project_id: uuid2 })
        .success,
    ).toBe(true);
    expect(
      CreateWorkspaceProject.safeParse({ from_redesign_run_id: uuid, home_project_id: uuid2 })
        .success,
    ).toBe(false);
    expect(
      CreateWorkspaceProject.safeParse({ source_file_id: uuid, home_project_id: 'nope' }).success,
    ).toBe(false);
  });

  it('PATCH needs at least one key; generate defaults regenerate to false', () => {
    expect(UpdateWorkspaceSettings.safeParse({}).success).toBe(false);
    expect(UpdateWorkspaceSettings.safeParse({ title: 'Living room' }).success).toBe(true);
    expect(GenerateConceptsRequest.parse({ settings: {}, concepts: 2 })).toEqual({
      settings: {},
      concepts: 2,
      regenerate: false,
    });
    expect(GenerateConceptsRequest.safeParse({ settings: {}, concepts: 5 }).success).toBe(false);
    expect(
      GenerateConceptsRequest.safeParse({ settings: {}, concepts: 1, nonce: 'x'.repeat(20) })
        .success,
    ).toBe(false);
  });

  it('declares the five selection kinds (canonical amendment 17)', () => {
    const box = { kind: 'box', x: 0.1, y: 0.1, w: 0.2, h: 0.2, mode: 'paint' };
    expect(MaskSelection.safeParse(box).success).toBe(true);
    expect(MaskSelection.safeParse({ kind: 'composite', parts: [box] }).success).toBe(true);
    expect(
      MaskSelection.safeParse({
        kind: 'lasso',
        points: [
          [0, 0],
          [1, 0],
          [1, 1],
        ],
        mode: 'erase',
      }).success,
    ).toBe(true);
    expect(MaskSelection.safeParse({ kind: 'magic' }).success).toBe(false);
  });

  it('keeps the project payload strict', () => {
    expect(WorkspaceProject.safeParse({}).success).toBe(false);
  });
});

describe('WorkspaceRunStage mapping', () => {
  it('maps status and progress stage', () => {
    expect(workspaceRunStage('queued', 'queued', 0)).toBe('queued');
    expect(workspaceRunStage('running', 'generating', 0)).toBe('generating');
    expect(workspaceRunStage('running', 'concept', 1)).toBe('generating');
    expect(workspaceRunStage('running', 'validating', 1)).toBe('saving');
    expect(workspaceRunStage('running', 'storing', 1)).toBe('saving');
    expect(workspaceRunStage('partial', 'concept', 1)).toBe('partial');
    expect(workspaceRunStage('done', 'storing', 3)).toBe('done');
    expect(workspaceRunStage('failed', 'storing', 0)).toBe('failed');
    expect(workspaceRunStage('blocked_policy', 'storing', 0)).toBe('failed');
    expect(workspaceRunStage('unclear_photo', 'storing', 0)).toBe('failed');
    expect(workspaceRunStage('failed', 'storing', 2)).toBe('partial');
    expect(workspaceRunStage('cancelled', 'storing', 0)).toBe('cancelled');
    // 03C never emits the stages P06 and P12 add.
    for (const s of ['queued', 'running', 'partial', 'done', 'failed', 'cancelled'] as const)
      for (const st of ['queued', 'generating', 'validating', 'storing'] as const)
        expect(['preparing_brief', 'checking']).not.toContain(workspaceRunStage(s, st, 0));
  });
});

describe('workspace feature flags (ARD 03C)', () => {
  const flag = (id: string) => FEATURE_FLAGS.find((f) => f.id === id)!;

  it('adds ai_workspace (built) and five sub-flags (not built) with their requires', () => {
    expect(flag('ai_workspace')).toMatchObject({
      built: true,
      backing: [],
      requires: ['ai', 'room_upload'],
    });
    expect(flag('ai_workspace').needs).toBeUndefined();
    // ARD 08 built the references.
    expect(flag('ai_workspace_references')).toMatchObject({
      built: true,
      requires: ['ai_workspace'],
    });
    // ARD 09 built edits and tap-to-select.
    expect(flag('ai_workspace_edits')).toMatchObject({ built: true, requires: ['ai_workspace'] });
    // ARD 10 built chat.
    expect(flag('ai_workspace_chat')).toMatchObject({ built: true, requires: ['ai_workspace'] });
    expect(flag('ai_workspace_segmentation')).toMatchObject({
      built: true,
      requires: ['ai_workspace_edits'],
      needs: ['ai_key'],
    });
    // ARD 11 built the approximate room.
    expect(flag('ai_workspace_scene')).toMatchObject({
      built: true,
      requires: ['ai_workspace', 'design_canvas'],
    });
    expect(FEATURE_FLAGS.filter((f) => f.id.startsWith('ai_workspace'))).toHaveLength(6);
  });
});
