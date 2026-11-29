import { describe, expect, it } from 'vitest';
import {
  absoluteRect,
  align,
  applyOps,
  boardToElements,
  childrenOf,
  conflicts,
  copyToClipboard,
  distribute,
  drawOrder,
  emptyHistory,
  hitTest,
  inverseOps,
  pasteOps,
  record,
  redo,
  renumber,
  sceneFrom,
  SceneOpError,
  snap,
  undo,
  UNDO_CAP,
  visibleIds,
  zBetween,
  zFor,
  zTooClose,
  type SceneElement,
  type SceneOp,
} from './index';

const el = (id: string, o: Partial<SceneElement> = {}): SceneElement => ({
  id,
  type: 'shape',
  parent_id: null,
  z: 0,
  x: 0,
  y: 0,
  w: 10,
  h: 10,
  rotation: 0,
  props: {},
  locked: false,
  version: 1,
  ...o,
});

describe('ops', () => {
  it('creates, updates (version bumps), reorders and deletes with children', () => {
    let s = applyOps(new Map(), [
      { op: 'create', element: { ...el('f', { type: 'frame', w: 100, h: 100 }) } },
      { op: 'create', element: { ...el('a', { parent_id: 'f', z: 1 }) } },
    ]);
    s = applyOps(s, [
      { op: 'update', id: 'a', fields: { x: 5 } },
      { op: 'reorder', id: 'a', z: 3 },
    ]);
    expect(s.get('a')).toMatchObject({ x: 5, z: 3, version: 3 });
    expect(applyOps(s, [{ op: 'delete', id: 'f' }]).size).toBe(0);
  });

  it('refuses a missing element, a duplicate id, a parent that is not a group or frame, and a cycle', () => {
    const s = sceneFrom([el('g', { type: 'group' }), el('a', { parent_id: 'g' }), el('b')]);
    expect(() => applyOps(s, [{ op: 'update', id: 'x', fields: { x: 1 } }])).toThrow(SceneOpError);
    expect(() => applyOps(s, [{ op: 'create', element: el('a') }])).toThrow(/exists/);
    expect(() => applyOps(s, [{ op: 'update', id: 'a', fields: { parent_id: 'b' } }])).toThrow(
      /bad_parent/,
    );
    expect(() => applyOps(s, [{ op: 'update', id: 'g', fields: { parent_id: 'g' } }])).toThrow(
      SceneOpError,
    );
  });
});

describe('fractional z', () => {
  it('takes the midpoint, steps at the ends, renumbers when too close, and moves one step or to the front', () => {
    expect(zBetween(1, 2)).toBe(1.5);
    expect(zBetween(null, 0)).toBe(-1);
    expect(zBetween(3, null)).toBe(4);
    expect(zTooClose(1, 1 + 1e-10)).toBe(true);
    const s = sceneFrom([el('a', { z: 0 }), el('b', { z: 1 }), el('c', { z: 2 })]);
    expect(renumber(s, null)).toEqual([
      { op: 'reorder', id: 'a', z: 0 },
      { op: 'reorder', id: 'b', z: 1 },
      { op: 'reorder', id: 'c', z: 2 },
    ]);
    expect(zFor(s, 'a', 'forward')).toBe(1.5);
    expect(zFor(s, 'a', 'front')).toBe(3);
    expect(zFor(s, 'c', 'front')).toBeNull();
    expect(zFor(s, 'c', 'back')).toBe(-1);
    const moved = applyOps(s, [{ op: 'reorder', id: 'a', z: zFor(s, 'a', 'forward')! }]);
    expect(childrenOf(moved, null).map((e) => e.id)).toEqual(['b', 'a', 'c']);
  });
});

describe('nested groups and frames', () => {
  const s = sceneFrom([
    el('f', { type: 'frame', x: 100, y: 100, w: 300, h: 300 }),
    el('g', { type: 'group', parent_id: 'f', x: 10, y: 10, w: 100, h: 100, z: 1 }),
    el('a', { parent_id: 'g', x: 5, y: 5, w: 20, h: 20, z: 2 }),
  ]);

  it('places children relative to every parent; draw order is parents first', () => {
    expect(absoluteRect(s, 'a')).toEqual({ x: 115, y: 115, w: 20, h: 20 });
    expect(drawOrder(s).map((e) => e.id)).toEqual(['f', 'g', 'a']);
  });

  it('a click on a group member selects the group; the viewport culls', () => {
    expect(hitTest(s, 120, 120)).toBe('g');
    expect(hitTest(s, 390, 390)).toBe('f');
    expect(hitTest(s, 10, 10)).toBeNull();
    expect([...visibleIds(s, { x: 0, y: 0, w: 110, h: 110 })]).toEqual(['f']);
  });
});

describe('snapping, align and distribute', () => {
  it('snaps edges and centres within the distance at the zoom, with guides; and to the grid', () => {
    const r = snap({ x: 103, y: 50, w: 10, h: 10 }, [{ x: 100, y: 0, w: 20, h: 20 }], { zoom: 1 });
    // The nearest line wins: centre 108 to centre 110.
    expect(r.dx).toBe(2);
    expect(r.guides).toContainEqual({ axis: 'x', at: 110 });
    expect(
      snap({ x: 125, y: 50, w: 10, h: 10 }, [{ x: 100, y: 0, w: 20, h: 20 }], { zoom: 1 }).dx,
    ).toBe(-5);
    expect(
      snap({ x: 140, y: 50, w: 10, h: 10 }, [{ x: 100, y: 0, w: 20, h: 20 }], { zoom: 0.1 }).dx,
    ).toBe(-20);
    expect(
      snap({ x: 130, y: 50, w: 10, h: 10 }, [{ x: 100, y: 0, w: 20, h: 20 }], { zoom: 1 }).dx,
    ).toBe(0);
    expect(snap({ x: 18, y: 22, w: 5, h: 5 }, [], { grid: 20 })).toMatchObject({ dx: 2, dy: -2 });
  });

  it('aligns left and centre; distributes with equal gaps', () => {
    const rs = [
      { id: 'a', x: 0, y: 0, w: 10, h: 10 },
      { id: 'b', x: 50, y: 20, w: 30, h: 10 },
    ];
    expect(align(rs, 'left').map((r) => r.x)).toEqual([0, 0]);
    expect(align(rs, 'centre').map((r) => r.x)).toEqual([35, 25]);
    const d = distribute(
      [
        { id: 'a', x: 0, y: 0, w: 10, h: 10 },
        { id: 'b', x: 15, y: 0, w: 10, h: 10 },
        { id: 'c', x: 90, y: 0, w: 10, h: 10 },
      ],
      'x',
    );
    expect(d.map((r) => r.x)).toEqual([0, 45, 90]);
  });
});

describe('undo, redo and clipboard', () => {
  it('undo restores a deleted subtree and a moved element; redo reapplies; the cap holds', () => {
    const before = sceneFrom([el('f', { type: 'frame' }), el('a', { parent_id: 'f' })]);
    const ops: SceneOp[] = [
      { op: 'update', id: 'a', fields: { x: 50 } },
      { op: 'delete', id: 'f' },
    ];
    const inv = inverseOps(before, ops);
    const after = applyOps(before, ops);
    const restored = applyOps(after, inv);
    expect(restored.get('a')).toMatchObject({ x: 0, parent_id: 'f' });
    let h = record(emptyHistory(), { undo: inv, redo: ops });
    const u = undo(h)!;
    expect(u.ops).toBe(inv);
    h = u.history;
    expect(redo(h)!.ops).toBe(ops);
    for (let i = 0; i < UNDO_CAP + 10; i++) h = record(h, { undo: [], redo: [] });
    expect(h.past).toHaveLength(UNDO_CAP);
  });

  it('undoing a hide writes hidden: false, even when the element had no hidden field', () => {
    const before = sceneFrom([el('a')]);
    const ops: SceneOp[] = [{ op: 'update', id: 'a', fields: { hidden: true } }];
    const inv = inverseOps(before, ops);
    expect(inv).toEqual([{ op: 'update', id: 'a', fields: { hidden: false } }]);
    expect(applyOps(applyOps(before, ops), inv).get('a')!.hidden).toBe(false);
  });

  it('copies a group with its children and pastes with new ids, offset and remapped parents', () => {
    const s = sceneFrom([
      el('g', { type: 'group', x: 10, y: 10 }),
      el('a', { parent_id: 'g', x: 1 }),
    ]);
    const data = copyToClipboard(s, ['g']);
    expect(JSON.parse(JSON.stringify(data))).toEqual(data);
    let n = 0;
    const ops = pasteOps(data, () => `n${(n += 1)}`, 16, 5);
    const pasted = applyOps(s, ops);
    const g2 = [...pasted.values()].find((e) => e.type === 'group' && e.id !== 'g')!;
    expect(g2).toMatchObject({ x: 26, y: 26, z: 6 });
    expect([...pasted.values()].find((e) => e.parent_id === g2.id)).toMatchObject({ x: 1 });
  });
});

describe('field merge', () => {
  it('different fields merge; the same field or a deleted element conflicts', () => {
    const changed = new Map([
      ['a', new Set(['x'])],
      ['b', new Set(['*'])],
    ]);
    expect(conflicts([{ op: 'update', id: 'a', fields: { y: 1 } }], changed)).toEqual([]);
    expect(conflicts([{ op: 'update', id: 'a', fields: { x: 1 } }], changed)).toEqual([
      { id: 'a', field: 'x' },
    ]);
    expect(conflicts([{ op: 'update', id: 'b', fields: { y: 1 } }], changed)).toEqual([
      { id: 'b', field: 'y' },
    ]);
  });
});

describe('A4 board mapping', () => {
  it('one frame of the page size; items become images or products, labels text; unknown kinds skipped', () => {
    let n = 0;
    const { elements, skipped } = boardToElements(
      { w: 842, h: 595 },
      [
        { id: 'p1', kind: 'item', x: 10, y: 10, w: 100, h: 80, item_id: 'i1', crop: { t: 0.1 } },
        { id: 'p2', kind: 'item', x: 200, y: 10, w: 100, h: 80, item_id: 'i2' },
        {
          id: 'p3',
          kind: 'label',
          x: 10,
          y: 300,
          w: 200,
          h: 40,
          text: 'Kitchen',
          font: 'display',
          size: 'l',
          colour: 'ink',
          align: 'centre',
        },
        { id: 'p4', kind: 'item', x: 0, y: 0, w: 1, h: 1, item_id: 'gone' },
      ],
      new Map([
        ['i1', { kind: 'image', file_id: 'f1' }],
        ['i2', { kind: 'product', file_id: 'f2', product_id: 'prod' }],
      ]),
      () => `e${(n += 1)}`,
    );
    expect(elements[0]).toMatchObject({ type: 'frame', w: 842, h: 595, parent_id: null });
    expect(elements.slice(1).map((e) => e.type)).toEqual(['image', 'product', 'text']);
    expect(elements[3]!.props).toMatchObject({ text: 'Kitchen', font: 'display', align: 'centre' });
    expect(elements.slice(1).every((e) => e.parent_id === elements[0]!.id)).toBe(true);
    expect(skipped).toEqual(['p4']);
  });
});
