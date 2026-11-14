import type { Lock, PlanToolCall } from '@tatva/contracts';
import { describe, expect, it } from 'vitest';
import { buildHouse, roomId } from './__fixtures__/lock-plans';
import { runDesign, startDesignHistory } from './design-history';
import { planToolStep } from './tool-step';
import { planToolCommands } from './tools';

/** BF-070 (D-BF-0702): `add_lock` and `remove_lock` give lock changes, never plan commands. */

const AT = '2026-11-14T10:00:00.000Z';
const house = buildHouse();
const add = (args: Extract<PlanToolCall, { name: 'add_lock' }>['args']): PlanToolCall => ({
  name: 'add_lock',
  args,
});

describe('planToolStep', () => {
  it('add_lock on a type gives one lock change and no command', () => {
    const said = 'please keep the pooja room as it is';
    const r = planToolStep(
      add({ what: { type: 'pooja' }, quote: 'keep the pooja room' }),
      house,
      said,
      {
        now: AT,
      },
    );
    expect(r).toMatchObject({ ok: true, commands: [], summary: 'Keep the Pooja room.' });
    if (!r.ok) return;
    expect(r.lock_changes).toHaveLength(1);
    expect(r.lock_changes[0]).toMatchObject({
      op: 'add',
      lock: {
        id: 'lock-1',
        kind: 'room',
        room_id: roomId(house, 'Pooja'),
        zone: 'ne',
        created_at: AT,
      },
    });
    // The lock then holds in the design history.
    const h = runDesign(startDesignHistory(house), {
      commands: r.commands,
      lock_changes: r.lock_changes,
    });
    expect(h.ok && h.history.present.locks).toHaveLength(1);
  });

  it('size_only, outer_walls and plot', () => {
    const s = planToolStep(
      add({ what: { name: 'Bedroom 2' }, size_only: true, quote: 'keep the size of bedroom 2' }),
      house,
      'keep the size of bedroom 2',
      { now: AT },
    );
    expect(s.ok && s.summary).toBe('Keep the size of Bedroom 2.');
    const w = planToolStep(
      add({ what: 'outer_walls', quote: 'do not change the outside walls' }),
      house,
      'do not change the outside walls',
      { now: AT },
    );
    expect(w.ok && w.lock_changes[0]).toMatchObject({
      op: 'add',
      lock: { kind: 'outer_walls', label: 'Keep the outside walls' },
    });
    const p = planToolStep(add({ what: 'plot', quote: 'keep the plot' }), house, 'keep the plot', {
      now: AT,
    });
    expect(p.ok && p.lock_changes[0]).toMatchObject({ op: 'add', lock: { kind: 'plot' } });
  });

  it('an ambiguous reference returns the question, never a lock', () => {
    const r = planToolStep(
      add({ what: { type: 'bedroom' }, quote: 'keep the bedroom' }),
      house,
      'keep the bedroom',
      { now: AT },
    );
    expect(r).toEqual({
      ok: false,
      reason_kind: 'ambiguous',
      detail: 'Which bedroom: Bedroom 1, Bedroom 2 or Bedroom 3?',
      question: {
        text: 'Which bedroom: Bedroom 1, Bedroom 2 or Bedroom 3?',
        options: [
          { id: roomId(house, 'Bedroom 1'), label: 'Bedroom 1' },
          { id: roomId(house, 'Bedroom 2'), label: 'Bedroom 2' },
          { id: roomId(house, 'Bedroom 3'), label: 'Bedroom 3' },
        ],
      },
    });
  });

  it('refuses words the person did not say, and a room that is not there', () => {
    expect(
      planToolStep(
        add({ what: 'plot', quote: 'keep the plot' }),
        house,
        'make the kitchen bigger',
        { now: AT },
      ),
    ).toMatchObject({ ok: false, reason_kind: 'ungrounded' });
    expect(
      planToolStep(
        add({ what: { name: 'Study' }, quote: 'keep the study' }),
        house,
        'keep the study',
        { now: AT },
      ),
    ).toEqual({
      ok: false,
      reason_kind: 'unknown_room',
      detail: 'I could not find a room called Study.',
    });
  });

  it('a lock already kept gives no change', () => {
    const first = planToolStep(
      add({ what: 'plot', quote: 'keep the plot' }),
      house,
      'keep the plot',
      { now: AT },
    );
    if (!first.ok || first.lock_changes[0]?.op !== 'add') throw new Error('no lock');
    const locks: Lock[] = [first.lock_changes[0].lock];
    const again = planToolStep(
      add({ what: 'plot', quote: 'keep the plot' }),
      house,
      'keep the plot',
      { now: AT, locks },
    );
    expect(again).toMatchObject({ ok: true, lock_changes: [] });
  });

  it('remove_lock is a proposal asking "Stop keeping ...?", and refuses an unknown id', () => {
    const made = planToolStep(
      add({ what: { type: 'pooja' }, quote: 'keep the pooja room' }),
      house,
      'keep the pooja room',
      { now: AT },
    );
    if (!made.ok || made.lock_changes[0]?.op !== 'add') throw new Error('no lock');
    const locks = [made.lock_changes[0].lock];
    const r = planToolStep(
      { name: 'remove_lock', args: { lock_id: 'lock-1' } },
      house,
      'you can move the pooja room',
      { locks },
    );
    expect(r).toMatchObject({
      ok: true,
      commands: [],
      lock_changes: [{ op: 'remove', lock_id: 'lock-1' }],
      summary: 'Stop keeping the Pooja room?',
    });
    expect(
      planToolStep({ name: 'remove_lock', args: { lock_id: 'lock-7' } }, house, 'x', { locks }),
    ).toMatchObject({
      ok: false,
      reason_kind: 'unsupported',
    });
  });

  it('other tools pass through planToolCommands with no lock change; planToolCommands refuses lock tools', () => {
    const call: PlanToolCall = {
      name: 'rename_room',
      args: { room_id: roomId(house, 'Store'), name: 'Store room' },
    };
    expect(planToolStep(call, house, 'rename the store to store room')).toMatchObject({
      ok: true,
      lock_changes: [],
    });
    expect(
      planToolCommands(add({ what: 'plot', quote: 'keep the plot' }), house, 'keep the plot'),
    ).toMatchObject({
      ok: false,
      reason_kind: 'unsupported',
    });
  });
});
