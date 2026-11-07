import { describe, expect, it } from 'vitest';
import {
  AiCapabilitiesSetting,
  CreateRoomAnalysis,
  PatchRoomAnalysis,
  RoomAnalysis,
  RoomAnalysisEdits,
  RoomPhotoCheck,
  RoomPhotoCheckRequest,
  RoomPhotoRefusal,
  RoomPhotoRefusedDetails,
  RoomPhotoUnclearDetails,
  RoomPhotoWarning,
} from './ai';

const FILE = '7c1b6d3e-2f4a-4b8c-9d0e-1f2a3b4c5d6e';

const analysis = {
  room_type: 'living',
  room_type_confidence: 'high',
  visible_furniture: ['sofa', 'coffee-table'],
  palette: ['#e8e1d5', '#7d5d2e'],
  current_style: ['warm-modern'],
  lighting: ['natural-light'],
  notes: ['Natural light from one side'],
  refusal: null,
  warnings: [],
  contains_text: false,
  contains_document: false,
  flags: { injection_suspected: false },
};

describe('TB-2 capability switches (D-TB-10)', () => {
  it('holds the four capabilities, strictly', () => {
    const off = {
      room_analysis: false,
      design_brief: false,
      room_redesign: false,
      moodboard: false,
    };
    expect(AiCapabilitiesSetting.safeParse(off).success).toBe(true);
    // TB-11 (D-TB-97) added the professional keys as optional; an unknown key still fails.
    expect(AiCapabilitiesSetting.safeParse({ ...off, pro_brief: true }).success).toBe(true);
    expect(AiCapabilitiesSetting.safeParse({ ...off, invoice: true }).success).toBe(false);
    expect(AiCapabilitiesSetting.safeParse({ room_analysis: false }).success).toBe(false);
  });
});

describe('TB-2 room photo intake (D-TB-11, D-TB-12)', () => {
  it('has one refusal list and one warning list (F-13)', () => {
    expect(RoomPhotoRefusal.options).toEqual([
      'person',
      'document',
      'not_a_room',
      'wrong_file',
      'too_large',
    ]);
    expect(RoomPhotoWarning.options).toEqual(['too_dark', 'blurred', 'too_close']);
  });

  it('checks the request and the 200 answer', () => {
    expect(RoomPhotoCheckRequest.safeParse({ file_id: FILE }).success).toBe(true);
    expect(RoomPhotoCheckRequest.safeParse({ file_id: FILE, name: 'x.jpg' }).success).toBe(false);
    expect(RoomPhotoCheck.safeParse({ file_id: FILE, result: 'ok', reasons: [] }).success).toBe(
      true,
    );
    expect(
      RoomPhotoCheck.safeParse({ file_id: FILE, result: 'warn', reasons: ['too_close'] }).success,
    ).toBe(true);
    // A refusal is never a 200 answer, and ok and warn must agree with the reasons.
    expect(
      RoomPhotoCheck.safeParse({ file_id: FILE, result: 'refused', reasons: [] }).success,
    ).toBe(false);
    expect(RoomPhotoCheck.safeParse({ file_id: FILE, result: 'warn', reasons: [] }).success).toBe(
      false,
    );
    expect(
      RoomPhotoCheck.safeParse({ file_id: FILE, result: 'ok', reasons: ['blurred'] }).success,
    ).toBe(false);
  });

  it('types the error details', () => {
    expect(RoomPhotoRefusedDetails.safeParse({ reason: 'person' }).success).toBe(true);
    expect(RoomPhotoRefusedDetails.safeParse({ reason: 'too_dark' }).success).toBe(false);
    expect(RoomPhotoUnclearDetails.safeParse({ reason: 'still_checking' }).success).toBe(true);
    expect(RoomPhotoUnclearDetails.safeParse({ reason: 'person' }).success).toBe(false);
  });
});

describe('TB-2 RoomAnalysis (D-TB-13)', () => {
  it('accepts a valid analysis and rejects unknown keys', () => {
    expect(RoomAnalysis.safeParse(analysis).success).toBe(true);
    expect(RoomAnalysis.safeParse({ ...analysis, extra: 1 }).success).toBe(false);
    expect(RoomAnalysis.safeParse({ ...analysis, room_type: null }).success).toBe(true);
  });

  it('narrows refusal to what a model can see and keeps warnings apart', () => {
    expect(RoomAnalysis.safeParse({ ...analysis, refusal: 'person' }).success).toBe(true);
    expect(RoomAnalysis.safeParse({ ...analysis, refusal: 'too_dark' }).success).toBe(false);
    expect(RoomAnalysis.safeParse({ ...analysis, refusal: 'wrong_file' }).success).toBe(false);
    expect(RoomAnalysis.safeParse({ ...analysis, warnings: ['too_dark'] }).success).toBe(true);
  });

  it('has no measurement field', () => {
    const keys = Object.keys(RoomAnalysis.shape);
    for (const k of keys) expect(k).not.toMatch(/mm|cm|width|length|height|area|size|dimension/);
    for (const k of ['width_mm', 'area_sqft', 'dimensions']) {
      expect(RoomAnalysis.safeParse({ ...analysis, [k]: 1 }).success).toBe(false);
    }
  });

  it('bounds the palette and the lists', () => {
    expect(RoomAnalysis.safeParse({ ...analysis, palette: ['#ffffff'] }).success).toBe(false);
    expect(RoomAnalysis.safeParse({ ...analysis, palette: ['#FFFFFF', '#000000'] }).success).toBe(
      false,
    );
    expect(
      RoomAnalysis.safeParse({ ...analysis, visible_furniture: Array(13).fill('sofa') }).success,
    ).toBe(false);
    expect(RoomAnalysis.safeParse({ ...analysis, notes: ['x'.repeat(121)] }).success).toBe(false);
  });
});

describe('TB-2 analysis routes', () => {
  it('checks the create body', () => {
    expect(CreateRoomAnalysis.safeParse({ file_id: FILE }).success).toBe(true);
    expect(CreateRoomAnalysis.safeParse({ file_id: FILE, accept_warnings: true }).success).toBe(
      true,
    );
    expect(CreateRoomAnalysis.safeParse({ file_id: 'nope' }).success).toBe(false);
  });

  it('checks a correction', () => {
    expect(PatchRoomAnalysis.safeParse({ room_type: 'kitchen' }).success).toBe(true);
    expect(PatchRoomAnalysis.safeParse({}).success).toBe(false);
    expect(PatchRoomAnalysis.safeParse({ palette: ['#ffffff'] }).success).toBe(false);
    expect(PatchRoomAnalysis.safeParse({ furniture: ['Sofa!'] }).success).toBe(false);
    expect(PatchRoomAnalysis.safeParse({ style_ids: [FILE, FILE, FILE] }).success).toBe(false);
    expect(
      RoomAnalysisEdits.safeParse({ room_type: 'kitchen', edited_at: '2026-11-03T10:00:00.000Z' })
        .success,
    ).toBe(true);
  });
});
