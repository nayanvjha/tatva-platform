import { describe, expect, it } from 'vitest';
import { planWithTable } from './parts/__fixtures__/plan-with-table';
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
  partItem,
  pieceOf,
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

// AHS-P05.2: parts of a modelled piece share the one selection with 2D.
describe('part selection (AHS-P05.2)', () => {
  const modelled = () =>
    applyPlanCommand(planWithTable(), {
      type: 'set_part_spec',
      furniture_id: 'table_1',
      family: 'table',
      params: { overall_width: 1200, overall_depth: 600, table_height: 750 },
    });
  const partIds = () => modelled().furniture[0]!.part_spec!.parts.map((p) => p.id);

  it('adds, toggles and clears parts; a part is not its piece', () => {
    const [a, b] = partIds();
    const pa = partItem('table_1', a!);
    const pb = partItem('table_1', b!);
    let s = selectOne(pa);
    expect(s.items).toEqual([{ kind: 'part', id: 'table_1', part_id: a }]);
    s = addToSelection(s, [pb, pa]);
    expect(s.items).toHaveLength(2);
    expect(s.items[s.primary!]).toEqual(pa);
    s = toggleSelection(s, pa);
    expect(s.items).toEqual([pb]);
    s = toggleSelection(s, { kind: 'furniture', id: 'table_1' });
    expect(s.items).toHaveLength(2);
    expect(selectionSummary(modelled(), s)).toBe('1 piece of furniture, 1 part');
    expect(EMPTY_SELECTION.items).toEqual([]);
  });

  it('is the same object in 2D and 3D: a part stands for its piece', () => {
    const [a] = partIds();
    expect(pieceOf(partItem('table_1', a!))).toBe('table_1');
    expect(pieceOf({ kind: 'furniture', id: 'table_1' })).toBe('table_1');
    expect(pieceOf({ kind: 'room', id: 'table_1' })).toBeNull();
    expect(pieceOf(null)).toBeNull();
  });

  it('prunes a part whose piece or part id is gone', () => {
    const p = modelled();
    const [a] = partIds();
    const s = addToSelection(EMPTY_SELECTION, [
      partItem('table_1', a!),
      partItem('table_1', 'no_such_part'),
      partItem('gone', a!),
    ]);
    expect(pruneSelection(p, s).items).toEqual([partItem('table_1', a!)]);
    const keep = selectOne(partItem('table_1', a!));
    expect(pruneSelection(p, keep)).toBe(keep);
    // Taking the spec off the piece drops its parts from the selection.
    const cleared = applyPlanCommand(p, { type: 'clear_part_spec', furniture_id: 'table_1' });
    expect(pruneSelection(cleared, keep)).toBe(EMPTY_SELECTION);
  });

  it('offers no edit for a selected part (no transforms, no delete)', () => {
    const p = modelled();
    const s = selectOne(partItem('table_1', partIds()[0]!));
    const an = analysePlan(p);
    expect(deleteCommands(p, s)).toEqual([]);
    expect(moveSelectionCommand(p, an, s, 100, 0)).toBeNull();
    expect(rotateSelectionCommand(p, an, s, 1)).toBeNull();
    expect(duplicateSelectionCommand(p, an, s)).toBeNull();
    expect(singleItem(s)?.kind).toBe('part');
  });
});
