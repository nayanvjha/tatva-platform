import * as Y from 'yjs';
import { describe, expect, it } from 'vitest';
import {
  applyOpsToYDoc,
  byId,
  diffScenes,
  sceneToYDoc,
  yDocToElements,
  type LiveElement,
} from './ydoc';

/** G-16: scene to Y.Doc and back, the ops diff, and convergence of concurrent edits. */
const el = (id: string, o: Partial<LiveElement> = {}): LiveElement => ({
  id,
  type: 'shape',
  parent_id: null,
  z: 1,
  x: 0,
  y: 0,
  w: 10,
  h: 10,
  rotation: 0,
  props: { shape: 'rectangle' },
  locked: false,
  hidden: false,
  file_id: null,
  ...o,
});
const strip = (els: ReturnType<typeof yDocToElements>) =>
  els.map(({ version: _v, ...e }) => e).sort((a, b) => a.id.localeCompare(b.id));
const sync = (a: Y.Doc, b: Y.Doc) => {
  Y.applyUpdate(b, Y.encodeStateAsUpdate(a));
  Y.applyUpdate(a, Y.encodeStateAsUpdate(b));
};

describe('ydoc mapping', () => {
  it('round trips a scene', () => {
    const doc = new Y.Doc();
    const els = [
      el('a'),
      el('f', { type: 'frame', props: { name: 'F' } }),
      el('c', { parent_id: 'f', z: 2, file_id: 'x', props: { file_id: 'x' }, type: 'image' }),
    ];
    sceneToYDoc(doc, els);
    expect(strip(yDocToElements(doc))).toEqual([...els].sort((a, b) => a.id.localeCompare(b.id)));
  });

  it('diffs to creates (parents first), field updates only, and top-most deletes', () => {
    const before = byId([el('a'), el('g', { type: 'group' }), el('k', { parent_id: 'g' })]);
    const after = byId([
      el('a', { x: 5, props: { shape: 'ellipse' } }),
      el('p', { type: 'frame' }),
      el('q', { parent_id: 'p' }),
    ]);
    const ops = diffScenes(before, after);
    expect(ops.map((o) => o.op)).toEqual(['create', 'create', 'update', 'delete']);
    expect(ops[0]).toMatchObject({ element: { id: 'p' } });
    expect(ops[2]).toEqual({
      op: 'update',
      id: 'a',
      fields: { x: 5, props: { shape: 'ellipse' } },
    });
    expect(ops[3]).toEqual({ op: 'delete', id: 'g' });
    expect(diffScenes(after, after)).toEqual([]);
  });

  it('carries hidden: diffs a hide, treats missing as shown, creates shown elements without it', () => {
    const before = byId([el('a'), el('b', { hidden: undefined })]);
    const after = byId([el('a', { hidden: true }), el('b', { hidden: false }), el('c')]);
    const ops = diffScenes(before, after);
    expect(ops).toEqual([
      { op: 'create', element: expect.not.objectContaining({ hidden: expect.anything() }) },
      { op: 'update', id: 'a', fields: { hidden: true } },
    ]);
    const doc = new Y.Doc();
    sceneToYDoc(doc, [el('a')]);
    applyOpsToYDoc(doc, [{ op: 'update', id: 'a', fields: { hidden: true } }], 'me');
    expect(yDocToElements(doc)[0]).toMatchObject({ id: 'a', hidden: true });
  });

  it('local ops land in the document; a delete takes descendants', () => {
    const doc = new Y.Doc();
    sceneToYDoc(doc, [el('f', { type: 'frame' }), el('c', { parent_id: 'f' })]);
    applyOpsToYDoc(
      doc,
      [
        { op: 'update', id: 'f', fields: { x: 9 } },
        { op: 'reorder', id: 'c', z: 4 },
      ],
      'me',
    );
    expect(yDocToElements(doc).find((e) => e.id === 'c')!.z).toBe(4);
    applyOpsToYDoc(doc, [{ op: 'delete', id: 'f' }], 'me');
    expect(yDocToElements(doc)).toEqual([]);
  });

  it('two people editing different fields both win; the same field converges to one value', () => {
    const a = new Y.Doc();
    const b = new Y.Doc();
    sceneToYDoc(a, [el('s')]);
    sync(a, b);
    applyOpsToYDoc(a, [{ op: 'update', id: 's', fields: { x: 100 } }], 'a');
    applyOpsToYDoc(b, [{ op: 'update', id: 's', fields: { y: 50 } }], 'b');
    applyOpsToYDoc(a, [{ op: 'update', id: 's', fields: { w: 1 } }], 'a');
    applyOpsToYDoc(b, [{ op: 'update', id: 's', fields: { w: 2 } }], 'b');
    sync(a, b);
    const ea = yDocToElements(a)[0]!;
    const eb = yDocToElements(b)[0]!;
    expect(ea).toEqual(eb);
    expect(ea).toMatchObject({ x: 100, y: 50 });
    expect([1, 2]).toContain(ea.w);
  });
});
