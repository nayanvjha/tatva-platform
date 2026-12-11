import { PlanComparison, PlanScene, type PlanFurniture } from '@tatva/contracts';
import { applyPlanCommands, comparePlans, createBlankPlan, specHash } from '@tatva/design';
import { describe, expect, it } from 'vitest';
import type { FeatureFlagsService } from '../settings/feature-flags.service';
import { PlanVersionsService } from './plan-versions.service';

// AHS-P03.6: the compare answer carries `parts` only while `part_model` is on (no database; the
// routes end to end are `test/plan-versions.e2e.test.ts`).

function plan(withSpec: boolean, height = 450): PlanScene {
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
  const base = PlanScene.parse({ ...p, furniture: [table] });
  if (!withSpec) return base;
  return applyPlanCommands(base, [
    {
      type: 'set_part_spec',
      furniture_id: 'table_1',
      family: 'table',
      params: { overall_width: 1200, overall_depth: 600, table_height: height },
    },
  ]);
}

const service = (on: boolean) =>
  new PlanVersionsService(
    {} as never,
    {} as never,
    {} as never,
    {
      isOn: (id: string) => Promise.resolve(id === 'part_model' && on),
    } as unknown as FeatureFlagsService,
  );
const compare = (on: boolean, a: PlanScene, b: PlanScene) =>
  (
    service(on) as unknown as {
      comparison(a: PlanScene, b: PlanScene, va: unknown, vb: unknown): Promise<PlanComparison>;
    }
  ).comparison(
    a,
    b,
    { findings: [], status: 'user_edited' },
    { findings: [], status: 'user_edited' },
  );

describe('compare and part_model (AHS-P03.6)', () => {
  it('flag on: parts listed with both spec hashes; the answer parses', async () => {
    const a = plan(true);
    const b = plan(true, 500);
    const c = await compare(true, a, b);
    expect(PlanComparison.parse(c)).toEqual(c);
    expect(c.parts).toHaveLength(1);
    expect(c.parts![0]).toMatchObject({ object_id: 'table_1', change: 'changed' });
    expect(c.parts![0]!.spec_hash_before).toBe(await specHash(a.furniture[0]!.part_spec!));
    expect(c.parts![0]!.spec_hash_after).toBe(await specHash(b.furniture[0]!.part_spec!));
  });

  it('flag off: no parts key, the DS-011 shape exactly', async () => {
    const a = plan(true);
    const b = plan(true, 500);
    const c = await compare(false, a, b);
    expect('parts' in c).toBe(false);
    const { parts, ...rest } = comparePlans(a, b, [], [], {
      before: 'user_edited',
      after: 'user_edited',
    });
    expect(parts).toHaveLength(1);
    expect(c).toEqual(rest);
  });

  it('plans without part specs answer the same with the flag on or off', async () => {
    const a = plan(false);
    const on = await compare(true, a, a);
    expect('parts' in on).toBe(false);
    expect(on).toEqual(await compare(false, a, a));
  });
});
