// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/** MB-01: the web list as "Moodboards" (old boards beside, opened once), and as before when off. */
const DOC = '11111111-1111-4111-8111-111111111111';
const BOARD = '22222222-2222-4222-8222-222222222222';
const doc = {
  id: DOC,
  project_id: null,
  title: 'Living room',
  kind: 'infinite',
  source_board_id: null,
  version: 1,
  role: 'owner',
  element_count: 4,
  updated_at: '2026-12-18T10:00:00.000Z',
};
const client = vi.hoisted(() => ({
  listDocuments: vi.fn(),
  listMoodboards: vi.fn(),
  moodboardFromBoard: vi.fn(),
  createDocument: vi.fn(),
}));
const push = vi.hoisted(() => vi.fn());
vi.mock('./canvas-client', () => client);
vi.mock('next/navigation', () => ({ useRouter: () => ({ push }) }));
vi.mock('./CanvasProjectSelect', () => ({
  CanvasProjectSelect: () => null,
  useCanvasProjects: () => ({ projects: [], chosen: 'p1', setChosen: () => {} }),
}));
import { CanvasList } from './CanvasList';

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  client.listDocuments.mockResolvedValue({ ok: true, data: { data: [doc] } });
  client.listMoodboards.mockResolvedValue({
    ok: true,
    data: {
      data: [doc],
      board_stubs: [
        {
          kind: 'board_stub',
          board_id: BOARD,
          title: 'Old kitchen board',
          room_type: 'kitchen',
          item_count: 6,
          updated_at: '2026-12-17T10:00:00.000Z',
        },
      ],
    },
  });
  client.moodboardFromBoard.mockResolvedValue({
    ok: true,
    data: { document_id: DOC, created: true, skipped: [] },
  });
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.clearAllMocks();
});
const show = (moodboard: boolean) =>
  act(async () => {
    root.render(<CanvasList moodboard={moodboard} />);
    await Promise.resolve();
  });

describe('CanvasList as Moodboards', () => {
  it('says moodboard, never canvas, and lists old boards', async () => {
    await show(true);
    expect(client.listMoodboards).toHaveBeenCalledTimes(1);
    expect(client.listDocuments).not.toHaveBeenCalled();
    expect(host.querySelector('h1')!.textContent).toBe('Moodboards');
    expect(host.textContent.toLowerCase()).not.toContain('canvas');
    expect(host.querySelector('[data-testid="moodboard-boards"]')!.textContent).toContain(
      'Old kitchen board',
    );
  });

  it('opens an old board as its moodboard', async () => {
    await show(true);
    const button = host.querySelector<HTMLButtonElement>(
      '[data-testid="moodboard-boards"] button',
    )!;
    await act(async () => {
      button.click();
      await Promise.resolve();
    });
    expect(client.moodboardFromBoard).toHaveBeenCalledWith(BOARD);
    expect(push).toHaveBeenCalledWith(`/canvas/${DOC}`);
  });

  it('off: the old Canvas page, no boards asked for', async () => {
    await show(false);
    expect(client.listMoodboards).not.toHaveBeenCalled();
    expect(host.querySelector('h1')!.textContent).toBe('Canvas');
    expect(host.querySelector('[data-testid="moodboard-boards"]')).toBeNull();
  });
});
