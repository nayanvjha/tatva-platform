import { act, fireEvent, screen } from '@testing-library/react-native';
import type { PlanLinkForDesign } from '@tatva/contracts';
import { PlanLinkBanner } from '@/components/design/PlanLinkBanner';
import type * as ApiModule from '@/lib/api';
import { ApiError } from '@/lib/api';
import { show } from '@/lib/testing/fixtures';

// EC-012 stage 1 = DS-037: the "From your home plan" banner on a room design (spec EC-D-03).

type RequestOpts = { method?: string; body?: unknown };
const mockRequest = jest.fn<Promise<unknown>, [string, RequestOpts?]>();
jest.mock('@/lib/api', () => {
  const actual = jest.requireActual<typeof ApiModule>('@/lib/api');
  return {
    ...actual,
    api: { request: (path: string, opts?: RequestOpts) => mockRequest(path, opts) },
  };
});

const PROJECT = '00000000-0000-4000-8000-0000000000e1';
const PLAN = '00000000-0000-4000-8000-0000000000e2';
const LINK = '00000000-0000-4000-8000-0000000000e3';

const link = (over: Partial<PlanLinkForDesign> = {}): PlanLinkForDesign => ({
  link_id: LINK,
  plan_id: PLAN,
  plan_title: 'Flat 4B',
  room_name: 'Bedroom',
  plan_version: 2,
  design_version: 1,
  differences_count: 0,
  differences: [],
  needs_review: false,
  ...over,
});

const changed = link({
  needs_review: true,
  differences_count: 1,
  differences: [
    {
      key: 'width',
      message: 'Room width: plan 4,200 mm, room 3,600 mm (changed in the plan)',
      kind: 'size',
      changed_in: 'plan',
      plan_value: 4200,
      room_value: 3600,
    },
  ],
});

const flush = async () => {
  await act(async () => {
    for (let i = 0; i < 10; i += 1) await Promise.resolve();
  });
};

beforeEach(() => mockRequest.mockReset());

describe('PlanLinkBanner (EC-012 stage 1, DS-037)', () => {
  it('a room with no plan (404, or an older server) shows nothing', async () => {
    mockRequest.mockRejectedValue(new ApiError('NOT_FOUND', 404, 'x', {}));
    show(<PlanLinkBanner projectId={PROJECT} version={1} />);
    await flush();
    expect(screen.queryByText(/From your home plan/)).toBeNull();
  });

  it('says where the room came from, and that the plan is not changed from here', async () => {
    mockRequest.mockResolvedValue(link());
    show(<PlanLinkBanner projectId={PROJECT} version={1} />);
    await flush();
    expect(screen.getByText('From your home plan Flat 4B, Bedroom')).toBeTruthy();
    expect(
      screen.getByText('Changes here stay in this room design. The plan is not changed.'),
    ).toBeTruthy();
    expect(screen.queryByText(/has changed since/)).toBeNull();
    expect(mockRequest.mock.calls[0]![0]).toBe(`/design/projects/${PROJECT}/plan-link`);
  });

  it('lists the differences and marks them reviewed at the versions shown; never "sync"', async () => {
    mockRequest.mockImplementation((path: string) =>
      path.endsWith('/reviewed') ? Promise.resolve({}) : Promise.resolve(changed),
    );
    show(<PlanLinkBanner projectId={PROJECT} version={1} />);
    await flush();
    expect(
      screen.getByText('The plan or this room has changed since the room was copied: 1 difference'),
    ).toBeTruthy();
    await act(async () => {
      fireEvent.press(screen.getByRole('button', { name: 'See the differences' }));
      await Promise.resolve();
    });
    expect(
      screen.getByText('Room width: plan 4,200 mm, room 3,600 mm (changed in the plan)'),
    ).toBeTruthy();
    expect(screen.queryByText(/sync/i)).toBeNull();
    await act(async () => {
      fireEvent.press(screen.getByRole('button', { name: 'Mark as reviewed' }));
      await Promise.resolve();
    });
    await flush();
    const call = mockRequest.mock.calls.find(([p]) => p.endsWith('/reviewed'))!;
    expect(call[0]).toBe(`/plans/${PLAN}/room-links/${LINK}/reviewed`);
    expect(call[1]!.body).toEqual({ plan_version: 2, design_version: 1 });
    expect(screen.queryByText(/has changed since/)).toBeNull();
  });
});
