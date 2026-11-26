import { describe, expect, it } from 'vitest';
import {
  ACCEPTED_IMAGE_DEFINITION,
  AdminAiMetricsQuery,
  AdminAiSettings,
  AdminAiSettingsView,
} from './ai';
import { DEFAULT_ERROR_MESSAGE, ERROR_STATUS } from './errors';
import { WorkspaceConcept } from './workspace';

describe('ARD 13 contracts', () => {
  it('accepts a route switch and refuses unsafe model ids and unknown keys', () => {
    const ok = AdminAiSettings.parse({
      routes: {
        room_edit: {
          primary: 'gemini',
          model_id: 'gemini-nano-banana-2.1',
          region: 'global',
          fallback: null,
        },
      },
    });
    expect(ok.routes?.room_edit?.primary).toBe('gemini');
    expect(
      AdminAiSettings.safeParse({
        routes: { room_edit: { primary: 'gemini', model_id: 'x; drop table', region: 'global' } },
      }).success,
    ).toBe(false);
    expect(AdminAiSettings.safeParse({ providers: { Gemini: { enabled: true } } }).success).toBe(
      false,
    );
    expect(AdminAiSettings.safeParse({ api_key: 'x' }).success).toBe(false);
    expect(AdminAiSettings.safeParse({}).success).toBe(false);
    expect(
      AdminAiSettings.parse({ prompt_activation: { capability: 'room_redesign', version: 'c4' } })
        .prompt_activation?.version,
    ).toBe('c4');
  });

  it('the settings view never has room for a key value', () => {
    const keys = Object.keys(AdminAiSettingsView.shape);
    expect(keys.some((k) => /key|secret|token/i.test(k))).toBe(false);
  });

  it('metrics query takes dates and the accepted definition is one sentence', () => {
    expect(AdminAiMetricsQuery.parse({ from: '2026-11-01', to: '2026-11-25' }).from).toBe(
      '2026-11-01',
    );
    expect(AdminAiMetricsQuery.safeParse({ from: 'yesterday' }).success).toBe(false);
    expect(ACCEPTED_IMAGE_DEFINITION).toMatch(/kept/);
  });

  it('AI_OUTPUT_UNDER_REVIEW is a 409 with the member copy', () => {
    expect(ERROR_STATUS.AI_OUTPUT_UNDER_REVIEW).toBe(409);
    expect(DEFAULT_ERROR_MESSAGE.AI_OUTPUT_UNDER_REVIEW).toBe(
      'This image is being checked. You can share it once the check is done.',
    );
  });

  it('a concept may carry review checking or held, and older payloads still parse', () => {
    const base = {
      output_id: '00000000-0000-4000-8000-000000000001',
      file_id: null,
      concept_label: null,
      kept: false,
      version_id: null,
      why: [],
      style_slug: null,
      palette: [],
      preservation: null,
      checks: null,
    };
    expect(WorkspaceConcept.parse(base).review).toBeUndefined();
    expect(WorkspaceConcept.parse({ ...base, review: 'held' }).review).toBe('held');
    expect(WorkspaceConcept.safeParse({ ...base, review: 'approved' }).success).toBe(false);
  });
});
