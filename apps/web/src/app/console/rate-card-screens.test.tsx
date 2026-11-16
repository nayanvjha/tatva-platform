import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  usePathname: () => '/studio/rate-cards/new',
  useSearchParams: () => new URLSearchParams(),
}));

const { RateCardErrors, RateCardForm } = await import('./(app)/studio/rate-cards/new/RateCardForm');
const { cardLine, itemBudget, itemRange, itemTrade, publishBlock, RATE_CARD_COPY } =
  await import('@/lib/rate-card-model');
const { navFor } = await import('@/components/admin/nav');

/** DS-058 item 5 run by BF-131: the console rate card screens. Figures are TEST FIXTURES. */

describe('rate card entry screen', () => {
  it('renders every field, the CSV header and Save disabled until filled', () => {
    const html = renderToStaticMarkup(<RateCardForm canAct />);
    for (const label of [
      'Card title',
      'Source',
      'Edition',
      'Rates apply from',
      'Check the source again by',
      'How the low and high rates were set',
      'Licence and permission',
      'Reason (required)',
    ])
      expect(html).toContain(label);
    expect(html).toContain(
      'item_code,category,description,unit,budget_band,low_rupees,high_rupees,notes',
    );
    expect(html).toMatch(/<button[^>]*disabled[^>]*>.*?Save as draft<\/button>/s);
    expect(html).toContain('Fill every field, the items and a reason first');
    expect(html).toContain(RATE_CARD_COPY.members);
  });

  it('Support reads but does not enter', () => {
    expect(renderToStaticMarkup(<RateCardForm canAct={false} />)).toContain(
      RATE_CARD_COPY.readOnly,
    );
  });

  it('lists each refused row with row, column, value and message', () => {
    const html = renderToStaticMarkup(
      <RateCardErrors
        errors={[
          { row: 2, column: 'unit', code: 'TYPE', message: 'Use one of: nos.', value: 'sq_yard' },
        ]}
      />,
    );
    expect(html).toContain('Rows with problems');
    expect(html).toContain('sq_yard');
    expect(html).toContain('Use one of: nos.');
  });
});

describe('rate card words', () => {
  it('reads a staff range, trade and budget plainly', () => {
    const i = { low_paise: 1_00_000_00, high_paise: 1_50_000_00, unit: 'sq_m' as const };
    expect(itemRange(i)).toBe('₹1,00,000 to ₹1,50,000 per sq m');
    expect(itemTrade({ category: 'wall_finish' })).toBe('Wall finish');
    expect(itemBudget({ budget_band: null })).toBe('All budgets');
    expect(itemBudget({ budget_band: 'premium' })).toBe('Premium');
    expect(
      cardLine({
        source_name: 'Fixture schedule',
        city_name: 'Gurugram',
        effective_date: '2026-04-01',
      }),
    ).toBe('Fixture schedule, Gurugram, from 1 Apr 2026');
  });

  it('the staff member who entered a draft cannot publish it; Support cannot either', () => {
    const me = { email: 'a@tatva.test', role: 'ops' };
    expect(publishBlock({ status: 'draft', entered_by: 'a@tatva.test' }, me)).toBe(
      RATE_CARD_COPY.twoPerson,
    );
    expect(publishBlock({ status: 'draft', entered_by: 'b@tatva.test' }, me)).toBeNull();
    expect(
      publishBlock({ status: 'draft', entered_by: 'b@tatva.test' }, { ...me, role: 'support' }),
    ).toBe(RATE_CARD_COPY.readOnly);
  });

  it('the console menu lists Rate cards for Operations and Support', () => {
    for (const role of ['ops', 'support'] as const)
      expect(navFor(role).flatMap((g) => g.items.map((i) => i.href))).toContain(
        '/studio/rate-cards',
      );
  });
});
