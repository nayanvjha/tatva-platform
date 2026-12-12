import { describe, expect, it } from 'vitest';
import { applyPlanCommands } from '../index';
import { planWithTable } from './__fixtures__/plan-with-table';
import { partProposalCommand } from './commands';

// AHS-P05.9: the one proposal-to-command rule the API's approve and the web 3D editor share.
describe('partProposalCommand', () => {
  const made = applyPlanCommands(planWithTable(), [
    {
      type: 'set_part_spec',
      furniture_id: 'table_1',
      family: 'table',
      params: { overall_width: 1200, overall_depth: 600, table_height: 750 },
    },
  ]);
  const spec = made.furniture.find((f) => f.id === 'table_1')!.part_spec!;

  it('a piece with no parts gets set_part_spec with the family version', () => {
    const r = partProposalCommand(planWithTable(), { object_id: 'table_1', spec });
    expect(r).toEqual({
      ok: true,
      command: {
        type: 'set_part_spec',
        furniture_id: 'table_1',
        family: 'table',
        params: spec.params,
        family_version: spec.family_version,
      },
    });
  });

  it('a piece with parts of the same family gets edit_part_params, absolute values', () => {
    const wider = { ...spec, params: { ...spec.params, overall_width: 1500 } };
    const r = partProposalCommand(made, { object_id: 'table_1', spec: wider });
    expect(r).toEqual({
      ok: true,
      command: { type: 'edit_part_params', furniture_id: 'table_1', params: wider.params },
    });
    if (!r.ok) return;
    const after = applyPlanCommands(made, [r.command]);
    expect(after.furniture.find((f) => f.id === 'table_1')!.part_spec!.envelope[0]).toBe(1500);
  });

  it('refuses a missing piece and a family that changed', () => {
    expect(partProposalCommand(made, { object_id: 'nope', spec })).toEqual({
      ok: false,
      reason: 'missing',
    });
    expect(
      partProposalCommand(made, { object_id: 'table_1', spec: { ...spec, family: 'desk' } }),
    ).toEqual({ ok: false, reason: 'family_changed' });
  });
});
