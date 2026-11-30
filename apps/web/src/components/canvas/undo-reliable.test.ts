import type { CanvasElement } from '@tatva/contracts';
import { describe, expect, it } from 'vitest';
import { change, fromServer, undoStep, redoStep } from './doc-state';

/** Scenario 2 W2.01: undo never fails, a multi-select drag is one step, an image keeps its file. */
const el = (id: string, o: Partial<CanvasElement> = {}): CanvasElement => ({
  id,
  type: 'shape',
  parent_id: null,
  z: 1,
  x: 0,
  y: 0,
  w: 10,
  h: 10,
  rotation: 0,
  props: { shape: 'rect', fill: 'neutral' },
  locked: false,
  version: 1,
  file_id: null,
  ...o,
});

describe('reliable undo (W2.01)', () => {
  it('AC-02: a step whose target a collaborator deleted is skipped; the next undo works', () => {
    let s = fromServer(1, [el('a'), el('b')]);
    s = change(s, [{ op: 'update', id: 'a', fields: { x: 5 } }]);
    s = change(s, [{ op: 'update', id: 'b', fields: { x: 7 } }]);
    // A remote delete of b, applied without recording.
    s = change(s, [{ op: 'delete', id: 'b' }], { record: false });
    expect(() => (s = undoStep(s))).not.toThrow();
    expect(s.scene.has('b')).toBe(false);
    s = undoStep(s);
    expect(s.scene.get('a')!.x).toBe(0);
  });

  it('AC-03: three items dragged together come back with one undo', () => {
    let s = fromServer(1, [el('a'), el('b'), el('c')]);
    s = change(s, [
      { op: 'update', id: 'a', fields: { x: 40, y: 40 } },
      { op: 'update', id: 'b', fields: { x: 50, y: 40 } },
      { op: 'update', id: 'c', fields: { x: 60, y: 40 } },
    ]);
    s = undoStep(s);
    expect(['a', 'b', 'c'].map((id) => [s.scene.get(id)!.x, s.scene.get(id)!.y])).toEqual([
      [0, 0],
      [0, 0],
      [0, 0],
    ]);
    s = redoStep(s);
    expect(s.scene.get('c')!.x).toBe(60);
  });

  it('AC-13: a deleted image comes back with the same file and source props', () => {
    const props = {
      file_id: '11111111-1111-4111-8111-111111111111',
      source: 'upload',
      caption: 'Sofa',
    };
    let s = fromServer(1, [el('img', { type: 'image', props, file_id: props.file_id })]);
    s = change(s, [{ op: 'delete', id: 'img' }]);
    s = undoStep(s);
    expect(s.scene.get('img')!.props).toEqual(props);
    const recreate = s.pending.at(-1)!;
    expect(recreate).toMatchObject({ op: 'create', element: { id: 'img', props } });
  });
});

describe('live save words (W2.01, AC-04)', () => {
  it('says Saving until the realtime server acknowledges every change', async () => {
    const { liveSaveWords } = await import('./doc-state');
    expect(liveSaveWords(3)).toBe('Saving');
    expect(liveSaveWords(0)).toBe('Saved live');
  });
});

describe('frame children (W2.01, AC-01)', () => {
  it('snap to their siblings and the frame edges, in the frame’s coordinates', async () => {
    const { snapTargets } = await import('./geometry');
    const { scene } = await import('@tatva/core');
    const frame = { ...el('f', { type: 'frame', w: 800, h: 600 }) };
    const a = el('a', { parent_id: 'f', x: 10, y: 10 });
    const b = el('b', { parent_id: 'f', x: 100, y: 50 });
    const outside = el('o', { x: 900, y: 900 });
    const drawn = scene.sceneFrom([frame, a, b, outside].map(({ file_id: _f, ...r }) => r));
    expect(snapTargets(drawn, drawn.get('a')!)).toEqual([
      { x: 100, y: 50, w: 10, h: 10 },
      { x: 0, y: 0, w: 800, h: 600 },
    ]);
  });
});

describe('imports (W2.01, AC-07)', () => {
  it('one undo removes everything an import placed, children with their frame', async () => {
    const { importStep } = await import('./doc-state');
    const { scene } = await import('@tatva/core');
    const placed = [
      el('f', { type: 'frame', w: 400, h: 300 }),
      el('p1', { parent_id: 'f' }),
      el('p2'),
    ];
    let s = fromServer(2, [el('mine'), ...placed]);
    s = { ...s, history: scene.record(s.history, importStep(placed)) };
    s = undoStep(s);
    expect([...s.scene.keys()]).toEqual(['mine']);
    expect(s.pending).toEqual([
      { op: 'delete', id: 'f' },
      { op: 'delete', id: 'p2' },
    ]);
  });
});
