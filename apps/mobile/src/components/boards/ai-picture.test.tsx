import type { BoardItem } from '@tatva/contracts';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { boardsApi } from '@/lib/boards';
import { clearPrivateLinks } from '@/lib/private-link';
import { BoardCanvas } from '../editor/BoardCanvas';
import { faceInfo } from '../editor/faces';
import { AiPictureOwner, clearAiPictures } from './AiPicture';
import { BoardItemTile } from './BoardItemTile';

// T2-3b: the concept picture on a board. Ids are TEST FIXTURES.
const BOARD = '00000000-0000-4000-8000-0000000000b9';
const FILE = '00000000-0000-4000-8000-0000000000f9';
const item = (over: Partial<BoardItem> = {}): BoardItem => ({
  id: '00000000-0000-4000-8000-0000000000a9',
  board_id: BOARD,
  kind: 'ai_design',
  state: 'ok',
  sort_order: 0,
  idea: null,
  note_text: null,
  swatch: null,
  snapshot: {
    title: 'Concept picture',
    professional_name: null,
    placeholder_hash: null,
    w: 1536,
    h: 1024,
  },
  created_at: '2026-11-27T06:00:00.000Z',
  is_sample: false,
  ...over,
});
const second = item({ id: '00000000-0000-4000-8000-0000000000aa' });
const placement = (
  i: BoardItem,
  crop: null | { t: number; r: number; b: number; l: number } = null,
) => ({
  id: `p_00000000${i.id.slice(-2)}`,
  kind: 'item' as const,
  item_id: i.id,
  x: 24,
  y: 70,
  w: 300,
  h: 200,
  crop,
  keep_proportions: true,
  caption: true,
});

let spy: jest.SpyInstance;
beforeEach(() => {
  clearAiPictures();
  clearPrivateLinks();
  spy = jest.spyOn(boardsApi, 'aiPictures').mockResolvedValue({
    board_id: BOARD,
    pictures: [
      { item_id: item().id, state: 'ok', file_id: FILE, width: 1536, height: 1024 },
      { item_id: second.id, state: 'deleted', file_id: null, width: 1536, height: 1024 },
    ],
  });
});
afterEach(() => spy.mockRestore());

const uris = () =>
  JSON.stringify(screen.toJSON())
    .match(/"uri":"[^"]+"/g)
    ?.filter((u) => u.includes(FILE)) ?? [];

describe('T2-3b concept picture', () => {
  it("draws the owner's own picture from its private link, one read per board", async () => {
    render(
      <AiPictureOwner>
        <BoardItemTile item={item()} width={160} />
        <BoardItemTile item={item()} width={160} />
      </AiPictureOwner>,
    );
    await waitFor(() => expect(screen.getAllByTestId('ai-picture')).toHaveLength(2));
    await waitFor(() => expect(uris().length).toBeGreaterThan(0));
    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy).toHaveBeenCalledWith(BOARD);
    expect(screen.getAllByText('Concept picture')).toHaveLength(2);
    expect(screen.getAllByLabelText('Made with Tatva AI')).toHaveLength(2);
  });

  it('a person the board is shared with sees "Private picture" and nothing is asked for', () => {
    render(<BoardItemTile item={item()} width={160} />);
    expect(screen.getByTestId('ai-picture-private')).toBeTruthy();
    expect(screen.getByText('Private picture')).toBeTruthy();
    expect(screen.getByLabelText('Private picture. Only the owner can see it.')).toBeTruthy();
    expect(spy).not.toHaveBeenCalled();
    expect(uris()).toHaveLength(0);
  });

  it('a deleted design says so, from the item or from the pictures route', async () => {
    render(
      <AiPictureOwner>
        <BoardItemTile item={item({ state: 'deleted_ai' })} width={160} />
        <BoardItemTile item={second} width={160} />
      </AiPictureOwner>,
    );
    await waitFor(() =>
      expect(screen.getAllByText('This picture is no longer available.')).toHaveLength(2),
    );
    expect(uris()).toHaveLength(0);
  });

  it('a failed read offers Load again, never "Private picture" to the owner', async () => {
    spy.mockRejectedValueOnce(new Error('offline'));
    render(
      <AiPictureOwner>
        <BoardItemTile item={item()} width={160} />
      </AiPictureOwner>,
    );
    await waitFor(() => expect(screen.getByText('This picture did not load.')).toBeTruthy());
    expect(screen.queryByText('Private picture')).toBeNull();
    fireEvent.press(screen.getByTestId('ai-picture-retry'));
    await waitFor(() => expect(screen.getByTestId('ai-picture')).toBeTruthy());
    expect(spy).toHaveBeenCalledTimes(2);
  });

  it('the canvas and Present draw it at its crop with Tatva AI tag; a recipient sees the private face', async () => {
    const i = item();
    const doc = {
      orientation: 'portrait' as const,
      background: 'ivory' as const,
      placements: [placement(i, { t: 0, r: 0.25, b: 0, l: 0 })],
    };
    for (const mode of ['edit', 'present'] as const) {
      const view = render(
        <AiPictureOwner>
          <BoardCanvas doc={doc} items={new Map([[i.id, i]])} scale={1} mode={mode} />
        </AiPictureOwner>,
      );
      expect(screen.getByTestId('face-ai')).toBeTruthy();
      expect(screen.getByTestId('ai-tag-corner')).toBeTruthy();
      await waitFor(() => expect(screen.getByTestId('ai-picture')).toBeTruthy());
      // The crop shows three quarters of the width: the picture is drawn 400 wide in a 300 box.
      await waitFor(() => expect(JSON.stringify(view.toJSON())).toContain('"width":400'));
      view.unmount();
    }
    render(<BoardCanvas doc={doc} items={new Map([[i.id, i]])} scale={1} mode="present" />);
    expect(screen.getByTestId('ai-picture-private')).toBeTruthy();
    expect(screen.queryByText('No longer available on Tatva')).toBeNull();
  });

  it('is not "gone" while it is live', () => {
    const i = item();
    const f = faceInfo(placement(i), new Map([[i.id, i]]));
    expect(f).toMatchObject({ gone: false, isAi: true, kind: 'ai_design' });
    expect(f.aspect).toBeCloseTo(1.5);
    const gone = item({ state: 'deleted_ai' });
    expect(faceInfo(placement(gone), new Map([[gone.id, gone]])).gone).toBe(true);
  });
});
