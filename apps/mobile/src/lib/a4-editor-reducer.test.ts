import type { CanvasDoc, ItemPlacement, LabelPlacement } from '@tatva/core';
import {
  changedPlacement,
  editorReducer,
  initialEditor,
  newPlacementId,
  type EditorAction,
  type EditorState,
} from './editor/reducer';
import {
  cropFromSide,
  dragWithSnap,
  handlesFor,
  isTap,
  newGuides,
  oneFingerIntent,
  resizeFromCorner,
  resizeFromSide,
  startsAtEdge,
  twoFingerIntent,
  zoomAround,
} from './editor/gestures';

/**
 * A4 phase 11.3 (A4-PLAN section 7, D-A4-25): every editor action with its undo and redo, the
 * history cap, and the gesture rules of prompt 62.3 as pure functions.
 */

const item = (id: string, x = 100, y = 100, w = 200, h = 100): ItemPlacement => ({
  id,
  kind: 'item',
  item_id: `item-${id}`,
  x,
  y,
  w,
  h,
  crop: null,
  keep_proportions: true,
  caption: true,
});
const label = (id: string): LabelPlacement => ({
  id,
  kind: 'label',
  text: 'Living room, Sector 56',
  font: 'spectral',
  size: 'title',
  colour: 'ink',
  align: 'left',
  x: 40,
  y: 500,
  w: 400,
  h: 42,
  caption: false,
});
const doc = (...placements: (ItemPlacement | LabelPlacement)[]): CanvasDoc => ({
  orientation: 'landscape',
  background: 'ivory',
  placements,
});
const run = (state: EditorState, ...actions: EditorAction[]) =>
  actions.reduce(editorReducer, state);
const ids = (s: EditorState) => s.doc.placements.map((p) => p.id).join('');

/** Applies the action, checks it changed the document, then that undo and redo restore it. */
function roundTrip(start: EditorState, action: EditorAction) {
  const after = editorReducer(start, action);
  expect(after.doc).not.toEqual(start.doc);
  expect(after.past).toHaveLength(start.past.length + 1);
  const undone = editorReducer(after, { type: 'undo' });
  expect(undone.doc).toEqual(start.doc);
  const redone = editorReducer(undone, { type: 'redo' });
  expect(redone.doc).toEqual(after.doc);
  return after;
}

describe('editor reducer (A4 11.3)', () => {
  const base = () =>
    run(initialEditor(doc(item('a'), item('b', 400, 300), item('c', 600, 50))), {
      type: 'selectOnly',
      id: 'a',
    });

  it('places a new placement, selects it, and undoes it', () => {
    const s = roundTrip(initialEditor(doc()), { type: 'place', placement: item('a') });
    expect(s.selected).toEqual(['a']);
    expect(s.revision).toBe(1);
  });

  it('selects one, toggles several in Select several, and deselects without history', () => {
    let s = base();
    expect(s.selected).toEqual(['a']);
    s = run(
      s,
      { type: 'setMulti', on: true },
      { type: 'select', id: 'b' },
      { type: 'select', id: 'c' },
    );
    expect(s.selected).toEqual(['a', 'b', 'c']);
    s = run(s, { type: 'select', id: 'b' });
    expect(s.selected).toEqual(['a', 'c']);
    s = run(s, { type: 'deselect' });
    expect(s.selected).toEqual([]);
    expect(s.past).toHaveLength(0);
    expect(run(s, { type: 'select', id: 'zz' }).selected).toEqual([]);
    s = run(
      base(),
      { type: 'setMulti', on: true },
      { type: 'select', id: 'b' },
      { type: 'setMulti', on: false },
    );
    expect(s.selected).toEqual(['a']);
  });

  it('moves the selection as one step and clamps to the pasteboard', () => {
    const s = roundTrip(base(), { type: 'move', ids: ['a'], dx: 30, dy: -20 });
    expect(s.doc.placements[0]).toMatchObject({ x: 130, y: 80 });
    const far = run(base(), { type: 'move', ids: ['a'], dx: 99_999, dy: 0 });
    expect(far.doc.placements[0]!.x).toBe(842 * 2 - 24);
    expect(run(base(), { type: 'move', ids: ['a'], dx: 0, dy: 0 }).past).toHaveLength(0);
  });

  it('sets a box (resize, list view Size and Move fields)', () => {
    const s = roundTrip(base(), { type: 'setBox', id: 'a', box: { x: 10, y: 20, w: 300, h: 150 } });
    expect(s.doc.placements[0]).toMatchObject({ x: 10, y: 20, w: 300, h: 150 });
    const same = run(base(), { type: 'setBox', id: 'a', box: { x: 100, y: 100, w: 200, h: 100 } });
    expect(same.past).toHaveLength(0);
  });

  it('crops without stretching: the box takes the visible aspect', () => {
    const s = roundTrip(base(), {
      type: 'crop',
      id: 'a',
      crop: { t: 0, r: 0.25, b: 0, l: 0.25 },
      imageAspect: 2,
    });
    const a = s.doc.placements[0] as ItemPlacement;
    expect(a.crop).toEqual({ t: 0, r: 0.25, b: 0, l: 0.25 });
    expect(a.h).toBeCloseTo(a.w);
    const reset = run(s, { type: 'crop', id: 'a', crop: null, imageAspect: 2 });
    expect((reset.doc.placements[0] as ItemPlacement).crop).toBeNull();
    expect(
      run(initialEditor(doc(label('l'))), { type: 'crop', id: 'l', crop: null, imageAspect: 1 })
        .past,
    ).toHaveLength(0);
  });

  it('arranges layers and does nothing at the top already', () => {
    expect(ids(roundTrip(base(), { type: 'arrange', action: 'front' }))).toBe('bca');
    expect(
      ids(
        roundTrip(run(base(), { type: 'selectOnly', id: 'c' }), {
          type: 'arrange',
          action: 'back',
        }),
      ),
    ).toBe('cab');
    expect(ids(roundTrip(base(), { type: 'arrange', action: 'forward' }))).toBe('bac');
    expect(
      ids(
        roundTrip(run(base(), { type: 'selectOnly', id: 'b' }), {
          type: 'arrange',
          action: 'backward',
        }),
      ),
    ).toBe('bac');
    const top = run(base(), { type: 'selectOnly', id: 'c' }, { type: 'arrange', action: 'front' });
    expect(top.past).toHaveLength(0);
    expect(
      run(initialEditor(doc(item('a'))), { type: 'arrange', action: 'front' }).past,
    ).toHaveLength(0);
  });

  it('aligns one to the page and several to each other', () => {
    const one = roundTrip(base(), { type: 'align', edge: 'centre', to: 'page' });
    expect(one.doc.placements[0]!.x).toBe(321);
    const several = run(base(), { type: 'setMulti', on: true }, { type: 'select', id: 'b' });
    const aligned = roundTrip(several, { type: 'align', edge: 'top', to: 'each' });
    expect(aligned.doc.placements.slice(0, 2).map((p) => p.y)).toEqual([100, 100]);
    const toPage = run(several, { type: 'align', edge: 'left', to: 'page' });
    expect(toPage.doc.placements.slice(0, 2).map((p) => p.x)).toEqual([0, 0]);
    expect(
      run(run(base(), { type: 'deselect' }), { type: 'align', edge: 'left', to: 'page' }).past,
    ).toHaveLength(0);
  });

  it('distributes three or more evenly, and not fewer', () => {
    const three = run(
      base(),
      { type: 'setMulti', on: true },
      { type: 'select', id: 'b' },
      { type: 'select', id: 'c' },
    );
    const s = roundTrip(three, { type: 'distribute', axis: 'x' });
    expect(s.doc.placements.find((p) => p.id === 'b')!.x).toBe(350);
    expect(run(base(), { type: 'distribute', axis: 'x' }).past).toHaveLength(0);
  });

  it('duplicates 16 down and right with new ids and selects the copies', () => {
    const s = roundTrip(base(), { type: 'duplicate', newIds: ['p_dup0000001'] });
    const copy = s.doc.placements.at(-1)!;
    expect(copy).toMatchObject({ id: 'p_dup0000001', x: 116, y: 116, item_id: 'item-a' });
    expect(s.selected).toEqual(['p_dup0000001']);
    expect(run(base(), { type: 'duplicate', newIds: [] }).past).toHaveLength(0);
  });

  it('removes from the page (labels too) and Undo brings it back', () => {
    const s = roundTrip(base(), { type: 'remove' });
    expect(ids(s)).toBe('bc');
    expect(s.selected).toEqual([]);
    const withLabel = run(initialEditor(doc(item('a'), label('l'))), {
      type: 'remove',
      ids: ['l'],
    });
    expect(ids(withLabel)).toBe('a');
    expect(run(run(base(), { type: 'deselect' }), { type: 'remove' }).past).toHaveLength(0);
  });

  it('resets size around the centre and drops the crop', () => {
    const cropped = run(base(), {
      type: 'crop',
      id: 'a',
      crop: { t: 0.1, r: 0, b: 0, l: 0 },
      imageAspect: 2,
    });
    const s = roundTrip(cropped, { type: 'resetSize', id: 'a', aspect: 2 });
    const a = s.doc.placements[0] as ItemPlacement;
    expect(a.crop).toBeNull();
    expect(a.w).toBeCloseTo(336.8);
    expect(a.x + a.w / 2).toBeCloseTo(200);
  });

  it('switches keep proportions and captions', () => {
    const s = roundTrip(base(), { type: 'setKeepProportions', id: 'a', on: false });
    expect((s.doc.placements[0] as ItemPlacement).keep_proportions).toBe(false);
    const c = roundTrip(base(), { type: 'setCaption', id: 'a', on: false });
    expect(c.doc.placements[0]!.caption).toBe(false);
    expect(run(base(), { type: 'setCaption', id: 'a', on: true }).past).toHaveLength(0);
  });

  it('edits a label', () => {
    const s = roundTrip(initialEditor(doc(label('l'))), {
      type: 'editLabel',
      id: 'l',
      fields: {
        text: 'Floor and wall',
        font: 'plex',
        size: 'eyebrow',
        colour: 'bronze',
        align: 'centre',
      },
    });
    expect(s.doc.placements[0]).toMatchObject({
      text: 'Floor and wall',
      font: 'plex',
      size: 'eyebrow',
    });
  });

  it('changes the background and the orientation, keeping top-start corners', () => {
    expect(
      roundTrip(base(), { type: 'setBackground', background: 'charcoal' }).doc.background,
    ).toBe('charcoal');
    expect(run(base(), { type: 'setBackground', background: 'ivory' }).past).toHaveLength(0);
    const s = roundTrip(base(), { type: 'setOrientation', orientation: 'portrait' });
    expect(s.doc.orientation).toBe('portrait');
    expect(s.doc.placements.find((p) => p.id === 'c')).toMatchObject({ x: 600, y: 50 });
  });

  it('caps the history at the undo limit and clears redo on a new change', () => {
    let s = initialEditor(doc(item('a')), 3);
    s = run(s, { type: 'selectOnly', id: 'a' });
    for (let i = 0; i < 5; i++) s = run(s, { type: 'move', ids: ['a'], dx: 1, dy: 0 });
    expect(s.past).toHaveLength(3);
    s = run(s, { type: 'undo' }, { type: 'undo' });
    expect(s.future).toHaveLength(2);
    s = run(s, { type: 'move', ids: ['a'], dx: 5, dy: 0 });
    expect(s.future).toHaveLength(0);
    expect(run(initialEditor(doc()), { type: 'undo' }).past).toHaveLength(0);
    expect(run(initialEditor(doc()), { type: 'redo' }).future).toHaveLength(0);
  });

  it('flashes the placement an undo changed', () => {
    const s = run(base(), { type: 'move', ids: ['a'], dx: 10, dy: 0 }, { type: 'undo' });
    expect(s.flash).toBe('a');
    expect(changedPlacement(doc(item('a')), doc(item('a'), item('b')))).toBe('b');
    expect(changedPlacement(doc(item('a'), item('b')), doc(item('a')))).toBe('b');
    expect(changedPlacement(doc(item('a')), doc(item('a')))).toBeNull();
  });

  it('loads and replaces documents, clearing history', () => {
    const moved = run(base(), { type: 'move', ids: ['a'], dx: 10, dy: 0 });
    const replaced = run(moved, { type: 'replace', doc: doc(item('z')) });
    expect(ids(replaced)).toBe('z');
    expect(replaced.past).toHaveLength(0);
    expect(replaced.revision).toBe(moved.revision);
    const loaded = run(moved, { type: 'load', doc: doc(), undoLimit: 7 });
    expect(loaded.undoLimit).toBe(7);
    expect(loaded.revision).toBe(0);
  });

  it('makes placement ids in the server format', () => {
    expect(newPlacementId()).toMatch(/^p_[0-9a-z]{10}$/);
    expect(newPlacementId(() => 0)).toBe('p_0000000000');
  });
});

describe('gesture rules (prompt 62.3)', () => {
  it('treats a drag under 4 points as a tap', () => {
    expect(isTap(2, 2)).toBe(true);
    expect(isTap(3, 3)).toBe(false);
  });

  it('ignores canvas touches that start 24 points from the edge', () => {
    expect(startsAtEdge(10, 300, 390, 700)).toBe(true);
    expect(startsAtEdge(200, 300, 390, 700)).toBe(false);
    expect(startsAtEdge(380, 300, 390, 700)).toBe(true);
  });

  it('one finger moves an item or pans; two fingers zoom unless they start on the selected item', () => {
    expect(oneFingerIntent(true)).toBe('move-item');
    expect(oneFingerIntent(false)).toBe('pan');
    expect(twoFingerIntent(true)).toBe('resize-item');
    expect(twoFingerIntent(false)).toBe('zoom');
  });

  it('shows only corner handles on a small item', () => {
    expect(handlesFor(60, 200)).toEqual(['nw', 'ne', 'se', 'sw']);
    expect(handlesFor(120, 120)).toHaveLength(8);
  });

  it('resizes from a corner keeping proportions and the opposite corner still', () => {
    const r = resizeFromCorner({ x: 100, y: 100, w: 200, h: 100 }, 'se', 100, 0);
    expect(r).toEqual({ x: 100, y: 100, w: 300, h: 150 });
    const nw = resizeFromCorner({ x: 100, y: 100, w: 200, h: 100 }, 'nw', 50, 0);
    expect(nw.x + nw.w).toBe(300);
    expect(nw.y + nw.h).toBeCloseTo(200);
    expect(resizeFromCorner({ x: 0, y: 0, w: 20, h: 10 }, 'se', -100, 0).w).toBe(8);
  });

  it('resizes notes and labels by one side, and crops images by a side', () => {
    expect(resizeFromSide({ x: 0, y: 0, w: 200, h: 100 }, 'e', 72, 0)).toEqual({
      x: 0,
      y: 0,
      w: 272,
      h: 100,
    });
    expect(resizeFromSide({ x: 50, y: 0, w: 200, h: 100 }, 'w', 50, 0)).toEqual({
      x: 100,
      y: 0,
      w: 150,
      h: 100,
    });
    expect(resizeFromSide({ x: 0, y: 50, w: 200, h: 100 }, 'n', 0, 20)).toEqual({
      x: 0,
      y: 70,
      w: 200,
      h: 80,
    });
    expect(resizeFromSide({ x: 0, y: 0, w: 200, h: 100 }, 'se', 5, 5)).toEqual({
      x: 0,
      y: 0,
      w: 200,
      h: 100,
    });
    const c = cropFromSide({ x: 0, y: 0, w: 200, h: 100 }, null, 'e', -50, 0);
    expect(c.crop.r).toBeCloseTo(0.25);
    expect(c.box).toMatchObject({ x: 0, w: 150, h: 100 });
    const top = cropFromSide({ x: 0, y: 0, w: 200, h: 100 }, null, 'n', 0, 10);
    expect(top.crop.t).toBeCloseTo(0.1);
    expect(top.box.y).toBeCloseTo(10);
  });

  it('snaps a drag and reports guides once each', () => {
    const r = dragWithSnap({ x: 300, y: 300, w: 100, h: 50 }, 68, 0, 'landscape', [], 1, true);
    expect(r.dx).toBe(71);
    expect(r.guides).toContainEqual({ axis: 'x', at: 421 });
    expect(
      dragWithSnap({ x: 300, y: 300, w: 100, h: 50 }, 68, 0, 'landscape', [], 1, false),
    ).toEqual({
      dx: 68,
      dy: 0,
      guides: [],
      spacing: null,
    });
    expect(
      newGuides(
        [{ axis: 'x', at: 421 }],
        [
          { axis: 'x', at: 421 },
          { axis: 'y', at: 24 },
        ],
      ),
    ).toEqual([{ axis: 'y', at: 24 }]);
  });

  it('zooms around the fingers', () => {
    expect(zoomAround(1, { x: 0, y: 0 }, { x: 100, y: 100 }, 2)).toEqual({ x: -100, y: -100 });
  });
});
