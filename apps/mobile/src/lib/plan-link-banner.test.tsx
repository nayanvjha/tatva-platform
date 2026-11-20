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
      screen.getByText(
        'Changes here stay in this room design. The plan changes only if you send them to it.',
      ),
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

const roomChanged = link({
  needs_review: true,
  differences_count: 1,
  design_version: 2,
  differences: [
    {
      key: 'width',
      message: 'Width: plan 3,600 mm, room 4,000 mm (changed in the room designer)',
      kind: 'size',
      changed_in: 'room',
      plan_value: 3600,
      room_value: 4000,
    },
  ],
});

const applied = (preview: boolean) => ({
  preview,
  applied: roomChanged.differences,
  skipped: [],
  neighbours_changed: ['Kitchen'],
  plan_version: preview ? 2 : 3,
  link: {
    id: LINK,
    plan_id: PLAN,
    plan_room_id: 'room-1',
    design_project_id: PROJECT,
    linked_plan_version: 1,
    linked_design_version: 1,
    reviewed_plan_version: 3,
    reviewed_design_version: 2,
    plan_changed: false,
    room_changed: false,
    created_at: '2026-11-20T10:00:00.000Z',
  },
});

describe('PlanLinkBanner send to plan (EC-012 stage 2)', () => {
  it('previews first, writes only on confirm, and says it can be undone', async () => {
    const bodies: unknown[] = [];
    mockRequest.mockImplementation((path: string, opts?: RequestOpts) => {
      if (path.endsWith('/apply-room-changes')) {
        bodies.push(opts?.body);
        return Promise.resolve(applied((opts?.body as { preview: boolean }).preview));
      }
      return Promise.resolve(roomChanged);
    });
    show(<PlanLinkBanner projectId={PROJECT} version={2} />);
    await flush();
    await act(async () => {
      fireEvent.press(screen.getByRole('button', { name: 'See the differences' }));
    });
    await act(async () => {
      fireEvent.press(screen.getByRole('button', { name: 'Send my changes to the plan' }));
    });
    await flush();
    expect(bodies).toEqual([{ plan_version: 2, design_version: 2, preview: true }]);
    expect(screen.getByText('These will change in the plan')).toBeTruthy();
    expect(screen.getByText('Rooms next to this one change size too: Kitchen.')).toBeTruthy();
    await act(async () => {
      fireEvent.press(screen.getByRole('button', { name: 'Send to the plan' }));
    });
    await flush();
    expect(bodies[1]).toEqual({ plan_version: 2, design_version: 2, preview: false });
    expect(screen.getByText(/Sent to your plan/)).toBeTruthy();
  });

  it('no send button when only the plan changed', async () => {
    mockRequest.mockResolvedValue(changed);
    show(<PlanLinkBanner projectId={PROJECT} version={1} />);
    await flush();
    await act(async () => {
      fireEvent.press(screen.getByRole('button', { name: 'See the differences' }));
    });
    expect(screen.queryByRole('button', { name: 'Send my changes to the plan' })).toBeNull();
  });

  it('cancel after the preview writes nothing', async () => {
    const bodies: unknown[] = [];
    mockRequest.mockImplementation((path: string, opts?: RequestOpts) => {
      if (path.endsWith('/apply-room-changes')) {
        bodies.push(opts?.body);
        return Promise.resolve(applied(true));
      }
      return Promise.resolve(roomChanged);
    });
    show(<PlanLinkBanner projectId={PROJECT} version={2} />);
    await flush();
    await act(async () => {
      fireEvent.press(screen.getByRole('button', { name: 'See the differences' }));
    });
    await act(async () => {
      fireEvent.press(screen.getByRole('button', { name: 'Send my changes to the plan' }));
    });
    await flush();
    await act(async () => {
      fireEvent.press(screen.getByRole('button', { name: 'Cancel' }));
    });
    expect(bodies).toHaveLength(1);
    expect(screen.queryByText('These will change in the plan')).toBeNull();
  });

  it('a failed send says nothing changed', async () => {
    mockRequest.mockImplementation((path: string) =>
      path.endsWith('/apply-room-changes')
        ? Promise.reject(new ApiError('DESIGN_VERSION_CONFLICT', 409, 'x', {}))
        : Promise.resolve(roomChanged),
    );
    show(<PlanLinkBanner projectId={PROJECT} version={2} />);
    await flush();
    await act(async () => {
      fireEvent.press(screen.getByRole('button', { name: 'See the differences' }));
    });
    await act(async () => {
      fireEvent.press(screen.getByRole('button', { name: 'Send my changes to the plan' }));
    });
    await flush();
    expect(screen.getByText(/Your room and the plan are unchanged/)).toBeTruthy();
  });
});
