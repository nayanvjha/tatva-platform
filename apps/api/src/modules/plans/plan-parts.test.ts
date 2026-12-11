import {
  ApplyPartCommandsResult,
  PlanScene,
  type ApplyPartCommands,
  type PlanFurniture,
} from '@tatva/contracts';
import { applyPlanCommands, createBlankPlan, planPartCommandsWithDiff } from '@tatva/design';
import { describe, expect, it } from 'vitest';
import { ApiError } from '../../common/errors/api-error';
import type { Runner } from '../conversations/conversation-views';
import { PlanPartsService } from './plan-parts.service';

// AHS-P03.2: the `/parts/apply` allow-list, the refusals and the diff in the answer, without a
// database (the route end to end is `test/plan-parts.e2e.test.ts`).

function plan(): PlanScene {
  const p = applyPlanCommands(createBlankPlan('Parts'), [
    {
      type: 'add_rect_room',
      x_mm: 0,
      y_mm: 0,
      w_mm: 5_000,
      h_mm: 4_000,
      name: 'Dining',
      room_type: 'living',
    },
  ]);
  const table: PlanFurniture = {
    id: 'table_1',
    level_id: p.levels[0]!.id,
    item: { kind: 'generic', ref: 'dining_table', variant_ref: null, label: 'Table' },
    category: 'dining_table',
    x_mm: 2_500,
    y_mm: 2_000,
    rotation_deg: 0,
    size: {
      width_mm: 1_200,
      depth_mm: 600,
      height_mm: 750,
      source: 'generic_standard',
      note: null,
    },
    elevation_mm: 0,
    front_access: 'none',
    floor_layer: false,
    layer_id: null,
    locked: false,
  };
  return applyPlanCommands(PlanScene.parse({ ...p, furniture: [table] }), [
    {
      type: 'set_part_spec',
      furniture_id: 'table_1',
      family: 'table',
      params: { overall_width: 1200, overall_depth: 600, table_height: 450 },
    },
  ]);
}

const body = (commands: Record<string, unknown>[], object_id = 'table_1'): ApplyPartCommands => ({
  base_version: 1,
  object_id,
  commands: commands as ApplyPartCommands['commands'],
});
const DIM = {
  type: 'set_part_dimension',
  furniture_id: 'table_1',
  part_id: 'top',
  axis: 'x',
  value_mm: 1400,
};
const apiError = (fn: () => unknown): ApiError => {
  try {
    fn();
  } catch (e) {
    const err = e instanceof ApiError ? e : (PlanPartsService.refusal(e) as ApiError);
    expect(err).toBeInstanceOf(ApiError);
    return err;
  }
  throw new Error('expected a refusal');
};
const details = (e: ApiError) => ({ code: e.code, details: e.details });

describe('/parts/apply allow-list (AHS-P03.2)', () => {
  it('takes set_part_dimension, move_furniture and rotate_furniture', () => {
    const cs = PlanPartsService.commands(
      body([
        DIM,
        { type: 'move_furniture', id: 'table_1', by: { dx_mm: 100, dy_mm: 0 } },
        { type: 'rotate_furniture', id: 'table_1', rotation_deg: 90 },
      ]),
    );
    expect(cs.map((c) => c.type)).toEqual([
      'set_part_dimension',
      'move_furniture',
      'rotate_furniture',
    ]);
  });

  it('points adding, resizing and removing a piece at the plan commands; refuses unknown types', () => {
    for (const type of ['add_furniture', 'resize_furniture', 'remove_furniture']) {
      const e = details(apiError(() => PlanPartsService.commands(body([{ type, id: 'table_1' }]))));
      expect(e.code).toBe('PART_SPEC_INVALID');
      expect(e.details).toEqual({ rule: 'part.route_placement', param: null });
    }
    const odd = details(apiError(() => PlanPartsService.commands(body([{ type: 'delete_plan' }]))));
    expect(odd.details).toMatchObject({ rule: 'part.unknown_command' });
  });

  it('a transform or dimension on another piece is part.object_mismatch; a bad value is VALIDATION_FAILED', () => {
    const move = details(
      apiError(() =>
        PlanPartsService.commands(
          body([{ type: 'rotate_furniture', id: 'sofa_1', rotation_deg: 90 }]),
        ),
      ),
    );
    expect(move.details).toEqual({ rule: 'part.object_mismatch', param: 'id' });
    const dim = details(
      apiError(() => PlanPartsService.commands(body([{ ...DIM, furniture_id: 'sofa_1' }]))),
    );
    expect(dim.details).toEqual({ rule: 'part.object_mismatch', param: 'furniture_id' });
    const big = details(
      apiError(() => PlanPartsService.commands(body([{ ...DIM, value_mm: 6001 }]))),
    );
    expect(big.code).toBe('VALIDATION_FAILED');
    expect(JSON.stringify(big.details)).not.toContain('6001');
  });

  it('a leg height has two driving params: PART_SPEC_INVALID part.no_driving_param, value not echoed', () => {
    const cs = PlanPartsService.commands(
      body([{ ...DIM, part_id: 'leg_fl', axis: 'z', value_mm: 777 }]),
    );
    const e = details(apiError(() => planPartCommandsWithDiff(plan(), 'table_1', cs)));
    expect(e.code).toBe('PART_SPEC_INVALID');
    expect(e.details).toEqual({ rule: 'part.no_driving_param', param: 'axis' });
    expect(JSON.stringify(e)).not.toContain('777');
  });
});

describe('the answer carries the diff (AHS-P03.2)', () => {
  it('the apply result with the diff parses, and a replay recomputes the same rows from the two versions', async () => {
    const before = plan();
    const b = body([DIM]);
    const out = planPartCommandsWithDiff(before, 'table_1', PlanPartsService.commands(b));
    const first = ApplyPartCommandsResult.parse({
      version: 2,
      validation_record_ids: [],
      diff: out.diff,
      piece: out.piece,
    });
    expect(first.diff.map((r) => r.part_id)).toEqual(['top', 'leg_br', 'leg_fr']);
    expect(first.diff[0]).toMatchObject({
      change: 'changed',
      params_changed: ['overall_width'],
      bbox_before: { min: [0, 0, 425], max: [1200, 600, 450] },
      bbox_after: { min: [0, 0, 425], max: [1400, 600, 450] },
    });
    expect(first.piece).toMatchObject({ envelope_after: [1400, 600, 450], spec_changed: true });

    // The replay path reads versions 1 and 2 (a stub stands in for the database here). The
    // stored scenes are fresh copies, as a database read gives, never the same objects.
    const PLAN_ID = '00000000-0000-4000-8000-000000000001';
    const stub = (a: PlanScene, z: PlanScene) =>
      ({
        execute: () =>
          Promise.resolve([
            { version: 1, scene: structuredClone(a) },
            { version: 2, scene: structuredClone(z) },
          ]),
      }) as unknown as Runner;
    expect(await PlanPartsService.replayed(stub(before, out.plan), PLAN_ID, b, 2)).toEqual(first);

    // A move alone: no part rows, spec unchanged, and the replay says the same.
    const mb = body([{ type: 'move_furniture', id: 'table_1', by: { dx_mm: 300, dy_mm: 0 } }]);
    const moved = planPartCommandsWithDiff(before, 'table_1', PlanPartsService.commands(mb));
    const moveFirst = ApplyPartCommandsResult.parse({
      version: 2,
      validation_record_ids: [],
      diff: moved.diff,
      piece: moved.piece,
    });
    expect(moveFirst.diff).toEqual([]);
    expect(moveFirst.piece).toMatchObject({ spec_changed: false, footprint_changed: true });
    expect(await PlanPartsService.replayed(stub(before, moved.plan), PLAN_ID, mb, 2)).toEqual(
      moveFirst,
    );

    // A no-change answer (version = base) replays as an empty diff without reading.
    const none = await PlanPartsService.replayed(stub(before, before), PLAN_ID, b, 1);
    expect(none).toEqual({ version: 1, validation_record_ids: [], diff: [], piece: null });
  });
});
