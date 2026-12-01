// @vitest-environment jsdom
import type { DesignSpec, DesignSpecExport } from '@tatva/contracts';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { seriousViolations } from '@/components/plan-studio/a11y/axe-check';
import { ContextPanel } from './ContextPanel';
import { SPEC_PDF_POLL_MS, SpecPanel, measureLine, useDesignSpec, type SpecApi } from './SpecPanel';
import { t } from './workspace-copy';

/**
 * AI3-08: the Spec tab on the web. Every id, size and name here is a TEST FIXTURE; nothing is
 * sent and nothing is Tatva AI output or a product claim.
 */

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ID = '11111111-1111-4111-8111-111111111111';

const SPEC: DesignSpec = {
  project_id: ID,
  concept: { output_id: ID, label: 'Quiet Oak' },
  room: {
    design_project_id: ID,
    title: 'Living room',
    width: { value_mm: 4200, state: 'estimated' },
    depth: { value_mm: 5500, state: 'site_verified' },
    ceiling_height: { value_mm: 2900, state: 'estimated' },
    openings: [],
  },
  pieces: [
    {
      ref: 'concept-0',
      name: 'Low platform sofa',
      category: 'sofa',
      size: { width_mm: 2100, depth_mm: 900, height_mm: 750 },
      source: 'template_estimate',
      source_note: 'Estimated from the Tatva AI concept with a Tatva template size.',
      product: null,
      placed: true,
    },
    {
      ref: 'concept-1',
      name: 'Paper screens',
      category: null,
      size: null,
      source: null,
      source_note: 'Tatva cannot size this yet.',
      product: null,
      placed: false,
    },
  ],
  materials: [
    {
      surface: 'floor',
      name: 'Natural oak',
      material_id: 'oak-natural',
      source: 'room',
      note: null,
    },
  ],
  lighting_points: [],
  lighting_ideas: ['warm lamps'],
  open_items: [
    {
      kind: 'room_not_measured',
      ref: 'room.width',
      text: 'Room width is not measured on site yet.',
    },
    { kind: 'piece_no_size', ref: 'concept-1', text: 'Paper screens: no size yet.' },
  ],
  design_status: 'preliminary_design',
};

const exp = (over: Partial<DesignSpecExport> = {}): DesignSpecExport => ({
  id: ID,
  project_id: ID,
  kind: 'spec_pdf',
  status: 'queued',
  stage: 'queued',
  byte_size: null,
  file_name: 'Living room, design specification, Tatva.pdf',
  url: null,
  url_expires_at: null,
  failure_reason: null,
  created_at: '2026-12-02T00:00:00.000Z',
  ...over,
});

const api = (get: Awaited<ReturnType<SpecApi['get']>>): SpecApi => ({
  get: vi.fn(() => Promise.resolve(get)),
  createExport: vi.fn(() => Promise.resolve({ ok: true as const, status: 201, data: exp() })),
  getExport: vi.fn(() =>
    Promise.resolve({
      ok: true as const,
      status: 200,
      data: exp({ status: 'ready', stage: 'ready', byte_size: 20480, url: 'https://x.test/a.pdf' }),
    }),
  ),
});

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

/** The panel with its own hook, as the workspace page renders it. */
function Harness({ specApi }: { specApi: SpecApi }) {
  const spec = useDesignSpec(ID, 0, specApi);
  return spec.on ? <SpecPanel projectId={ID} spec={spec} api={specApi} /> : null;
}

describe('AI3-08 Spec tab (web)', () => {
  it('shows the status, every size with its source, the open items, and passes axe', async () => {
    act(() => root.render(<Harness specApi={api({ ok: true, status: 200, data: SPEC })} />));
    await flush();
    const text = host.textContent ?? '';
    expect(text).toContain(t('ws.spec.title'));
    expect(text).toContain('Early design');
    expect(text).toContain('Width: 4,200 mm, estimated');
    expect(text).toContain('Depth: 5,500 mm, measured on site');
    expect(text).toContain('2100 x 900 x 750 mm (W x D x H)');
    expect(host.querySelector('[data-spec-source="template_estimate"]')?.textContent).toBe(
      'Template estimate',
    );
    expect(host.querySelector('[data-spec-piece="concept-1"]')?.textContent).toContain(
      t('ws.spec.no_size'),
    );
    expect(host.querySelectorAll('[data-spec-open-item]')).toHaveLength(2);
    expect(text).toContain('Floor: Natural oak');
    expect(text).toContain('Idea: warm lamps');
    expect(await seriousViolations(host)).toEqual([]);
  });

  it('is hidden while the switch is off (404), and offers a retry after a failure', async () => {
    act(() =>
      root.render(
        <Harness specApi={api({ ok: false, status: 404, code: 'NOT_FOUND', details: {} })} />,
      ),
    );
    await flush();
    expect(host.querySelector('[data-spec]')).toBeNull();
    expect(host.textContent).toBe('');
    act(() =>
      root.render(
        <Harness
          key="other-project"
          specApi={api({ ok: false, status: 500, code: 'INTERNAL', details: {} })}
        />,
      ),
    );
    await flush();
    expect(host.querySelector('[role="alert"]')?.textContent).toBe(t('ws.spec.error'));
    expect(host.textContent).toContain(t('ws.spec.retry'));
  });

  it('makes a PDF, polls every 2 s and offers the file', async () => {
    vi.useFakeTimers();
    try {
      const a = api({ ok: true, status: 200, data: SPEC });
      act(() => root.render(<Harness specApi={a} />));
      await flush();
      act(() => host.querySelector<HTMLButtonElement>('[data-spec-pdf]')!.click());
      await flush();
      expect(a.createExport).toHaveBeenCalledWith(ID);
      expect(host.textContent).toContain(t('ws.spec.pdf_preparing'));
      act(() => {
        vi.advanceTimersByTime(SPEC_PDF_POLL_MS);
      });
      await flush();
      expect(a.getExport).toHaveBeenCalledWith(ID, ID);
      const link = host.querySelector<HTMLAnchorElement>('a[download]')!;
      expect(link.getAttribute('href')).toBe('https://x.test/a.pdf');
      expect(link.getAttribute('download')).toBe('Living room, design specification, Tatva.pdf');
      expect(link.textContent).toBe(t('ws.spec.pdf_save'));
    } finally {
      vi.useRealTimers();
    }
  });

  it('writes sizes from the server only', () => {
    expect(measureLine({ value_mm: 900, state: 'calibrated' })).toBe(
      '900 mm, scaled, not measured on site',
    );
  });

  it('the context panel shows a Spec tab only when given one', () => {
    const panel = (spec: React.ReactNode) => (
      <ContextPanel
        versions={[]}
        currentId={null}
        picked={[]}
        busy={false}
        readOnly={false}
        actions={{} as never}
        details={null}
        spec={spec}
      />
    );
    act(() => root.render(panel(null)));
    const tabs = () => [...host.querySelectorAll('[role="tab"]')].map((x) => x.textContent);
    expect(tabs()).not.toContain(t('ws.spec.tab'));
    act(() => root.render(panel(<p>TEST FIXTURE spec</p>)));
    const tab = [...host.querySelectorAll<HTMLElement>('[role="tab"]')].find(
      (x) => x.textContent === t('ws.spec.tab'),
    )!;
    act(() => tab.click());
    expect(host.textContent).toContain('TEST FIXTURE spec');
  });
});
