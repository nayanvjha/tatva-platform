import { scene } from '@tatva/core';
import { describe, expect, it } from 'vitest';
import {
  alignOps,
  axisLock,
  boxEdit,
  distributeOps,
  dragDuplicateOps,
  gridLines,
  marqueeSelect,
  normRect,
} from './geometry';
import { change, fromServer } from './doc-state';
import { hiddenClosure, layerRows, moveLayer, toggleHiddenOps, withoutHidden } from './layers';

/** G-13 gap close: the Layers panel model, the inspector's fields and the editor's geometry. */
const el = (id: string, o: Partial<scene.SceneElement> = {}): scene.SceneElement => ({
  id,
  type: 'shape',
  parent_id: null,
  z: 0,
  x: 0,
  y: 0,
  w: 100,
  h: 100,
  rotation: 0,
  props: { shape: 'rectangle' },
  locked: false,
  version: 1,
  ...o,
});

const base = () =>
  scene.sceneFrom([
    el('frame', { type: 'frame', z: 1, x: 0, y: 0, w: 800, h: 600, props: { name: 'Hall' } }),
    el('a', { z: 2, x: 100, y: 100 }),
    el('b', { z: 3, x: 300, y: 150, w: 50, h: 50 }),
    el('child', { parent_id: 'frame', z: 1, x: 10, y: 10, w: 20, h: 20 }),
  ]);

describe('layers', () => {
  it('lists top to bottom, children under their container, with the ends marked', () => {
    const rows = layerRows(base());
    expect(rows.map((r) => [r.id, r.depth])).toEqual([
      ['b', 0],
      ['a', 0],
      ['frame', 0],
      ['child', 1],
    ]);
    expect(rows[0]).toMatchObject({ canUp: false, canDown: true });
    expect(rows[2]).toMatchObject({ label: 'Hall', canUp: true, canDown: false });
    expect(rows[3]).toMatchObject({ canUp: false, canDown: false });
  });

  it('hides a container with everything in it; hidden elements stay in the document', () => {
    const sc = scene.applyOps(base(), toggleHiddenOps(base(), 'frame'));
    expect(sc.get('frame')!.hidden).toBe(true);
    expect([...hiddenClosure(sc)].sort()).toEqual(['child', 'frame']);
    const drawn = withoutHidden(sc);
    expect([...drawn.keys()].sort()).toEqual(['a', 'b']);
    expect(sc.size).toBe(4);
    const child = layerRows(sc).find((r) => r.id === 'child')!;
    expect(child).toMatchObject({ hidden: true, ownHidden: false });
    expect(layerRows(sc).find((r) => r.id === 'frame')).toMatchObject({
      hidden: true,
      ownHidden: true,
    });
    // Not drawn means not hit: the hit test on the drawn scene misses the hidden frame.
    expect(scene.hitTest(drawn, 15, 15)).toBeNull();
    expect(scene.hitTest(sc, 15, 15)).toBe('child');
    expect(toggleHiddenOps(sc, 'frame')).toEqual([
      { op: 'update', id: 'frame', fields: { hidden: false } },
    ]);
    expect(toggleHiddenOps(sc, 'gone')).toEqual([]);
  });

  it('moves up and down with reorder ops that apply and undo like any change', () => {
    const sc = base();
    const up = moveLayer(sc, 'a', 'up');
    expect(up).toEqual([{ op: 'reorder', id: 'a', z: 4 }]);
    const after = scene.applyOps(sc, up);
    expect(layerRows(after).map((r) => r.id)[0]).toBe('a');
    const undo = scene.inverseOps(sc, up);
    expect(scene.applyOps(after, undo).get('a')!.z).toBe(2);
    expect(moveLayer(sc, 'b', 'up')).toEqual([]);
    expect(moveLayer(sc, 'frame', 'down')).toEqual([]);
    expect(moveLayer(sc, 'b', 'down')).toEqual([{ op: 'reorder', id: 'b', z: 1.5 }]);
  });

  it('renumbers first when neighbours are too close for a midpoint', () => {
    const sc = scene.sceneFrom([el('p', { z: 1 }), el('q', { z: 1 }), el('r', { z: 1 })]);
    const ops = moveLayer(sc, 'p', 'up');
    expect(ops.filter((o) => o.op === 'reorder' && o.id !== 'p').length).toBeGreaterThan(0);
    const after = scene.applyOps(sc, ops);
    const zs = [...after.values()].map((e) => e.z);
    expect(new Set(zs).size).toBe(3);
  });

  it('hiding is a saved change: it queues an update op and undo queues hidden: false', () => {
    const s0 = fromServer(3, [{ ...el('a'), file_id: null }]);
    const s1 = change(s0, toggleHiddenOps(s0.scene, 'a'));
    expect(s1.scene.get('a')!.hidden).toBe(true);
    expect(s1.pending).toEqual([{ op: 'update', id: 'a', fields: { hidden: true } }]);
    expect(s1.history.past.at(-1)!.undo).toEqual([
      { op: 'update', id: 'a', fields: { hidden: false } },
    ]);
    expect(withoutHidden(s1.scene).has('a')).toBe(false);
  });
});

describe('inspector fields', () => {
  const e = el('a', { x: 10, y: 20, w: 30, h: 40, rotation: 5 });
  it('makes one update op for a changed number', () => {
    expect(boxEdit(e, 'x', '15')).toEqual({ op: 'update', id: 'a', fields: { x: 15 } });
    expect(boxEdit(e, 'rotation', '90.4')).toEqual({
      op: 'update',
      id: 'a',
      fields: { rotation: 90 },
    });
  });
  it('ignores unchanged, empty and non-numbers, clamps sizes and rotation, and skips locked', () => {
    expect(boxEdit(e, 'x', '10')).toBeNull();
    expect(boxEdit(e, 'x', '')).toBeNull();
    expect(boxEdit(e, 'x', 'abc')).toBeNull();
    expect(boxEdit(e, 'w', '0')).toEqual({ op: 'update', id: 'a', fields: { w: 1 } });
    expect(boxEdit(e, 'h', '-5')).toEqual({ op: 'update', id: 'a', fields: { h: 1 } });
    expect(boxEdit(e, 'rotation', '720')).toEqual({
      op: 'update',
      id: 'a',
      fields: { rotation: 360 },
    });
    expect(boxEdit({ ...e, locked: true }, 'x', '99')).toBeNull();
  });
});

describe('geometry', () => {
  it('normalises a drag box either way', () => {
    expect(normRect({ x: 50, y: 10 }, { x: 10, y: 40 })).toEqual({ x: 10, y: 10, w: 40, h: 30 });
  });

  it('marquee picks what it meets, outermost first, never locked or groups by their parts', () => {
    const sc = scene.sceneFrom([
      el('a', { x: 0, y: 0, w: 50, h: 50 }),
      el('b', { x: 200, y: 0, w: 50, h: 50 }),
      el('lock', { x: 10, y: 10, w: 10, h: 10, locked: true }),
      el('g', { type: 'group', x: 400, y: 0, w: 100, h: 100, props: {} }),
      el('g1', { parent_id: 'g', x: 0, y: 0, w: 20, h: 20 }),
      el('f', { type: 'frame', x: 600, y: 0, w: 100, h: 100, props: {} }),
      el('f1', { parent_id: 'f', x: 10, y: 10, w: 20, h: 20 }),
    ]);
    expect(marqueeSelect(sc, { x: -5, y: -5, w: 60, h: 60 })).toEqual(['a']);
    expect(marqueeSelect(sc, { x: 390, y: 0, w: 20, h: 20 })).toEqual(['g']);
    expect(marqueeSelect(sc, { x: 0, y: 0, w: 800, h: 200 }).sort()).toEqual(['a', 'b', 'f', 'g']);
    expect(marqueeSelect(sc, { x: 605, y: 5, w: 10, h: 10 })).toEqual(['f']);
    expect(marqueeSelect(sc, { x: 1000, y: 1000, w: 5, h: 5 })).toEqual([]);
  });

  it('Shift+drag keeps to the larger axis', () => {
    expect(axisLock(30, 10)).toEqual({ dx: 30, dy: 0 });
    expect(axisLock(-3, -40)).toEqual({ dx: 0, dy: -40 });
  });

  it('aligns as ops on parent-relative positions, skipping locked and unchanged', () => {
    const sc = scene.sceneFrom([
      el('f', { type: 'frame', x: 100, y: 100, w: 500, h: 500, props: {} }),
      el('a', { x: 300, y: 300, w: 50, h: 50 }),
      el('c', { parent_id: 'f', x: 50, y: 10, w: 20, h: 20 }),
      el('l', { x: 0, y: 0, locked: true }),
    ]);
    // c is at absolute 150, 110; a at 300, 300. Align left puts a at 150.
    expect(alignOps(sc, ['a', 'c', 'l'], 'left')).toEqual([
      { op: 'update', id: 'a', fields: { x: 150, y: 300 } },
    ]);
    // Align bottom: the bottom edge is 350; c moves to absolute 330, relative 230.
    expect(alignOps(sc, ['a', 'c'], 'bottom')).toEqual([
      { op: 'update', id: 'c', fields: { x: 50, y: 230 } },
    ]);
    expect(alignOps(sc, ['a'], 'left')).toEqual([]);
  });

  it('distributes three or more with equal gaps', () => {
    const sc = scene.sceneFrom([
      el('a', { x: 0, w: 10 }),
      el('b', { x: 20, w: 10 }),
      el('c', { x: 100, w: 10 }),
    ]);
    expect(distributeOps(sc, ['a', 'b', 'c'], 'x')).toEqual([
      { op: 'update', id: 'b', fields: { x: 50, y: 0 } },
    ]);
    expect(distributeOps(sc, ['a', 'b'], 'x')).toEqual([]);
  });

  it('grid lines cover the view and thin out when zoomed far out', () => {
    const g = gridLines({ x: -10, y: 5, w: 60, h: 40 }, 20);
    expect(g.xs).toEqual([-20, 0, 20, 40]);
    expect(g.ys).toEqual([0, 20, 40]);
    const far = gridLines({ x: 0, y: 0, w: 100_000, h: 100 }, 20, 200);
    expect(far.xs.length).toBeLessThanOrEqual(201);
    expect(far.step).toBeGreaterThan(20);
  });

  it('Alt+drag makes copies at the drop point with their children; originals stay', () => {
    const sc = scene.sceneFrom([
      el('g', { type: 'group', z: 1, x: 10, y: 10, w: 100, h: 100, props: {} }),
      el('g1', { parent_id: 'g', z: 1, x: 5, y: 5, w: 20, h: 20 }),
      el('a', { z: 2, x: 200, y: 200 }),
    ]);
    let n = 0;
    const { ops, created } = dragDuplicateOps(sc, ['g'], 40, -10, () => `new${++n}`);
    const after = scene.applyOps(sc, ops);
    expect(created).toEqual(['new1']);
    expect(after.get('new1')).toMatchObject({ x: 50, y: 0, type: 'group', z: 3 });
    expect(after.get('new2')).toMatchObject({ parent_id: 'new1', x: 5, y: 5 });
    expect(after.get('g')).toMatchObject({ x: 10, y: 10 });
    expect(dragDuplicateOps(sc, ['missing'], 1, 1, () => 'x').ops).toEqual([]);
  });
});

describe('titleBlockOps (G-14 gap)', () => {
  it('adds four children inside the frame, above its other children, with the frame name and date', async () => {
    const { titleBlockOps } = await import('./geometry');
    let n = 0;
    const ops = titleBlockOps(
      { id: 'f', w: 1600, h: 1000, props: { name: 'Kitchen plan' } },
      7,
      { project: 'Sharma home', date: '27 November 2026' },
      () => `id${n++}`,
    );
    expect(ops).toHaveLength(4);
    expect(ops.every((o) => o.element.parent_id === 'f' && o.element.z > 7)).toBe(true);
    expect(ops.map((o) => o.element.props.text)).toEqual([
      'Kitchen plan',
      'Sharma home',
      '27 November 2026',
      'Notes',
    ]);
    for (const o of ops) {
      expect(o.element.x + o.element.w).toBeLessThanOrEqual(1600);
      expect(o.element.y + o.element.h).toBeLessThanOrEqual(1000);
    }
  });
});
