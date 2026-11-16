// @vitest-environment jsdom
import type { RateCard } from '@tatva/contracts';
import {
  BAND_COPY,
  DEFAULT_BRIEF,
  ESTIMATE_COPY,
  estimateView,
  generatePlans,
  viewBands,
  type RatesInput,
} from '@tatva/design';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { readRates, resetRates } from '@/lib/rate-cards';
import { flushFrames, installDom } from './canvas/test-harness';
import { EstimateView } from './EstimateView';
import { assertNoAiWord } from './honesty';

/**
 * BF-131 (web): rupee bands on "What it takes to build your home". Bands show only with a
 * published card; every figure sits beside its source line; there is no total; facts get no
 * band; off keeps the BF-130 view; a failed read says so. TEST FIXTURE card: made-up figures.
 */

const CARD: RateCard = {
  id: '00000000-0000-4000-8000-000000000133',
  title: 'TEST FIXTURE, not a rate',
  source_kind: 'public_works_schedule',
  source_name: 'Fixture',
  source_url: 'https://example.test/fixture',
  edition: 'Fixture',
  city_slug: 'gurugram',
  city_name: 'Gurugram',
  effective_date: '2026-04-01',
  review_by: '2027-03-31',
  band_method: 'Fixture',
  published_at: '2026-11-16T00:00:00.000Z',
  items: [
    {
      item_code: 'FX-FLOOR',
      category: 'flooring',
      description: 'TEST FIXTURE',
      unit: 'sq_m',
      budget_band: null,
      low_paise: 100_00,
      high_paise: 150_00,
      notes: '',
    },
  ],
};

let root: Root | null = null;
let host: HTMLElement;

function render(rates: RatesInput, phone = false) {
  const res = generatePlans(DEFAULT_BRIEF);
  if (!res.ok) throw new Error('generator refused');
  const view = estimateView(res.variants[0]!.scene, null, { units: 'metric' });
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  act(() =>
    root!.render(
      <EstimateView
        view={view}
        bands={viewBands(view, rates)}
        title="Our home"
        phone={phone}
        onBudget={() => undefined}
      />,
    ),
  );
  flushFrames();
  return host.querySelector<HTMLElement>('[data-testid="estimate-view"]')!;
}

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = '';
  resetRates();
});

describe('BF-131 bands (web)', () => {
  beforeEach(() => installDom());

  it('off: the BF-130 rupee line and no figure', () => {
    const v = render({ state: 'off' });
    expect(v.querySelector('[data-testid="estimate-rupee-line"]')!.textContent).toBe(
      ESTIMATE_COPY.rupee_line,
    );
    expect(v.querySelectorAll('[data-testid="estimate-band"]')).toHaveLength(0);
    expect(v.textContent).not.toMatch(/₹/);
  });

  it('error: quantities stay, with the load-failed line', () => {
    const v = render({ state: 'error' });
    expect(v.querySelector('[data-testid="estimate-bands-error"]')!.textContent).toBe(
      BAND_COPY.load_failed,
    );
    expect(v.textContent).not.toMatch(/₹/);
  });

  for (const phone of [false, true])
    it(`ready (${phone ? 'phone' : 'laptop'}): every figure has its source; others say no reference rate`, () => {
      const v = render({ state: 'ready', card: CARD, today: '2026-11-16' }, phone);
      expect(v.querySelector('[data-testid="estimate-rupee-line"]')).toBeNull();
      expect(v.textContent).toContain(
        'These ranges come from a public works rate list, not from sellers. Ask for quotations before you decide.',
      );
      const bands = [...v.querySelectorAll('[data-testid="estimate-band"]')];
      expect(bands.length).toBeGreaterThan(0);
      for (const b of bands) {
        const shown = b.querySelector('[aria-hidden="true"]')!.textContent;
        expect(shown).toMatch(
          /^Indicative estimate: ₹[\d,]+ to ₹[\d,]+\. Source: TEST FIXTURE, not a rate, Gurugram, 1 Apr 2026\.$/,
        );
        expect(b.querySelector('.srOnly, [class*="srOnly"]')!.textContent).toMatch(
          /^Indicative estimate from ₹[\d,]+ to ₹[\d,]+$/,
        );
        expect(b.textContent).toContain(BAND_COPY.no_split);
      }
      expect(v.querySelectorAll('[data-testid="estimate-no-rate"]').length).toBeGreaterThan(0);
      // Any rupee text node sits inside a band that names its source.
      const walker = document.createTreeWalker(v, NodeFilter.SHOW_TEXT);
      for (let n = walker.nextNode(); n; n = walker.nextNode())
        if (/₹/.test(n.textContent ?? ''))
          expect(n.parentElement!.closest('[data-testid="estimate-band"]')!.textContent).toContain(
            'Source: TEST FIXTURE',
          );
      expect(v.textContent).not.toMatch(/\btotal\b|cost will be|book now/i);
      expect(v.textContent.split('Vendor-confirmed price').join('')).not.toMatch(/price/i);
      assertNoAiWord(v.textContent);
      // The indicative label now reads as available.
      const indicative = [...v.querySelectorAll('[data-available]')].find((d) =>
        d.textContent?.startsWith('Indicative estimate:'),
      )!;
      expect(indicative.getAttribute('data-available')).toBe('true');
    });

  it('a card past its review date says so', () => {
    const v = render({ state: 'ready', card: CARD, today: '2027-06-01' });
    expect(v.querySelector('[data-testid="estimate-stale"]')!.textContent).toBe(BAND_COPY.stale);
  });

  it('the component writes no figure itself', () => {
    const src = readFileSync(join(__dirname, 'EstimateView.tsx'), 'utf8');
    expect(src).not.toMatch(/₹|\bRs\.?\s?\d|\bINR\b|lakh|crore/i);
  });
});

describe('readRates (BF-131)', () => {
  const answer = (status: number, body: unknown) =>
    (() =>
      Promise.resolve(
        new Response(JSON.stringify(body), {
          status,
          headers: { 'content-type': 'application/json' },
        }),
      )) as unknown as typeof fetch;

  it('404 is off (the switch), 500 or a network failure is an error', async () => {
    expect(await readRates('gurugram', answer(404, { error: { code: 'NOT_FOUND' } }))).toEqual({
      state: 'off',
    });
    expect((await readRates('gurugram', answer(500, {}))).state).toBe('error');
    const down = (() => Promise.reject(new TypeError('offline'))) as unknown as typeof fetch;
    expect((await readRates('gurugram', down)).state).toBe('error');
  });

  it('takes the newest published card, or off when there is none', async () => {
    const older = {
      ...CARD,
      id: '00000000-0000-4000-8000-000000000134',
      effective_date: '2025-04-01',
    };
    const r = await readRates(
      'gurugram',
      answer(200, { data: [older, CARD] }),
      () => new Date('2026-11-16T06:00:00Z'),
    );
    expect(r).toEqual({ state: 'ready', card: CARD, today: '2026-11-16' });
    expect(await readRates('gurugram', answer(200, { data: [] }))).toEqual({ state: 'off' });
  });
});
