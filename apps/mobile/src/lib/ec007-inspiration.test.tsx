import { act, fireEvent, render, screen } from '@testing-library/react-native';
import type { Idea } from '@tatva/contracts';
import type * as ReactModule from 'react';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import {
  BAND_FILTER_COPY,
  BandFilters,
  bandCount,
  type Bands,
} from '@/components/ideas/BandFilters';
import { InspirationRails, RAILS_COPY } from '@/components/ideas/InspirationRails';
import { BANDS_COPY, InspirationTagsEditor } from '@/components/ideas/InspirationTagsEditor';
import type * as ApiModule from '@/lib/api';
import { ideasPath, unfiltered } from './ideas';

// EC-007 inspiration engine in the app: rails that only show real data, tag filters that send
// only what was chosen, and a professional's tag editor that saves at once.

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
jest.mock('expo-router', () => {
  const React = jest.requireActual<typeof ReactModule>('react');
  return {
    router: { push: (...a: unknown[]) => mockPush(...a), back: jest.fn() },
    useFocusEffect: (cb: () => void | (() => void)) => React.useEffect(cb, [cb]),
  };
});

const metrics = {
  frame: { x: 0, y: 0, width: 390, height: 844 },
  insets: { top: 0, left: 0, right: 0, bottom: 0 },
};
const wrap = (ui: ReactModule.ReactElement) =>
  render(<SafeAreaProvider initialMetrics={metrics}>{ui}</SafeAreaProvider>);
const flush = async () => {
  await act(async () => {
    for (let i = 0; i < 6; i += 1) await Promise.resolve();
  });
};

const idea = (n: number): Idea => ({
  id: `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`,
  project_id: `00000000-0000-4000-8000-${String(100 + n).padStart(12, '0')}`,
  project_title: 'Warm living',
  professional: { id: 'p', slug: 'meera', display_name: `Pro ${n}`, verified: true },
  image: {
    file_id: 'f',
    display: 'https://x/d',
    thumb: 'https://x/t',
    w400: null,
    w800: null,
    width: 800,
    height: 600,
    placeholder_hash: null,
    alt: `Living room by Pro ${n}`,
  },
  room_type: 'living',
  styles: [],
  caption: null,
  is_main: true,
  pair: null,
  published_at: '2026-11-01T00:00:00.000Z',
  is_sample: false,
});

beforeEach(() => {
  mockRequest.mockReset();
  mockPush.mockReset();
});

describe('ideas query with tags (EC-007)', () => {
  it('sends only the chosen tags and treats a tagged feed as filtered', () => {
    expect(ideasPath({ homeType: '2bhk', budget: 'comfort' })).toBe(
      '/ideas?limit=20&home_type=2bhk&budget=comfort',
    );
    expect(ideasPath({ roomSize: 'compact' })).toContain('room_size=compact');
    expect(unfiltered({})).toBe(true);
    expect(unfiltered({ budget: 'luxury' })).toBe(false);
  });
});

describe('Recently viewed and Trending rails (EC-I-01)', () => {
  it('draws nothing when both are empty (never padded)', async () => {
    mockRequest.mockImplementation((path) =>
      Promise.resolve(path === '/ideas/trending' ? { data: [], window_days: 14 } : { data: [] }),
    );
    const r = wrap(<InspirationRails signedIn offline={false} />);
    await flush();
    expect(r.queryByText(RAILS_COPY.recent)).toBeNull();
    expect(r.queryByText(RAILS_COPY.trending)).toBeNull();
  });

  it('shows each rail with real Ideas, opens one, and clears the member’s own history', async () => {
    mockRequest.mockImplementation((path, opts) => {
      if (path === '/ideas/trending') return Promise.resolve({ data: [idea(2)], window_days: 14 });
      if (opts?.method === 'DELETE') return Promise.resolve(undefined);
      return Promise.resolve({ data: [idea(1)] });
    });
    wrap(<InspirationRails signedIn offline={false} />);
    await flush();
    expect(screen.getByText(RAILS_COPY.recent)).toBeTruthy();
    expect(screen.getByText(RAILS_COPY.trendingSub(14))).toBeTruthy();
    fireEvent.press(screen.getByLabelText('Living room by Pro 2. Pro 2'));
    expect(mockPush).toHaveBeenCalledWith(`/ideas/${idea(2).id}`);
    fireEvent.press(screen.getByText(RAILS_COPY.clear));
    await flush();
    expect(screen.queryByText(RAILS_COPY.recent)).toBeNull();
    expect(mockRequest).toHaveBeenCalledWith(
      '/ideas/recently-viewed',
      expect.objectContaining({ method: 'DELETE' }),
    );
  });

  it('a guest never asks for recently viewed', async () => {
    mockRequest.mockResolvedValue({ data: [], window_days: 14 });
    wrap(<InspirationRails signedIn={false} offline={false} />);
    await flush();
    expect(mockRequest.mock.calls.map(([p]) => p)).toEqual(['/ideas/trending']);
  });
});

describe('tag filters (EC-I-04)', () => {
  it('one choice per group; choosing again clears it', () => {
    let value: Bands = {};
    const onChange = (next: Bands) => {
      value = next;
    };
    const r = wrap(<BandFilters value={value} onChange={onChange} />);
    fireEvent.press(screen.getByTestId('ideas-band-filters'));
    fireEvent.press(screen.getByText('2BHK'));
    expect(value).toEqual({ homeType: '2bhk' });
    r.rerender(
      <SafeAreaProvider initialMetrics={metrics}>
        <BandFilters value={value} onChange={onChange} />
      </SafeAreaProvider>,
    );
    fireEvent.press(screen.getByText('2BHK'));
    expect(value).toEqual({ homeType: undefined });
    expect(bandCount({ homeType: '2bhk', budget: 'comfort' })).toBe(2);
    expect(BAND_FILTER_COPY.buttonOn(2)).toBe('Home, budget and size (2)');
  });
});

describe('a professional tags a project (EC-007)', () => {
  it('reads the project tags and shows the three pickers', async () => {
    mockRequest.mockImplementation((path, opts) => {
      if (path.endsWith('/inspiration-tags'))
        return Promise.resolve({ home_type: null, budget: null, room_size: null });
      if (opts?.method === 'PATCH') return Promise.resolve({});
      return Promise.reject(new Error(`unexpected ${path}`));
    });
    wrap(<InspirationTagsEditor projectId="00000000-0000-4000-8000-000000000123" />);
    await flush();
    expect(screen.getByText(BANDS_COPY.title)).toBeTruthy();
    expect(screen.getByText(BANDS_COPY.help)).toBeTruthy();
  });
});
