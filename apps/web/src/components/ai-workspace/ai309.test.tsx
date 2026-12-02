// @vitest-environment jsdom
import type { AiImageRun, FurnitureSpecView } from '@tatva/contracts';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { seriousViolations } from '@/components/plan-studio/a11y/axe-check';
import type { FurnitureApi } from './FurniturePanel';

/**
 * AI3-09: furniture specs in the web Spec tab. Every id, size and name here is a TEST FIXTURE;
 * nothing is sent and nothing is Tatva AI output or a product claim.
 */

const push = vi.fn();
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push, replace: vi.fn(), back: vi.fn() }),
}));
const { FurniturePanel, createFailureText, parseMissing, rangeLine } =
  await import('./FurniturePanel');
const { t } = await import('./workspace-copy');

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ID = '11111111-1111-4111-8111-111111111111';
const SPEC_ID = '22222222-2222-4222-8222-222222222222';
const RULE = {
  rule_id: 'FUR-CHR-01',
  min: 430,
  max: 485,
  basis: 'assumption' as const,
  assumption: true,
  source: 'TATVA-DOCS/27 doc 06 3.2',
};

const SPEC: FurnitureSpecView = {
  id: SPEC_ID,
  project_id: ID,
  category: 'chair',
  title: 'Oak dining chair',
  version: 1,
  values: [
    {
      parameter: 'seat_height',
      label: 'Seat height',
      unit: 'mm',
      value: 450,
      origin: 'specified',
      rule: RULE,
      range: 'within',
    },
    {
      parameter: 'seat_width',
      label: 'Seat width',
      unit: 'mm',
      value: 440,
      origin: 'proposed',
      rule: { ...RULE, rule_id: 'FUR-CHR-03', min: 450, max: null },
      range: 'below',
    },
  ],
  missing: [
    { parameter: 'back_angle', label: 'Back angle', unit: 'deg' },
    { parameter: 'joint_types', label: 'Joint types', unit: 'text' },
  ],
  materials: [{ part: 'frame', source: 'knowledge', ref_id: ID, name: 'Oak', note: null }],
  structure: { state: 'needs_test_data' },
  design_status: 'preliminary_design',
  created_at: '2026-12-02T00:00:00.000Z',
  updated_at: '2026-12-02T00:00:00.000Z',
};

const fail = (status: number) => ({ ok: false as const, status, code: 'X', details: {} });

function fakeApi(over: Partial<FurnitureApi> = {}): FurnitureApi {
  return {
    list: vi.fn(() => Promise.resolve({ ok: true as const, status: 200, data: { items: [SPEC] } })),
    create: vi.fn(() =>
      Promise.resolve({ ok: true as const, status: 201, data: { ...SPEC, id: ID, title: 'New' } }),
    ),
    update: vi.fn(() =>
      Promise.resolve({
        ok: true as const,
        status: 200,
        data: { ...SPEC, version: 2, missing: SPEC.missing.slice(1) },
      }),
    ),
    remove: vi.fn(() => Promise.resolve({ ok: true as const, status: 204, data: null })),
    startConcept: vi.fn(() =>
      Promise.resolve({ ok: true as const, status: 202, data: { run_id: ID } as AiImageRun }),
    ),
    ...over,
  };
}

let root: Root;
let host: HTMLDivElement;
beforeEach(() => {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  push.mockReset();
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

function type(el: HTMLInputElement | HTMLTextAreaElement, value: string) {
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement : HTMLInputElement;
  Object.getOwnPropertyDescriptor(proto.prototype, 'value')!.set!.call(el, value);
  act(() => {
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

const click = (el: Element | null) =>
  act(() => {
    (el as HTMLElement).click();
  });

describe('AI3-09 furniture specs (web)', () => {
  it('shows who gave each value, its Tatva range, the missing list and strength, and passes axe', async () => {
    act(() => root.render(<FurniturePanel projectId={ID} api={fakeApi()} />));
    await flush();
    const text = host.textContent ?? '';
    expect(text).toContain('Oak dining chair');
    expect(text).toContain('Early design');
    expect(text).toContain('Seat height: 450 mm');
    expect(text).toContain('Tatva range 430 to 485 mm (FUR-CHR-01, a Tatva assumption)');
    expect(host.querySelector('[data-furn-origin="proposed"]')?.textContent).toBe(
      'Proposed by Tatva AI',
    );
    expect(host.querySelector('[data-furn-outside="seat_width"]')?.textContent).toBe(
      t('ws.furn.below'),
    );
    expect(host.querySelectorAll('[data-furn-missing]')).toHaveLength(2);
    expect(text).toContain('Frame: Oak');
    expect(host.querySelector('[data-furn-structure]')?.textContent).toBe(t('ws.furn.structure'));
    expect(await seriousViolations(host)).toEqual([]);
  });

  it('hides itself while the switch is off (404)', async () => {
    const api = fakeApi({ list: vi.fn(() => Promise.resolve(fail(404))) });
    act(() => root.render(<FurniturePanel projectId={ID} api={api} />));
    await flush();
    expect(host.querySelector('[data-furn]')).toBeNull();
  });

  it('makes a spec from the category and words, and words a refusal plainly', async () => {
    const api = fakeApi({ create: vi.fn(() => Promise.resolve(fail(422))) });
    act(() => root.render(<FurniturePanel projectId={ID} api={api} />));
    await flush();
    const sofa = [...host.querySelectorAll('[role="radio"]')].find((b) => b.textContent === 'Sofa');
    click(sofa!);
    type(host.querySelector('textarea')!, 'A low three seater');
    click(host.querySelector('[data-furn-make]'));
    await flush();
    expect(api.create).toHaveBeenCalledWith(ID, { category: 'sofa', text: 'A low three seater' });
    expect(host.querySelector('[role="alert"]')?.textContent).toBe(t('ws.furn.fail_blocked'));
  });

  it('adds a missing value with the version it read, and reloads after a 409', async () => {
    const api = fakeApi();
    act(() => root.render(<FurniturePanel projectId={ID} api={api} />));
    await flush();
    const row = host.querySelector('[data-furn-missing="back_angle"]')!;
    type(row.querySelector('input')!, '100');
    click(row.querySelector('button'));
    await flush();
    expect(api.update).toHaveBeenCalledWith(ID, SPEC_ID, {
      version: 1,
      values: [{ parameter: 'back_angle', value: 100 }],
    });
    expect(host.querySelector('[data-furn-missing="back_angle"]')).toBeNull();

    (api.update as ReturnType<typeof vi.fn>).mockResolvedValueOnce(fail(409));
    const joints = host.querySelector('[data-furn-missing="joint_types"]')!;
    type(joints.querySelector('input')!, 'dowel');
    click(joints.querySelector('button'));
    await flush();
    expect(host.textContent).toContain(t('ws.furn.changed'));
    expect(api.list).toHaveBeenCalledTimes(2);
  });

  it('starts a concept picture with no sizes and opens its result; removes a spec', async () => {
    const api = fakeApi();
    act(() => root.render(<FurniturePanel projectId={ID} api={api} />));
    await flush();
    click(host.querySelector('[data-furn-picture]'));
    await flush();
    expect(api.startConcept).toHaveBeenCalledWith({
      brief: {
        category: 'furniture',
        subject: 'chair',
        materials: ['Oak'],
        notes: 'Oak dining chair',
      },
      count: 1,
    });
    expect(push).toHaveBeenCalledWith(expect.stringContaining(ID));
    click(host.querySelector('[data-furn-remove]'));
    await flush();
    expect(api.remove).toHaveBeenCalledWith(ID, SPEC_ID);
    expect(host.textContent).toContain(t('ws.furn.none'));
  });

  it('clears a value so it goes back on the missing list', async () => {
    const api = fakeApi();
    act(() => root.render(<FurniturePanel projectId={ID} api={api} />));
    await flush();
    click(host.querySelector('[data-furn-clear="seat_width"]'));
    await flush();
    expect(api.update).toHaveBeenCalledWith(ID, SPEC_ID, {
      version: 1,
      values: [{ parameter: 'seat_width', value: null }],
    });
  });

  it('reads typed values strictly and words failures plainly', () => {
    expect(parseMissing(SPEC.missing[0]!, '100')).toBe(100);
    expect(parseMissing(SPEC.missing[0]!, '1e3')).toBeNull();
    expect(parseMissing(SPEC.missing[1]!, ' dowel ')).toBe('dowel');
    expect(rangeLine({ ...RULE, min: null })).toContain('at most 485 mm');
    expect(createFailureText(503)).toBe(t('ws.furn.fail_setup'));
    expect(createFailureText(500)).toBe(t('ws.furn.fail'));
  });
});
