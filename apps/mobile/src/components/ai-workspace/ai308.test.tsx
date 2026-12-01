import { act, fireEvent, render, renderHook, screen } from '@testing-library/react-native';
import type { DesignSpec, DesignSpecExport } from '@tatva/contracts';
import {
  SPEC_PDF_POLL_MS,
  SpecPanel,
  measureLine,
  pieceSize,
  useDesignSpec,
  type SpecApi,
  type SpecState,
} from './SpecPanel';
import { t } from './workspace-copy';

// AI3-08: the Spec tab on the phone. Every id, size and name below is a TEST FIXTURE, not
// Tatva AI output or a product claim.

jest.mock('@/lib/session/store', () => ({ sessionStore: { get: () => Promise.resolve('token') } }));

const flush = async () => {
  await act(async () => {
    for (let i = 0; i < 10; i += 1) await Promise.resolve();
  });
};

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

const fakeApi = (spec: SpecApi['get'] extends (...a: never[]) => infer R ? Awaited<R> : never) => {
  const api: SpecApi = {
    get: jest.fn(() => Promise.resolve(spec)),
    createExport: jest.fn(() => Promise.resolve({ ok: true as const, data: exp() })),
    getExport: jest.fn(() =>
      Promise.resolve({
        ok: true as const,
        data: exp({
          status: 'ready',
          stage: 'ready',
          byte_size: 20480,
          url: 'https://x.test/a.pdf',
        }),
      }),
    ),
  };
  return api;
};

const ready: SpecState = { load: { kind: 'ready', spec: SPEC }, on: true, retry: () => undefined };

describe('AI3-08 Spec tab (phone)', () => {
  it('shows the status, each size with its source, the open items and the materials', () => {
    render(<SpecPanel projectId={ID} spec={ready} api={fakeApi({ ok: true, data: SPEC })} />);
    expect(screen.getByText(t('ws.spec.title'))).toBeTruthy();
    expect(screen.getByTestId('ws-spec-status')).toBeTruthy();
    expect(screen.getByText('Early design')).toBeTruthy();
    expect(screen.getByText('Width: 4,200 mm, estimated')).toBeTruthy();
    expect(screen.getByText('Depth: 5,500 mm, measured on site')).toBeTruthy();
    expect(screen.getByText('2100 x 900 x 750 mm (W x D x H)')).toBeTruthy();
    expect(screen.getByTestId('ws-spec-source-template_estimate')).toBeTruthy();
    expect(screen.getByText('Template estimate')).toBeTruthy();
    expect(screen.getByText(t('ws.spec.no_size'))).toBeTruthy();
    expect(screen.getByText(t('ws.spec.not_placed'))).toBeTruthy();
    expect(screen.getAllByTestId('ws-spec-open-item')).toHaveLength(2);
    expect(screen.getByText('Paper screens: no size yet.')).toBeTruthy();
    expect(screen.getByText('Floor: Natural oak')).toBeTruthy();
    expect(screen.getByText('Idea: warm lamps')).toBeTruthy();
  });

  it('formats sizes from the server only', () => {
    expect(measureLine({ value_mm: 900, state: 'calibrated' })).toBe(
      '900 mm, scaled, not measured on site',
    );
    expect(pieceSize(SPEC.pieces[1]!)).toBe(t('ws.spec.no_size'));
  });

  it('hides the tab while the switch is off (404) and offers a retry on another failure', async () => {
    const off = fakeApi({ ok: false, status: 404, code: 'NOT_FOUND', details: {} });
    const hook = renderHook(() => useDesignSpec(ID, 'k', off));
    await flush();
    expect(hook.result.current.on).toBe(false);
    expect(hook.result.current.load.kind).toBe('off');

    const broken = fakeApi({ ok: false, status: 500, code: 'INTERNAL', details: {} });
    const h2 = renderHook(() => useDesignSpec(ID, 'k', broken));
    await flush();
    expect(h2.result.current.on).toBe(true);
    expect(h2.result.current.load.kind).toBe('error');
    render(<SpecPanel projectId={ID} spec={h2.result.current} api={broken} />);
    expect(screen.getByText(t('ws.spec.error'))).toBeTruthy();
    expect(screen.getByText(t('ws.spec.retry'))).toBeTruthy();
  });

  it('makes a PDF, polls every 2 s and offers Share or save when ready', async () => {
    jest.useFakeTimers();
    try {
      const api = fakeApi({ ok: true, data: SPEC });
      render(<SpecPanel projectId={ID} spec={ready} api={api} />);
      fireEvent.press(screen.getByTestId('ws-spec-pdf'));
      await flush();
      expect(api.createExport).toHaveBeenCalledTimes(1);
      expect(screen.getByText(t('ws.spec.pdf_preparing'))).toBeTruthy();
      act(() => {
        jest.advanceTimersByTime(SPEC_PDF_POLL_MS);
      });
      await flush();
      expect(api.getExport).toHaveBeenCalledWith(ID, ID);
      expect(screen.getByTestId('ws-spec-pdf-ready')).toBeTruthy();
      expect(screen.getByText(t('ws.spec.pdf_ready', { size: '20 KB' }))).toBeTruthy();
      expect(screen.getByText(t('ws.spec.pdf_share'))).toBeTruthy();
    } finally {
      jest.useRealTimers();
    }
  });

  it('says plainly when the PDF fails', async () => {
    const api = fakeApi({ ok: true, data: SPEC });
    api.createExport = jest.fn(() =>
      Promise.resolve({ ok: false as const, status: 409, code: 'INVALID_STATE', details: {} }),
    );
    render(<SpecPanel projectId={ID} spec={ready} api={api} />);
    fireEvent.press(screen.getByTestId('ws-spec-pdf'));
    await flush();
    expect(screen.getByTestId('ws-spec-pdf-failed')).toBeTruthy();
  });
});
