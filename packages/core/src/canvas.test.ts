import { describe, expect, it } from 'vitest';
import {
  PAGE,
  alignBoxes,
  alignToPage,
  arrange,
  boundsOf,
  boxForCrop,
  clampInsets,
  clampToPasteboard,
  cleanCanvas,
  cropToAspect,
  croppedAspect,
  defaultBox,
  distribute,
  duplicateBox,
  emptyCanvas,
  equalSpacing,
  fitScale,
  isOutsidePage,
  positionPhrase,
  presentedPlacements,
  reorient,
  resizeProportional,
  scaleAroundCentre,
  snapMove,
  snapTolerance,
  zoomPercent,
  type CanvasDoc,
  type ItemPlacement,
} from './canvas';

const item = (
  id: string,
  x: number,
  y: number,
  w = 100,
  h = 100,
  itemId = `i-${id}`,
): ItemPlacement => ({
  id,
  kind: 'item',
  item_id: itemId,
  x,
  y,
  w,
  h,
  crop: null,
  keep_proportions: true,
  caption: true,
});

describe('page model', () => {
  it('uses A4 page units in both orientations', () => {
    expect(PAGE.landscape).toEqual({ w: 842, h: 595 });
    expect(PAGE.portrait).toEqual({ w: 595, h: 842 });
    expect(emptyCanvas()).toEqual({
      orientation: 'landscape',
      background: 'ivory',
      placements: [],
    });
  });

  it('fits the page in the view with a 16 point margin', () => {
    const s = fitScale(390, 600, 'landscape');
    expect(s).toBeCloseTo((390 - 32) / 842);
    expect(zoomPercent(s)).toBe(43);
    expect(fitScale(390, 600, 'portrait')).toBeCloseTo((390 - 32) / 595);
  });

  it('knows when a box is entirely off the page', () => {
    expect(isOutsidePage({ x: 850, y: 10, w: 50, h: 50 }, 'landscape')).toBe(true);
    expect(isOutsidePage({ x: -60, y: 10, w: 50, h: 50 }, 'landscape')).toBe(true);
    expect(isOutsidePage({ x: 820, y: 10, w: 50, h: 50 }, 'landscape')).toBe(false);
    expect(isOutsidePage({ x: 700, y: 10, w: 50, h: 50 }, 'portrait')).toBe(true);
  });

  it('clamps size and keeps part of a box on the pasteboard', () => {
    const c = clampToPasteboard({ x: 5000, y: -5000, w: 1, h: 99999 }, 'landscape');
    expect(c.w).toBe(8);
    expect(c.h).toBe(842 * 4);
    expect(c.x).toBe(842 * 2 - 24);
    expect(c.y).toBe(-595 - 842 * 4 + 24);
  });

  it('measures bounds', () => {
    expect(boundsOf([])).toEqual({ x: 0, y: 0, w: 0, h: 0 });
    expect(boundsOf([item('a', 10, 20), item('b', 200, 50, 50, 300)])).toEqual({
      x: 10,
      y: 20,
      w: 240,
      h: 330,
    });
  });
});

describe('snap guides', () => {
  it('snaps to the page centre and reports the guide', () => {
    const r = snapMove({ x: 368, y: 100, w: 100, h: 100 }, 'landscape', [], 6);
    expect(r.dx).toBe(3);
    expect(r.guides).toContainEqual({ axis: 'x', at: 421 });
  });

  it('snaps to the 24 unit margin and to another item edge', () => {
    const m = snapMove({ x: 27, y: 300, w: 50, h: 50 }, 'landscape', [], 6);
    expect(m.dx).toBe(-3);
    const o = snapMove(
      { x: 300, y: 205, w: 50, h: 50 },
      'landscape',
      [item('b', 600, 100, 80, 102)],
      6,
    );
    expect(o.dy).toBe(-3);
    expect(o.guides).toContainEqual({ axis: 'y', at: 202 });
  });

  it('does not snap beyond the tolerance', () => {
    const r = snapMove({ x: 300, y: 320, w: 50, h: 40 }, 'landscape', [], 6);
    expect(r).toEqual({ dx: 0, dy: 0, guides: [] });
  });

  it('turns screen points into page units at the zoom', () => {
    expect(snapTolerance(0.5)).toBe(12);
    expect(snapTolerance(2)).toBe(3);
  });

  it('finds equal spacing between two neighbours', () => {
    const others = [item('a', 0, 0, 100, 50), item('c', 300, 0, 100, 50)];
    expect(equalSpacing({ x: 150, y: 0, w: 100, h: 50 }, others, 'x', 2)).toBe(50);
    expect(equalSpacing({ x: 120, y: 0, w: 100, h: 50 }, others, 'x', 2)).toBeNull();
  });
});

describe('align and distribute', () => {
  it('aligns one box to each page edge and centre', () => {
    const b = item('a', 100, 100, 100, 50);
    expect(alignToPage(b, 'left', 'landscape').x).toBe(0);
    expect(alignToPage(b, 'centre', 'landscape').x).toBe(371);
    expect(alignToPage(b, 'right', 'landscape').x).toBe(742);
    expect(alignToPage(b, 'top', 'landscape').y).toBe(0);
    expect(alignToPage(b, 'middle', 'landscape').y).toBe(272.5);
    expect(alignToPage(b, 'bottom', 'landscape').y).toBe(545);
    expect(alignToPage(b, 'left', 'landscape').id).toBe('a');
  });

  it('aligns several boxes to each other', () => {
    const out = alignBoxes([item('a', 10, 0, 100), item('b', 300, 50, 50)], 'right');
    expect(out.map((b) => b.x + b.w)).toEqual([350, 350]);
    const top = alignBoxes([item('a', 10, 40), item('b', 300, 90)], 'top');
    expect(top.map((b) => b.y)).toEqual([40, 40]);
  });

  it('distributes three or more with equal gaps, keeping the ends', () => {
    const out = distribute(
      [item('a', 0, 0, 100), item('c', 500, 0, 100), item('b', 120, 0, 100)],
      'x',
    );
    expect(out.find((b) => b.id === 'a')!.x).toBe(0);
    expect(out.find((b) => b.id === 'b')!.x).toBe(250);
    expect(out.find((b) => b.id === 'c')!.x).toBe(500);
    const two = [item('a', 0, 0), item('b', 10, 0)];
    expect(distribute(two, 'x')).toBe(two);
  });
});

describe('placing, sizing, cropping', () => {
  it('places at 40 percent of the page width, centred, inside the page', () => {
    expect(defaultBox(2, 'landscape')).toEqual({ x: 252.6, y: 213.3, w: 336.8, h: 168.4 });
    const tall = defaultBox(0.5, 'portrait', { x: 0, y: 0 });
    expect(tall).toEqual({ x: 0, y: 0, w: 119, h: 238 });
    expect(defaultBox(Number.NaN, 'landscape').w).toBeCloseTo(336.8);
  });

  it('duplicates 16 units down and right', () => {
    expect(duplicateBox(item('a', 10, 20))).toMatchObject({ x: 26, y: 36, id: 'a' });
  });

  it('resizes keeping proportions and scales around the centre', () => {
    expect(resizeProportional(item('a', 0, 0, 200, 100), 100)).toMatchObject({ w: 100, h: 50 });
    expect(resizeProportional(item('a', 0, 0, 200, 100), 1).w).toBe(8);
    const big = scaleAroundCentre(item('a', 100, 100, 100, 100), 1.1);
    expect(big.x).toBeCloseTo(95);
    expect(big.w).toBeCloseTo(110);
  });

  it('crops to an aspect without stretching and keeps 10 percent visible', () => {
    const c = cropToAspect(2, 1);
    expect(c).toEqual({ t: 0, b: 0, l: 0.25, r: 0.25 });
    expect(croppedAspect(2, c)).toBeCloseTo(1);
    const tall = cropToAspect(0.5, 1);
    expect(croppedAspect(0.5, tall)).toBeCloseTo(1);
    const clamped = clampInsets({ t: 0.8, b: 0.8, l: -1, r: Number.NaN });
    expect(clamped).toMatchObject({ t: 0.8, l: 0, r: 0 });
    expect(clamped.b).toBeCloseTo(0.1);
    expect(boxForCrop(item('a', 0, 0, 200, 200), 2, c).h).toBeCloseTo(200);
    expect(boxForCrop(item('a', 0, 0, 200, 200), 2, null).h).toBeCloseTo(100);
  });
});

describe('layer order', () => {
  const list = [item('a', 0, 0), item('b', 0, 0), item('c', 0, 0), item('d', 0, 0)];
  const ids = (l: { id: string }[]) => l.map((p) => p.id).join('');

  it('brings forward, sends backward, to front and to back', () => {
    expect(ids(arrange(list, ['b'], 'forward'))).toBe('acbd');
    expect(ids(arrange(list, ['c'], 'backward'))).toBe('acbd');
    expect(ids(arrange(list, ['a'], 'front'))).toBe('bcda');
    expect(ids(arrange(list, ['d', 'b'], 'back'))).toBe('bdac');
    expect(ids(arrange(list, ['d'], 'forward'))).toBe('abcd');
    expect(ids(arrange(list, ['zz'], 'front'))).toBe('abcd');
  });
});

describe('server checks and presenting', () => {
  const doc: CanvasDoc = {
    orientation: 'landscape',
    background: 'ivory',
    placements: [
      item('a', 10, 10, 100, 100, 'i1'),
      item('b', 20, 20, 100, 100, 'gone'),
      { ...item('c', 9999, 0, 100, 100, 'i2'), crop: { t: 2, r: 0, b: 0, l: 0 } },
      {
        id: 'p_label00001',
        kind: 'label',
        text: 'Living room',
        font: 'spectral',
        size: 'title',
        colour: 'ink',
        align: 'left',
        caption: false,
        x: 50,
        y: 500,
        w: 300,
        h: 40,
      },
    ],
  };

  it('drops placements of items no longer on the board and clamps the rest', () => {
    const { doc: clean, dropped } = cleanCanvas(doc, new Set(['i1', 'i2']));
    expect(dropped).toBe(1);
    expect(clean.placements.map((p) => p.id)).toEqual(['a', 'c', 'p_label00001']);
    const c = clean.placements[1] as ItemPlacement;
    expect(c.x).toBe(842 * 2 - 24);
    expect(c.crop).toEqual({ t: 0.9, r: 0, b: 0, l: 0 });
  });

  it('presents only what is on the page, in layer order', () => {
    expect(presentedPlacements(doc).map((p) => p.id)).toEqual(['a', 'b', 'p_label00001']);
  });

  it('keeps top-start corners when the orientation changes and counts what fell outside', () => {
    const wide: CanvasDoc = { ...doc, placements: [item('a', 700, 10, 100, 100, 'i1')] };
    const r = reorient(wide, 'portrait');
    expect(r.doc.placements[0]).toMatchObject({ x: 700, y: 10 });
    expect(r.outside).toBe(1);
  });

  it('describes a position in words', () => {
    expect(positionPhrase({ x: 700, y: 10, w: 100, h: 100 }, 'landscape')).toBe(
      'Top right of the page',
    );
    expect(positionPhrase({ x: 371, y: 247, w: 100, h: 100 }, 'landscape')).toBe(
      'Centre of the page',
    );
    expect(positionPhrase({ x: 10, y: 250, w: 100, h: 100 }, 'landscape')).toBe(
      'Middle left of the page',
    );
    expect(positionPhrase({ x: 900, y: 10, w: 10, h: 10 }, 'landscape')).toBe('Outside the page');
  });
});
