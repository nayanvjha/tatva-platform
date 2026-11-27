import { act, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react-native';
import {
  deriveRoomFindings,
  summariseRoomReading,
  type RoomReadingV3,
  type WorkspaceReading,
} from '@tatva/contracts';
import { readingNonce, useReadingControls } from '@/lib/workspace-reading';
import { ReadingPanel, type ReadingPanelProps } from './ReadingPanel';
import { pollBusy, pollSignature } from './workspace-model';

// ARD 05: "Your room" on the phone. The reading is a TEST FIXTURE shaped like the API's
// `WorkspaceReading`; nothing here is real AI output. No simulator (house rule): Jest only.

const conf = (level: 'high' | 'medium' | 'low', score: number) => ({ level, score });
const V3: RoomReadingV3 = {
  room_type_guess: 'living',
  space_impression: 'medium',
  walls: [
    { side: 'left', visible: 'full', finish: 'paint', colour: null, confidence: conf('high', 0.9) },
  ],
  windows: [
    {
      kind: 'window',
      wall: 'left',
      horizontal: 'left',
      box: [0.1, 0.1, 0.3, 0.5],
      covering: null,
      confidence: conf('medium', 0.5),
    },
    {
      kind: 'window',
      wall: 'left',
      horizontal: 'centre',
      box: null,
      covering: null,
      confidence: conf('high', 0.8),
    },
  ],
  doors: [
    {
      kind: 'door',
      wall: 'right',
      horizontal: 'right',
      box: null,
      covering: null,
      confidence: conf('low', 0.2),
    },
  ],
  ceiling: { type: 'flat', finish: null, fixtures: [], confidence: conf('medium', 0.5) },
  floor: {
    material: 'vitrified-tile',
    finish: 'polished',
    pattern: null,
    confidence: conf('high', 0.78),
  },
  features: [],
  furniture: [
    {
      category: 'sofa',
      material: null,
      condition: 'good',
      box: [0.3, 0.5, 0.7, 0.85],
      confidence: conf('high', 0.92),
    },
  ],
  materials: [],
  lighting: {
    sources: [],
    natural_light_direction: 'from_left',
    time_of_day_guess: 'day',
    confidence: conf('high', 0.8),
  },
  camera: {
    height: 'eye_level',
    lens: 'wide',
    position: 'corner',
    horizon_y: 0.46,
    confidence: conf('medium', 0.6),
  },
  occlusions: [],
  relationships: [],
  field_confidence: {
    room_type: conf('high', 0.9),
    walls: conf('high', 0.8),
    openings: conf('high', 0.75),
    ceiling: conf('medium', 0.5),
    floor: conf('high', 0.78),
    furniture: conf('high', 0.85),
    lighting: conf('high', 0.8),
    camera: conf('medium', 0.6),
  },
  uncertainty_notes: [],
  extensions: { segmentation: null, depth: null },
};

const reading = (over: Partial<WorkspaceReading> = {}): WorkspaceReading => ({
  run_id: '00000000-0000-4000-8000-000000000009',
  status: 'done',
  version: 3,
  prompt_version: 'p3',
  v3: V3,
  findings: deriveRoomFindings(V3),
  edits: {},
  summary: summariseRoomReading(V3),
  provenance: null,
  refusal: null,
  error_code: null,
  use_returned: false,
  can_retry: false,
  ...over,
});

function show(over: Partial<ReadingPanelProps> = {}) {
  const props: ReadingPanelProps = {
    reading: reading(),
    hasPhoto: true,
    notSetUp: false,
    offline: false,
    busy: false,
    onRetry: jest.fn(),
    onCancel: jest.fn(),
    onEdit: jest.fn().mockResolvedValue(true),
    onChooseAnother: jest.fn(),
    ...over,
  };
  render(<ReadingPanel {...props} />);
  return props;
}

/** Every text node under the reading chips, joined. */
const chipText = () =>
  screen
    .getByTestId('reading-chips')
    .findAll((n) => typeof n.props.children === 'string')
    .map((n) => n.props.children as string)
    .join(' ');

describe('ReadingPanel (phone)', () => {
  it('done: grouped chips with only the three confidence words, no digit or %', () => {
    show();
    // T2-4: the finished reading reads as "What Tatva understands" in groups.
    expect(screen.getByText('What Tatva understands')).toBeTruthy();
    expect(screen.getByLabelText('Living room, clearly visible')).toBeTruthy();
    const words = chipText();
    expect(words).toContain('Clearly visible');
    expect(words).toContain('Partly visible');
    expect(words).toContain('Guessed');
    expect(words).toContain('Two windows on the left');
    expect(words).not.toMatch(/\d|%/);
    expect(screen.getByLabelText('Two windows on the left, partly visible')).toBeTruthy();
  });

  it('tapping a chip opens a small sheet; a choice sends the correction', async () => {
    const props = show();
    fireEvent.press(screen.getByTestId('reading-chip-floor'));
    expect(screen.getByTestId('reading-editor')).toBeTruthy();
    await act(async () => {
      fireEvent.press(screen.getByLabelText('Marble'));
      await Promise.resolve();
    });
    expect(props.onEdit).toHaveBeenCalledWith({ floor: { material: 'marble' } });
  });

  it('furniture: not in my room, and add', async () => {
    const props = show();
    fireEvent.press(screen.getByTestId('reading-chip-furniture_sofa'));
    await act(async () => {
      fireEvent.press(screen.getByText('Not in my room'));
      await Promise.resolve();
    });
    expect(props.onEdit).toHaveBeenCalledWith({ furniture: { add: [], remove: ['sofa'] } });
    fireEvent.press(screen.getByText('Add furniture'));
    await act(async () => {
      fireEvent.press(screen.getByLabelText('Bench'));
      await Promise.resolve();
    });
    expect(props.onEdit).toHaveBeenCalledWith({ furniture: { add: ['bench'], remove: [] } });
  });

  it('an edited chip says "Edited by you"', () => {
    show({ reading: reading({ edits: { room_type: 'study' } }) });
    expect(screen.getByLabelText('Study, edited by you')).toBeTruthy();
  });

  it('reading, failed (use returned only when said), refused, not set up, offline', () => {
    const r = show({ reading: reading({ status: 'running', v3: null, summary: [] }) });
    expect(screen.getByText('Reading your room')).toBeTruthy();
    fireEvent.press(screen.getByText('Cancel'));
    expect(r.onCancel).toHaveBeenCalled();
    screen.unmount();

    const f = show({
      reading: reading({
        status: 'failed',
        v3: null,
        summary: [],
        use_returned: true,
        can_retry: true,
      }),
    });
    expect(screen.getByText('We could not read this photo.')).toBeTruthy();
    expect(screen.getByText('Nothing was used up.')).toBeTruthy();
    fireEvent.press(screen.getByTestId('reading-retry'));
    expect(f.onRetry).toHaveBeenCalled();
    screen.unmount();

    show({ reading: reading({ status: 'unclear_photo', v3: null, summary: [] }) });
    expect(screen.queryByText('Nothing was used up.')).toBeNull();
    screen.unmount();

    const x = show({ reading: reading({ refusal: 'document', v3: null, summary: [] }) });
    fireEvent.press(screen.getByText('Choose another photo'));
    expect(x.onChooseAnother).toHaveBeenCalled();
    screen.unmount();

    show({ reading: null, notSetUp: true });
    expect(screen.getByTestId('reading-not-set-up')).toBeTruthy();
    screen.unmount();

    show({ offline: true });
    expect(screen.getByTestId('reading-offline')).toBeTruthy();
    expect(screen.queryByText('Add furniture')).toBeNull();
  });

  it('partly read: three or more areas guessed', () => {
    const low = {
      ...V3,
      field_confidence: {
        ...V3.field_confidence,
        room_type: conf('low', 0.1),
        walls: conf('low', 0.1),
        floor: conf('low', 0.1),
      },
    };
    show({ reading: reading({ v3: low }) });
    expect(screen.getByText('Some parts were hard to see')).toBeTruthy();
  });
});

describe('reading helpers', () => {
  it('a Read again nonce fits the API pattern and differs each time', () => {
    const a = readingNonce();
    expect(a).toMatch(/^[A-Za-z0-9_-]{8,64}$/);
    expect(readingNonce()).not.toBe(a);
  });

  it('the one poller is busy while the reading runs', () => {
    const running = { runs: [], reading: reading({ status: 'queued', v3: null }) } as never;
    const done = { runs: [], reading: reading() } as never;
    expect(pollBusy(running)).toBe(true);
    expect(pollBusy(done)).toBe(false);
    expect(pollSignature(running)).not.toBe(pollSignature(done));
  });
});

describe('useReadingControls (phone auto start)', () => {
  type Ws = Parameters<typeof useReadingControls>[0];
  type Features = Parameters<typeof useReadingControls>[1];
  const ws = (project: unknown) => {
    const startReading = jest
      .fn()
      .mockResolvedValue({ ok: true, data: reading({ status: 'queued' }) });
    const w = {
      project,
      cachedAt: null,
      startReading,
      editReading: jest.fn().mockResolvedValue({ ok: true, data: reading() }),
      cancelReading: jest.fn().mockResolvedValue({ ok: true, data: undefined }),
    } as unknown as Ws;
    return { w, startReading };
  };
  const on = { photo_analysis: { state: 'on', missing: [] } } as unknown as Features;
  const notSetUp = { photo_analysis: { state: 'not_set_up', missing: [] } } as unknown as Features;

  it('starts once when the project has a saved room and no reading', async () => {
    const { w, startReading } = ws({ reading: null, source_photo_set_id: 'set' });
    const { rerender } = renderHook(() => useReadingControls(w, on, false));
    await waitFor(() => expect(startReading).toHaveBeenCalledTimes(1));
    rerender({});
    expect(startReading).toHaveBeenCalledTimes(1);
    expect(startReading).toHaveBeenCalledWith({ accept_warnings: true });
  });

  it('does not start offline, when not set up, or with a reading', () => {
    const a = ws({ reading: null, source_photo_set_id: 'set' });
    renderHook(() => useReadingControls(a.w, on, true));
    const b = ws({ reading: null, source_photo_set_id: 'set' });
    renderHook(() => useReadingControls(b.w, notSetUp, false));
    const c = ws({ reading: reading(), source_photo_set_id: 'set' });
    renderHook(() => useReadingControls(c.w, on, false));
    for (const x of [a, b, c]) expect(x.startReading).not.toHaveBeenCalled();
  });
});
