import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { ConceptDesignReport } from '@tatva/contracts';
import type { ReactNode } from 'react';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import type { WsResult } from '@/lib/workspace';
import { DesignDetailsBody, DesignDetailsSheet } from './DesignDetails';
import { ResultActionRow } from './ResultActions';
import { WS, t } from './workspace-copy';

// AIA-5: "Design details". Every report here is a TEST FIXTURE, not AI output.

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

describe('DesignDetailsBody', () => {
  it('shows the idea, colours with hex and use, materials, lighting layers, kept and proposed', () => {
    wrap(<DesignDetailsBody report={REPORT} />);
    expect(screen.getByTestId('ws-details-summary')).toHaveTextContent(/Japandi design/);
    expect(screen.getAllByTestId('ws-details-colour')).toHaveLength(2);
    expect(screen.getByText('Pale beige #e9dfcf')).toBeTruthy();
    expect(screen.getByText('Suggested use: Walls and large surfaces')).toBeTruthy();
    expect(screen.getByText('The throw and cushions.')).toBeTruthy();
    expect(screen.getByText(t('ws.details.palette_share', { share: 30 }))).toBeTruthy();
    expect(screen.getByTestId('ws-details-light-ambient')).toBeTruthy();
    expect(screen.getByTestId('ws-details-light-task')).toBeTruthy();
    // An empty layer is not shown (no invented light).
    expect(screen.queryByTestId('ws-details-light-accent')).toBeNull();
    expect(screen.getAllByTestId('ws-details-kept')).toHaveLength(2);
    expect(screen.getAllByText(t('ws.details.proposed')).length).toBeGreaterThanOrEqual(2);
    expect(screen.getAllByText(t('ws.details.existing')).length).toBe(3);
    expect(screen.getByText('Arched window grille, as it is')).toBeTruthy();
    expect(screen.getByTestId('ws-details-note')).toHaveTextContent(/idea made with Tatva AI/);
  });

  it('says so when a list is empty', () => {
    wrap(<DesignDetailsBody report={{ ...REPORT, palette: [], changes: [], notes: [] }} />);
    expect(screen.queryByTestId('ws-details-colour')).toBeNull();
    expect(screen.getByText(t('ws.details.none'))).toBeTruthy();
  });
});

describe('DesignDetailsSheet', () => {
  it('loads, then shows the report', async () => {
    const load = jest.fn((): Promise<WsResult<ConceptDesignReport>> =>
      Promise.resolve({ ok: true, data: REPORT }),
    );
    wrap(<DesignDetailsSheet visible onClose={jest.fn()} load={load} />);
    expect(screen.getByTestId('ws-details-loading')).toBeTruthy();
    await flush();
    expect(load).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('ws-details')).toBeTruthy();
  });

  it('a failed load says so and Try again loads once more', async () => {
    const load = jest
      .fn<Promise<WsResult<ConceptDesignReport>>, [AbortSignal]>()
      .mockResolvedValueOnce({ ok: false, status: 0, code: 'NETWORK', details: {} })
      .mockResolvedValueOnce({ ok: true, data: REPORT });
    wrap(<DesignDetailsSheet visible onClose={jest.fn()} load={load} />);
    await flush();
    expect(screen.getByTestId('ws-details-failed')).toBeTruthy();
    fireEvent.press(screen.getByTestId('ws-details-retry'));
    await flush();
    expect(load).toHaveBeenCalledTimes(2);
    expect(screen.getByTestId('ws-details')).toBeTruthy();
  });
});

describe('ResultActionRow "Design details"', () => {
  const props = {
    actions: { save: 'save' as const, share: false, download: false, refine: true, moreLike: true },
    readOnly: false,
    review: undefined,
    saving: false,
    moreLike: { disabled: false, line: null },
    onSave: jest.fn(),
    onShare: jest.fn(),
    onDownload: jest.fn(),
    onRefine: jest.fn(),
    onMoreLike: jest.fn(),
  };

  it('sits in the More row and opens the sheet', () => {
    const onDetails = jest.fn();
    render(<ResultActionRow {...props} onDetails={onDetails} />);
    expect(screen.queryByTestId('ws-design-details')).toBeNull();
    fireEvent.press(screen.getByTestId('ws-more'));
    fireEvent.press(screen.getByTestId('ws-design-details'));
    expect(onDetails).toHaveBeenCalledTimes(1);
  });

  it('T2-3: "Make the moodboard" sits in the More row, says when it is busy, and is off offline', () => {
    const onMake = jest.fn();
    const { rerender } = render(<ResultActionRow {...props} moodboard={{ busy: false, onMake }} />);
    fireEvent.press(screen.getByTestId('ws-more'));
    expect(screen.getByText('Make the moodboard')).toBeTruthy();
    fireEvent.press(screen.getByTestId('ws-make-moodboard'));
    expect(onMake).toHaveBeenCalledTimes(1);
    rerender(<ResultActionRow {...props} moodboard={{ busy: true, onMake }} />);
    expect(screen.getByText('Making the moodboard')).toBeTruthy();
    rerender(<ResultActionRow {...props} readOnly moodboard={{ busy: false, onMake }} />);
    fireEvent.press(screen.getByTestId('ws-make-moodboard'));
    expect(onMake).toHaveBeenCalledTimes(1);
  });

  it('is absent when the screen gives no concept to describe', () => {
    render(<ResultActionRow {...props} />);
    expect(screen.queryByTestId('ws-more')).toBeNull();
  });

  it('the words are plain and have no em dash', () => {
    const words = Object.entries(WS)
      .filter(([k]) => k.startsWith('ws.details.'))
      .map(([, v]) => v);
    expect(words.length).toBeGreaterThan(10);
    for (const w of words) expect(w).not.toMatch(/—/);
  });
});
