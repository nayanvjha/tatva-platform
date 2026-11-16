import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { PlanScene } from '@tatva/contracts';
import {
  applyPlanCommand,
  createBlankPlan,
  DEFAULT_BRIEF,
  VASTU_NOTE,
  validatePlan,
  vastuBannedIn,
} from '@tatva/design';
import { describe, expect, it } from 'vitest';
import { VASTU_NEEDS_FACING } from './BriefWizard';
import { planVastuEngine } from './vastu-engine';

/** BF-191: the `PLAN_VASTU_ENGINE` switch and the Vastu words on the studio's screens. */

function plan(): PlanScene {
  let p = createBlankPlan('Vastu', { width_mm: 9_000, depth_mm: 9_000, source: 'user' });
  p = applyPlanCommand(p, {
    type: 'add_rect_room',
    // BF-195: the north-east, as the north-west now matches the kitchen rule (SD-13 option A).
    x_mm: 6_000,
    y_mm: 0,
    w_mm: 3_000,
    h_mm: 3_000,
    name: 'Kitchen',
    room_type: 'kitchen',
  });
  return { ...p, facing: 'north', brief: { ...DEFAULT_BRIEF, vastu: true } };
}

describe('PLAN_VASTU_ENGINE (D-BF-1917)', () => {
  it('is v1 unless set to v2', () => {
    expect(planVastuEngine({})).toBe('v1');
    expect(planVastuEngine({ PLAN_VASTU_ENGINE: undefined })).toBe('v1');
    expect(planVastuEngine({ PLAN_VASTU_ENGINE: 'on' })).toBe('v1');
    expect(planVastuEngine({ PLAN_VASTU_ENGINE: 'V2' })).toBe('v1');
    expect(planVastuEngine({ PLAN_VASTU_ENGINE: 'v2' })).toBe('v2');
  });

  it('with no switch set, the studio shows the v1 findings it shows today', () => {
    const p = plan();
    const shown = validatePlan(p, undefined, { vastuEngine: planVastuEngine({}) });
    expect(shown).toEqual(validatePlan(p));
    expect(shown.map((f) => f.rule_id)).toContain('PL-VASTU-01');
    expect(shown.some((f) => f.rule_id.startsWith('VR-'))).toBe(false);
    const v2 = validatePlan(p, undefined, {
      vastuEngine: planVastuEngine({ PLAN_VASTU_ENGINE: 'v2' }),
    });
    expect(v2.map((f) => f.rule_id)).toContain('VR-ROOM-05');
  });
});

describe('Vastu words on the studio screens pass the guard', () => {
  it('every string literal that mentions Vastu in the plan studio components', () => {
    const dir = __dirname;
    const texts: string[] = [VASTU_NOTE, VASTU_NEEDS_FACING];
    for (const f of readdirSync(dir)) {
      if (!/\.tsx?$/.test(f) || /\.test\./.test(f)) continue;
      const src = readFileSync(join(dir, f), 'utf8');
      for (const m of src.matchAll(
        /(['"`])((?:(?!\1)[^\\\n]|\\.)*?vastu(?:(?!\1)[^\\\n]|\\.)*?)\1/gi,
      ))
        texts.push(m[2]!);
    }
    expect(texts.length).toBeGreaterThan(5);
    for (const t of texts) expect(vastuBannedIn(t), t).toEqual([]);
  });
});
