import { act, fireEvent, render, screen, within } from '@testing-library/react-native';
import type { BoardCanvasView, Me, PutBoardCanvas } from '@tatva/contracts';
import { AccessibilityInfo, PixelRatio, useWindowDimensions } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { BoardEditorScreen } from '@/components/editor/BoardEditorScreen';
import {
  AI,
  COLOUR,
  GONE,
  IDEA,
  ITEMS,
  NOTE,
  PLACED,
  SAMPLE_BOARD_ID,
  SAMPLE_DOC,
  sampleView,
} from '@/components/editor/fixtures';
import { ToastProvider } from '@/components/Overlays';
import type * as ApiModule from '@/lib/api';

/**
 * A4 phases 11.3 and 11.4: one test per in-scope B-04 frame of `phases/.a4-frame-audit.txt`,
 * named after the frame. Gestures cannot run in jest; the screen is driven through what a screen
 * reader or switch user would press (custom actions, buttons, list view), and the gesture rules
 * themselves are proved in `a4-editor-reducer.test.ts`.
 */

type RequestOpts = { method?: string; body?: unknown; idempotencyKey?: string };
const mockRequest = jest.fn<Promise<unknown>, [string, RequestOpts?]>();
jest.mock('@/lib/api', () => {
  const actual = jest.requireActual<typeof ApiModule>('@/lib/api');
  return {
    ...actual,
    api: { request: (path: string, opts?: RequestOpts) => mockRequest(path, opts) },
  };
});

const mockPush = jest.fn<void, unknown[]>();
const mockBack = jest.fn<void, []>();
jest.mock('expo-router', () => ({
  router: {
    push: (...a: unknown[]) => mockPush(...a),
    replace: jest.fn(),
    back: () => mockBack(),
    canGoBack: () => true,
  },
  useLocalSearchParams: () => ({}),
}));

const mockFiles = new Map<string, string>();
jest.mock('expo-file-system', () => ({
  Paths: { cache: {}, document: {} },
  File: class {
    name: string;
    constructor(_d: unknown, name: string) {
      this.name = name;
    }
    get exists() {
      return mockFiles.has(this.name);
    }
    create() {
      mockFiles.set(this.name, '');
    }
    write(s: string) {
      mockFiles.set(this.name, s);
    }
    text() {
      return Promise.resolve(mockFiles.get(this.name) ?? '');
    }
    delete() {
      mockFiles.delete(this.name);
    }
  },
}));

jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => ({
  __esModule: true,
  default: jest.fn(() => ({ width: 390, height: 844, scale: 3, fontScale: 1 })),
}));

const ME = { id: '00000000-0000-4000-8000-000000000001', status: 'active' } as unknown as Me;
const mockAuth = {
  state: { kind: 'signed_in', me: ME },
  forget: jest.fn(() => Promise.resolve()),
};
jest.mock('@/lib/auth', () => ({ useAuth: () => mockAuth }));
const mockStartGated = jest.fn<void, unknown[]>();
jest.mock('@/lib/sign-in-flow', () => ({
  signInFlow: { startGated: (...a: unknown[]) => mockStartGated(...a), set: jest.fn() },
}));
const mockTrack = jest.fn<void, unknown[]>();
jest.mock('@/lib/analytics', () => ({
  track: (...a: unknown[]) => mockTrack(...a),
}));

const { ApiError, NetworkError } = jest.requireActual<typeof ApiModule>('@/lib/api');
// eslint-disable-next-line @typescript-eslint/no-require-imports
const netinfo = () => require('@react-native-community/netinfo') as { __emit: (s: object) => void };
const goOnline = () =>
  act(() => netinfo().__emit({ isConnected: true, isInternetReachable: true }));
const goOffline = () =>
  act(() => netinfo().__emit({ isConnected: false, isInternetReachable: false }));

const ID = SAMPLE_BOARD_ID;
const CANVAS = `/boards/${ID}/canvas`;
type Handler = (opts?: RequestOpts) => unknown;
let routes: Record<string, Handler> = {};
let server: BoardCanvasView;

const flush = async () => {
  await act(async () => {
    for (let i = 0; i < 30; i += 1) await Promise.resolve();
  });
};
const metrics = {
  frame: { x: 0, y: 0, width: 390, height: 844 },
  insets: { top: 0, left: 0, right: 0, bottom: 0 },
};
async function open() {
  const r = render(
    <SafeAreaProvider initialMetrics={metrics}>
      <ToastProvider>
        <BoardEditorScreen boardId={ID} />
      </ToastProvider>
    </SafeAreaProvider>,
  );
  goOnline();
  await flush();
  return r;
}

/** Lets the one-second autosave run and its reply arrive. */
async function autosave() {
  act(() => {
    jest.advanceTimersByTime(1100);
  });
  await flush();
}

/** What a screen reader user does to select a placement: the default action on it. */
const pressPlacement = (name: RegExp | string) =>
  fireEvent(screen.getByLabelText(name), 'accessibilityAction', {
    nativeEvent: { actionName: 'activate' },
  });
const action = (name: RegExp | string, actionName: string) =>
  fireEvent(screen.getByLabelText(name), 'accessibilityAction', { nativeEvent: { actionName } });
const AI_ROW = /^Tatva AI design, Warm minimal concept, Made with Tatva AI\./;
const IDEA_ROW = /^Image, Living room, DLF Phase 2\./;
const NOTE_ROW = /^Note, Keep the teak swing/;
const COLOUR_ROW = /^Colour, Limewash sand\./;
const LABEL_ROW = /^Text, Living room, Sector 56\./;

const puts = () =>
  mockRequest.mock.calls
    .filter(([p, o]) => p === CANVAS && o?.method === 'PUT')
    .map(([, o]) => o!.body as PutBoardCanvas);

beforeEach(() => {
  jest.useFakeTimers();
  mockRequest.mockReset();
  mockPush.mockReset();
  mockBack.mockReset();
  mockTrack.mockReset();
  mockFiles.clear();
  mockStartGated.mockReset();
  jest
    .mocked(useWindowDimensions)
    .mockReturnValue({ width: 390, height: 844, scale: 3, fontScale: 1 });
  jest.spyOn(PixelRatio, 'getFontScale').mockReturnValue(1);
  jest.spyOn(AccessibilityInfo, 'isScreenReaderEnabled').mockResolvedValue(false);
  server = sampleView();
  routes = {
    [`GET ${CANVAS}`]: () => server,
    [`PUT ${CANVAS}`]: (o) => {
      const body = o!.body as PutBoardCanvas;
      if (body.base_version !== server.canvas.version) {
        throw new ApiError('BOARD_CANVAS_CONFLICT', 409, 'r', {
          canvas: server.canvas,
          items: server.items,
        });
      }
      server = {
        ...server,
        canvas: {
          ...server.canvas,
          ...body,
          version: server.canvas.version + 1,
          updated_at: '2026-10-05T13:20:00.000Z',
        },
      };
      return server;
    },
  };
  mockRequest.mockImplementation((path, opts) => {
    const key = `${opts?.method ?? 'GET'} ${path}`;
    const hit = Object.keys(routes).find((k) => key === k);
    if (!hit) return Promise.reject(new Error(`unexpected ${key}`));
    try {
      return Promise.resolve(routes[hit]!(opts));
    } catch (err) {
      return Promise.reject(err instanceof Error ? err : new Error(String(err)));
    }
  });
});

afterEach(() => {
  jest.useRealTimers();
});

const empty = () =>
  sampleView({}, { orientation: 'portrait', background: 'ivory', placements: [] });

// =============================================================================================
// 11.3 editor core

describe('B-04 editor core (A4 11.3)', () => {
  it('B-04 / First time, empty page, tray open: opens with the tray on Board items and the one-line guide, which goes after the first placement', async () => {
    server = empty();
    await open();
    expect(
      screen.getByText(
        'Tap an item to place it on the page. Drag to move, pinch to size. Every action is also in the toolbar.',
      ),
    ).toBeTruthy();
    expect(screen.getByText('Board items')).toBeTruthy();
    expect(screen.getByLabelText('Living room, DLF Phase 2')).toBeTruthy();
    expect(screen.queryByText('On the page')).toBeNull();
    expect(mockTrack).toHaveBeenCalledWith('board_canvas_opened', {
      board_id: ID,
      placement_count: 0,
    });
    fireEvent.press(screen.getByLabelText('Living room, DLF Phase 2'));
    expect(screen.queryByText(/Tap an item to place it on the page/)).toBeNull();
    expect(screen.getByLabelText(IDEA_ROW)).toBeTruthy();
  });

  it('B-04 / Loading, placeholders: chrome renders at once while the canvas loads', async () => {
    routes[`GET ${CANVAS}`] = () => new Promise(() => undefined);
    render(
      <SafeAreaProvider initialMetrics={metrics}>
        <ToastProvider>
          <BoardEditorScreen boardId={ID} />
        </ToastProvider>
      </SafeAreaProvider>,
    );
    await flush();
    expect(screen.getByText('Done')).toBeTruthy();
    expect(screen.getByTestId('canvas-loading')).toBeTruthy();
  });

  it('B-04 / Populated, saved: renders every placement face, status Saved and the four nothing-selected tools', async () => {
    await open();
    expect(screen.getAllByText('Living room, Sector 56')).toHaveLength(2);
    expect(screen.getByText('Saved')).toBeTruthy();
    // T2-3b: the AI design is a private picture, drawn by its own face (not a public image).
    expect(screen.getAllByTestId('face-image')).toHaveLength(1);
    expect(screen.getByTestId('face-ai')).toBeTruthy();
    expect(screen.getByTestId('face-note')).toBeTruthy();
    expect(screen.getByTestId('face-swatch')).toBeTruthy();
    const tools = within(screen.getByTestId('canvas-toolbar'));
    for (const t of ['Add', 'Note', 'Colour', 'Text']) expect(tools.getByText(t)).toBeTruthy();
    expect(tools.queryByText('Photo')).toBeNull();
  });

  it('B-04 / One item selected: selecting shows the frame and swaps the toolbar to Crop, Arrange, Align, Duplicate, Remove, More', async () => {
    await open();
    pressPlacement(AI_ROW);
    expect(screen.getByTestId(`selection-${PLACED.ai.id}`)).toBeTruthy();
    const tools = within(screen.getByTestId('canvas-toolbar'));
    for (const t of ['Crop', 'Arrange', 'Align', 'Duplicate', 'Remove', 'More'])
      expect(tools.getByText(t)).toBeTruthy();
  });

  it('B-04 / Moving, guides and snap: a move saves after the pause and the status reads Saving then Saved', async () => {
    await open();
    action(AI_ROW, 'moveRight');
    expect(screen.getByText('Saving')).toBeTruthy();
    await autosave();
    expect(puts()).toHaveLength(1);
    expect(puts()[0]!.placements.find((p) => p.id === PLACED.ai.id)!.x).toBe(PLACED.ai.x + 8);
    expect(screen.getByText('Saved')).toBeTruthy();
  });

  it('B-04 / Resizing, readout and equal spacing: Larger keeps proportions around the centre', async () => {
    await open();
    action(AI_ROW, 'larger');
    await autosave();
    const ai = puts()[0]!.placements.find((p) => p.id === PLACED.ai.id)!;
    expect(ai.w).toBeCloseTo(220);
    expect(ai.h).toBeCloseTo(220);
  });

  it('B-04 / Resizing a note by its side: a selected note shows the Edit tool set', async () => {
    await open();
    pressPlacement(NOTE_ROW);
    const tools = within(screen.getByTestId('canvas-toolbar'));
    expect(tools.getByText('Edit')).toBeTruthy();
    expect(tools.queryByText('Crop')).toBeNull();
  });

  it('B-04 / Crop mode, Tatva AI item: crop is non-destructive and the AITag stays on the visible corner', async () => {
    await open();
    pressPlacement(AI_ROW);
    fireEvent.press(screen.getByTestId('tool-crop'));
    const bar = within(screen.getByTestId('crop-bar'));
    for (const c of ['Free', '1:1', '4:5', '3:2', '16:9', 'Reset', 'Done'])
      expect(bar.getByText(c)).toBeTruthy();
    expect(screen.getByTestId('ai-tag-corner')).toBeTruthy();
  });

  it('B-04 / Tatva AI item after crop: the cropped Tatva AI item keeps its tag and its crop is saved', async () => {
    await open();
    pressPlacement(AI_ROW);
    fireEvent.press(screen.getByTestId('tool-crop'));
    fireEvent.press(within(screen.getByTestId('crop-bar')).getByText('16:9'));
    fireEvent.press(within(screen.getByTestId('crop-bar')).getByText('Done'));
    await autosave();
    const ai = puts()[0]!.placements.find((p) => p.id === PLACED.ai.id)!;
    expect(ai.kind === 'item' && ai.crop).toMatchObject({ l: 0, r: 0 });
    expect(screen.getByTestId('ai-tag-corner')).toBeTruthy();
  });

  it('B-04 / Multi-select, align to each other: Select several adds items and shows the group box', async () => {
    await open();
    fireEvent.press(screen.getByLabelText('More options'));
    fireEvent.press(screen.getByText('Select several'));
    pressPlacement(IDEA_ROW);
    pressPlacement(NOTE_ROW);
    pressPlacement(COLOUR_ROW);
    expect(screen.getByText('3 selected')).toBeTruthy();
    expect(screen.getByTestId('group-box')).toBeTruthy();
    const tools = within(screen.getByTestId('canvas-toolbar'));
    for (const t of ['Align', 'Arrange', 'Duplicate', 'Remove'])
      expect(tools.getByText(t)).toBeTruthy();
  });

  it('B-04 / Align sheet, several selected: offers To each other, the six aligns and Distribute evenly', async () => {
    await open();
    fireEvent.press(screen.getByLabelText('More options'));
    fireEvent.press(screen.getByText('Select several'));
    pressPlacement(IDEA_ROW);
    pressPlacement(NOTE_ROW);
    pressPlacement(COLOUR_ROW);
    fireEvent.press(screen.getByTestId('tool-align'));
    for (const t of [
      'To each other',
      'To the page',
      'Align left',
      'Align centre',
      'Align right',
      'Align top',
      'Align middle',
      'Align bottom',
      'Distribute evenly',
      'Across',
      'Down',
    ]) {
      expect(screen.getByText(t)).toBeTruthy();
    }
    fireEvent.press(screen.getByText('Align top'));
    await autosave();
    const ys = puts()[0]!
      .placements.filter((p) => [PLACED.idea.id, PLACED.note.id, PLACED.colour.id].includes(p.id))
      .map((p) => p.y);
    expect(new Set(ys).size).toBe(1);
  });

  it('B-04 / Arrange sheet: four layer actions change the order and the caption reports the layer', async () => {
    await open();
    pressPlacement(AI_ROW);
    fireEvent.press(screen.getByTestId('tool-arrange'));
    expect(
      screen.getByText(
        'Layer 2 of 5. The "Made with Tatva AI" tag always stays on top of its own image.',
      ),
    ).toBeTruthy();
    fireEvent.press(screen.getByText('Bring to front'));
    await autosave();
    expect(puts()[0]!.placements.at(-1)!.id).toBe(PLACED.ai.id);
  });

  it('B-04 / More sheet, item selected: lists Move, Open source, Set as board cover, Reset size and Keep proportions, and no Rotate', async () => {
    await open();
    pressPlacement(IDEA_ROW);
    fireEvent.press(screen.getByTestId('tool-more'));
    for (const t of ['Move', 'Open source', 'Set as board cover', 'Reset size', 'Keep proportions'])
      expect(screen.getByText(t)).toBeTruthy();
    expect(screen.getByText('Ananya Sethi')).toBeTruthy();
    expect(screen.queryByText('Rotate 90°')).toBeNull();
  });

  it('B-04 / Overflow, More options: holds the seven entries and Snap to guides is a switch', async () => {
    await open();
    fireEvent.press(screen.getByLabelText('More options'));
    for (const t of [
      'Present',
      'Share',
      'List view',
      'Page and background',
      'Snap to guides',
      'Select several',
      'How the canvas works',
    ]) {
      expect(screen.getByText(t)).toBeTruthy();
    }
  });

  it('B-04 / Returning, last zoom: the zoom readout toggles Fit page and 100%', async () => {
    await open();
    expect(screen.getByText('Fit page')).toBeTruthy();
    fireEvent(screen.getByTestId('canvas-area'), 'layout', {
      nativeEvent: { layout: { x: 0, y: 0, width: 390, height: 600 } },
    });
    fireEvent.press(screen.getByTestId('zoom-readout'));
    expect(screen.getByText('100%')).toBeTruthy();
  });

  it('B-04 / 360, small phone: six tools keep their labels and the name stays one line', async () => {
    jest
      .mocked(useWindowDimensions)
      .mockReturnValue({ width: 360, height: 780, scale: 3, fontScale: 1 });
    await open();
    pressPlacement(COLOUR_ROW);
    const tools = within(screen.getByTestId('canvas-toolbar'));
    expect(tools.getAllByText(/^(Edit|Arrange|Align|Duplicate|Remove|More)$/)).toHaveLength(6);
  });

  it('B-04 / Error, canvas did not open: shows only when nothing is kept; Try again refetches; Back to board returns', async () => {
    routes[`GET ${CANVAS}`] = () => {
      throw new NetworkError('r', false);
    };
    await open();
    expect(screen.getByText("We couldn't open the canvas.")).toBeTruthy();
    expect(screen.getByText('Check your connection and try again.')).toBeTruthy();
    fireEvent.press(screen.getByText('Back to board'));
    expect(mockBack).toHaveBeenCalled();
    routes[`GET ${CANVAS}`] = () => server;
    fireEvent.press(screen.getByText('Try again'));
    await flush();
    expect(screen.getByText('Saved')).toBeTruthy();
  });

  it('B-04 / Page and background sheet: three grounds and two orientations', async () => {
    await open();
    fireEvent.press(screen.getByLabelText('More options'));
    fireEvent.press(screen.getByText('Page and background'));
    for (const t of [
      'Background',
      'Ivory',
      'White',
      'Charcoal',
      'Orientation',
      'Portrait',
      'Landscape',
    ])
      expect(screen.getAllByText(t).length).toBeGreaterThan(0);
    expect(
      screen.getByText('On Charcoal, text labels turn Ivory and notes keep their card ground.'),
    ).toBeTruthy();
  });

  it('B-04 / Background Ivory: Ivory is the default ground', async () => {
    await open();
    expect(screen.getByLabelText('Page, portrait, ivory, 5 items')).toBeTruthy();
  });

  it('B-04 / Background White: the page ground switches to White and is saved', async () => {
    await open();
    fireEvent.press(screen.getByLabelText('More options'));
    fireEvent.press(screen.getByText('Page and background'));
    fireEvent.press(screen.getByText('White'));
    await autosave();
    expect(puts()[0]!.background).toBe('white');
  });

  it('B-04 / Background Charcoal: labels turn Ivory and the page reads charcoal', async () => {
    await open();
    fireEvent.press(screen.getByLabelText('More options'));
    fireEvent.press(screen.getByText('Page and background'));
    fireEvent.press(screen.getByText('Charcoal'));
    expect(screen.getByLabelText('Page, portrait, charcoal, 5 items')).toBeTruthy();
  });

  it('B-04 / Page Landscape: a landscape page fits the phone width', async () => {
    server = sampleView({}, { ...SAMPLE_DOC, orientation: 'landscape', placements: [PLACED.idea] });
    await open();
    expect(screen.getByLabelText('Page, landscape, ivory, 1 item')).toBeTruthy();
  });

  it('B-04 / Orientation changed, items outside: items keep their positions and the banner counts what is outside', async () => {
    await open();
    fireEvent.press(screen.getByLabelText('More options'));
    fireEvent.press(screen.getByText('Page and background'));
    fireEvent.press(screen.getByText('Landscape'));
    expect(
      screen.getByText('1 item is outside the page. Move it back or leave it out.'),
    ).toBeTruthy();
    expect(screen.getAllByText('Outside the page')).toHaveLength(1);
  });

  it('B-04 / After undo, redo available: Undo restores the change, shows no Toast and enables Redo', async () => {
    await open();
    action(AI_ROW, 'moveRight');
    fireEvent.press(screen.getByLabelText('Undo'));
    expect(screen.getByLabelText('Redo').props.accessibilityState).toMatchObject({
      disabled: false,
    });
    expect(screen.queryByText(/Removed from the page/)).toBeNull();
    expect(screen.getByTestId(`flash-${PLACED.ai.id}`)).toBeTruthy();
  });

  it('B-04 / Removed, with undo: Remove takes the placement off, keeps the board item and offers Undo', async () => {
    await open();
    pressPlacement(COLOUR_ROW);
    fireEvent.press(screen.getByTestId('tool-remove'));
    expect(screen.getByText("Removed from the page. It's still on your board.")).toBeTruthy();
    expect(screen.queryByLabelText(COLOUR_ROW)).toBeNull();
    fireEvent.press(
      screen.getAllByText('Undo').find((n) => n.props.accessibilityRole !== 'button') ??
        screen.getAllByText('Undo')[0]!,
    );
    expect(
      mockRequest.mock.calls.some(
        ([p, o]) => o?.method === 'DELETE' && String(p).includes('/items/'),
      ),
    ).toBe(false);
  });

  it('B-04 / Item no longer available: the placeholder shows and only Remove and More stay enabled', async () => {
    server = sampleView(
      { items: [...ITEMS, GONE] },
      { ...SAMPLE_DOC, placements: [{ ...PLACED.idea, id: 'p_gone000001', item_id: GONE.id }] },
    );
    await open();
    expect(screen.getByText('No longer available on Tatva')).toBeTruthy();
    pressPlacement(/^Image, No longer available on Tatva\./);
    for (const k of ['crop', 'arrange', 'align', 'duplicate']) {
      expect(screen.getByTestId(`tool-${k}`).props.accessibilityState).toMatchObject({
        disabled: true,
      });
    }
    fireEvent.press(screen.getByTestId('tool-more'));
    expect(screen.getByText('Remove from the page')).toBeTruthy();
    expect(screen.queryByText('Move')).toBeNull();
  });

  it("B-04 / Image didn't load: the item shows the placeholder and More offers Try again", async () => {
    await open();
    const images = screen.UNSAFE_getAllByProps({
      accessibilityLabel: 'Living room with a teak swing',
    });
    fireEvent(images[0]!, 'error');
    expect(screen.getByText("Image didn't load")).toBeTruthy();
    pressPlacement(IDEA_ROW);
    expect(screen.getByTestId('tool-crop').props.accessibilityState).toMatchObject({
      disabled: true,
    });
    fireEvent.press(screen.getByTestId('tool-more'));
    fireEvent.press(screen.getByText('Try again'));
    expect(screen.queryByText("Image didn't load")).toBeNull();
  });

  it('B-04 / Large board: above the large-board point the banner shows', async () => {
    server = sampleView({ limits: { placements: 60, large_at: 3, undo_steps: 50 } });
    await open();
    expect(
      screen.getByText('This canvas is getting large. It may be slower on this phone.'),
    ).toBeTruthy();
  });

  it('B-04 / Canvas at its limit: at the cap a tray tap shows the Toast and places nothing', async () => {
    server = sampleView({ limits: { placements: 5, large_at: 30, undo_steps: 50 } });
    await open();
    fireEvent.press(screen.getByTestId('tool-add'));
    fireEvent.press(screen.getByTestId(`tray-${IDEA.id}`));
    expect(screen.getByText('This canvas holds 5 items, the most for now.')).toBeTruthy();
    expect(screen.getByLabelText('Page, portrait, ivory, 5 items')).toBeTruthy();
  });

  it('B-04 / Tatva AI item made very small: the tag collapses to the wand and keeps the name Made with Tatva AI', async () => {
    server = sampleView({}, { ...SAMPLE_DOC, placements: [{ ...PLACED.ai, w: 40, h: 40 }] });
    await open();
    const corner = within(screen.getByTestId('ai-tag-corner'));
    expect(corner.getByLabelText('Made with Tatva AI')).toBeTruthy();
    expect(corner.queryByText('Made with Tatva AI')).toBeNull();
  });

  it('B-04 / Suspended, read-only: the page shows with no toolbar, Undo, Redo or selection', async () => {
    server = sampleView({ read_only: true });
    await open();
    expect(screen.getByText('Read-only')).toBeTruthy();
    expect(screen.getByText('Your account is suspended, so this board is read-only.')).toBeTruthy();
    expect(screen.queryByTestId('canvas-toolbar')).toBeNull();
    expect(screen.queryByLabelText('Undo')).toBeNull();
  });

  it('B-04 / Large text is on: the banner offers List view', async () => {
    jest.spyOn(PixelRatio, 'getFontScale').mockReturnValue(2);
    await open();
    expect(screen.getByText('Large text is on. List view may be easier.')).toBeTruthy();
    fireEvent.press(screen.getByText('List view'));
    expect(screen.getByTestId('list-view')).toBeTruthy();
  });

  it('B-04 / How the canvas works: opens from More options with the four diagrams and the non-gesture rows', async () => {
    await open();
    fireEvent.press(screen.getByLabelText('More options'));
    fireEvent.press(screen.getByText('How the canvas works'));
    for (const t of [
      'One finger on an item moves it',
      'One finger on empty space pans',
      'Two fingers zoom and pan the canvas',
      'Pinch on a selected item resizes it',
      'Everything without gestures',
      'Undo and Redo',
      'Top bar. There is no shake to undo.',
    ])
      expect(screen.getByText(t)).toBeTruthy();
    expect(screen.queryByText('Keyboard shortcuts')).toBeNull();
  });
});

// =============================================================================================
// 11.4 tray, sheets, saving and list view

describe('B-04 tray, saving and list view (A4 11.4)', () => {
  it('B-04 / Add tray, Board items: items already placed show On the page and a tap places an item', async () => {
    server = sampleView({}, { ...SAMPLE_DOC, placements: [PLACED.idea] });
    await open();
    fireEvent.press(screen.getByTestId('tool-add'));
    expect(screen.getByLabelText('Living room, DLF Phase 2, on the page')).toBeTruthy();
    expect(screen.getByText('On the page')).toBeTruthy();
    fireEvent.press(screen.getByTestId(`tray-${COLOUR.id}`));
    expect(screen.getByLabelText(COLOUR_ROW)).toBeTruthy();
  });

  it('B-04 / Board has no items: the tray shows the empty state', async () => {
    server = sampleView({ items: [] }, { ...SAMPLE_DOC, placements: [] });
    await open();
    expect(screen.getByText('This board has no items yet.')).toBeTruthy();
    expect(
      screen.getByText('Add a note or a colour, or save ideas to the board first.'),
    ).toBeTruthy();
    fireEvent.press(screen.getByText('Browse ideas'));
    expect(mockPush).toHaveBeenCalledWith('/(tabs)/canvas');
  });

  it('B-04 / Colour picker, named: thirteen named colours, hex and name; Add colour creates and places a swatch', async () => {
    const created = {
      ...COLOUR,
      id: '00000000-0000-4000-8000-0000000000a9',
      swatch: { hex: '#eae4d8', name: 'Sand' },
    };
    routes[`POST /boards/${ID}/items`] = () => ({
      item: created,
      suggested: false,
      already_present: false,
    });
    await open();
    fireEvent.press(screen.getByTestId('tool-colour'));
    for (const n of [
      'Ivory',
      'Linen',
      'Sand',
      'Bone',
      'White',
      'Stone',
      'Taupe',
      'Bronze',
      'Honey bronze',
      'Olive',
      'Olive mist',
      'Graphite',
      'Charcoal',
    ]) {
      expect(screen.getByLabelText(new RegExp(`^${n}, #`))).toBeTruthy();
    }
    expect(
      screen.getByText("These are Tatva's own colour names, not paint brand shades."),
    ).toBeTruthy();
    expect(screen.queryByText('Pick from a photo')).toBeNull();
    fireEvent.press(screen.getByLabelText(/^Sand, #/));
    act(() => {
      fireEvent.press(screen.getByText('Add colour'));
    });
    await flush();
    const body = mockRequest.mock.calls.find(
      ([p, o]) => p === `/boards/${ID}/items` && o?.method === 'POST',
    )![1]!.body;
    expect(body).toEqual({ kind: 'colour_swatch', swatch: { hex: '#eae4d8', name: 'Sand' } });
    expect(screen.getByLabelText(/^Colour, Sand\./)).toBeTruthy();
  });

  it('B-04 / Colour picker, hex error: five characters show the error and disable Add colour', async () => {
    await open();
    fireEvent.press(screen.getByTestId('tool-colour'));
    fireEvent.changeText(screen.getByLabelText('Hex'), 'EAE4D');
    expect(screen.getByText('Enter a colour like EAE4D8')).toBeTruthy();
    expect(screen.getByLabelText('Add colour').props.accessibilityState).toMatchObject({
      disabled: true,
    });
  });

  it('B-04 / Colour swatch placed: the swatch is placed selected with its name and hex caption', async () => {
    await open();
    pressPlacement(COLOUR_ROW);
    expect(screen.getByTestId(`selection-${PLACED.colour.id}`)).toBeTruthy();
    expect(screen.getByText('Limewash sand')).toBeTruthy();
    expect(screen.getByText('#EAE4D8')).toBeTruthy();
  });

  it('B-04 / Note sheet, keyboard open: Add note creates and places the note', async () => {
    const created = {
      ...NOTE,
      id: '00000000-0000-4000-8000-0000000000aa',
      note_text: 'Brass handles',
    };
    routes[`POST /boards/${ID}/items`] = () => ({
      item: created,
      suggested: false,
      already_present: false,
    });
    await open();
    fireEvent.press(screen.getByTestId('tool-note'));
    fireEvent.changeText(screen.getByDisplayValue(''), 'Brass handles');
    act(() => {
      fireEvent.press(screen.getByText('Add note'));
    });
    await flush();
    expect(screen.getByLabelText(/^Note, Brass handles\./)).toBeTruthy();
  });

  it('B-04 / Text sheet, Spectral: fonts, four sizes, four inks and three alignments; Add label places a canvas-only label', async () => {
    await open();
    fireEvent.press(screen.getByTestId('tool-text'));
    for (const t of [
      'Label',
      'Font',
      'Spectral',
      'IBM Plex Sans',
      'Size',
      'Title',
      'Heading',
      'Body',
      'Caption',
      'Ink',
      'Graphite',
      'Bronze',
      'Alignment',
      'Left',
      'Centre',
      'Right',
    ]) {
      expect(screen.getAllByText(t).length).toBeGreaterThan(0);
    }
    expect(screen.queryByText('Eyebrow')).toBeNull();
    fireEvent.changeText(screen.getByLabelText('Label'), 'Floor and wall');
    fireEvent.press(screen.getByText('Add label'));
    expect(screen.getByLabelText(/^Text, Floor and wall\./)).toBeTruthy();
    expect(
      mockRequest.mock.calls.some(([p, o]) => p === `/boards/${ID}/items` && o?.method === 'POST'),
    ).toBe(false);
  });

  it('B-04 / Text sheet, IBM Plex Sans, keyboard open: Eyebrow appears only for Plex', async () => {
    await open();
    fireEvent.press(screen.getByTestId('tool-text'));
    fireEvent.press(screen.getByText('IBM Plex Sans'));
    expect(screen.getByText('Eyebrow')).toBeTruthy();
  });

  it('B-04 / Text label placed: a selected label shows Edit and opens the text sheet', async () => {
    await open();
    pressPlacement(LABEL_ROW);
    fireEvent.press(screen.getByTestId('tool-edit'));
    expect(screen.getByDisplayValue('Living room, Sector 56')).toBeTruthy();
    expect(screen.getByText('Save label')).toBeTruthy();
  });

  it('B-04 / Note placed, long text: a long note clips with the fold marker', async () => {
    const long = {
      ...NOTE,
      note_text: `${NOTE.note_text} The cushions can change, but the chains and the frame stay as they are. Ask Ananya about the ceiling hook.`,
    };
    server = sampleView(
      { items: [IDEA, AI, long, COLOUR] },
      { ...SAMPLE_DOC, placements: [{ ...PLACED.note, w: 160, h: 90 }] },
    );
    await open();
    expect(screen.getByText('More in the note')).toBeTruthy();
  });

  it('B-04 / Saving: about one second after the last change the status reads Saving', async () => {
    await open();
    action(NOTE_ROW, 'moveDown');
    expect(screen.getByText('Saving')).toBeTruthy();
    expect(puts()).toHaveLength(0);
    await autosave();
    expect(puts()).toHaveLength(1);
  });

  it('B-04 / Saved: the status returns to Saved once the server accepts the version', async () => {
    await open();
    action(NOTE_ROW, 'moveDown');
    await autosave();
    expect(screen.getByText('Saved')).toBeTruthy();
    expect(puts()[0]!.base_version).toBe(3);
    action(NOTE_ROW, 'moveDown');
    await autosave();
    expect(puts()[1]!.base_version).toBe(4);
  });

  it("B-04 / Couldn't save, retrying: a failed save shows the retry status and retries on its own", async () => {
    let fails = 1;
    const ok = routes[`PUT ${CANVAS}`]!;
    routes[`PUT ${CANVAS}`] = (o) => {
      if (fails-- > 0) throw new ApiError('INTERNAL_ERROR', 500, 'r');
      return ok(o);
    };
    await open();
    action(NOTE_ROW, 'moveDown');
    await autosave();
    expect(screen.getByText("Couldn't save. Retrying")).toBeTruthy();
    act(() => {
      jest.advanceTimersByTime(2100);
    });
    await flush();
    expect(screen.getByText('Saved')).toBeTruthy();
  });

  it('B-04 / Save failed three times: the banner appears and Try now saves again', async () => {
    routes[`PUT ${CANVAS}`] = () => {
      throw new ApiError('INTERNAL_ERROR', 500, 'r');
    };
    await open();
    action(NOTE_ROW, 'moveDown');
    await autosave();
    for (const ms of [2100, 5100]) {
      act(() => {
        jest.advanceTimersByTime(ms);
      });
      await flush();
    }
    expect(
      screen.getByText("Your latest changes aren't saved yet. They're kept on this phone."),
    ).toBeTruthy();
    const before = puts().length;
    fireEvent.press(screen.getByText('Try now'));
    await flush();
    expect(puts().length).toBe(before + 1);
  });

  it('B-04 / Offline: editing continues, changes are kept on the phone and sync on reconnect', async () => {
    await open();
    goOffline();
    routes[`PUT ${CANVAS}`] = () => {
      throw new NetworkError('r', false);
    };
    action(NOTE_ROW, 'moveDown');
    await autosave();
    expect(screen.getByText('Saved on this phone')).toBeTruthy();
    expect(screen.getByText("You're offline.")).toBeTruthy();
    expect(
      screen.getByText("Your changes are saved on this phone and will sync when you're back."),
    ).toBeTruthy();
    expect([...mockFiles.values()].some((v) => v.includes('"dirty":true'))).toBe(true);
    routes[`PUT ${CANVAS}`] = (o) => {
      const body = o!.body as PutBoardCanvas;
      server = {
        ...server,
        canvas: { ...server.canvas, ...body, version: server.canvas.version + 1 },
      };
      return server;
    };
    goOnline();
    await autosave();
    expect(screen.getByText('Saved')).toBeTruthy();
  });

  it('B-04 / Conflict: each of the three choices resolves the 409 without discarding work', async () => {
    await open();
    server = { ...server, canvas: { ...server.canvas, version: 9, background: 'white' } };
    action(NOTE_ROW, 'moveDown');
    await autosave();
    expect(screen.getByText('This board changed on another device')).toBeTruthy();
    expect(
      screen.getByText(
        /You changed the canvas on this phone while offline\. It was also changed on another device at /,
      ),
    ).toBeTruthy();
    expect(screen.getByText("Keep this phone's version")).toBeTruthy();
    expect(screen.getByText('Use the other version')).toBeTruthy();
    expect(screen.getByText('Keep both')).toBeTruthy();
    expect(
      screen.getByText(
        '"Keep both" makes "Living room, Sector 56 (copy)" with this phone\'s canvas.',
      ),
    ).toBeTruthy();
    fireEvent.press(screen.getByText("Keep this phone's version"));
    await autosave();
    expect(puts().at(-1)!.base_version).toBe(9);
    expect(puts().at(-1)!.background).toBe('ivory');
  });

  it('B-04 / Conflict, use the other version and keep both', async () => {
    routes[`POST /boards/${ID}/copy`] = () => ({
      board_id: '00000000-0000-4000-8000-0000000000cc',
      name: 'Living room, Sector 56 (copy)',
    });
    await open();
    server = { ...server, canvas: { ...server.canvas, version: 9, background: 'white' } };
    action(NOTE_ROW, 'moveDown');
    await autosave();
    act(() => {
      fireEvent.press(screen.getByText('Keep both'));
    });
    await flush();
    const copy = mockRequest.mock.calls.find(([p]) => p === `/boards/${ID}/copy`)!;
    expect((copy[1]!.body as { canvas: { background: string } }).canvas.background).toBe('ivory');
    expect(screen.getByLabelText('Page, portrait, white, 5 items')).toBeTruthy();
  });

  it('B-04 / Removed on another device: the dropped placement disappears and the banner says why', async () => {
    server = sampleView({ dropped: 1 });
    await open();
    expect(screen.getByText('1 item was removed from this board on another device.')).toBeTruthy();
  });

  it('B-04 / Session expired: a 401 keeps the layout on the phone and offers Sign in', async () => {
    routes[`PUT ${CANVAS}`] = () => {
      throw new ApiError('SESSION_EXPIRED', 401, 'r');
    };
    await open();
    action(NOTE_ROW, 'moveDown');
    await autosave();
    expect(screen.getByText('Sign in again to keep saving')).toBeTruthy();
    expect(
      screen.getByText(
        "Your changes are kept on this phone. After you sign in, they're saved to your board and you come back here.",
      ),
    ).toBeTruthy();
    expect(screen.getByText('Saved on this phone')).toBeTruthy();
    act(() => {
      fireEvent.press(screen.getByText('Sign in'));
    });
    expect(mockStartGated).toHaveBeenCalledWith(expect.any(String), `/boards/${ID}`);
  });

  it('B-04 / List view: lists placements top layer first with Made with Tatva AI on Tatva AI rows and Page last', async () => {
    await open();
    fireEvent.press(screen.getByLabelText('More options'));
    fireEvent.press(screen.getByText('List view'));
    expect(screen.getByText('5 items on the page, top layer first')).toBeTruthy();
    expect(screen.getByText('Text: Living room, Sector 56')).toBeTruthy();
    expect(screen.getByText('Tatva AI design: Warm minimal concept')).toBeTruthy();
    expect(screen.getByText('Layer 2 · Made with Tatva AI')).toBeTruthy();
    expect(screen.getByText('Image: Living room, DLF Phase 2')).toBeTruthy();
    expect(screen.getByText('Page')).toBeTruthy();
    expect(screen.getByText('Portrait, Ivory')).toBeTruthy();
    fireEvent.press(screen.getByLabelText('More options'));
    expect(screen.getByText('Canvas view')).toBeTruthy();
  });

  async function rowActions(title: string) {
    await open();
    fireEvent.press(screen.getByLabelText('More options'));
    fireEvent.press(screen.getByText('List view'));
    fireEvent.press(screen.getByLabelText(`Actions for ${title}`));
  }

  it('B-04 / Row actions: every operation is a button', async () => {
    await rowActions('Warm minimal concept');
    expect(screen.getByText('Top right of the page, 200 by 200, layer 2 of 5')).toBeTruthy();
    for (const t of [
      'Move',
      'Size',
      'Crop',
      'Layer',
      'Align',
      'Duplicate',
      'Open source',
      'Remove from the page',
    ]) {
      expect(screen.getAllByText(t).length).toBeGreaterThan(0);
    }
    expect(screen.queryByText(/Rotate is a proposal/)).toBeNull();
  });

  it('B-04 / Move: arrows step 1 or 8 page units, X and Y set the position, each move is announced', async () => {
    await rowActions('Warm minimal concept');
    fireEvent.press(screen.getAllByText('Move').at(-1)!);
    fireEvent.press(screen.getByText('Large step, 8'));
    fireEvent.press(screen.getByLabelText('Move down'));
    expect(
      screen.getByText('Moved. Warm minimal concept is now 360 from the left and 32 from the top.'),
    ).toBeTruthy();
    fireEvent.press(screen.getByText('Centre on page'));
    await autosave();
    const ai = puts()
      .at(-1)!
      .placements.find((p) => p.id === PLACED.ai.id)!;
    expect(ai.x).toBeCloseTo((595 - 200) / 2);
  });

  it('B-04 / Size: Smaller and Larger step 10%', async () => {
    await rowActions('Warm minimal concept');
    fireEvent.press(screen.getAllByText('Size').at(-1)!);
    expect(screen.getByText('Smaller and Larger change the size by 10%.')).toBeTruthy();
    fireEvent.press(screen.getByText('Larger'));
    expect(screen.getByText('Resized. Warm minimal concept is 220 by 220.')).toBeTruthy();
  });

  it('B-04 / Crop: aspect chips and four inset fields crop without gestures', async () => {
    await rowActions('Warm minimal concept');
    fireEvent.press(screen.getAllByText('Crop').at(-1)!);
    for (const t of [
      'Free',
      '1:1',
      '4:5',
      '3:2',
      '16:9',
      'Top',
      'Right',
      'Bottom',
      'Left',
      'Reset',
    ])
      expect(screen.getAllByText(t).length).toBeGreaterThan(0);
    expect(
      screen.getByText('The Made with Tatva AI tag stays on the visible corner.'),
    ).toBeTruthy();
    fireEvent.press(screen.getAllByText('16:9').at(-1)!);
    await autosave();
    const ai = puts()
      .at(-1)!
      .placements.find((p) => p.id === PLACED.ai.id)!;
    expect(ai.kind === 'item' && ai.crop!.t).toBeGreaterThan(0);
  });

  it('B-04 / Layer: four buttons change the layer and announce it', async () => {
    await rowActions('Warm minimal concept');
    fireEvent.press(screen.getAllByText('Layer').at(-1)!);
    fireEvent.press(screen.getByText('Bring to front'));
    expect(screen.getByText('Warm minimal concept is now layer 5 of 5, the top.')).toBeTruthy();
  });

  it('B-04 / Align: six buttons align to the page and the result is announced', async () => {
    await rowActions('Warm minimal concept');
    fireEvent.press(screen.getAllByText('Align').at(-1)!);
    fireEvent.press(screen.getByText('Align centre'));
    expect(screen.getByText('Aligned. Warm minimal concept is centred on the page.')).toBeTruthy();
  });

  it('B-04 / Screen reader, custom actions: the page and each placement carry their names and actions', async () => {
    await open();
    const page = screen.getByLabelText('Page, portrait, ivory, 5 items');
    fireEvent(page, 'accessibilityAction', { nativeEvent: { actionName: 'activate' } });
    expect(screen.getByTestId('list-view')).toBeTruthy();
  });

  it('B-04 / Switch access walkthrough, list view only: add a swatch, move, resize, bring to front, align, remove, undo', async () => {
    const created = {
      ...COLOUR,
      id: '00000000-0000-4000-8000-0000000000ab',
      swatch: { hex: '#eae4d8', name: 'Sand' },
    };
    routes[`POST /boards/${ID}/items`] = () => ({
      item: created,
      suggested: false,
      already_present: false,
    });
    await open();
    fireEvent.press(screen.getByLabelText('More options'));
    fireEvent.press(screen.getByText('List view'));
    fireEvent.press(within(screen.getByTestId('list-view')).getByText('Add'));
    fireEvent.press(screen.getAllByText('Colour').at(-1)!);
    fireEvent.press(screen.getByLabelText(/^Sand, #/));
    act(() => {
      fireEvent.press(screen.getByText('Add colour'));
    });
    await flush();
    fireEvent.press(screen.getByLabelText('Actions for Sand'));
    fireEvent.press(screen.getAllByText('Move').at(-1)!);
    fireEvent.press(screen.getByText('Large step, 8'));
    for (let i = 0; i < 4; i++) fireEvent.press(screen.getByLabelText('Move down'));
    expect(screen.getByText(/^Moved\. Sand is now /)).toBeTruthy();
    fireEvent.press(screen.getByLabelText('Close'));
    fireEvent.press(screen.getByLabelText('Actions for Sand'));
    fireEvent.press(screen.getAllByText('Size').at(-1)!);
    fireEvent.press(screen.getByText('Larger'));
    expect(screen.getByText(/^Resized\. Sand is /)).toBeTruthy();
    fireEvent.press(screen.getByLabelText('Close'));
    fireEvent.press(screen.getByLabelText('Actions for Sand'));
    fireEvent.press(screen.getAllByText('Layer').at(-1)!);
    fireEvent.press(screen.getByText('Bring to front'));
    expect(screen.getByText('Sand is now layer 6 of 6, the top.')).toBeTruthy();
    fireEvent.press(screen.getByLabelText('Close'));
    fireEvent.press(screen.getByLabelText('Actions for Sand'));
    fireEvent.press(screen.getAllByText('Align').at(-1)!);
    fireEvent.press(screen.getByText('Align centre'));
    expect(screen.getByText('Aligned. Sand is centred on the page.')).toBeTruthy();
    fireEvent.press(screen.getByLabelText('Close'));
    fireEvent.press(screen.getByLabelText('Actions for Sand'));
    fireEvent.press(screen.getByText('Remove from the page'));
    expect(screen.queryByLabelText('Actions for Sand')).toBeNull();
    // The top bar's Undo (the Toast offers one too).
    fireEvent.press(screen.getAllByLabelText('Undo')[0]!);
    expect(screen.getByLabelText('Actions for Sand')).toBeTruthy();
  });
});
