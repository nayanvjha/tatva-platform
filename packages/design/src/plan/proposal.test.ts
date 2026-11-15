import type { Lock } from '@tatva/contracts';
import { describe, expect, it } from 'vitest';
import { roomId } from './__fixtures__/lock-plans';
import { buildRoomHouse } from './__fixtures__/room-plans';
import { analysePlan } from './analyse';
import type { PlanCommand } from './commands';
import { lockFromRef } from './locks';
import { buildProposal, measuredLengthChanges, proposalTradeoffs } from './proposal';

/** BF-071: the proposal's trade-offs, locks checked and blocked reason codes (D-BF-0713). */

const house = buildRoomHouse();
const AT = '2026-11-15T10:00:00.000Z';
const grow = (
  name: string,
  side: 'north' | 'east' | 'south' | 'west',
  mm: number,
): PlanCommand => ({
  type: 'move_room_side',
  id: roomId(house, name),
  side,
  delta_mm: mm,
});
const lock = (name: string): Lock => {
  const made = lockFromRef(house, { name }, null, { id: 'lock-1', created_at: AT });
  if (!made.ok) throw new Error('no lock');
  return made.lock;
};

describe('BF-071 proposal fields', () => {
  it('lists what else moves in feet for a feet plan, leaving out the named room', () => {
    const built = buildProposal(
      house,
      [grow('Bedroom 2', 'west', 305)],
      'Bedroom 2 grows.',
      undefined,
      {
        primary_rooms: [roomId(house, 'Bedroom 2')],
      },
    );
    if (!built.ok) throw new Error(built.error);
    expect(built.proposal.tradeoffs).toEqual(['Passage becomes 1 ft narrower.']);
    expect(built.proposal.locks_checked).toEqual([]);
    expect(built.proposal.blocked_reason).toBeUndefined();
    // Without a primary room the named room is listed too.
    const all = proposalTradeoffs(house, built.after, 'imperial');
    expect(all).toContain('Bedroom 2 becomes 1 ft wider.');
  });

  it('uses metres for a metric plan', () => {
    const metric = { ...house, display_units: 'metric' as const };
    const built = buildProposal(metric, [grow('Bedroom 2', 'west', 300)], 'x');
    if (!built.ok) throw new Error(built.error);
    expect(built.proposal.tradeoffs).toContain('Passage becomes 0.3 m narrower.');
  });

  it('names a removed room and a room that changes shape by area', () => {
    const after = {
      ...house,
      rooms: house.rooms.filter((r) => r.name !== 'Store'),
    };
    expect(proposalTradeoffs(house, after, 'imperial')).toEqual(['Store is removed.']);
  });

  it('blocked_reason lock: a change that breaks a lock, with its label in locks_checked', () => {
    const built = buildProposal(house, [grow('Bedroom 2', 'west', 305)], 'x', undefined, {
      locks: [lock('Passage')],
    });
    if (!built.ok) throw new Error(built.error);
    expect(built.proposal.locks_checked).toEqual(['Keep the Passage']);
    expect(built.proposal.blocked_reason).toBe('lock');
    expect(built.proposal.apply_blocked).toBe(
      'This would move the Passage, which you asked to keep.',
    );
  });

  it('blocked_reason new_important_issue: a change that adds an error', () => {
    // A second label in the living room: two rooms in one closed area is an error.
    const living = analysePlan(house).rooms.find((g) => g.room.name === 'Living')!;
    const built = buildProposal(
      house,
      [
        {
          type: 'add_room',
          name: 'Extra',
          room_type: 'study',
          x_mm: living.room.anchor.x_mm + 300,
          y_mm: living.room.anchor.y_mm + 300,
        },
      ],
      'x',
    );
    if (!built.ok) throw new Error(built.error);
    expect(built.proposal.blocked_reason).toBe('new_important_issue');
    expect(built.proposal.apply_blocked).toMatch(
      /^This change would add a problem the checks treat as an error/,
    );
  });

  it('blocked_reason measured_length: only when asked to check, with the lengths', () => {
    // Living's west side is an outside wall: its neighbours' lengths rest on the person's plot.
    const cmd = grow('Living', 'west', 300);
    const plain = buildProposal(house, [cmd], 'x');
    if (!plain.ok) throw new Error(plain.error);
    expect(plain.proposal.blocked_reason).toBeUndefined();
    const checked = buildProposal(house, [cmd], 'x', undefined, { check_measured: true });
    if (!checked.ok) throw new Error(checked.error);
    expect(checked.proposal.blocked_reason).toBe('measured_length');
    expect(checked.proposal.apply_blocked).toMatch(/wall length you gave\. Confirm to go ahead\.$/);
    expect(checked.proposal.measured_lengths).toEqual(measuredLengthChanges(house, checked.after));
    const confirmed = buildProposal(house, [cmd], 'x', undefined, {
      check_measured: true,
      confirm_measured: true,
    });
    if (!confirmed.ok) throw new Error(confirmed.error);
    expect(confirmed.proposal.blocked_reason).toBeUndefined();
  });

  it('a site-verified length says it was measured on site', () => {
    const verified = {
      ...house,
      walls: house.walls.map((w) =>
        w.length.source === 'user'
          ? { ...w, length: { ...w.length, source: 'site_verified' as const } }
          : w,
      ),
    };
    const built = buildProposal(verified, [grow('Living', 'west', 300)], 'x', undefined, {
      check_measured: true,
    });
    if (!built.ok) throw new Error(built.error);
    expect(built.proposal.apply_blocked).toMatch(
      /wall length measured on site\. Confirm to go ahead\.$/,
    );
    expect(built.proposal.measured_lengths?.[0]?.source).toBe('site_verified');
  });
});
