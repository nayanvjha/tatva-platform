import { describe, expect, it } from 'vitest';
import { ERROR_STATUS } from './errors';
import { FilePurpose, SERVER_ONLY_PURPOSES } from './files';
import {
  CreatePlanSheets,
  PLAN_SHEETS_MAX_LEVELS,
  PlanExport,
  PlanExportStage,
  PlanSheetsSetting,
} from './plan-export';

/** DS-063: the drawing sheets shapes. */
describe('plan export contracts (DS-063)', () => {
  const schedules = { doors: true, windows: true, furniture: false, materials: true };

  it('accepts a request with or without a version and levels', () => {
    expect(CreatePlanSheets.parse({ paper: 'A3', schedules })).toEqual({ paper: 'A3', schedules });
    expect(
      CreatePlanSheets.safeParse({ paper: 'A4', version: 3, levels: ['l1', 'l2'], schedules })
        .success,
    ).toBe(true);
  });

  it('refuses another paper, an unknown key, a repeated level and too many levels', () => {
    expect(CreatePlanSheets.safeParse({ paper: 'A2', schedules }).success).toBe(false);
    expect(CreatePlanSheets.safeParse({ paper: 'A4', schedules, notes: false }).success).toBe(
      false,
    );
    expect(
      CreatePlanSheets.safeParse({ paper: 'A4', schedules, levels: ['l1', 'l1'] }).success,
    ).toBe(false);
    const many = Array.from({ length: PLAN_SHEETS_MAX_LEVELS + 1 }, (_, i) => `l${i}`);
    expect(CreatePlanSheets.safeParse({ paper: 'A4', schedules, levels: many }).success).toBe(
      false,
    );
    expect(CreatePlanSheets.safeParse({ paper: 'A4', schedules, version: 0 }).success).toBe(false);
  });

  it('keeps the setting within the board export bounds', () => {
    expect(
      PlanSheetsSetting.safeParse({ enabled: false, url_ttl_seconds: 300, sweep_after_minutes: 30 })
        .success,
    ).toBe(true);
    expect(
      PlanSheetsSetting.safeParse({ enabled: true, url_ttl_seconds: 3601, sweep_after_minutes: 30 })
        .success,
    ).toBe(false);
  });

  it('lists the stages in their real order', () => {
    expect(PlanExportStage.options).toEqual([
      'queued',
      'reading_plan',
      'drawing_sheets',
      'writing_file',
      'ready',
      'failed',
      'cancelled',
    ]);
  });

  it('has no storage key in the export shape and makes plan_export server-only', () => {
    expect(Object.keys(PlanExport.shape)).not.toContain('storage_key');
    expect(FilePurpose.options).toContain('plan_export');
    expect(SERVER_ONLY_PURPOSES).toContain('plan_export');
    expect(ERROR_STATUS.PLAN_VERSION_NOT_FOUND).toBe(409);
    expect(ERROR_STATUS.PLAN_LEVEL_NOT_FOUND).toBe(422);
  });
});
