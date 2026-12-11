import { type Lock, PartSpec, PlanScene } from '@tatva/contracts';
import { describe, expect, it } from 'vitest';
import { buildHouse, roomId } from './__fixtures__/lock-plans';
import { applyPlanCommands, PLAN_HISTORY_LIMIT } from './commands';
import {
  DESIGN_HISTORY_LIMIT,
  redoDesign,
  runDesign,
  startDesignHistory,
  undoDesign,
  type DesignHistory,
} from './design-history';
import { lockFromRef, wholeLock } from './locks';
import { NL_TRIAL_STEPS } from './parts/__fixtures__/nl-trial-steps';
import { planWithTable } from './parts/__fixtures__/plan-with-table';
import { validatePlan } from './validate';

/** BF-070 (D-BF-0700, D-BF-0703): the design history holds the plan and the locks together. */

const AT = '2026-11-14T10:00:00.000Z';
const house = buildHouse();
const id = (name: string) => roomId(house, name);
const made = lockFromRef(house, { type: 'pooja' }, 'keep the pooja room', {
  id: 'lock-1',
  created_at: AT,
});
if (!made.ok) throw new Error('no pooja lock');
const pooja: Lock = made.lock;

function ok(r: ReturnType<typeof runDesign>): DesignHistory {
  if (!r.ok) throw new Error(JSON.stringify(r));
  return r.history;
}

describe('design history', () => {
  it('a step with commands and a lock change is one entry; undo and redo restore both', () => {
    const h0 = startDesignHistory(house);
    const h1 = ok(
      runDesign(h0, {
        commands: [{ type: 'update_room', id: id('Kitchen'), name: 'Rasoi' }],
        lock_changes: [{ op: 'add', lock: pooja }],
      }),
    );
    expect(h1.past).toHaveLength(1);
    expect(h1.present.locks).toEqual([pooja]);
    expect(h1.present.plan.rooms.find((r) => r.id === id('Kitchen'))!.name).toBe('Rasoi');
    const u = undoDesign(h1);
    expect(u.present).toEqual(h0.present);
    const r = redoDesign(u);
    expect(r.present).toEqual(h1.present);
    expect(undoDesign(h0)).toBe(h0);
    expect(redoDesign(h1)).toBe(h1);
  });

  it('a step that breaks a lock is refused whole and leaves history unchanged', () => {
    const h = startDesignHistory(house, [pooja]);
    const r = runDesign(h, {
      commands: [
        { type: 'update_room', id: id('Kitchen'), name: 'Rasoi' },
        { type: 'move_room_side', id: id('Pooja'), side: 'south', delta_mm: 200 },
      ],
      lock_changes: [],
    });
    expect(r).toEqual({
      ok: false,
      breaches: [
        {
          lock_id: pooja.id,
          kind: 'moved',
          message: 'This would move the Pooja room, which you asked to keep.',
        },
      ],
      error: null,
    });
    expect(h.past).toHaveLength(0);
    expect(h.present.plan).toBe(house);
  });

  it('a step cannot remove a lock and break it at once (D-BF-0703); removing first, then changing, works', () => {
    const h = startDesignHistory(house, [pooja]);
    const both = runDesign(h, {
      commands: [{ type: 'remove_room', id: id('Pooja') }],
      lock_changes: [{ op: 'remove', lock_id: pooja.id }],
    });
    expect(both.ok).toBe(false);
    const h1 = ok(
      runDesign(h, { commands: [], lock_changes: [{ op: 'remove', lock_id: pooja.id }] }),
    );
    expect(h1.present.locks).toEqual([]);
    const h2 = ok(
      runDesign(h1, { commands: [{ type: 'remove_room', id: id('Pooja') }], lock_changes: [] }),
    );
    expect(h2.present.plan.rooms.some((r) => r.id === id('Pooja'))).toBe(false);
  });

  it('a plot lock refuses a plot command', () => {
    const plot = wholeLock('plot', 'keep the plot', { id: 'lock-2', created_at: AT });
    const r = runDesign(startDesignHistory(house, [plot]), {
      commands: [{ type: 'clear_plot' }],
      lock_changes: [],
    });
    expect(r).toMatchObject({ ok: false, breaches: [{ kind: 'plot' }] });
  });

  it('returns engine errors in words, and refuses an unknown lock removal', () => {
    const h = startDesignHistory(house);
    const r = runDesign(h, {
      commands: [{ type: 'remove_room', id: 'room999' }],
      lock_changes: [],
    });
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.breaches).toEqual([]);
      expect(typeof r.error).toBe('string');
    }
    expect(
      runDesign(h, { commands: [], lock_changes: [{ op: 'remove', lock_id: 'lock-9' }] }),
    ).toEqual({
      ok: false,
      breaches: [],
      error: 'Tatva is not keeping that.',
    });
  });

  it('an empty step changes nothing', () => {
    const h = startDesignHistory(house);
    expect(ok(runDesign(h, { commands: [], lock_changes: [] }))).toBe(h);
  });

  it('keeps at most 100 entries, as the plan history', () => {
    expect(DESIGN_HISTORY_LIMIT).toBe(PLAN_HISTORY_LIMIT);
    expect(DESIGN_HISTORY_LIMIT).toBe(100);
    let h = startDesignHistory(house);
    for (let i = 0; i < 105; i++)
      h = ok(
        runDesign(h, { commands: [{ type: 'set_name', name: `Home ${i}` }], lock_changes: [] }),
      );
    expect(h.past).toHaveLength(100);
    expect(h.present.plan.name).toBe('Home 104');
    expect(h.past[0]!.plan.name).toBe('Home 4');
  });
});

/**
 * AHS-P03.6: part commands are ordinary plan commands, so the design history undoes and redoes
 * them with no part-specific mechanism. nl-trial steps 1 to 5 as five entries.
 */
describe('part commands in the design history (AHS-P03.6)', () => {
  const layer1 = (p: PlanScene) =>
    p.furniture.map((f) => (f.part_spec ? PartSpec.safeParse(f.part_spec).success : null));
  const checks = (p: PlanScene) => JSON.stringify(validatePlan(p));

  it('replays nl-trial steps 1 to 5, undoes all five and redoes all five byte for byte', () => {
    let h = startDesignHistory(planWithTable());
    const forward = [JSON.stringify(h.present.plan)];
    const forwardChecks = [checks(h.present.plan)];
    for (const c of NL_TRIAL_STEPS) {
      const r = runDesign(h, { commands: [c], lock_changes: [] });
      expect(r.ok).toBe(true);
      if (!r.ok) return;
      h = r.history;
      forward.push(JSON.stringify(h.present.plan));
      forwardChecks.push(checks(h.present.plan));
    }
    expect(new Set(forward).size).toBe(6);
    for (let i = 4; i >= 0; i--) {
      h = undoDesign(h);
      expect(JSON.stringify(h.present.plan)).toBe(forward[i]);
      // No re-validation drift: the restored plan checks exactly as it did going forward.
      expect(checks(h.present.plan)).toBe(forwardChecks[i]);
      expect(layer1(h.present.plan).every((ok) => ok !== false)).toBe(true);
    }
    expect(undoDesign(h)).toBe(h);
    for (let i = 1; i <= 5; i++) {
      h = redoDesign(h);
      expect(JSON.stringify(h.present.plan)).toBe(forward[i]);
      expect(checks(h.present.plan)).toBe(forwardChecks[i]);
      expect(layer1(h.present.plan)).toEqual([true]);
    }
    expect(redoDesign(h)).toBe(h);
  });

  it('a generator upgrade is never automatic, and undo after upgrade: true restores the old version', () => {
    const now = applyPlanCommands(planWithTable(), [NL_TRIAL_STEPS[0]!]);
    const spec = now.furniture[0]!.part_spec!;
    // A spec written by an older table generator (the schema accepts any `table@N`).
    const old = PlanScene.parse({
      ...now,
      furniture: [{ ...now.furniture[0]!, part_spec: { ...spec, family_version: 'table@0' } }],
    });
    const h = startDesignHistory(old);
    const edit = (upgrade?: boolean) =>
      runDesign(h, {
        commands: [
          {
            type: 'edit_part_params',
            furniture_id: 'table_1',
            params: { table_height: 500 },
            ...(upgrade ? { upgrade } : {}),
          },
        ],
        lock_changes: [],
      });
    const plain = edit();
    expect(plain.ok).toBe(false);
    if (!plain.ok) expect(plain.error).toMatch(/table@0/);
    const up = edit(true);
    expect(up.ok).toBe(true);
    if (!up.ok) return;
    expect(up.history.present.plan.furniture[0]!.part_spec!.family_version).toBe('table@1');
    const back = undoDesign(up.history);
    expect(back.present.plan.furniture[0]!.part_spec!.family_version).toBe('table@0');
    expect(JSON.stringify(back.present.plan)).toBe(JSON.stringify(old));
    expect(redoDesign(back).present.plan).toBe(up.history.present.plan);
  });
});
