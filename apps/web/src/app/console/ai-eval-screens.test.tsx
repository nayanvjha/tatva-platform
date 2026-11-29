import type { AdminEvalPair, AdminEvalRunRow } from '@tatva/contracts';
import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  usePathname: () => '/ai/eval',
  useSearchParams: () => new URLSearchParams(),
}));

const { EvalPairView, EvalSummaryView, REVIEW_COPY, choiceForKey, ratingBody } =
  await import('@/components/admin/ai/eval/EvalReview');
const { DataTable } = await import('@/components/ui/DataTable');
const { navFor } = await import('@/components/admin/nav');
const { evalColumns, EVAL_COPY } = await import('./(app)/ai/eval/columns');

const html = (ui: ReactElement) =>
  renderToStaticMarkup(ui)
    .replace(/&#x27;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&');
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

const row = (over: Partial<AdminEvalRunRow> = {}): AdminEvalRunRow => ({
  id: id(1),
  capability: 'room_redesign',
  set_version: 'room-image/v1',
  created_at: '2026-11-25T06:00:00.000Z',
  case_count: 12,
  pair_count: 0,
  rated_by_me: 0,
  real: false,
  ...over,
});

const pair: AdminEvalPair = {
  eval_run_id: id(1),
  case_id: 'syn-living-1',
  pair_key: 'syn-living-1:a|b',
  position: 12,
  total: 60,
  brief: 'Warm and calm.',
  preservation: 'strict',
  kind: 'redesign',
  input_url: 'https://signed.example/in.png',
  left: { ref: 'a', url: 'https://signed.example/l.png' },
  right: { ref: 'b', url: 'https://signed.example/r.png' },
  expires_in_s: 300,
};

const table = (rows: AdminEvalRunRow[]) =>
  html(
    <DataTable
      caption={EVAL_COPY.caption}
      columns={evalColumns()}
      rows={rows}
      rowKey={(r) => r.id}
      rowHref={(r) => `/ai/eval/${r.id}`}
      state="ready"
      empty={{ kind: 'cleared', title: EVAL_COPY.empty, line: EVAL_COPY.emptyLine }}
    />,
  );

describe('Tatva AI eval list (ARD 12)', () => {
  it('rows link to the review and label fake and real runs; no provider column', () => {
    const out = table([row(), row({ id: id(2), real: true, pair_count: 24 })]);
    expect(out).toContain(`href="/ai/eval/${id(1)}"`);
    expect(out).toContain('room-image/v1');
    expect(out).toContain(EVAL_COPY.fake);
    expect(out).toContain(EVAL_COPY.real);
    expect(out).not.toMatch(/Provider|Model/);
  });

  it('empty: the no runs message says real runs wait for an image key', () => {
    const out = table([]);
    expect(out).toContain(EVAL_COPY.empty);
    expect(out).toContain('image provider key');
  });

  it('nav: Tatva AI eval is for Ops and Super admin, never Support', () => {
    expect(navFor('super_admin')[0]!.items.map((i) => i.href)).toContain('/ai/eval');
    expect(navFor('support').flatMap((g) => g.items.map((i) => i.label))).not.toContain(
      'Tatva AI eval',
    );
  });
});

describe('blind pair (ARD 12)', () => {
  it('shows progress, the input, both outputs, choices, sliders and chips', () => {
    const out = html(<EvalPairView pair={pair} choice={null} scores={{}} failures={[]} />);
    expect(out).toContain('Pair 12 of 60');
    expect(out).toContain('alt="Room photo"');
    expect(out).toContain('alt="Left picture"');
    expect(out).toContain('alt="Right picture"');
    for (const c of ['1. Left is better', '2. Right is better', '3. Tie', '4. Both bad'])
      expect(out).toContain(c);
    expect(out.match(/type="range"/g)).toHaveLength(3);
    expect(out).toContain('Floating object');
    expect(out).toContain(REVIEW_COPY.keys);
    expect(out).toMatch(/<button[^>]*disabled[^>]*>.*Save and next/s);
  });

  it('keys 1 to 4 map to the four choices, others to nothing', () => {
    expect(['1', '2', '3', '4', '5', 'a'].map(choiceForKey)).toEqual([
      'left',
      'right',
      'tie',
      'both_bad',
      null,
      null,
    ]);
  });

  it('the rating body carries the opaque refs and pair key as given', () => {
    expect(ratingBody(pair, 'both_bad', { realism: 2 }, ['mask_leak'])).toEqual({
      pair_key: 'syn-living-1:a|b',
      left_ref: 'a',
      right_ref: 'b',
      choice: 'both_bad',
      scores: { realism: 2 },
      failures: ['mask_leak'],
    });
  });

  it('copy has no em dashes', () => {
    const all =
      JSON.stringify({ ...REVIEW_COPY, hidden: REVIEW_COPY.hidden(1, 2) }) +
      JSON.stringify(EVAL_COPY);
    expect(all).not.toContain(String.fromCharCode(0x2014));
  });
});

describe('eval summary (ARD 12)', () => {
  it('hidden names no provider', () => {
    const out = html(<EvalSummaryView summary={{ state: 'hidden', rated: 3, total: 60 }} />);
    expect(out).toContain('You rated 3 of 60');
    expect(out).not.toMatch(/gemini|openai/i);
  });

  it('revealed lists candidates with win rates and rater counts', () => {
    const out = html(
      <EvalSummaryView
        summary={{
          state: 'revealed',
          raters: 2,
          ratings: 10,
          candidates: [
            {
              provider: 'gemini',
              model_id: 'm1',
              wins: 6,
              losses: 3,
              ties: 1,
              both_bad: 0,
              win_rate: 0.6,
            },
            {
              provider: 'openai-image',
              model_id: 'm2',
              wins: 3,
              losses: 6,
              ties: 1,
              both_bad: 0,
              win_rate: null,
            },
          ],
        }}
      />,
    );
    expect(out).toContain('2 raters, 10 ratings.');
    expect(out).toContain('<td>gemini</td>');
    expect(out).toContain('60%');
    expect(out).toContain(REVIEW_COPY.noRate);
  });
});
