// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  applyPlanCommands,
  createBlankPlan,
  facingForNorth,
  rectSite,
  SITE_RULES_VERSION,
  siteFacing,
} from '@tatva/design';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it } from 'vitest';
import { SiteDrawing } from './canvas/SiteLayer';
import { siteSetupCommands } from './SitePanel';
import { ResultStep, SiteSetup, type SiteSetupResult } from './SiteSetup';
import { emptySiteForm, formFromSite, shapeFromForm, siteFromForm } from './site-form';

/** DS-018: the plot setup screen's form rules, conversions and copy. */

const BANNED = /\b(approved|approval|compliant|compliance|sanctioned|sanction|passes)\b/i;

describe('plot setup form (DS-018)', () => {
  it('a rectangle in metres or feet becomes a site; bad lengths name their field', () => {
    const m = shapeFromForm(emptySiteForm('metric'), 'metric');
    expect(m.ok && m.value.plot[2]).toEqual({ x_mm: 9_000, y_mm: 12_000 });
    const ft = shapeFromForm(emptySiteForm('imperial'), 'imperial');
    expect(ft.ok && ft.value.plot[1]!.x_mm).toBe(9_144);
    const bad = shapeFromForm({ ...emptySiteForm('metric'), width: 'wide' }, 'metric');
    expect(bad).toMatchObject({ ok: false, field: 'width' });
  });

  it('edges and turns, and corners, make polygons; a crossing outline is refused', () => {
    const t = shapeFromForm({ ...emptySiteForm('metric'), shape: 'turns' }, 'metric');
    expect(t.ok && t.value.plot).toHaveLength(4);
    const c = shapeFromForm(
      {
        ...emptySiteForm('metric'),
        shape: 'corners',
        corners: [
          { x: '0', y: '0' },
          { x: '12 m', y: '0' },
          { x: '12 m', y: '6 m' },
          { x: '6 m', y: '6 m' },
          { x: '6 m', y: '12 m' },
          { x: '0', y: '12 m' },
        ],
      },
      'metric',
    );
    expect(c.ok && c.value.plot).toHaveLength(6);
    const x = shapeFromForm(
      {
        ...emptySiteForm('metric'),
        shape: 'corners',
        corners: [
          { x: '0', y: '0' },
          { x: '9 m', y: '9 m' },
          { x: '9 m', y: '0' },
          { x: '0', y: '9 m' },
        ],
      },
      'metric',
    );
    expect(x.ok).toBe(false);
  });

  it('orientation defaults to "I don\'t know" and then sets no north', () => {
    const f = emptySiteForm('metric');
    expect(f.orientation).toBe('unknown');
    const r = siteFromForm({ ...f, roads: { 0: '9 m' } }, 'metric');
    expect(r.ok && r.value.north).toBeNull();
  });

  it('the road side answer sets north for the entrance edge; north stays a person source', () => {
    const r = siteFromForm(
      {
        ...emptySiteForm('metric'),
        roads: { 0: '9 m' },
        entrance: 0,
        orientation: 'road',
        roadFacing: 'east',
      },
      'metric',
    );
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value.north).toEqual({ bearing_deg: 270, source: 'user', note: null });
    expect(siteFacing(r.value)).toMatchObject({ facing: 'east' });
    expect(facingForNorth(270)).toBe('east');
  });

  it('custom numbers are bounded with a message under the field; city is unavailable', () => {
    const base = { ...emptySiteForm('metric'), rules: 'custom' as const, front: '3 m' };
    expect(siteFromForm({ ...base, coverage: '120' }, 'metric')).toMatchObject({
      ok: false,
      field: 'coverage',
    });
    expect(siteFromForm({ ...base, far: '11' }, 'metric')).toMatchObject({
      ok: false,
      field: 'far',
    });
    expect(siteFromForm({ ...base, front: '60 m' }, 'metric')).toMatchObject({
      ok: false,
      field: 'front',
    });
    const ok = siteFromForm({ ...base, coverage: '60', far: '1.8' }, 'metric');
    expect(ok.ok && ok.value.site.rule_set).toMatchObject({
      kind: 'custom',
      setbacks_mm: { front: 3_000, rear: 0, side: 0 },
      ground_coverage_pct: 60,
      far: 1.8,
    });
    expect(siteFromForm({ ...base, rules: 'city' }, 'metric')).toMatchObject({
      ok: false,
      field: 'rules',
    });
    expect(siteFromForm({ ...base, rules: 'city', cityId: 'pune' }, 'metric')).toMatchObject({
      ok: false,
      field: 'rules',
    });
  });

  it('BF-197: the Gurugram set can be chosen; its rows give the setbacks, and it reopens', () => {
    const f = {
      ...emptySiteForm('metric'),
      roads: { 0: '9 m' },
      rules: 'city' as const,
      cityId: 'in-hr-gurugram-hbc-2017',
    };
    const r = siteFromForm(f, 'metric');
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value.site.rule_set).toEqual({
      kind: 'city',
      id: 'in-hr-gurugram-hbc-2017',
      version: SITE_RULES_VERSION,
    });
    const back = formFromSite(r.value.site, null, 'metric');
    expect(back).toMatchObject({ rules: 'city', cityId: 'in-hr-gurugram-hbc-2017', front: '' });
  });

  it('a stored site opens in the form and comes back the same', () => {
    const r = siteFromForm(
      {
        ...emptySiteForm('metric'),
        roads: { 0: '9 m' },
        entrance: 0,
        rules: 'national',
        front: '3 m',
        rear: '1.5 m',
        side: '1 m',
      },
      'metric',
    );
    if (!r.ok) throw new Error(r.error);
    const again = siteFromForm(formFromSite(r.value.site, r.value.north, 'metric'), 'metric');
    expect(again.ok && again.value.site).toEqual(r.value.site);
  });

  it('applying the setup is one step: set_site, and set_north only when it changed', () => {
    const plan = createBlankPlan('p');
    const r: SiteSetupResult = { site: rectSite(9_000, 12_000, 'user'), north: null };
    expect(siteSetupCommands(plan, r).map((c) => c.type)).toEqual(['set_site']);
    const withNorth = { ...r, north: { bearing_deg: 90, source: 'user' as const, note: null } };
    const next = applyPlanCommands(plan, siteSetupCommands(plan, withNorth));
    expect(next.north?.bearing_deg).toBe(90);
    expect(next.facing).toBe('west');
  });
});

describe('plot setup screen', () => {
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

  it('walks shape, roads, orientation, rules and result by buttons alone', () => {
    (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
    host = document.createElement('div');
    document.body.append(host);
    let done: SiteSetupResult | null = null;
    root = createRoot(host);
    act(() =>
      root!.render(<SiteSetup units="metric" onCancel={() => {}} onDone={(r) => (done = r)} />),
    );
    click('Next');
    // Roads: the list alternative to clicking the drawing.
    const road = host.querySelector<HTMLInputElement>('li input[type="checkbox"]')!;
    act(() => road.click());
    expect(host.textContent).toContain('Road width');
    click('Next');
    expect(host.querySelector<HTMLInputElement>('input[name="orientation"]')!.checked).toBe(true);
    click('Next');
    click('Next');
    expect(host.textContent).toContain('Screening only: confirm with your local authority.');
    click('Use this plot');
    expect(done!.site.road_edges).toHaveLength(1);
    expect(done!.north).toBeNull();
  });
});

describe('result step and Site layer copy', () => {
  const site = {
    ...rectSite(9_000, 12_000, 'user'),
    road_edges: [
      {
        edge_index: 0,
        road_width_mm: {
          value_mm: 9_000,
          provenance: { source: 'user' as const, confidence: null, uncertainty_mm: 10, note: null },
        },
      },
    ],
    rule_set: {
      kind: 'national' as const,
      id: 'in-mbbl-2016',
      version: 'site-rules-2026.11-v1',
      setbacks_mm: { front: 3_000, rear: 1_500, side: 1_000 },
    },
  };

  it('shows each limit with its source as a link and the notice in body text', () => {
    const html = renderToStaticMarkup(<ResultStep result={{ site, north: null }} units="metric" />);
    expect(html).toContain('Screening only: confirm with your local authority.');
    expect(html).toContain(
      'Model Building Bye-Laws 2016, clause 3.4.3, Table 3.3 row 4, p.35, read 8 Nov 2026',
    );
    expect(html).toContain('href="https://www.mohua.gov.in/');
    expect(html).toContain('Facing not known');
    expect(html).not.toMatch(BANNED);
  });

  it('a collapsed envelope draws no envelope and says why', () => {
    const tiny = {
      ...site,
      rule_set: { ...site.rule_set, setbacks_mm: { front: 8_000, rear: 5_000, side: 1_000 } },
    };
    const html = renderToStaticMarkup(
      <ResultStep result={{ site: tiny, north: null }} units="metric" />,
    );
    expect(html).toContain('The setbacks leave no buildable area on this plot');
    const svg = renderToStaticMarkup(<SiteDrawing site={tiny} units="metric" label="Plot" />);
    expect((svg.match(/<polygon/g) ?? []).length).toBe(1);
    expect(renderToStaticMarkup(<SiteDrawing site={site} units="metric" label="Plot" />)).toContain(
      'road 9,000 mm',
    );
  });

  it('no site copy in the web files uses the banned words', () => {
    for (const f of [
      'SiteSetup.tsx',
      'SitePanel.tsx',
      'site-form.ts',
      join('canvas', 'SiteLayer.tsx'),
    ]) {
      const text = readFileSync(join(__dirname, f), 'utf8');
      expect(text, f).not.toMatch(BANNED);
    }
  });
});
