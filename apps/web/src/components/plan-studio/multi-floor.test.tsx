// @vitest-environment jsdom
import { DEFAULT_BRIEF, generatePlansMultiFloor, rectSite } from '@tatva/design';
import type { PlanBrief, PlanSite } from '@tatva/contracts';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it } from 'vitest';
import { BriefWizard, ENGINE_LABEL, HOME_SCORE_NOTE, VariantScore } from './BriefWizard';
import {
  DUPLEX_NEEDS_ONE_KITCHEN,
  floorsProblem,
  FloorsStep,
  plotFloorLimit,
  withFloorSummary,
} from './FloorsStep';

/** DS-021: the Floors step, per-floor rooms and per-floor layout cards. */

const house: PlanBrief = {
  ...DEFAULT_BRIEF,
  home: 'independent_house',
  plot_width_mm: 9_000,
  plot_depth_mm: 15_000,
};
const floor = (bedrooms: number, bathrooms: number, kitchen: 'closed' | 'open' | 'none') => ({
  bedrooms,
  bathrooms,
  kitchen,
  extras: [],
});

describe('Floors step', () => {
  it('offers one floor, G+1 and duplex, with G+2 behind "More floors"', () => {
    const html = renderToStaticMarkup(<FloorsStep brief={house} site={null} onChange={() => {}} />);
    expect(html).toContain('One floor');
    expect(html).toContain('G+1 (two floors)');
    expect(html).toContain('Duplex');
    expect(html).toContain('More floors');
    expect(html).not.toContain('G+2 (three floors)');
  });

  it('a duplex keeps its stair inside and says why the other choices are unavailable', () => {
    const b: PlanBrief = {
      ...house,
      kind: 'duplex',
      stair: 'internal',
      floors: [floor(1, 1, 'closed'), floor(2, 2, 'none')],
    };
    const html = renderToStaticMarkup(<FloorsStep brief={b} site={null} onChange={() => {}} />);
    expect(html).toContain('A duplex has its stair inside the home.');
    expect(html.match(/disabled=""/g)?.length).toBeGreaterThanOrEqual(2);
  });

  it('explains a duplex with two kitchens in plain words', () => {
    expect(
      floorsProblem({
        ...house,
        kind: 'duplex',
        floors: [floor(1, 1, 'closed'), floor(1, 1, 'open')],
      }),
    ).toBe(DUPLEX_NEEDS_ONE_KITCHEN);
    expect(
      floorsProblem({
        ...house,
        kind: 'duplex',
        floors: [floor(1, 1, 'closed'), floor(2, 2, 'none')],
      }),
    ).toBeNull();
  });

  it("shows the plot's floor limit with its source and disables what goes over it", () => {
    const site: PlanSite = {
      ...rectSite(12_000, 20_000, 'user'),
      rule_set: {
        kind: 'custom',
        setbacks_mm: { front: 1_000, rear: 1_000, side: 1_000 },
        ground_coverage_pct: null,
        far: null,
        max_height_mm: null,
        max_floors: 1,
      },
    };
    expect(plotFloorLimit(site)!.value).toBe(1);
    const html = renderToStaticMarkup(<FloorsStep brief={house} site={site} onChange={() => {}} />);
    expect(html).toContain('Your plot&#x27;s rules allow 1 floor (screening; Your numbers');
  });

  it('writes the home totals as the top-level summary', () => {
    const b = withFloorSummary({ ...house, floors: [floor(2, 2, 'open'), floor(3, 3, 'none')] });
    expect([b.bedrooms, b.bathrooms, b.kitchen]).toEqual([4, 4, 'open']);
  });
});

describe('multi-floor layout card', () => {
  it('shows the whole-home score, the stacking reason, notes and the ground-floor Vastu line', () => {
    const res = generatePlansMultiFloor({
      brief: {
        ...house,
        facing: 'east',
        vastu: true,
        floors: [floor(2, 2, 'closed'), floor(2, 2, 'closed')],
      },
      site: null,
    });
    if (!res.ok) throw new Error(res.reason);
    const v = res.variants[0]!;
    const html = renderToStaticMarkup(<VariantScore variant={v} vastuAsked />);
    expect(html).toContain(`Score ${v.score} out of 100`);
    expect(html).toContain(HOME_SCORE_NOTE.split(' (')[0]!.replace(/'/g, '&#x27;'));
    expect(html).toMatch(/wet room/);
    expect(html).toContain('Note: Walls above are not checked for structure');
    expect(html).toContain('Checked on the ground floor only.');
  });
});

describe('brief wizard with floors', () => {
  let root: Root | null = null;
  let host: HTMLDivElement | null = null;
  afterEach(() => {
    act(() => root?.unmount());
    host?.remove();
    root = null;
  });
  const click = (text: string) => {
    const b = [...host!.querySelectorAll('button')].find((x) => x.textContent === text);
    if (!b) throw new Error(`No button ${text}`);
    act(() => b.click());
  };

  it('walks a G+1 to per-floor cards with real stages per floor', () => {
    (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
    host = document.createElement('div');
    document.body.append(host);
    root = createRoot(host);
    act(() => root!.render(<BriefWizard onCancel={() => {}} onDone={() => {}} />));
    click('Next'); // DS-044: Describe comes first
    click('Independent house');
    click('Next');
    expect(host.textContent).toContain('3. Floors');
    click('G+1 (two floors)');
    click('More floors');
    expect(host.textContent).toContain('Tatva lays out up to three floors.');
    click('Next');
    expect(host.querySelector('legend')!.textContent).toBe('Ground floor');
    expect(host.textContent).toContain('First floor');
    click('Next');
    click('Next');
    click('Next');
    expect(host.textContent).toContain(
      'Homes on two or three floors always use the new layout engine',
    );
    click('Generate layouts');
    expect(host.textContent).toContain('Placing the stair on every floor (layout A)');
    expect(host.textContent).toContain('(layout A, first floor)');
    expect(host.textContent).toContain(ENGINE_LABEL);
    expect(host.querySelectorAll('svg[aria-label*="Ground floor"]').length).toBeGreaterThan(0);
    expect(host.querySelectorAll('svg[aria-label*="First floor"]').length).toBeGreaterThan(0);
    expect(host.textContent).not.toMatch(/\d+%/);
  });
});
