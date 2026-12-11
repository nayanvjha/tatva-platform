import { describe, expect, it } from 'vitest';
import {
  AiCapabilitiesSetting,
  AiCapability,
  AiCapabilityLive,
  AiChecksSetting,
  AiMaxActiveRunsSetting,
  AiReaperSetting,
  AiRunErrorCode,
  AiWorkspaceSettings,
  STALE_RUN_TEXT,
} from './ai';
import { FilePurpose, NEVER_SERVED_PURPOSES, SERVER_ONLY_PURPOSES } from './files';

/** ARD 03A (contracts 0.116.0): engine capabilities, STALE_RUN, settings and file purposes. */
describe('ARD 03A contracts', () => {
  const steps = [
    'reference_analysis',
    'design_spec',
    'room_edit',
    'room_segment',
    'design_turn',
    'room_check',
  ];

  it('adds the six engine steps, none live', () => {
    for (const s of steps) {
      expect(AiCapability.options).toContain(s);
      expect(AiCapabilityLive.options as readonly string[]).not.toContain(s);
    }
    const stored = {
      room_analysis: true,
      design_brief: false,
      room_redesign: true,
      moodboard: false,
    };
    expect(AiCapabilitiesSetting.parse(stored).room_edit).toBeUndefined();
    expect(AiCapabilitiesSetting.parse({ ...stored, room_edit: false }).room_edit).toBe(false);
  });

  it('adds STALE_RUN with plain copy', () => {
    expect(AiRunErrorCode.options).toContain('STALE_RUN');
    expect(STALE_RUN_TEXT).toBe('This took too long, so we stopped it. You can try again.');
  });

  it('parses the seed 053 values and refuses out-of-range ones', () => {
    expect(AiMaxActiveRunsSetting.parse(3)).toBe(3);
    expect(AiMaxActiveRunsSetting.safeParse(0).success).toBe(false);
    expect(AiReaperSetting.parse({ stale_minutes: 15 })).toEqual({ stale_minutes: 15 });
    expect(AiReaperSetting.safeParse({ stale_minutes: 2 }).success).toBe(false);
    expect(
      AiWorkspaceSettings.parse({
        max_concepts: 4,
        max_references: 3,
        prompt_max_chars: 1000,
        edit_feather_px: 8,
      }).max_concepts,
    ).toBe(4);
    expect(AiChecksSetting.parse({ enabled: false })).toEqual({ enabled: false });
  });

  it('keeps the new file purposes server-only and never serves masters', () => {
    for (const p of ['ai_master', 'ai_reference'] as const) {
      expect(FilePurpose.options).toContain(p);
      expect(SERVER_ONLY_PURPOSES as readonly string[]).toContain(p);
    }
    // G-11 opened `ai_mask` for member upload (masked edits; J-12 keeps it PNG and 0/255).
    expect(FilePurpose.options).toContain('ai_mask');
    expect(SERVER_ONLY_PURPOSES as readonly string[]).not.toContain('ai_mask');
    // AHS-P02.4 adds the geometry preview, reached only through its plan route.
    expect([...NEVER_SERVED_PURPOSES]).toEqual(['ai_master', 'geometry_preview']);
  });
});
