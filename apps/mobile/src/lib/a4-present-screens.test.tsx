import { act, fireEvent, render, screen, within } from '@testing-library/react-native';
import type { BoardExport, SharedBoardCanvas } from '@tatva/contracts';
import * as Sharing from 'expo-sharing';
import { AccessibilityInfo, useWindowDimensions } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import {
  IDEA,
  PLACED,
  SAMPLE_BOARD_ID,
  SAMPLE_DOC,
  sampleView,
} from '@/components/editor/fixtures';
import {
  CHROME_HIDE_MS,
  POLL_MS,
  PresentScreen,
  resetPresentHint,
  sourceLineOf,
} from '@/components/editor/PresentScreen';
import { ToastProvider } from '@/components/Overlays';
import type * as ApiModule from '@/lib/api';

/**
 * A4 phase 11.5: one test per in-scope B-07 frame of `phases/.a4-frame-audit.txt`, named after the
 * frame. The PDF itself (frame "PDF, two pages") is proved in the worker's board-export test.
 */

type RequestOpts = { method?: string; body?: unknown };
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
const mockReplace = jest.fn<void, unknown[]>();
jest.mock('expo-router', () => ({
  router: {
    push: (...a: unknown[]) => mockPush(...a),
    replace: (...a: unknown[]) => mockReplace(...a),
    back: () => mockBack(),
  },
}));
const mockFiles = new Map<string, string>();
const mockDownload = jest.fn<Promise<void>, unknown[]>(() => Promise.resolve());
jest.mock('expo-file-system', () => {
  class MockFile {
    name: string;
    uri: string;
    constructor(_d: unknown, name: string) {
      this.name = name;
      this.uri = `file:///cache/${name}`;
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
    static downloadFileAsync(url: string, file: MockFile) {
      mockFiles.set(file.name, 'pdf');
      return mockDownload(url, file);
    }
  }
  return { Paths: { cache: {}, document: {} }, File: MockFile };
});
jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => ({
  __esModule: true,
  default: jest.fn(() => ({ width: 390, height: 844, scale: 3, fontScale: 1 })),
}));
const mockTrack = jest.fn<void, unknown[]>();
jest.mock('@/lib/analytics', () => ({ track: (...a: unknown[]) => mockTrack(...a) }));

const { NetworkError } = jest.requireActual<typeof ApiModule>('@/lib/api');
// eslint-disable-next-line @typescript-eslint/no-require-imports
const netinfo = () => require('@react-native-community/netinfo') as { __emit: (s: object) => void };
const goOnline = () =>
  act(() => netinfo().__emit({ isConnected: true, isInternetReachable: true }));
const goOffline = () =>
  act(() => netinfo().__emit({ isConnected: false, isInternetReachable: false }));

const ID = SAMPLE_BOARD_ID;
const CONV = '00000000-0000-4000-8000-0000000000c9';
let routes: Record<string, (o?: RequestOpts) => unknown> = {};
const flush = async () => {
  await act(async () => {
    for (let i = 0; i < 30; i += 1) await Promise.resolve();
  });
};
const metrics = {
  frame: { x: 0, y: 0, width: 390, height: 844 },
  insets: { top: 0, left: 0, right: 0, bottom: 0 },
};
async function open(conversationId?: string) {
  render(
    <SafeAreaProvider initialMetrics={metrics}>
      <ToastProvider>
        <PresentScreen boardId={ID} conversationId={conversationId} />
      </ToastProvider>
    </SafeAreaProvider>,
  );
  goOnline();
  await flush();
}
const exp = (over: Partial<BoardExport> = {}): BoardExport => ({
  id: '00000000-0000-4000-8000-0000000000e9',
  board_id: ID,
  status: 'queued',
  progress_done: 0,
  progress_total: 5,
  page_count: null,
  byte_size: null,
  file_name: 'Living room, Sector 56, Tatva board.pdf',
  url: null,
  url_expires_at: null,
  failure_reason: null,
  created_at: '2026-10-05T08:00:00.000Z',
  ...over,
});
const loadImages = () => {
  for (const img of screen
    .UNSAFE_queryAllByProps({ accessible: false })
    .filter((n) => typeof n.props.onLoad === 'function')) {
    const onLoad = img.props.onLoad as () => void;
    act(() => {
      onLoad();
    });
  }
};

beforeEach(() => {
  jest.useFakeTimers();
  mockRequest.mockReset();
  mockPush.mockReset();
  mockBack.mockReset();
  mockReplace.mockReset();
  mockTrack.mockReset();
  mockDownload.mockClear();
  mockFiles.clear();
  jest.mocked(Sharing.shareAsync).mockClear();
  jest
    .mocked(useWindowDimensions)
    .mockReturnValue({ width: 390, height: 844, scale: 3, fontScale: 1 });
  jest.spyOn(AccessibilityInfo, 'isScreenReaderEnabled').mockResolvedValue(false);
  routes = { [`GET /boards/${ID}/canvas`]: () => sampleView() };
  mockRequest.mockImplementation((path, opts) => {
    const key = `${opts?.method ?? 'GET'} ${path}`;
    const hit = routes[key];
    if (!hit) return Promise.reject(new Error(`unexpected ${key}`));
    try {
      return Promise.resolve(hit(opts));
    } catch (err) {
      return Promise.reject(err instanceof Error ? err : new Error(String(err)));
    }
  });
});
afterEach(() => jest.useRealTimers());

describe('B-07 Present board (A4 11.5)', () => {
  it('B-07 / Ivory, chrome shown: Close, the counter, Share, Export PDF and the Board and Sources labels', async () => {
    await open();
    expect(screen.getByLabelText('Close')).toBeTruthy();
    expect(screen.getByText('Board · 1 of 2')).toBeTruthy();
    expect(screen.getByLabelText('Share')).toBeTruthy();
    expect(screen.getByText('Export PDF')).toBeTruthy();
    expect(screen.getByText('Board')).toBeTruthy();
    expect(screen.getByText('Sources')).toBeTruthy();
    expect(mockTrack).toHaveBeenCalledWith('board_presented', { board_id: ID, as_owner: true });
  });

  it('B-07 / Ivory, chrome hidden: after 4000 ms only the page shows; a tap brings the controls back', async () => {
    await open();
    act(() => jest.advanceTimersByTime(CHROME_HIDE_MS + 10));
    expect(screen.queryByLabelText('Close')).toBeNull();
    expect(screen.getByLabelText('Page, portrait, ivory, 5 items')).toBeTruthy();
    fireEvent.press(screen.getByLabelText('Tap to show or hide controls'));
    expect(screen.getByLabelText('Close')).toBeTruthy();
  });

  it('keeps the controls with a screen reader on', async () => {
    jest.spyOn(AccessibilityInfo, 'isScreenReaderEnabled').mockResolvedValue(true);
    await open();
    act(() => jest.advanceTimersByTime(CHROME_HIDE_MS * 3));
    expect(screen.getByLabelText('Close')).toBeTruthy();
  });

  it('B-07 / White: the screen ground follows the page background', async () => {
    routes[`GET /boards/${ID}/canvas`] = () =>
      sampleView({}, { ...SAMPLE_DOC, background: 'white' });
    await open();
    expect(screen.getByLabelText('Page, portrait, white, 5 items')).toBeTruthy();
  });

  it('B-07 / Charcoal: charcoal ground with Tatva AI tag unchanged', async () => {
    routes[`GET /boards/${ID}/canvas`] = () =>
      sampleView({}, { ...SAMPLE_DOC, background: 'charcoal' });
    await open();
    expect(screen.getByLabelText('Page, portrait, charcoal, 5 items')).toBeTruthy();
    expect(screen.getByTestId('ai-tag-corner')).toBeTruthy();
  });

  it('B-07 / First time hint: the hint shows on the first presentation only', async () => {
    resetPresentHint();
    const hint = 'Tap to show controls. Swipe or use Board and Sources to change page.';
    await open();
    expect(screen.getByText(hint)).toBeTruthy();
    screen.unmount();
    await open();
    expect(screen.queryByText(hint)).toBeNull();
  });

  it('B-07 / Source chip on an item: with controls shown, a tap on an idea shows its source and Open source opens it', async () => {
    await open();
    fireEvent.press(screen.getByTestId(`present-${PLACED.idea.id}`));
    expect(screen.getByText('Ananya Sethi · Open source')).toBeTruthy();
    fireEvent.press(screen.getByTestId('source-chip'));
    expect(mockPush).toHaveBeenCalledWith(`/ideas/${IDEA.idea!.portfolio_image_id}`);
  });

  it('B-07 / Sources page: every item is credited, Tatva AI rows carry the tag and the concept line', async () => {
    await open();
    fireEvent.press(screen.getByText('Sources'));
    expect(screen.getByText('Sources · 2 of 2')).toBeTruthy();
    expect(screen.getByText('Living room, DLF Phase 2')).toBeTruthy();
    expect(
      screen.getByText(
        'Work by Ananya Sethi. See the live profile: tatva.in/professionals/sethi-design-studio',
      ),
    ).toBeTruthy();
    expect(
      screen.getByText(
        'Made with Tatva AI. A concept to discuss with a professional. Not to scale.',
      ),
    ).toBeTruthy();
    expect(screen.getAllByText('Made with Tatva AI').length).toBeGreaterThan(0);
    expect(screen.getByText('Limewash sand, #EAE4D8')).toBeTruthy();
    expect(screen.getByText('A Tatva colour name, not a paint brand shade.')).toBeTruthy();
    expect(screen.queryByText(/Verified/)).toBeNull();
  });

  it('B-07 / Sources, long, page 2 of 3: sources continue over pages', async () => {
    const many = Array.from({ length: 12 }, (_, i) => ({
      ...IDEA,
      id: `00000000-0000-4000-8000-0000000001${String(i).padStart(2, '0')}`,
    }));
    const placements = many.map((it, i) => ({
      ...PLACED.idea,
      id: `p_many${String(i).padStart(6, '0')}`,
      item_id: it.id,
    }));
    routes[`GET /boards/${ID}/canvas`] = () =>
      sampleView({ items: many }, { ...SAMPLE_DOC, placements });
    await open();
    fireEvent.press(screen.getByText('Sources'));
    expect(screen.getByText('Sources · 1 of 2')).toBeTruthy();
    fireEvent.press(screen.getByText('More sources'));
    expect(screen.getByText('Sources · 2 of 2')).toBeTruthy();
  });

  it('B-07 / Recipient, read-only: only Close and the page switch show', async () => {
    const shared: SharedBoardCanvas = {
      canvas: sampleView().canvas,
      board_name: 'Living room, Sector 56',
      items: sampleView().items,
      owner_name: 'Priya M.',
      read_only: true,
    };
    routes[`GET /shared-boards/by-conversation/${CONV}/${ID}/canvas`] = () => shared;
    await open(CONV);
    expect(screen.getByLabelText('Close')).toBeTruthy();
    expect(screen.queryByLabelText('Share')).toBeNull();
    expect(screen.queryByText('Export PDF')).toBeNull();
    expect(mockTrack).toHaveBeenCalledWith('board_presented', { board_id: ID, as_owner: false });
  });

  it('B-07 / Loading images: Export stays disabled with Loading images until every image has loaded', async () => {
    await open();
    expect(screen.getByText('Loading images')).toBeTruthy();
    expect(screen.getByLabelText('Export PDF').props.accessibilityState).toMatchObject({
      disabled: true,
    });
    loadImages();
    expect(screen.queryByText('Loading images')).toBeNull();
  });

  it('B-07 / Image failed: the page shows the placeholder and export stays allowed', async () => {
    await open();
    for (const img of screen
      .UNSAFE_queryAllByProps({ accessible: false })
      .filter((n) => typeof n.props.onError === 'function')) {
      const onError = img.props.onError as () => void;
      act(() => {
        onError();
      });
    }
    expect(screen.getAllByText("Image didn't load").length).toBeGreaterThan(0);
    expect(screen.getByLabelText('Export PDF').props.accessibilityState).toMatchObject({
      disabled: false,
    });
  });

  it('B-07 / Nothing arranged: a stale link shows the empty state and Arrange on canvas opens B-04', async () => {
    routes[`GET /boards/${ID}/canvas`] = () => sampleView({}, { ...SAMPLE_DOC, placements: [] });
    await open();
    expect(screen.getByText("There's nothing arranged on this board yet.")).toBeTruthy();
    fireEvent.press(screen.getByText('Arrange on canvas'));
    expect(mockReplace).toHaveBeenCalledWith(`/boards/${ID}/canvas`);
  });

  async function openSheet() {
    await open();
    loadImages();
    fireEvent.press(screen.getByLabelText('Export PDF'));
  }

  it('B-07 / Export options: sources and notes on by default and Tatva AI line is fixed text', async () => {
    await openSheet();
    expect(screen.getByText('Include sources page')).toBeTruthy();
    expect(
      screen.getByText('Credits every professional, product and Tatva AI design on the board.'),
    ).toBeTruthy();
    expect(screen.getByText('Include notes')).toBeTruthy();
    expect(screen.getByText('Living room, Sector 56, Tatva board.pdf')).toBeTruthy();
    expect(
      screen.getByText('Tatva AI designs keep their Made with Tatva AI tag in the PDF.'),
    ).toBeTruthy();
  });

  it('B-07 / Export options, image warning: a failed image warns and Try again reloads it', async () => {
    await open();
    for (const img of screen
      .UNSAFE_queryAllByProps({ accessible: false })
      .filter((n) => typeof n.props.onError === 'function')) {
      const onError = img.props.onError as () => void;
      act(() => {
        onError();
      });
    }
    fireEvent.press(screen.getByLabelText('Export PDF'));
    expect(screen.getByText(/didn't load and will be left blank in the PDF\./)).toBeTruthy();
    fireEvent.press(screen.getByText('Try again'));
    expect(screen.queryByText(/will be left blank in the PDF/)).toBeNull();
  });

  it('B-07 / Preparing: the bar advances with tabular numbers and Cancel asks before stopping', async () => {
    let polls = 0;
    routes[`POST /boards/${ID}/exports`] = () => exp();
    routes[`GET /boards/${ID}/exports/${exp().id}`] = () =>
      exp({ status: 'preparing', progress_done: (polls += 1) + 2 });
    await openSheet();
    act(() => {
      fireEvent.press(within(screen.getByTestId('present')).getAllByText('Export PDF').at(-1)!);
    });
    await flush();
    expect(screen.getByText('Preparing your PDF')).toBeTruthy();
    expect(screen.getByText('Adding images, 0 of 5')).toBeTruthy();
    act(() => jest.advanceTimersByTime(POLL_MS + 10));
    await flush();
    expect(screen.getByText('Adding images, 3 of 5')).toBeTruthy();
  });

  it('B-07 / Stop preparing?: Stop cancels and deletes the export', async () => {
    routes[`POST /boards/${ID}/exports`] = () => exp();
    routes[`GET /boards/${ID}/exports/${exp().id}`] = () => exp({ status: 'preparing' });
    routes[`DELETE /boards/${ID}/exports/${exp().id}`] = () => undefined;
    await openSheet();
    act(() => {
      fireEvent.press(within(screen.getByTestId('present')).getAllByText('Export PDF').at(-1)!);
    });
    await flush();
    fireEvent.press(screen.getByText('Cancel'));
    expect(screen.getByText('Stop preparing the PDF?')).toBeTruthy();
    expect(screen.getByText('Nothing is deleted. You can export again any time.')).toBeTruthy();
    fireEvent.press(screen.getByText('Stop'));
    await flush();
    expect(
      mockRequest.mock.calls.some(([p, o]) => o?.method === 'DELETE' && p.endsWith(exp().id)),
    ).toBe(true);
  });

  it('B-07 / PDF ready: Share PDF hands the file to the share sheet, then deletes it on the phone and in Tatva', async () => {
    routes[`POST /boards/${ID}/exports`] = () =>
      exp({
        status: 'ready',
        page_count: 2,
        byte_size: 2_400_000,
        url: 'https://files.test/x.pdf',
        url_expires_at: '2026-10-05T08:10:00.000Z',
      });
    routes[`DELETE /boards/${ID}/exports/${exp().id}`] = () => undefined;
    await openSheet();
    act(() => {
      fireEvent.press(within(screen.getByTestId('present')).getAllByText('Export PDF').at(-1)!);
    });
    await flush();
    expect(screen.getByText('Your PDF is ready')).toBeTruthy();
    expect(
      screen.getByText('Living room, Sector 56, Tatva board.pdf · 2 pages · 2.4 MB'),
    ).toBeTruthy();
    act(() => {
      fireEvent.press(screen.getByText('Share PDF'));
    });
    await flush();
    expect(mockDownload).toHaveBeenCalled();
    expect(Sharing.shareAsync).toHaveBeenCalledWith(
      'file:///cache/Living room, Sector 56, Tatva board.pdf',
      expect.objectContaining({ mimeType: 'application/pdf' }),
    );
    expect(mockFiles.size).toBe(0);
    expect(
      mockRequest.mock.calls.some(([p, o]) => o?.method === 'DELETE' && p.endsWith(exp().id)),
    ).toBe(true);
  });

  it('B-07 / PDF shared: the Toast shows when the share sheet finishes', async () => {
    routes[`POST /boards/${ID}/exports`] = () =>
      exp({ status: 'ready', page_count: 2, byte_size: 1000, url: 'https://files.test/x.pdf' });
    routes[`DELETE /boards/${ID}/exports/${exp().id}`] = () => undefined;
    await openSheet();
    act(() => {
      fireEvent.press(within(screen.getByTestId('present')).getAllByText('Export PDF').at(-1)!);
    });
    await flush();
    act(() => {
      fireEvent.press(screen.getByText('Share PDF'));
    });
    await flush();
    expect(screen.getByText('PDF shared')).toBeTruthy();
  });

  it('B-07 / Export failed: a failed job shows the reason and Try again requests a new export', async () => {
    routes[`POST /boards/${ID}/exports`] = () => exp();
    routes[`GET /boards/${ID}/exports/${exp().id}`] = () =>
      exp({ status: 'failed', failure_reason: 'render' });
    await openSheet();
    act(() => {
      fireEvent.press(within(screen.getByTestId('present')).getAllByText('Export PDF').at(-1)!);
    });
    await flush();
    act(() => jest.advanceTimersByTime(POLL_MS + 10));
    await flush();
    expect(
      screen.getByText(
        "We couldn't make the PDF. Some images didn't load. Check your connection and try again.",
      ),
    ).toBeTruthy();
    const before = mockRequest.mock.calls.filter(([, o]) => o?.method === 'POST').length;
    act(() => {
      fireEvent.press(screen.getByText('Try again'));
    });
    await flush();
    expect(mockRequest.mock.calls.filter(([, o]) => o?.method === 'POST').length).toBe(before + 1);
  });

  it('B-07 / Offline, export disabled: present works offline and export is disabled with the reason', async () => {
    await openSheet();
    goOffline();
    expect(screen.getByText('Exporting needs a connection.')).toBeTruthy();
  });

  it('with no network and no copy on the phone, the arrangement does not open', async () => {
    routes[`GET /boards/${ID}/canvas`] = () => {
      throw new NetworkError('r', false);
    };
    await open();
    expect(screen.getByText("We couldn't open the arrangement.")).toBeTruthy();
  });
});

describe('T2-3b Sources line for a concept picture', () => {
  it('reads Tatva AI line while live (it never carries a public image) and unavailable once deleted', () => {
    const pic = { ...IDEA, kind: 'ai_design' as const, idea: null };
    expect(sourceLineOf(pic)).toBe(
      'Made with Tatva AI. A concept to discuss with a professional. Not to scale.',
    );
    expect(sourceLineOf({ ...pic, state: 'deleted_ai' })).not.toContain('Made with Tatva AI');
  });
});
