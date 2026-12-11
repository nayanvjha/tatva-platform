import type { PlanScene } from '@tatva/contracts';
import { describe, expect, it } from 'vitest';
import { applyPlanCommands } from '../commands';
import { pieceLength } from '../display-units';
import { NL_TRIAL_STEPS } from './__fixtures__/nl-trial-steps';
import { planWithTable } from './__fixtures__/plan-with-table';
import { partChangeSummary } from './summary';

// AHS-P03.6: the undo toast's words for a part step, from the part diff, in the plan's units.

const metric = (): PlanScene => ({ ...planWithTable(), display_units: 'metric' });
const steps = (n: number, start: PlanScene = metric()) =>
  applyPlanCommands(start, NL_TRIAL_STEPS.slice(0, n));

describe('partChangeSummary', () => {
  it('says each nl-trial step in figures from the diff (metric plan, millimetres)', () => {
    const said = [1, 2, 3, 4, 5].map((n) => partChangeSummary(steps(n - 1), steps(n)));
    expect(said).toEqual([
      'Table made of parts',
      'Table drawer added',
      'Table corner radius 0 mm to 30 mm',
      'Table height 450 mm to 500 mm',
      'Table leg section 50 mm to 35 mm',
    ]);
  });

  it('a size edit names the envelope figure, and a long change list ends "and N more"', () => {
    const a = steps(1);
    const wider = applyPlanCommands(a, [
      { type: 'edit_part_params', furniture_id: 'table_1', params: { overall_width: 1300 } },
    ]);
    expect(partChangeSummary(a, wider)).toBe('Table length 1200 mm to 1300 mm');
    const big = applyPlanCommands(a, [
      {
        type: 'edit_part_params',
        furniture_id: 'table_1',
        params: { overall_width: 1300, overall_depth: 700, table_height: 500, leg_section: 40 },
      },
    ]);
    expect(partChangeSummary(a, big)).toBe(
      'Table length 1200 mm to 1300 mm, depth 600 mm to 700 mm, height 450 mm to 500 mm and 1 more',
    );
  });

  it('uses feet and inches on an imperial plan, and is null when no spec changed', () => {
    const a = steps(4, planWithTable());
    const b = steps(5, planWithTable());
    expect(partChangeSummary(a, b)).toBe('Table leg section 2 in to 1.5 in');
    expect(partChangeSummary(a, structuredClone(a))).toBeNull();
    expect(partChangeSummary(planWithTable(), planWithTable())).toBeNull();
  });

  it('pieceLength keeps furniture figures visible', () => {
    expect(pieceLength(450, 'metric')).toBe('450 mm');
    expect(pieceLength(1200, 'imperial')).toBe('3 ft 11 in');
    expect(pieceLength(35, 'imperial')).toBe('1.5 in');
  });
});
