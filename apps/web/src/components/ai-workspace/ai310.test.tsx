// @vitest-environment jsdom
import {
  certificationClaims,
  ENGINEERING_INDICATOR_NOTE,
  ENGINEERING_NEEDS_ENGINEER,
  ENGINEERING_STATUS_LABELS,
  type EngineeringCheckRun,
} from '@tatva/contracts';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { seriousViolations } from '@/components/plan-studio/a11y/axe-check';
import { ChecksPanel, wholeMm, type ChecksApi } from './ChecksPanel';
import { t } from './workspace-copy';

/**
 * AI3-10: Tatva checks in the web Spec tab. Every id and figure here is a TEST FIXTURE, not a
 * check result of a real design.
 */

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ID = '11111111-1111-4111-8111-111111111111';
const RUN: EngineeringCheckRun = {
  run_id: '33333333-3333-4333-8333-333333333333',
  created_at: '2026-12-02T00:00:00.000Z',
  room: null,
  design_status: 'visual_concept',
  summary: { pass: 0, fail: 1, incomplete: 0, needs_engineer: 1 },
  records: [
    {
      id: '44444444-4444-4444-8444-444444444444',
      run_id: '33333333-3333-4333-8333-333333333333',
      subject_kind: 'member_item',
      subject_id: null,
      subject_ref: 'item-1',
      subject_label: 'Floating shelf',
      subject_version: null,
      layer: 4,
      method_id: 'beam.ss.udl',
      method_version: '1',
      method_status: 'draft',
      code_version: 'checks-1',
      status: 'fail',
      needs_engineer: true,
      inputs: [],
      missing: [],
      result: {
        value: 516.8,
        limit: 6,
        unit: 'mm',
        formula: '5 × w × L⁴ / (384 × E × I) × 1.5',
        note: 'Sag with books is about 516.8 mm, over the Tatva limit of 6 mm.',
        findings: [],
      },
      created_at: '2026-12-02T00:00:00.000Z',
    },
  ],
};

const fail = (status: number) => ({ ok: false as const, status, code: 'X', details: {} });

function fakeApi(over: Partial<ChecksApi> = {}): ChecksApi {
  return {
    latest: vi.fn(() => Promise.resolve({ ok: true as const, status: 200, data: { run: null } })),
    validate: vi.fn(() => Promise.resolve({ ok: true as const, status: 201, data: RUN })),
    ...over,
  };
}

let root: Root;
let host: HTMLDivElement;
beforeEach(() => {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

const flush = async () => {
  await act(async () => {
    for (let i = 0; i < 10; i += 1) await Promise.resolve();
  });
};

function type(el: HTMLInputElement, value: string) {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(el, value);
  act(() => {
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
const click = (el: Element | null) =>
  act(() => {
    (el as HTMLElement).click();
  });

describe('AI3-10 Tatva checks (web)', () => {
  it('hides itself while the switch is off (404)', async () => {
    const api = fakeApi({ latest: vi.fn(() => Promise.resolve(fail(404))) });
    act(() => root.render(<ChecksPanel projectId={ID} api={api} />));
    await flush();
    expect(host.querySelector('[data-checks]')).toBeNull();
  });

  it('runs the T7 shelf and shows it over the limit, needing an engineer, and passes axe', async () => {
    const api = fakeApi();
    act(() => root.render(<ChecksPanel projectId={ID} api={api} />));
    await flush();
    expect(host.textContent).toContain(t('ws.checks.none'));
    const [spanInput, thickInput] = [...host.querySelectorAll('input')];
    type(spanInput!, '1800');
    type(thickInput!, '12');
    click(
      [...host.querySelectorAll('[role="radio"]')].find(
        (b) => b.textContent === t('ws.checks.floating'),
      )!,
    );
    click(host.querySelector('[data-checks-shelf-run]'));
    await flush();
    expect(api.validate).toHaveBeenCalledWith(ID, {
      items: [
        {
          kind: 'shelf',
          span_mm: 1800,
          thickness_mm: 12,
          material: 'plywood_mr',
          load: 'books',
          mounting: 'floating',
        },
      ],
    });
    expect(host.querySelector('[data-check-status]')?.textContent).toBe(
      ENGINEERING_STATUS_LABELS.fail,
    );
    expect(host.querySelector('[data-check-engineer]')?.textContent).toBe(
      ENGINEERING_NEEDS_ENGINEER,
    );
    expect(host.querySelector('[data-checks-indicator]')?.textContent).toBe(
      ENGINEERING_INDICATOR_NOTE,
    );
    expect(await seriousViolations(host)).toEqual([]);
  });

  it('refuses a shelf not in whole millimetres; words a busy server plainly; offers a retry', async () => {
    const api = fakeApi({
      latest: vi.fn(() => Promise.resolve(fail(500))),
      validate: vi.fn(() => Promise.resolve(fail(429))),
    });
    act(() => root.render(<ChecksPanel projectId={ID} api={api} />));
    await flush();
    expect(host.textContent).toContain(t('ws.checks.error'));
    const [spanInput, thickInput] = [...host.querySelectorAll('input')];
    type(spanInput!, '18.5');
    type(thickInput!, '12');
    click(host.querySelector('[data-checks-shelf-run]'));
    expect(api.validate).not.toHaveBeenCalled();
    expect(host.textContent).toContain(t('ws.checks.shelf_bad'));
    click(host.querySelector('[data-checks-run]'));
    await flush();
    expect(host.textContent).toContain(t('ws.checks.fail_busy'));
    expect(wholeMm('900')).toBe(900);
  });

  it('no check copy claims safety, a pass or certification, or says bare AI', () => {
    const words = [
      t('ws.checks.title'),
      t('ws.checks.note'),
      t('ws.checks.none'),
      t('ws.checks.empty'),
      t('ws.checks.method', { method: 'beam.ss.udl', version: '1' }),
      ENGINEERING_NEEDS_ENGINEER,
      ENGINEERING_INDICATOR_NOTE,
      ...Object.values(ENGINEERING_STATUS_LABELS),
    ];
    for (const w of words) {
      expect(certificationClaims(w)).toEqual([]);
      expect(w).not.toMatch(/\bpass(es)?\b|\bsafe\b|—/i);
      expect(w.replace(/Tatva AI/g, '')).not.toMatch(/\bAI\b/);
    }
  });
});
