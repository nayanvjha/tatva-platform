import { applyPlanCommand, createBlankPlan } from '@tatva/design';
import { createTempDatabase } from '@tatva/db/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runPlanLocksBackfill } from '../src/content/plan-locks-backfill';

/**
 * Scenario 2 W1.07 (AC-09): locks kept only in home_projects.design become plan locks once, owned by
 * the project owner; a room lock whose room is not in the plan is left out; dry run writes nothing.
 */
type Temp = Awaited<ReturnType<typeof createTempDatabase>>;
let temp: Temp;
let owner: string;
let planId: string;

const scene = applyPlanCommand(createBlankPlan('Flat'), {
  type: 'add_rect_room',
  x_mm: 0,
  y_mm: 0,
  w_mm: 3_000,
  h_mm: 3_000,
  name: 'Pooja',
  room_type: 'pooja',
});
const room = scene.rooms[0]!;
const at = '2026-11-30T06:00:00.000Z';
const locks = [
  {
    id: 'lock-1',
    kind: 'room',
    room_id: room.id,
    room_type: room.type,
    zone: 'unknown',
    level_id: room.level_id,
    label: 'Keep the Pooja room',
    quote: null,
    created_at: at,
  },
  {
    id: 'lock-2',
    kind: 'outer_walls',
    label: 'Keep the outside walls',
    quote: null,
    created_at: at,
  },
  {
    id: 'lock-3',
    kind: 'room',
    room_id: 'room-gone',
    room_type: 'bedroom',
    zone: 'unknown',
    level_id: room.level_id,
    label: 'Keep the bedroom',
    quote: null,
    created_at: at,
  },
];
const rows = async () =>
  temp.sql<{ lock_id: string; created_by: string }[]>`
    SELECT lock_id, created_by FROM plan_locks WHERE plan_id = ${planId} ORDER BY lock_id`;

beforeAll(async () => {
  temp = await createTempDatabase();
  const [u] = await temp.sql<{ id: string }[]>`
    INSERT INTO users (phone, name, status, active_role)
    VALUES ('+919820099001', 'Asha Rao', 'active', 'homeowner') RETURNING id`;
  owner = u!.id;
  const [p] = await temp.sql<{ id: string }[]>`
    INSERT INTO home_projects (owner_user_id, name, design)
    VALUES (${owner}, 'Flat', ${JSON.stringify({ turns: [], locks })}::jsonb) RETURNING id`;
  const [pl] = await temp.sql<{ id: string }[]>`
    INSERT INTO home_plans (owner_user_id, project_id, title, current_version)
    VALUES (${owner}, ${p!.id}, 'Ground floor', 1) RETURNING id`;
  planId = pl!.id;
  await temp.sql`
    INSERT INTO home_plan_versions (plan_id, version, scene, findings, errors, warnings, status, created_by)
    VALUES (${planId}, 1, ${JSON.stringify(scene)}::jsonb, '[]'::jsonb, 0, 0, 'user_edited', ${owner})`;
}, 120_000);
afterAll(async () => {
  await temp?.drop();
});

describe('plan locks backfill (W1.07)', () => {
  it('dry run counts and writes nothing', async () => {
    expect(await runPlanLocksBackfill(temp.sql, 'dry_run')).toEqual({
      mode: 'dry_run',
      plans: 1,
      locks: 2,
    });
    expect(await rows()).toEqual([]);
  });

  it('AC-09: live twice gives each plan its locks once, owned by the project owner', async () => {
    await runPlanLocksBackfill(temp.sql, 'live');
    await runPlanLocksBackfill(temp.sql, 'live');
    expect(await rows()).toEqual([
      { lock_id: 'lock-1', created_by: owner },
      { lock_id: 'lock-2', created_by: owner },
    ]);
  });

  it('reads the stored mode, dry_run from seed 099', async () => {
    expect(await runPlanLocksBackfill(temp.sql)).toMatchObject({ mode: 'dry_run' });
  });
});
