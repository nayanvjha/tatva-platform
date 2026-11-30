import { act, render, renderHook, screen } from '@testing-library/react-native';
import { ConceptDesignReport, type WorkspaceDesignStatuses } from '@tatva/contracts';
import type { ReactNode } from 'react';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import type { WsResult } from '@/lib/workspace';
import { DesignDetailsSheet } from './DesignDetails';
import { DesignStatusChip, statusMap, useDesignStatuses } from './DesignStatusChip';

// AI3-02: the design status chip. Every report and status here is a TEST FIXTURE, not AI output.

const metrics = {
  frame: { x: 0, y: 0, width: 390, height: 844 },
  insets: { top: 0, left: 0, right: 0, bottom: 0 },
};
const wrap = (node: ReactNode) =>
  render(<SafeAreaProvider initialMetrics={metrics}>{node}</SafeAreaProvider>);
const flush = async () => {
  await act(async () => {
    for (let i = 0; i < 8; i += 1) await Promise.resolve();
  });
};

const REPORT: ConceptDesignReport = ConceptDesignReport.parse({
  output_id: '00000000-0000-4000-8000-000000000001',
  concept_label: 'Calm oak',
  style_slug: 'japandi',
  style_name: 'Japandi',
  preservation: 'strict',
  summary: 'Calm oak: A Japandi design for your bedroom. Calm and low: light wood and linen.',
  palette: [
    {
      hex: '#e9dfcf',
      name: 'pale beige',
      share: null,
      use: 'Walls and large surfaces',
      suggested: true,
    },
    { hex: '#55604a', name: 'green', share: 30, use: 'The throw and cushions.', suggested: false },
  ],
  materials: [
    { text: 'Light oak', status: 'proposed' },
    { text: 'Floor: your existing vitrified tile, refinished', status: 'existing' },
  ],
  lighting: {
    ambient: ['Paper lanterns with a soft glow'],
    task: ['A bedside reading lamp'],
    accent: [],
  },
  kept: [
    { text: 'Bed, in the same place', status: 'existing' },
    { text: 'Arched window grille, as it is', status: 'existing' },
  ],
  changes: [{ text: 'Bed made with styled bedding', status: 'proposed' }],
  notes: ['This picture is an idea made with Tatva AI.'],
});

const O = '00000000-0000-4000-8000-000000000001';
const R = '00000000-0000-4000-8000-000000000002';
const STATUSES: WorkspaceDesignStatuses = {
  concepts: [{ output_id: O, design_status: 'visual_concept' }],
  rooms: [{ design_project_id: R, design_status: 'preliminary_design' }],
};

describe('DesignStatusChip (AI3-02)', () => {
  it('shows the plain label and its line', () => {
    wrap(<DesignStatusChip status="visual_concept" />);
    expect(screen.getByText('Visual idea')).toBeTruthy();
    expect(screen.getByText(/Sizes and safety are not checked/)).toBeTruthy();
    expect(screen.getByLabelText('Design status: Visual idea')).toBeTruthy();
  });

  it('renders nothing without a status', () => {
    wrap(<DesignStatusChip status={null} />);
    expect(screen.queryByTestId('ws-design-status')).toBeNull();
  });

  it('shows above the design report when the screen has a status, and not otherwise', async () => {
    const load = (): Promise<WsResult<ConceptDesignReport>> =>
      Promise.resolve({ ok: true, data: REPORT });
    const view = wrap(
      <DesignDetailsSheet visible onClose={jest.fn()} load={load} status="visual_concept" />,
    );
    await flush();
    expect(screen.getByTestId('ws-details-status')).toBeTruthy();
    expect(screen.getByText('Visual idea')).toBeTruthy();
    view.unmount();
    wrap(<DesignDetailsSheet visible onClose={jest.fn()} load={load} />);
    await flush();
    expect(screen.getByTestId('ws-details')).toBeTruthy();
    expect(screen.queryByTestId('ws-details-status')).toBeNull();
  });

  it('maps concepts and rooms; a failed or missing route gives no status', async () => {
    expect(statusMap(STATUSES).get(O)).toBe('visual_concept');
    expect(statusMap(STATUSES).get(R)).toBe('preliminary_design');
    // Stable loaders, as the screen passes (a new function each render would load again).
    const good = (): Promise<WsResult<WorkspaceDesignStatuses>> =>
      Promise.resolve({ ok: true, data: STATUSES });
    const gone = (): Promise<WsResult<WorkspaceDesignStatuses>> =>
      Promise.resolve({ ok: false, status: 404, code: 'NOT_FOUND', details: {} });
    const ok = renderHook(() => useDesignStatuses(good, 'a'));
    await flush();
    expect(ok.result.current.get(O)).toBe('visual_concept');
    const missing = renderHook(() => useDesignStatuses(gone, 'a'));
    await flush();
    expect(missing.result.current.size).toBe(0);
    const off = renderHook(() => useDesignStatuses(null, 'a'));
    expect(off.result.current.size).toBe(0);
  });
});
