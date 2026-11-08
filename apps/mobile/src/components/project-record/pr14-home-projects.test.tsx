import { fireEvent, screen } from '@testing-library/react-native';
import { router } from 'expo-router';
import type * as ApiModule from '@/lib/api';
import { ApiError } from '@/lib/api';
import { summary } from './fixtures';
import { HomeProjectsSection, ProjectsListScreen, resetProjectsSection } from './ProjectsList';
import { flush, wrap } from './testing';

/** PR1.3 PR-14 "Your projects" on the homeowner Home, and the homeowner's full list. */

type Opts = { method?: string; body?: unknown };
const mockRequest = jest.fn<Promise<unknown>, [string, Opts?]>();
jest.mock('@/lib/api', () => {
  const actual = jest.requireActual<typeof ApiModule>('@/lib/api');
  return { ...actual, api: { request: (path: string, opts?: Opts) => mockRequest(path, opts) } };
});
jest.mock('expo-router', () => ({
  router: { push: jest.fn(), replace: jest.fn(), back: jest.fn(), canGoBack: () => true },
}));

const id = (n: number) => `00000000-0000-4000-8000-0000000002${String(n).padStart(2, '0')}`;

beforeEach(() => {
  jest.clearAllMocks();
  resetProjectsSection();
});

describe('PR-14 Your projects', () => {
  it('One needs you: the row with its pill, from GET /projects?limit=3', async () => {
    mockRequest.mockResolvedValue({ data: [summary()], next_cursor: null });
    wrap(<HomeProjectsSection />);
    await flush();
    expect(mockRequest).toHaveBeenCalledWith('/projects?limit=3', expect.anything());
    expect(screen.getByText('Your projects')).toBeTruthy();
    expect(screen.getByText('Ankit Mehra. Estimate total ₹1,26,378')).toBeTruthy();
    expect(screen.getByText('Estimate to review')).toBeTruthy();
    fireEvent.press(screen.getByTestId('project-row'));
    expect(router.push).toHaveBeenCalledWith(expect.stringMatching(/^\/record\//));
  });

  it('Two projects: rows needing the homeowner first; a fourth adds "See all projects"', async () => {
    mockRequest.mockResolvedValue({
      data: [
        summary({
          id: id(1),
          title: 'Bedroom wardrobes',
          counterpart_name: 'Neha Kapoor',
          status: 'active',
          needs_me: [],
        }),
        summary({ id: id(2), status: 'active', needs_me: ['review_change'] }),
      ],
      next_cursor: 'next',
    });
    wrap(<HomeProjectsSection />);
    await flush();
    const titles = screen
      .getAllByTestId('project-row')
      .map((r) => String(r.props.accessibilityLabel));
    expect(titles[0]).toMatch(/^Kitchen and living room/);
    expect(screen.getByText('Change to review')).toBeTruthy();
    expect(screen.getByText('Active')).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: 'See all projects' }));
    expect(router.push).toHaveBeenCalledWith('/record');
  });

  it('hidden with the switch off, on error, with no projects, and for a project not yet sent', async () => {
    for (const reply of [
      () => Promise.reject(new ApiError('NOT_FOUND', 404, 'r')),
      () => Promise.reject(new Error('down')),
      () => Promise.resolve({ data: [], next_cursor: null }),
      () =>
        Promise.resolve({
          data: [summary({ current_version: null, current_total_paise: null, needs_me: [] })],
          next_cursor: null,
        }),
    ]) {
      mockRequest.mockImplementation(reply);
      const { unmount } = wrap(<HomeProjectsSection />);
      await flush();
      expect(screen.queryByTestId('home-projects')).toBeNull();
      unmount();
    }
  });

  it('Loading: one skeleton row, only once this session has seen projects', async () => {
    mockRequest.mockReturnValue(new Promise(() => undefined));
    const first = wrap(<HomeProjectsSection />);
    expect(screen.queryByTestId('home-projects')).toBeNull();
    first.unmount();
    mockRequest.mockResolvedValue({ data: [summary()], next_cursor: null });
    const seen = wrap(<HomeProjectsSection />);
    await flush();
    seen.unmount();
    mockRequest.mockReturnValue(new Promise(() => undefined));
    wrap(<HomeProjectsSection />);
    expect(screen.getByTestId('project-row-skeleton')).toBeTruthy();
  });

  it('the full list for the homeowner', async () => {
    mockRequest.mockResolvedValue({ data: [summary()], next_cursor: null });
    wrap(<ProjectsListScreen seat="homeowner" />);
    await flush();
    expect(screen.getByText('Your projects')).toBeTruthy();
    expect(screen.getByText('Needs you')).toBeTruthy();
  });
});
