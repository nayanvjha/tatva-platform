// @vitest-environment jsdom
import { CEILING_MAX_MM, CEILING_MIN_MM, rotateReading, type PlanReading } from '@tatva/design';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, it, vi } from 'vitest';
import { parseCeilingInput } from './CeilingHeightField';
import { leanWords, ReadingTurnStep } from './ReadingTurnStep';

/** G-21 and G-22 gaps: the rotate step for a read drawing, and the ceiling height field's parsing. */
const box = (): PlanReading => ({
  source: 'dxf',
  mm_per_unit: 1,
  walls: [
    { a: { x: 0, y: 0 }, b: { x: 4000, y: 0 }, thickness: 230, confidence: 0.9 },
    { a: { x: 4000, y: 0 }, b: { x: 4000, y: 3000 }, thickness: 230, confidence: 0.9 },
    { a: { x: 4000, y: 3000 }, b: { x: 0, y: 3000 }, thickness: 230, confidence: 0.9 },
    { a: { x: 0, y: 3000 }, b: { x: 0, y: 0 }, thickness: 230, confidence: 0.9 },
  ],
  openings: [],
  labels: [],
  warnings: [],
});

describe('rotate step words', () => {
  it('says straight, leaning or nothing read', () => {
    expect(leanWords(0)).toBe('The walls run straight along the sheet.');
    expect(leanWords(-7.94)).toBe(
      'The main walls lean by about 7.9 degrees from the sheet. Straighten turns them square to it.',
    );
    expect(leanWords(null)).toMatch(/No walls/);
  });
});

describe('ReadingTurnStep', () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const mount = (reading: PlanReading, onUse: (r: PlanReading) => void) => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    act(() =>
      root.render(
        <ReadingTurnStep reading={reading} name="plan.dxf" onUse={onUse} onCancel={() => {}} />,
      ),
    );
    const button = (t: string) =>
      [...host.querySelectorAll('button')].find((b) => b.textContent === t);
    return { host, button };
  };

  it('offers Straighten for a leaning drawing and places the straightened reading', () => {
    const onUse = vi.fn();
    const { button } = mount(rotateReading(box(), 10), onUse);
    act(() => button('Straighten')!.click());
    expect(button('Straighten')).toBeUndefined();
    act(() => button('Use this drawing')!.click());
    const placed = onUse.mock.calls[0]![0] as PlanReading;
    for (const w of placed.walls)
      expect(Math.min(Math.abs(w.b.x - w.a.x), Math.abs(w.b.y - w.a.y))).toBeLessThan(1e-6);
  });

  it('turns a straight drawing a quarter at a time and has no Straighten', () => {
    const onUse = vi.fn();
    const { button } = mount(box(), onUse);
    expect(button('Straighten')).toBeUndefined();
    act(() => button('Turn right 90 degrees')!.click());
    act(() => button('Use this drawing')!.click());
    expect(onUse.mock.calls[0]![0]).toEqual(rotateReading(box(), 90));
  });
});

describe('ceiling height input', () => {
  it('empty is the plan height, lengths in any unit, bounds from the contract', () => {
    expect(parseCeilingInput('  ')).toEqual({ ok: true, mm: null });
    expect(parseCeilingInput('2700')).toEqual({ ok: true, mm: 2700 });
    expect(parseCeilingInput('2.7 m')).toEqual({ ok: true, mm: 2700 });
    expect(parseCeilingInput(String(CEILING_MIN_MM))).toEqual({ ok: true, mm: CEILING_MIN_MM });
    expect(parseCeilingInput(String(CEILING_MAX_MM))).toEqual({ ok: true, mm: CEILING_MAX_MM });
    expect(parseCeilingInput(String(CEILING_MIN_MM - 1)).ok).toBe(false);
    expect(parseCeilingInput(String(CEILING_MAX_MM + 1)).ok).toBe(false);
    expect(parseCeilingInput('tall')).toEqual({
      ok: false,
      message: 'Type a height such as 2700, 2.7 m or 9 ft.',
    });
  });
});
