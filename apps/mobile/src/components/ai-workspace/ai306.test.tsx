import { act, fireEvent, render, renderHook, screen } from '@testing-library/react-native';
import type { ChatFigure, ProjectMemoryItem } from '@tatva/contracts';
import {
  FigureList,
  MemoryList,
  figureValue,
  useProjectMemory,
  type MemoryApi,
} from './MemoryList';
import { t } from './workspace-copy';

// AI3-06: the engine figures in a chat reply and "What Tatva remembers" on the phone. Every id,
// figure and line below is a TEST FIXTURE, not AI output.

jest.mock('@/lib/session/store', () => ({ sessionStore: { get: () => Promise.resolve('token') } }));

const flush = async () => {
  await act(async () => {
    for (let i = 0; i < 10; i += 1) await Promise.resolve();
  });
};

const FIGURES: ChatFigure[] = [
  {
    ref: 'r1.n1',
    tool: 'check_clearances',
    value: 600,
    unit: 'mm',
    label: 'bed side gap',
    basis: 'estimate',
  },
  {
    ref: 'r2.n1',
    tool: 'compute_quantities',
    value: 12.5,
    unit: 'm2',
    label: 'Floor finish area',
    basis: 'measured',
  },
];

const line = (id: string, text: string): ProjectMemoryItem => ({
  id,
  kind: 'requirement',
  text,
  source_turn_id: null,
  approved_by_member: true,
  created_at: '2026-12-01T00:00:00.000Z',
});

const fakeApi = (
  items: ProjectMemoryItem[],
  removeOk = true,
): MemoryApi & { removed: string[] } => {
  const removed: string[] = [];
  return {
    removed,
    list: jest.fn(() => Promise.resolve({ ok: true as const, data: { items } })),
    remove: jest.fn((_p: string, id: string) => {
      removed.push(id);
      return Promise.resolve(
        removeOk
          ? { ok: true as const, data: undefined }
          : { ok: false as const, status: 500, code: 'INTERNAL', details: {} },
      );
    }),
  };
};

describe('AI3-06 figures in a reply', () => {
  it('shows each engine figure with its Estimate or Measured tag', () => {
    render(<FigureList figures={FIGURES} />);
    expect(screen.getByText(t('ws.chat.figures'))).toBeTruthy();
    expect(screen.getByText('bed side gap: 600 mm')).toBeTruthy();
    expect(screen.getByText('Floor finish area: 12.5 m²')).toBeTruthy();
    expect(screen.getByTestId('ws-chat-figure-estimate')).toBeTruthy();
    expect(screen.getByTestId('ws-chat-figure-measured')).toBeTruthy();
    expect(screen.getByText('Estimate')).toBeTruthy();
    expect(screen.getByText('Measured')).toBeTruthy();
  });

  it('shows nothing without figures, and writes values as the server does', () => {
    render(<FigureList figures={[]} />);
    expect(screen.queryByTestId('ws-chat-figures')).toBeNull();
    expect(figureValue({ value: 1200, unit: 'mm' })).toBe('1,200 mm');
    expect(figureValue({ value: 3, unit: 'nos' })).toBe('3');
  });
});

describe('AI3-06 What Tatva remembers', () => {
  it('lists the lines and removes one', async () => {
    const api = fakeApi([line('m1', 'We need a study corner'), line('m2', 'No dark wallpaper')]);
    const { result } = renderHook(() => useProjectMemory('p1', 0, api));
    await flush();
    render(<MemoryList memory={result.current} />);
    expect(screen.getByText(t('ws.memory.title'))).toBeTruthy();
    expect(screen.getAllByTestId('ws-memory-item')).toHaveLength(2);
    const remove = screen.getByLabelText(
      t('ws.memory.remove_label', { text: 'We need a study corner' }),
    );
    act(() => {
      fireEvent.press(remove);
    });
    await flush();
    expect(api.removed).toEqual(['m1']);
    expect(result.current.items.map((i) => i.text)).toEqual(['No dark wallpaper']);
  });

  it('is hidden while the switch is off (404) or when nothing is remembered', async () => {
    const off: MemoryApi = {
      list: () => Promise.resolve({ ok: false, status: 404, code: 'NOT_FOUND', details: {} }),
      remove: jest.fn(),
    };
    const { result } = renderHook(() => useProjectMemory('p1', 0, off));
    await flush();
    expect(result.current.on).toBe(false);
    render(<MemoryList memory={result.current} />);
    expect(screen.queryByTestId('ws-memory')).toBeNull();
    const none = fakeApi([]);
    const empty = renderHook(() => useProjectMemory('p1', 0, none));
    await flush();
    render(<MemoryList memory={empty.result.current} />);
    expect(screen.queryByTestId('ws-memory')).toBeNull();
  });

  it('keeps the line and says so when the remove fails', async () => {
    const api = fakeApi([line('m1', 'Keep the pooja corner')], false);
    const { result } = renderHook(() => useProjectMemory('p1', 0, api));
    await flush();
    await act(async () => {
      await result.current.remove('m1');
    });
    expect(result.current.items).toHaveLength(1);
    expect(result.current.failed).toBe(true);
    render(<MemoryList memory={result.current} />);
    expect(screen.getByTestId('ws-memory-failed')).toBeTruthy();
  });
});
