import { act, fireEvent, render, screen } from '@testing-library/react-native';
import type * as BoardsModule from '@/lib/boards';
import { ProBoardsBlock, proBoardShown, useProBoard } from '@/components/home/ProBoardsBlock';

/** P-10 "Your purchases and boards", the boards half (prompt 70.3, A1-PLAN T16, D-A1-15). */

const mockPush = jest.fn<void, unknown[]>();
const mockNavigate = jest.fn<void, unknown[]>();
jest.mock('expo-router', () => ({
  router: {
    push: (...a: unknown[]) => mockPush(...a),
    navigate: (...a: unknown[]) => mockNavigate(...a),
  },
}));

let mockFlags = { canvas: false, boards: true, canvas_prefs: false, ai: false };
const mockLoad = jest.fn<Promise<unknown>, []>();
jest.mock('@/lib/boards', () => {
  const actual = jest.requireActual<typeof BoardsModule>('@/lib/boards');
  return { ...actual, useAppFlags: () => mockFlags, loadBoardList: () => mockLoad() };
});

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const board = (n: number, items: number) => ({
  id: id(n),
  name: `Board ${n}`,
  room_type: null,
  cover: null,
  cover_kind: 'empty',
  cover_swatches: [],
  thumbs: [],
  item_count: items,
  tag: null,
  last_edited_at: '2026-10-28T08:00:00.000Z',
});
const list = (...data: object[]) =>
  Promise.resolve({ value: { data, next_cursor: null }, loadedAt: '', fromCache: false });

function Block() {
  const { load, retry } = useProBoard();
  return load && proBoardShown(load) ? <ProBoardsBlock load={load} onRetry={retry} /> : null;
}
const flush = async () => {
  await act(async () => {
    for (let i = 0; i < 6; i += 1) await Promise.resolve();
  });
};

beforeEach(() => {
  mockFlags = { canvas: false, boards: true, canvas_prefs: false, ai: false };
  mockLoad.mockReset();
  mockPush.mockReset();
  mockNavigate.mockReset();
});

describe('P-10 boards block', () => {
  it('is absent and reads nothing while features.boards is off', async () => {
    mockFlags = { ...mockFlags, boards: false };
    render(<Block />);
    await flush();
    expect(screen.queryByText('Your purchases and boards')).toBeNull();
    expect(mockLoad).not.toHaveBeenCalled();
  });

  it('is absent with no board that has items', async () => {
    mockLoad.mockImplementation(() => list(board(1, 0)));
    render(<Block />);
    await flush();
    expect(screen.queryByText('Your purchases and boards')).toBeNull();
  });

  it('shows the most recently edited board with items, which opens B-02', async () => {
    mockLoad.mockImplementation(() => list(board(1, 0), board(2, 5), board(3, 9)));
    render(<Block />);
    await flush();
    expect(screen.getByText('Your purchases and boards')).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: 'Board 2, board, 5 items' }));
    expect(mockPush).toHaveBeenCalledWith(`/boards/${id(2)}`);
    expect(screen.queryByRole('button', { name: /^Board 3/ })).toBeNull();
    fireEvent.press(screen.getByRole('button', { name: 'All boards' }));
    expect(mockNavigate).toHaveBeenCalledWith('/canvas');
  });

  it('a failed read is one line with Try again, which reads again', async () => {
    mockLoad.mockImplementationOnce(() => Promise.reject(new Error('down')));
    mockLoad.mockImplementation(() => list(board(2, 5)));
    render(<Block />);
    await flush();
    expect(screen.getByText("Boards couldn't load. Try again.")).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: 'Try again' }));
    await flush();
    expect(screen.getByRole('button', { name: 'Board 2, board, 5 items' })).toBeTruthy();
  });
});
