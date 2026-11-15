import type { Lock } from '@tatva/contracts';
import { describe, expect, it } from 'vitest';
import { buildHouse, roomId } from './__fixtures__/lock-plans';
import { PLAN_HISTORY_LIMIT } from './commands';
import {
  DESIGN_HISTORY_LIMIT,
  redoDesign,
  runDesign,
  startDesignHistory,
  undoDesign,
  type DesignHistory,
} from './design-history';
import { lockFromRef, wholeLock } from './locks';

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
