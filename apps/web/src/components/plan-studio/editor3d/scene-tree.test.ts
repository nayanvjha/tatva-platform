import { analysePlan, EMPTY_SELECTION, partItem, selectOne } from '@tatva/design';
import { describe, expect, it } from 'vitest';
import { furnishedPlan } from '../fixture';
import {
  buildSceneTree,
  defaultExpanded,
  roomPieces,
  rowSelected,
  selectionWords,
  treeKey,
  visibleRows,
} from './scene-tree';

const setup = () => {
  const plan = furnishedPlan();
  const an = analysePlan(plan);
  const tree = buildSceneTree(plan, plan, an, plan.levels[0]!.id, true);
  return { plan, an, tree };
};

describe('buildSceneTree (AHS-P05.2)', () => {
  it('lists the level, its rooms, the pieces in each room, loose pieces and the parts', () => {
    const { plan, tree } = setup();
    expect(tree.map((n) => n.kind)).toEqual(['level']);
    const rooms = tree[0]!.children;
    expect(rooms.map((r) => r.label)).toEqual(['Dining', 'Living', 'Not in a room']);
    expect(rooms[0]!.children.map((c) => c.label)).toEqual(['Table']);
    expect(rooms[1]!.children.map((c) => c.label)).toEqual(['Sofa']);
    expect(rooms[2]!.children.map((c) => c.label)).toEqual(['Lamp']);
    const table = rooms[0]!.children[0]!;
    const partIds = plan.furniture[0]!.part_spec!.parts.filter((p) => !p.parent).map((p) => p.id);
    expect(table.children.map((c) => c.item)).toEqual(partIds.map((id) => partItem('table_1', id)));
  });

  it('lists no pieces while furniture is not shown', () => {
    const { plan, an } = setup();
    const tree = buildSceneTree(plan, plan, an, plan.levels[0]!.id, false);
    expect(tree[0]!.children.every((r) => r.children.length === 0)).toBe(true);
  });

  it('reaches every selectable object with the keyboard alone', () => {
    const { plan, tree } = setup();
    // Open everything with ArrowRight, then walk down with ArrowDown.
    let expanded = new Set<string>();
    let focus: string | null = tree[0]!.key;
    const seen = new Set<string>();
    for (let i = 0; i < 200; i++) {
      const rows = visibleRows(tree, expanded);
      seen.add(focus);
      const a = treeKey(rows, focus, 'ArrowRight');
      if (a?.type === 'expand') {
        expanded = new Set([...expanded, a.key]);
        continue;
      }
      const d = treeKey(rows, focus, 'ArrowDown');
      if (d?.type !== 'focus' || d.key === focus) break;
      focus = d.key;
    }
    const parts = plan.furniture[0]!.part_spec!.parts.map((p) => `part:table_1:${p.id}`);
    for (const k of [
      ...plan.rooms.map((r) => `room:${r.id}`),
      'furniture:table_1',
      'furniture:sofa_1',
      'furniture:lamp_1',
      ...parts,
    ])
      expect(seen.has(k)).toBe(true);
  });

  it('moves, opens, closes, goes to the parent and activates (the tree pattern)', () => {
    const { tree } = setup();
    const expanded = defaultExpanded(tree);
    const rows = visibleRows(tree, expanded);
    const dining = rows.find((r) => r.node.label === 'Dining')!;
    expect(dining.expanded).toBe(true);
    expect(treeKey(rows, dining.node.key, 'ArrowLeft')).toEqual({
      type: 'collapse',
      key: dining.node.key,
    });
    const table = rows.find((r) => r.node.key === 'furniture:table_1')!;
    expect(table.expanded).toBe(false);
    expect(treeKey(rows, table.node.key, 'ArrowRight')).toEqual({
      type: 'expand',
      key: 'furniture:table_1',
    });
    expect(treeKey(rows, table.node.key, 'ArrowLeft')).toEqual({
      type: 'focus',
      key: dining.node.key,
    });
    expect(treeKey(rows, table.node.key, 'Enter', true)).toEqual({
      type: 'activate',
      key: 'furniture:table_1',
      add: true,
    });
    expect(treeKey(rows, table.node.key, 'h')).toEqual({ type: 'hide', key: 'furniture:table_1' });
    expect(treeKey(rows, table.node.key, 'L')).toEqual({ type: 'lock', key: 'furniture:table_1' });
    expect(treeKey(rows, dining.node.key, 'h')).toBeNull();
    expect(treeKey(rows, null, 'Home')).toEqual({ type: 'focus', key: rows[0]!.node.key });
    expect(treeKey(rows, null, 'End')).toEqual({ type: 'focus', key: rows.at(-1)!.node.key });
  });

  it('search keeps matches and the rows that hold them, opened', () => {
    const { tree } = setup();
    const rows = visibleRows(tree, new Set(), 'sof');
    expect(rows.map((r) => r.node.label)).toEqual([rows[0]!.node.label, 'Living', 'Sofa']);
    expect(rows[0]!.node.kind).toBe('level');
    expect(rows.map((r) => r.node.key).includes('furniture:sofa_1')).toBe(true);
    expect(rows.some((r) => r.node.key === 'furniture:table_1')).toBe(false);
    expect(rows.find((r) => r.node.kind === 'room')!.node.label).toBe('Living');
    expect(visibleRows(tree, new Set(), 'nothing like this')).toEqual([]);
  });
});

describe('selection words and rows (AHS-P05.2)', () => {
  it('names a piece with its plan sizes, a part with its own, a room and a set', () => {
    const { plan, tree } = setup();
    expect(selectionWords(plan, EMPTY_SELECTION)).toBeNull();
    expect(selectionWords(plan, selectOne({ kind: 'furniture', id: 'sofa_1' }))).toBe(
      'Sofa selected, 1800 by 800 by 750 millimetres',
    );
    const part = plan.furniture[0]!.part_spec!.parts[0]!;
    expect(selectionWords(plan, selectOne(partItem('table_1', part.id)))).toMatch(
      new RegExp(`^.+ of Table selected, \\d+ by \\d+ by \\d+ millimetres$`),
    );
    const dining = plan.rooms.find((r) => r.name === 'Dining')!;
    expect(selectionWords(plan, selectOne({ kind: 'room', id: dining.id }))).toBe(
      'Dining selected',
    );
    const two = {
      items: [
        { kind: 'furniture' as const, id: 'sofa_1' },
        { kind: 'furniture' as const, id: 'lamp_1' },
      ],
      primary: 1,
    };
    expect(selectionWords(plan, two)).toBe('2 pieces of furniture selected');
    const row = visibleRows(tree, defaultExpanded(tree)).find(
      (r) => r.node.key === 'furniture:sofa_1',
    )!;
    expect(rowSelected(row.node, two)).toBe(true);
    expect(rowSelected(row.node, selectOne(partItem('sofa_1', 'x')))).toBe(false);
  });

  it('Simple "In this room": the pieces of the room selected or of the piece selected', () => {
    const { plan, an } = setup();
    const dining = plan.rooms.find((r) => r.name === 'Dining')!;
    expect(roomPieces(plan, an, selectOne({ kind: 'room', id: dining.id }))).toEqual({
      roomId: dining.id,
      name: 'Dining',
      pieces: [{ id: 'table_1', label: 'Table' }],
    });
    expect(roomPieces(plan, an, selectOne({ kind: 'furniture', id: 'sofa_1' }))?.name).toBe(
      'Living',
    );
    expect(roomPieces(plan, an, selectOne({ kind: 'furniture', id: 'lamp_1' }))).toBeNull();
    expect(roomPieces(plan, an, EMPTY_SELECTION)).toBeNull();
  });
});
