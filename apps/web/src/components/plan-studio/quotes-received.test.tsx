// @vitest-environment jsdom
import { type PlanQuoteLink, quotationTotals, type QuotationBody } from '@tatva/contracts';
import { DEFAULT_BRIEF, estimateView, generatePlans, viewBands } from '@tatva/design';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { readPlanQuotes, type QuotesState } from '@/lib/plan-quotes';
import { LINKS_KEY } from './account/link';
import { flushFrames, installDom } from './canvas/test-harness';
import { EstimateView } from './EstimateView';
import { QUOTES_COPY, quotedLinesLine, quotedTotalLine, QuotesReceived } from './QuotesReceived';
import { deviceWrite } from './store';

/**
 * EC-016 (D-EC-1602, D-EC-1603): supplier quotations sit in their own section beside the
 * indicative estimate and are never added to it; every state has its words; the bands say once how
 * many lines have no rate yet. TEST FIXTURE quotation: made-up figures from no source.
 */

const BODY: QuotationBody = {
  groups: [
    {
      name: 'Flooring',
      lines: [
        {
          description: 'TEST FIXTURE line',
          unit: 'sq_m',
          qty: 10,
          rate_paise: 100_00,
          to_be_confirmed: false,
        },
        {
          description: 'TEST FIXTURE unpriced',
          unit: 'nos',
          qty: null,
          rate_paise: null,
          to_be_confirmed: false,
        },
        {
          description: 'TEST FIXTURE later',
          unit: 'nos',
          qty: 1,
          rate_paise: null,
          to_be_confirmed: true,
        },
      ],
    },
  ],
  gst_mode: null,
  gst_rate_percent: null,
  inclusions: '',
  exclusions: '',
  terms: '',
  valid_until: null,
};

const QUOTE: PlanQuoteLink = {
  id: '00000000-0000-4000-8000-000000001601',
  plan_id: '00000000-0000-4000-8000-000000001602',
  plan_version: 3,
  pro_document_id: '00000000-0000-4000-8000-000000001603',
  pro_document_version: 1,
  conversation_id: '00000000-0000-4000-8000-000000001604',
  professional_id: '00000000-0000-4000-8000-000000001605',
  professional_name: 'Test Fixture Studio',
  title: 'Flooring quotation',
  body: BODY,
  totals: quotationTotals(BODY),
  made_with_ai: true,
  figures_removed: false,
  snapshot_hash: 'a'.repeat(64),
  status: 'accepted',
  document_removed: false,
  newer_document_id: null,
  linked_at: '2026-11-20T20:00:00.000Z',
  accepted_at: '2026-11-21T05:00:00.000Z',
};

let root: Root | null = null;

function mount(node: React.ReactNode): HTMLElement {
  const host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => root!.render(node));
  flushFrames();
  return host;
}

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = '';
  window.localStorage.clear();
});

describe('QuotesReceived (EC-016)', () => {
  beforeEach(() => installDom());

  const cases: [QuotesState, string][] = [
    [{ state: 'local' }, QUOTES_COPY.local],
    [{ state: 'loading' }, QUOTES_COPY.loading],
    [{ state: 'off' }, QUOTES_COPY.off],
    [{ state: 'signed_out' }, QUOTES_COPY.signed_out],
    [{ state: 'ready', quotes: [] }, QUOTES_COPY.empty],
  ];
  for (const [quotes, words] of cases)
    it(`${quotes.state}${quotes.state === 'ready' ? ' (empty)' : ''} has its own words`, () => {
      const v = mount(<QuotesReceived quotes={quotes} />);
      expect(v.textContent).toContain(QUOTES_COPY.heading);
      expect(v.textContent).toContain(QUOTES_COPY.apart);
      expect(v.querySelector('[role="status"]')!.textContent).toBe(words);
      expect(v.textContent).not.toMatch(/₹/);
    });

  it('error says so and offers to try again', () => {
    let tries = 0;
    const v = mount(<QuotesReceived quotes={{ state: 'error' }} onRetry={() => (tries += 1)} />);
    expect(v.querySelector('[role="alert"]')!.textContent).toBe(QUOTES_COPY.error);
    act(() => v.querySelector('button')!.click());
    expect(tries).toBe(1);
  });

  it('a quotation shows its own figures, who sent it, its label and marks', () => {
    const v = mount(<QuotesReceived quotes={{ state: 'ready', quotes: [QUOTE] }} />);
    const item = v.querySelector('[data-testid="quote-item"]')!;
    expect(item.textContent).toContain(QUOTES_COPY.label);
    expect(item.textContent).toContain('Quoted by Test Fixture Studio. For plan version 3.');
    // Linked at 20:00 UTC on 20 Nov is 21 Nov in India.
    expect(item.textContent).toContain('Linked 21 Nov 2026.');
    expect(item.querySelector('[data-testid="quote-total"]')!.textContent).toBe(
      'Total as quoted: ₹1,000.',
    );
    expect(item.textContent).toContain('1 priced line, 1 without a price, 1 to be confirmed.');
    expect(item.textContent).toContain(QUOTES_COPY.made_with_ai);
    expect(item.textContent).toContain(QUOTES_COPY.accepted);
    expect(v.textContent).toContain(QUOTES_COPY.not_contract);
  });

  it('no figure when the professional removed the figures or priced nothing', () => {
    expect(quotedTotalLine({ ...QUOTE, figures_removed: true })).toBeNull();
    const none = quotationTotals({
      ...BODY,
      groups: [{ name: 'X', lines: [BODY.groups[0]!.lines[1]!] }],
    });
    expect(quotedTotalLine({ totals: none, figures_removed: false })).toBeNull();
    expect(quotedLinesLine({ totals: none })).toBe('1 without a price.');
  });

  it('beside the estimate: its own section, never inside a band, and the no-rate count is said', () => {
    const res = generatePlans(DEFAULT_BRIEF);
    if (!res.ok) throw new Error('generator refused');
    const view = estimateView(res.variants[0]!.scene, null, { units: 'metric' });
    const bands = viewBands(view, {
      state: 'ready',
      today: '2026-11-16',
      card: {
        id: '00000000-0000-4000-8000-000000001606',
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
      },
    });
    if (bands.state !== 'ready') throw new Error('not ready');
    const v = mount(
      <EstimateView
        view={view}
        bands={bands}
        title="Our home"
        onBudget={() => undefined}
        quotes={{ state: 'ready', quotes: [QUOTE] }}
      />,
    );
    const section = v.querySelector('[data-testid="quotes-received"]')!;
    expect(section.closest('[data-testid="estimate-band"]')).toBeNull();
    for (const b of v.querySelectorAll('[data-testid="estimate-band"]'))
      expect(b.textContent).not.toContain('Total as quoted');
    expect(v.querySelector('[data-testid="estimate-no-rate-count"]')!.textContent).toBe(
      bands.no_rate_line,
    );
    expect(v.querySelectorAll('[data-testid="estimate-no-rate"]')[0]!.textContent).toBe(
      'No rate yet. Ask for quotes.',
    );
  });

  it('left out when no quotes state is given (BF-130 and BF-131 views unchanged)', () => {
    const res = generatePlans(DEFAULT_BRIEF);
    if (!res.ok) throw new Error('generator refused');
    const view = estimateView(res.variants[0]!.scene, null, { units: 'metric' });
    const v = mount(<EstimateView view={view} title="Our home" onBudget={() => undefined} />);
    expect(v.querySelector('[data-testid="quotes-received"]')).toBeNull();
  });
});

describe('readPlanQuotes (EC-016)', () => {
  beforeEach(() => installDom());

  const answer = (status: number, body: unknown) =>
    (() =>
      Promise.resolve(
        new Response(JSON.stringify(body), {
          status,
          headers: { 'content-type': 'application/json' },
        }),
      )) as unknown as typeof fetch;

  const link = (role?: 'owner' | 'viewer') =>
    deviceWrite(LINKS_KEY, {
      device: {
        moved_to: QUOTE.plan_id,
        project_id: null,
        version: 3,
        user_id: '00000000-0000-4000-8000-000000001607',
        ...(role ? { role } : {}),
      },
    });

  it('a design kept on this device only is local, with no request', async () => {
    let asked = false;
    const spy = (() => {
      asked = true;
      return Promise.reject(new Error('no'));
    }) as unknown as typeof fetch;
    expect(await readPlanQuotes('device', spy)).toEqual({ state: 'local' });
    link('viewer');
    expect(await readPlanQuotes('device', spy)).toEqual({ state: 'local' });
    expect(asked).toBe(false);
  });

  it('an account design reads its quotes; 404 is off, 401 signed out, others an error', async () => {
    link();
    expect(await readPlanQuotes('device', answer(200, { data: [QUOTE] }))).toEqual({
      state: 'ready',
      quotes: [QUOTE],
    });
    expect(await readPlanQuotes('device', answer(404, { error: { code: 'NOT_FOUND' } }))).toEqual({
      state: 'off',
    });
    expect(
      await readPlanQuotes('device', answer(401, { error: { code: 'UNAUTHENTICATED' } })),
    ).toEqual({ state: 'signed_out' });
    expect((await readPlanQuotes('device', answer(500, {}))).state).toBe('error');
    const down = (() => Promise.reject(new TypeError('offline'))) as unknown as typeof fetch;
    expect((await readPlanQuotes('device', down)).state).toBe('error');
  });
});
