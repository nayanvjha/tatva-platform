import { describe, expect, it } from 'vitest';
import {
  addToSelection,
  analysePlan,
  applyPlanCommand,
  createBlankPlan,
  deleteCommands,
  duplicateSelectionCommand,
  EMPTY_SELECTION,
  expandSelection,
  moveSelectionCommand,
  newElementIds,
  nodesOf,
  pruneSelection,
  rotateSelectionCommand,
  runPlan,
  selectionFromIds,
  selectionSummary,
  selectOne,
  singleItem,
  startPlanHistory,
  toggleSelection,
  undoPlan,
} from './index';

/** Two rooms side by side (B shares A's right wall), a door and a window. */
function plan() {
  let p = applyPlanCommand(createBlankPlan('Two'), {
    type: 'add_rect_room',
    x_mm: 0,
    y_mm: 0,
    w_mm: 3_000,
    h_mm: 3_000,
    name: 'A',
    room_type: 'bedroom',
  });
  p = applyPlanCommand(p, {
    type: 'add_rect_room',
    x_mm: 3_000,
    y_mm: 0,
    w_mm: 3_000,
    h_mm: 3_000,
    name: 'B',
    room_type: 'bedroom',
  });
  const opening = (wall_id: string, kind: 'door' | 'window') =>
    applyPlanCommand(p, {
      type: 'add_opening',
      opening: {
        wall_id,
        kind,
        offset_mm: 1_500,
        width_mm: 900,
        height_mm: 2_100,
        sill_mm: 0,
        swing: 'left',
        side: 1,
      },
    });
  p = opening('w2', 'door');
  p = opening('w1', 'window');
  return p;
}

describe('selection set (DS-028)', () => {
  it('adds, toggles and clears, keeping the last pick as the primary', () => {
    let s = selectOne({ kind: 'wall', id: 'w1' });
    s = addToSelection(s, [{ kind: 'wall', id: 'w2' }]);
    expect(s.items).toHaveLength(2);
    expect(s.primary).toBe(1);
    expect(addToSelection(s, [{ kind: 'wall', id: 'w2' }])).toBe(s);
    s = toggleSelection(s, { kind: 'wall', id: 'w1' });
    expect(s.items).toEqual([{ kind: 'wall', id: 'w2' }]);
    expect(singleItem(s)).toEqual({ kind: 'wall', id: 'w2' });
    expect(toggleSelection(s, { kind: 'wall', id: 'w2' })).toBe(EMPTY_SELECTION);
    expect(singleItem(EMPTY_SELECTION)).toBeNull();
  });

  it('prunes items that no longer exist after undo', () => {
    const p = plan();
    const s = selectionFromIds(p, ['w1', 'w5', 'room1']);
    expect(pruneSelection(p, s)).toBe(s);
    const smaller = applyPlanCommand(p, { type: 'remove_wall', id: 'w5' });
    expect(pruneSelection(smaller, s).items.map((x) => x.id)).toEqual(['w1', 'room1']);
  });

  it('nodesOf: a wall gives its two ends, a room the ends of its walls, mixed sets join', () => {
    const p = plan();
    const an = analysePlan(p);
    const roomA = p.rooms.find((r) => r.name === 'A')!.id;
    expect(nodesOf(p, an, selectOne({ kind: 'wall', id: 'w1' }))).toEqual(['n1', 'n2']);
    expect(nodesOf(p, an, selectOne({ kind: 'room', id: roomA })).sort()).toEqual([
      'n1',
      'n2',
      'n3',
      'n4',
    ]);
    expect(expandSelection(p, an, selectOne({ kind: 'room', id: roomA })).items).toHaveLength(5);
    const mixed = selectionFromIds(p, [roomA, 'w5', p.openings[0]!.id]);
    expect(nodesOf(p, an, mixed).sort()).toEqual(['n1', 'n2', 'n3', 'n4', 'n5']);
    expect(nodesOf(p, an, selectionFromIds(p, [p.openings[0]!.id]))).toEqual([]);
  });

  it('summarises the set', () => {
    const p = plan();
    const s = selectionFromIds(p, ['w1', 'w3', 'w5', ...p.openings.map((o) => o.id)]);
    expect(selectionSummary(p, s)).toBe('3 walls, 1 door, 1 window');
    expect(selectionSummary(p, EMPTY_SELECTION)).toBe('Nothing selected');
  });

  it('delete, move, rotate and duplicate of a set are each one undo step', () => {
    const p = plan();
    const an = analysePlan(p);
    const s = selectionFromIds(p, ['w5', 'w6', p.openings[1]!.id]);
    for (const cmd of [
      deleteCommands(p, s),
      moveSelectionCommand(p, an, s, 500, 0)!,
      rotateSelectionCommand(p, an, selectionFromIds(p, [p.rooms[1]!.id]), 1)!,
      duplicateSelectionCommand(p, an, s)!,
    ]) {
      const h = runPlan(startPlanHistory(p), cmd);
      expect(h.past).toHaveLength(1);
      expect(undoPlan(h).present).toBe(p);
    }
    const deleted = runPlan(startPlanHistory(p), deleteCommands(p, s)).present;
    expect(deleted.walls.map((w) => w.id)).not.toContain('w5');
    expect(deleted.openings.map((o) => o.id)).not.toContain(p.openings[1]!.id);
  });

  it('one room moves as a room drag; the copy of a set is selectable', () => {
    const p = plan();
    const an = analysePlan(p);
    const b = p.rooms[1]!.id;
    expect(moveSelectionCommand(p, an, selectOne({ kind: 'room', id: b }), 100, 0)).toEqual({
      type: 'move_room',
      id: b,
      dx_mm: 100,
      dy_mm: 0,
    });
    const dup = duplicateSelectionCommand(p, an, selectOne({ kind: 'room', id: b }))!;
    expect(dup).toMatchObject({ type: 'duplicate_elements', dx_mm: 4_000, dy_mm: 0 });
    const after = applyPlanCommand(p, dup);
    const fresh = newElementIds(p, after);
    expect(selectionSummary(after, fresh)).toBe('1 room, 4 walls, 1 door');
  });
});
