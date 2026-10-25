import { breakpoint } from '@/theme';
import {
  CAPTION_RESERVE,
  MASONRY_GAP,
  MASONRY_OUTER,
  clampAspect,
  columnWidth,
  columnsFor,
  distribute,
  toColumns,
} from './masonry-layout';

describe('columnsFor (prompt 60 §60.5: two on phones, three on tablets, never four)', () => {
  it.each([
    [360, 2],
    [390, 2],
    [430, 2],
    [breakpoint.md - 1, 2],
    [breakpoint.md, 3],
    [768, 3],
    [1024, 3],
    [1280, 3],
    [1920, 3],
  ])('%i wide gives %i columns', (width, columns) => {
    expect(columnsFor(width)).toBe(columns);
  });

  it('never returns four, at any width', () => {
    for (let w = 200; w <= 3000; w += 37) expect(columnsFor(w)).toBeLessThanOrEqual(3);
  });
});

describe('gutters (resolution R8: 16 outer, 12 gap)', () => {
  it('uses 16 outside and 12 between columns', () => {
    expect(MASONRY_OUTER).toBe(16);
    expect(MASONRY_GAP).toBe(12);
  });

  it('splits the width into equal columns that sum back to the row', () => {
    for (const [w, n] of [
      [360, 2],
      [390, 2],
      [768, 3],
      [1024, 3],
    ] as const) {
      const c = columnWidth(w, n);
      expect(c * n + MASONRY_GAP * (n - 1) + MASONRY_OUTER * 2).toBeCloseTo(w, 5);
    }
  });

  it('never goes negative on a tiny width', () => {
    expect(columnWidth(10, 3)).toBe(0);
  });
});

describe('clampAspect (3:4 to 4:3)', () => {
  it('keeps ratios inside the band', () => {
    expect(clampAspect(4, 3)).toBeCloseTo(4 / 3);
    expect(clampAspect(3, 4)).toBeCloseTo(3 / 4);
    expect(clampAspect(1, 1)).toBe(1);
    expect(clampAspect(5, 4)).toBeCloseTo(5 / 4);
    expect(clampAspect(4, 5)).toBeCloseTo(4 / 5);
  });

  it('clamps a 9:16 photograph to 3:4 and a 21:9 one to 4:3', () => {
    expect(clampAspect(9, 16)).toBeCloseTo(3 / 4);
    expect(clampAspect(21, 9)).toBeCloseTo(4 / 3);
  });

  it('gives a square for missing or broken sizes', () => {
    expect(clampAspect(0, 100)).toBe(1);
    expect(clampAspect(100, 0)).toBe(1);
    expect(clampAspect(Number.NaN, 5)).toBe(1);
    expect(clampAspect(-4, 3)).toBe(1);
  });
});

describe('distribute (shortest column first)', () => {
  const items = [
    { id: 'a', aspect: 3 / 4 }, // tall
    { id: 'b', aspect: 4 / 3 }, // wide
    { id: 'c', aspect: 1 },
    { id: 'd', aspect: 4 / 3 },
    { id: 'e', aspect: 3 / 4 },
    { id: 'f', aspect: 1 },
  ];

  it('places each item in the column with the least height so far', () => {
    const { placed } = distribute(items, 2, 100);
    // a (tall) goes left; b goes right; c goes right again (right is shorter); d goes left? check heights
    const col = placed.map((p) => p.column);
    expect(col[0]).toBe(0);
    expect(col[1]).toBe(1);
    // After a (133+12) and b (75+12) the right column is shorter, so c goes right.
    expect(col[2]).toBe(1);
  });

  it('keeps the bottom edge even (columns differ by less than the tallest tile)', () => {
    const { heights } = distribute(items, 2, 100);
    const tallest = 100 / (3 / 4) + MASONRY_GAP;
    expect(Math.abs(heights[0]! - heights[1]!)).toBeLessThan(tallest);
  });

  it('breaks ties to the left-most column and keeps server order inside a column', () => {
    const { placed } = distribute(
      [
        { id: '1', aspect: 1 },
        { id: '2', aspect: 1 },
        { id: '3', aspect: 1 },
      ],
      3,
      100,
    );
    expect(placed.map((p) => p.column)).toEqual([0, 1, 2]);
    const cols = toColumns(distribute(items, 2, 100).placed, 2);
    for (const c of cols) {
      const idx = c.map((p) => p.index);
      expect(idx).toEqual([...idx].sort((x, y) => x - y));
    }
  });

  it('accounts for the fixed caption reserve under every tile', () => {
    const bare = distribute([{ id: 'x', aspect: 1 }], 2, 100).heights[0]!;
    const withCaption = distribute([{ id: 'x', aspect: 1 }], 2, 100, CAPTION_RESERVE).heights[0]!;
    expect(withCaption - bare).toBe(CAPTION_RESERVE);
  });

  it('puts every item in exactly one column', () => {
    const cols = toColumns(distribute(items, 3, 100).placed, 3);
    expect(cols.flat()).toHaveLength(items.length);
    expect(new Set(cols.flat().map((p) => p.item.id)).size).toBe(items.length);
  });

  it('works at the four widths the phase tests (360, 390, 768, 1024)', () => {
    for (const w of [360, 390, 768, 1024]) {
      const n = columnsFor(w);
      const { placed } = distribute(items, n, columnWidth(w, n));
      expect(placed.every((p) => p.column >= 0 && p.column < n)).toBe(true);
    }
  });
});
