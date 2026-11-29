import type { AdminAiRuleRow } from '@tatva/contracts';
import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  usePathname: () => '/ai/rules',
  useSearchParams: () => new URLSearchParams(),
}));

const { RuleCard, RuleBook } = await import('@/components/admin/ai/RuleBook');
const { ToastProvider } = await import('@/components/ui/Toast');
const model = await import('@/lib/ai-rules-model');
const { findNavItem } = await import('@/components/admin/nav');

/** AI3-03 staff Tatva AI rulebook page (`/console/ai/rules`). */
const html = (ui: ReactElement) =>
  renderToStaticMarkup(ui)
    .replace(/&#x27;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&');

const row = (over: Partial<AdminAiRuleRow> = {}): AdminAiRuleRow => ({
  id: 'BED-01',
  version: 1,
  domain: 'spatial',
  kind: 'constraint',
  title: 'Bed side access',
  description: '',
  intended_behaviour: '',
  value: { value_mm: 600, preferred_mm: 750 },
  applies_to: { rule_key: 'bed_side' },
  source: 'TATVA-DOCS/24 research 06 BED-01 (unverified)',
  basis: 'assumption',
  confidence: 'low',
  status: 'active',
  source_kind: 'seed',
  approved_by: null,
  approved_at: null,
  approver_note: null,
  updated_at: '2026-11-27T10:00:00.000Z',
  tests: [],
  ...over,
});

describe('Tatva AI rulebook model', () => {
  it('offers one next step, and only Super admin goes past tested', () => {
    expect(model.ruleNextAction(row({ status: 'draft' }), 'ops')).toEqual({
      to: 'tested',
      label: 'Mark tested',
    });
    expect(model.ruleNextAction(row({ status: 'tested' }), 'ops')).toBeNull();
    expect(model.ruleNextAction(row({ status: 'tested' }), 'super_admin')).toEqual({
      to: 'approved',
      label: 'Approve',
    });
    expect(model.ruleNextAction(row({ status: 'approved' }), 'super_admin')?.to).toBe('active');
    expect(model.ruleNextAction(row({ status: 'active' }), 'super_admin')?.to).toBe('retired');
    expect(model.ruleNextAction(row({ status: 'retired' }), 'super_admin')).toBeNull();
    expect(model.ruleNextAction(row({ status: 'draft' }), 'support')).toBeNull();
  });

  it('words values, tests and refusals', () => {
    expect(model.ruleValueText(row())).toBe('600 mm (preferred 750 mm)');
    expect(
      model.ruleValueText(row({ kind: 'instruction', value: { text: 'Keep the path.' } })),
    ).toBe('Keep the path.');
    expect(model.ruleTestsText(row())).toBe('No tests yet');
    const t = (r: 'pass' | 'fail' | null) => ({
      id: '00000000-0000-4000-8000-000000000001',
      case: {},
      expected: {},
      last_result: r,
      last_run_at: null,
    });
    expect(model.ruleTestsText(row({ tests: [t('pass'), t('fail'), t(null)] }))).toBe(
      '1 of 3 passed, 1 not run',
    );
    expect(model.ruleRefusalText('needs_engineer_note')).toContain('Needs an engineer');
    expect(model.ruleRefusalText('not_next_step')).toContain('one step at a time');
  });
});

describe('RuleCard and RuleBook', () => {
  it('draws the rule, its status, value, source and the next step for the role', () => {
    const sup = html(<RuleCard row={row({ status: 'approved' })} role="super_admin" />);
    expect(sup).toContain('BED-01 v1 Bed side access');
    expect(sup).toContain('Approved');
    expect(sup).toContain('600 mm (preferred 750 mm)');
    expect(sup).toContain('Source: TATVA-DOCS/24');
    expect(sup).toContain('Make active');
    expect(html(<RuleCard row={row({ status: 'approved' })} role="ops" />)).not.toContain(
      'Make active',
    );
  });

  it('says an engineering rule needs an engineer, and marks AI suggestions', () => {
    const eng = html(
      <RuleCard row={row({ id: 'SRV-01', domain: 'engineering', status: 'tested' })} role="ops" />,
    );
    expect(eng).toContain('Needs an engineer');
    const ai = html(<RuleCard row={row({ status: 'draft', source_kind: 'ai' })} role="ops" />);
    expect(ai).toContain('suggested by Tatva AI');
    expect(ai).toContain('Mark tested');
  });

  it('shows the new draft form on a constraint versions view only', () => {
    const versions = html(
      <ToastProvider>
        <RuleBook rows={[row()]} role="ops" versionsOf="BED-01" />
      </ToastProvider>,
    );
    expect(versions).toContain('New draft version');
    expect(versions).toContain('Minimum (mm)');
    const list = html(
      <ToastProvider>
        <RuleBook rows={[row()]} role="ops" />
      </ToastProvider>,
    );
    expect(list).not.toContain('Minimum (mm)');
    expect(list).toContain('All versions of BED-01');
  });

  it('is in the console navigation', () => {
    expect(findNavItem('/ai/rules')).toMatchObject({ label: 'Tatva AI rulebook', roles: ['ops'] });
  });
});
