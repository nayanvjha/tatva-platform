import { PAGE, scene } from '@tatva/core';
import { render, screen, waitFor } from '@testing-library/react-native';
import { BoardCanvasSwitch } from '@/components/canvas/BoardCanvasSwitch';
import { SceneView } from '@/components/canvas/SceneView';
import {
  alignOps,
  beginSave,
  change,
  conflicted,
  distributeOps,
  fromServer,
  redo,
  retryDelay,
  saved,
  saveFailed,
  undo,
} from './canvas/doc';
import {
  clampZoom,
  fitRect,
  hitTest,
  isHidden,
  snapAngle,
  toCanvas,
  zoomAt,
} from './canvas/viewport';
import { EDGE_GUARD, HANDLE_TARGET, TAP_SLOP } from './editor/gestures';

/**
 * G-17: the phone canvas. The save machine (debounce, retry ladder, conflict), undo and redo from the
 * shared reducers, viewport maths and hit testing, align and distribute, the renderer's z order and
 * frame clipping, and a migrated A4 board keeping every item where it was (fixture comparison).
 */
const el = (id: string, o: Partial<scene.SceneElement> = {}) => ({
  id,
  type: 'shape' as const,
  parent_id: null,
  z: 1,
  x: 0,
  y: 0,
  w: 100,
  h: 100,
  rotation: 0,
  props: { shape: 'rectangle', fill: 'sage' },
  locked: false,
  version: 1,
  file_id: null,
  ...o,
});

describe('save machine and history', () => {
  it('a change queues ops; a save carries them; failures retry 2, 5, 15 s then "Saved on this phone"; undo and redo', () => {
    let s = change(fromServer(3, [el('a')]), [{ op: 'update', id: 'a', fields: { x: 40 } }]);
    expect(s.status).toBe('unsaved');
    const { state, batch } = beginSave(s);
    expect(batch).toEqual({ base_version: 3, ops: [{ op: 'update', id: 'a', fields: { x: 40 } }] });
    s = saved(state, 4);
    expect(s).toMatchObject({ version: 4, status: 'saved' });
    s = undo(s);
    expect(s.scene.get('a')!.x).toBe(0);
    s = redo(s);
    expect(s.scene.get('a')!.x).toBe(40);
    const delays: (number | null)[] = [];
    for (let i = 0; i < 4; i++) {
      s = saveFailed(beginSave(s).state);
      delays.push(retryDelay(s));
    }
    expect(delays).toEqual([2000, 5000, 15000, null]);
    expect(s.status).toBe('offline');
    expect(conflicted(s).status).toBe('conflict');
  });

  it('unsaved ops kept on the phone go back on top of the server copy', () => {
    const s = fromServer(5, [el('a')], [{ op: 'update', id: 'a', fields: { y: 9 } }]);
    expect(s.scene.get('a')!.y).toBe(9);
    expect(s.status).toBe('unsaved');
  });

  it('aligns left and top, centres, and spreads three or more evenly; locked items stay', () => {
    const s = fromServer(1, [
      el('a', { x: 10, y: 50 }),
      el('b', { x: 40, y: 20 }),
      el('c', { x: 200, y: 5, locked: true }),
      el('d', { x: 100 }),
    ]);
    expect(alignOps(s, ['a', 'b'], 'left')).toEqual([{ op: 'update', id: 'b', fields: { x: 10 } }]);
    expect(alignOps(s, ['a', 'b', 'c'], 'top')).toEqual([
      { op: 'update', id: 'a', fields: { y: 20 } },
    ]);
    expect(distributeOps(s, ['a', 'b', 'd'])).toEqual([
      { op: 'update', id: 'b', fields: { x: 55 } },
    ]);
  });
});

describe('viewport and gesture rules', () => {
  it('maps screen to canvas, zooms about a point, fits, clamps 5 to 800 per cent, snaps 15 degrees', () => {
    const v = { x: 10, y: 20, scale: 2 };
    expect(toCanvas(v, 30, 40)).toEqual({ x: 10, y: 10 });
    const z = zoomAt(v, 2, 30, 40);
    expect(toCanvas(z, 30, 40)).toEqual({ x: 10, y: 10 });
    expect(clampZoom(100)).toBe(8);
    expect(clampZoom(0)).toBe(0.05);
    expect(fitRect({ x: 0, y: 0, w: 100, h: 100 }, 248, 248).scale).toBe(2);
    expect(snapAngle(22)).toBe(15);
    expect([TAP_SLOP, EDGE_GUARD, HANDLE_TARGET]).toEqual([4, 24, 44]);
  });

  it('hits the top-most item, and a child of a group selects the group', () => {
    const sc = scene.sceneFrom([
      el('back', { z: 1 }),
      el('front', { z: 2, x: 50 }),
      el('g', { type: 'group', z: 3, x: 300, props: {} }),
      el('kid', { parent_id: 'g', x: 0 }),
    ]);
    expect(hitTest(sc, { x: 60, y: 10 })).toBe('front');
    expect(hitTest(sc, { x: 10, y: 10 })).toBe('back');
    expect(hitTest(sc, { x: 310, y: 10 })).toBe('g');
    expect(hitTest(sc, { x: 900, y: 900 })).toBeNull();
  });

  it('G-17 gap: never hits a hidden layer or anything inside a hidden group', () => {
    const sc = scene.sceneFrom([
      el('back', { z: 1 }),
      el('front', { z: 2, hidden: true }),
      el('g', { type: 'group', z: 3, x: 300, props: {}, hidden: true }),
      el('kid', { parent_id: 'g', x: 0 }),
    ]);
    expect(hitTest(sc, { x: 10, y: 10 })).toBe('back');
    expect(hitTest(sc, { x: 310, y: 10 })).toBeNull();
    expect(isHidden(sc, 'kid')).toBe(true);
    expect(isHidden(sc, 'back')).toBe(false);
  });
});

describe('renderer', () => {
  it('draws siblings in z order, frames clip their children, and Tatva AI pictures keep their mark', () => {
    const sc = scene.sceneFrom([
      el('top', { z: 5 }),
      el('frame', { type: 'frame', z: 1, w: 300, h: 300, props: { name: 'Room' } }),
      el('pic', { type: 'image', parent_id: 'frame', z: 1, props: { made_with_ai: true } }),
      el('bottom', { z: 0 }),
    ]);
    render(<SceneView docId="d" sc={sc} files={new Map()} selected={[]} visible={new Set()} />);
    const ids = screen.UNSAFE_root.findAll(
      (n) =>
        typeof n.props.testID === 'string' &&
        n.props.testID.startsWith('el-') &&
        typeof n.type === 'string',
    ).map((n) => n.props.testID as string);
    expect(ids.filter((i) => ['el-bottom', 'el-frame', 'el-top'].includes(i))).toEqual([
      'el-bottom',
      'el-frame',
      'el-top',
    ]);
    const frame = screen.getByTestId('el-frame');
    expect(frame.props.style).toEqual(
      expect.arrayContaining([expect.objectContaining({ overflow: 'hidden' })]),
    );
    expect(screen.getByText('Made with Tatva AI')).toBeTruthy();
    // W1.01: the level words travel with the mark.
    expect(screen.getByText('Level 1: Visual idea only')).toBeTruthy();
    expect(
      screen.getByLabelText('Image, Made with Tatva AI, Level 1: Visual idea only, in frame Room'),
    ).toBeTruthy();
  });
});

describe('a migrated A4 board (fixture comparison)', () => {
  it('opens as one A4 frame with every item in the same place and size', () => {
    const placements = [
      {
        id: 'p1',
        kind: 'item' as const,
        item_id: 'i1',
        x: 20,
        y: 30,
        w: 200,
        h: 150,
        crop: null,
        keep_proportions: true,
        caption: false,
      },
      {
        id: 'p2',
        kind: 'label' as const,
        text: 'Our kitchen',
        font: 'display',
        size: 'l',
        colour: 'ink',
        align: 'left',
        caption: false,
        x: 20,
        y: 400,
        w: 300,
        h: 40,
      },
      {
        id: 'p3',
        kind: 'item' as const,
        item_id: 'i2',
        x: 400,
        y: 100,
        w: 160,
        h: 220,
        crop: null,
        keep_proportions: true,
        caption: false,
      },
    ];
    let n = 0;
    const { elements, skipped } = scene.boardToElements(
      PAGE.landscape,
      placements,
      new Map([
        ['i1', { kind: 'image' as const, file_id: 'f1' }],
        ['i2', { kind: 'product' as const, file_id: 'f2', product_id: 'pr' }],
      ]),
      () => `e${++n}`,
    );
    expect(skipped).toEqual([]);
    const frame = elements.find((e) => e.type === 'frame')!;
    expect(frame).toMatchObject({ x: 0, y: 0, w: PAGE.landscape.w, h: PAGE.landscape.h });
    for (const p of placements) {
      const e = elements.find((x) => x.parent_id === frame.id && x.x === p.x && x.y === p.y);
      expect(e).toMatchObject({ w: p.w, h: p.h });
    }
  });
});

const mockEditor = jest.fn((_p: { boardId: string }) => null);
const mockCanvas = jest.fn((_p: { id: string }) => null);
let mockFlags: Record<string, boolean> = {};
let mockForBoard: () => Promise<string | null> = () => Promise.resolve(null);
jest.mock('@/components/editor/BoardEditorScreen', () => ({
  BoardEditorScreen: (p: { boardId: string }) => mockEditor(p),
}));
jest.mock('@/components/canvas/CanvasScreen', () => ({
  CanvasScreen: (p: { id: string }) => mockCanvas(p),
}));
jest.mock('@/lib/features', () => ({
  useFeatures: () => mockFlags,
  featureOn: (f: Record<string, boolean>, k: string) => !!f[k],
}));
jest.mock('@/lib/canvas/api', () => ({ canvasForBoard: () => mockForBoard() }));

describe('board opens the canvas only with the flag on and a canvas made', () => {
  beforeEach(() => jest.clearAllMocks());
  it('flag off: the A4 editor as before', () => {
    mockFlags = {};
    render(<BoardCanvasSwitch boardId="b" />);
    expect(mockEditor).toHaveBeenCalledWith({ boardId: 'b' });
    expect(mockCanvas).not.toHaveBeenCalled();
  });
  it('flag on and a canvas exists: the canvas; none yet: the A4 editor', async () => {
    mockFlags = { canvas_phone: true };
    mockForBoard = () => Promise.resolve('doc1');
    render(<BoardCanvasSwitch boardId="b" />);
    await waitFor(() => expect(mockCanvas).toHaveBeenCalledWith({ id: 'doc1' }));
    expect(mockEditor).not.toHaveBeenCalled();
    mockForBoard = () => Promise.resolve(null);
    render(<BoardCanvasSwitch boardId="c" />);
    await waitFor(() => expect(mockEditor).toHaveBeenCalledWith({ boardId: 'c' }));
  });
});
