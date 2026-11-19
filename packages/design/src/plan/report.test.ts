import { PLAN_REPORT_DISCLAIMER, PlanValidationReport } from '@tatva/contracts';
import { describe, expect, it } from 'vitest';
import { applyPlanCommands } from './commands';
import { generatePlans } from './generate';
import { DEFAULT_BRIEF } from './language';
import { createBlankPlan } from './model';
import { buildValidationReport, deviceReport, REPORT_BANNED_WORDS, reportFindings } from './report';
import { findingKey, PLAN_RULES_VERSION, statusLadder } from './validate';

const AT = '2026-11-16T10:00:00.000Z';

function passagePlan() {
  return applyPlanCommands(createBlankPlan('Report'), [
    {
      type: 'add_rect_room',
      x_mm: 0,
      y_mm: 0,
      w_mm: 4_000,
      h_mm: 1_000,
      name: 'Passage',
      room_type: 'other',
    },
  ]);
}

describe('DS-053 validation report', () => {
  it('has the header, the counts, a section per family and the fixed disclaimer', () => {
    const p = passagePlan();
    const findings = reportFindings(p);
    const r = buildValidationReport(p, findings, statusLadder(p, findings, 2), {
      plan_id: '6f1c2f9e-6c5b-4e8a-9a51-3a1d1b2c4d5e',
      version: 2,
      title: 'Report',
      generated_at: AT,
      stored_status: 'user_edited',
    });
    expect(PlanValidationReport.parse(r)).toBeTruthy();
    expect(r.rules_version).toBe(PLAN_RULES_VERSION);
    expect(r.rules_version).toBe('plan-rules-2026.11-v2');
    expect(r.disclaimer).toBe(PLAN_REPORT_DISCLAIMER);
    expect(r.summary.errors + r.summary.warnings + r.summary.info).toBe(findings.length);
    const circ = r.sections.find((s) => s.family === 'circulation')!;
    expect(circ.title).toBe('Passages');
    expect(circ.findings[0]!.room_names).toEqual(['Passage']);
    expect(r.light_air.map((x) => x.room)).toEqual(['Passage']);
    expect(r.measurements.reduce((s, m) => s + m.count, 0)).toBeGreaterThan(0);
    expect(r.stored_status).toBe('user_edited');
  });

  it('sorts each section error, warning, info', () => {
    const res = generatePlans({ ...DEFAULT_BRIEF, bedrooms: 2, bathrooms: 2 });
    if (!res.ok) throw new Error('no plan');
    const r = deviceReport(res.variants[0]!.scene, AT);
    const order = { error: 0, warning: 1, info: 2 };
    for (const s of r.sections)
      for (let i = 1; i < s.findings.length; i++)
        expect(order[s.findings[i - 1]!.severity]).toBeLessThanOrEqual(
          order[s.findings[i]!.severity],
        );
    expect(r.version).toBeNull();
  });

  it('no report string claims compliance (banned-words scan)', () => {
    const res = generatePlans({ ...DEFAULT_BRIEF, bedrooms: 3, bathrooms: 2 });
    if (!res.ok) throw new Error('no plan');
    for (const v of res.variants) {
      const r = deviceReport(v.scene, AT);
      // The ladder names its steps; it is not a claim, so the scan reads everything else.
      const { ladder: _ladder, ...rest } = r;
      expect(JSON.stringify(rest)).not.toMatch(REPORT_BANNED_WORDS);
    }
    expect(PLAN_REPORT_DISCLAIMER).not.toMatch(REPORT_BANNED_WORDS);
  });

  it('findingKey is stable when element ids are reordered', () => {
    const a = { rule_id: 'PL-FURN-01', element_ids: ['f2', 'f1'] };
    const b = { rule_id: 'PL-FURN-01', element_ids: ['f1', 'f2'] };
    expect(findingKey(a)).toBe(findingKey(b));
    expect(findingKey({ ...a, level_id: 'l2' })).not.toBe(findingKey(a));
  });
});
