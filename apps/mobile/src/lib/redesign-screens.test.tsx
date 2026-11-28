import { act, fireEvent, screen } from '@testing-library/react-native';
import type { AiRun, RoomRedesign as Redesign } from '@tatva/contracts';
import { RoomRedesign } from '@/components/ai/RoomRedesign';
import type * as ApiModule from '@/lib/api';
import { ApiError } from '@/lib/api';
import { resetFeatures } from '@/lib/features';
import { show } from '@/lib/testing/fixtures';

// EC-009 AI room redesign (spec EC-R-05 setup, EC-R-06 generating, EC-R-07 results).
// Tests live outside src/app so expo-router never treats them as routes.

type RequestOpts = { method?: string; body?: unknown; idempotencyKey?: string };
const mockRequest = jest.fn<Promise<unknown>, [string, RequestOpts?]>();
jest.mock('@/lib/api', () => {
  const actual = jest.requireActual<typeof ApiModule>('@/lib/api');
  return {
    ...actual,
    api: { request: (path: string, opts?: RequestOpts) => mockRequest(path, opts) },
  };
});
jest.mock('expo-router', () => ({
  router: { push: jest.fn(), replace: jest.fn(), back: jest.fn(), canGoBack: () => true },
}));
jest.mock('@/lib/session/store', () => ({
  sessionStore: { get: () => Promise.resolve('token') },
}));

const SET = '00000000-0000-4000-8000-0000000000c9';
const RUN = '00000000-0000-4000-8000-0000000000a9';
const CHILD = '00000000-0000-4000-8000-0000000000b9';
const SOURCE = '00000000-0000-4000-8000-0000000000f9';
const OUT = ['00000000-0000-4000-8000-0000000000e1', '00000000-0000-4000-8000-0000000000e2'];
const PROJECT = '00000000-0000-4000-8000-0000000000d9';

const run = (over: Partial<AiRun> = {}): AiRun => ({
  id: RUN,
  capability: 'room_redesign',
  status: 'done',
  created_at: '2026-11-16T06:00:00.000Z',
  kept_count: 0,
  cover_output_id: null,
  progress: { stage: 'storing' },
  output: null,
  outputs: OUT.map((file_id, i) => ({
    id: `00000000-0000-4000-8000-00000000010${i}`,
    variant_index: i,
    file_id,
    kept: false,
    feedback: null,
    feedback_text: null,
  })),
  provenance: {
    provider: 'gemini',
    model_id: 'image-model',
    region: 'global',
    prompt_version: 'p1',
    data_left_india: true,
  },
  error_code: null,
  finished_at: '2026-11-16T06:01:00.000Z',
  ...over,
});

const redesign = (over: Partial<Redesign> = {}, r: Partial<AiRun> = {}): Redesign => ({
  run: run(r),
  project_id: PROJECT,
  project_title: 'Room redesign',
  base_version: 0,
  set_id: SET,
  source_file_id: SOURCE,
  parent_run_id: null,
  request: {
    description: '',
    style_id: null,
    style_name: null,
    budget: 'refresh',
    keep: ['windows'],
    area: null,
    variations: 2,
  },
  saved_file_id: null,
  saved_at: null,
  created_at: '2026-11-16T06:00:00.000Z',
  ...over,
});

type Routes = Record<string, (opts?: RequestOpts) => Promise<unknown>>;
function serve(state: 'on' | 'not_set_up', over: Routes = {}) {
  mockRequest.mockImplementation((path: string, opts?: RequestOpts) => {
    const key = `${opts?.method ?? 'GET'} ${path}`;
    const hit = Object.keys(over).find((k) => key === k || key.startsWith(k));
    if (hit) return over[hit]!(opts);
    if (key === 'GET /app/features') {
      return Promise.resolve({
        flags: {
          ai_redesign: { state, missing: state === 'on' ? [] : ['ai_key'] },
        },
      });
    }
    if (key === 'GET /taxonomy/styles') {
      return Promise.resolve({
        data: [
          {
            id: '00000000-0000-4000-8000-0000000000aa',
            slug: 'warm',
            name: 'Warm modern',
            descriptor: null,
          },
        ],
      });
    }
    return Promise.reject(new Error(`unexpected ${key}`));
  });
}
const dividerAt = () =>
  (screen.getByRole('adjustable').props as { accessibilityValue: { now: number } })
    .accessibilityValue.now;
const calls = (method: string, prefix: string) =>
  mockRequest.mock.calls.filter(
    ([p, o]) => (o?.method ?? 'GET') === method && p.startsWith(prefix),
  );
const flush = async (n = 10) => {
  await act(async () => {
    for (let i = 0; i < n; i += 1) await Promise.resolve();
  });
};
const press = async (name: string | RegExp) => {
  await act(async () => {
    fireEvent.press(screen.getByRole('button', { name }));
    await Promise.resolve();
  });
  await flush();
};

beforeEach(() => {
  mockRequest.mockReset();
  resetFeatures();
});

describe('EC-R-05 redesign setup (EC-009)', () => {
  it('not set up: the panel says so and there is no button that pretends to make designs', async () => {
    serve('not_set_up');
    show(<RoomRedesign setId={SET} />);
    await flush();
    expect(screen.getByText('Not set up yet')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Make \d designs?/ })).toBeNull();
    expect(calls('POST', '/rooms/redesigns')).toHaveLength(0);
  });

  it('every choice has a default: three designs, light touch, from the saved room', async () => {
    serve('on', {
      'POST /rooms/redesigns': () =>
        Promise.resolve(redesign({}, { status: 'queued', outputs: [] })),
    });
    show(<RoomRedesign setId={SET} />);
    await flush();
    expect(screen.getByText('Warm modern')).toBeTruthy();
    expect(screen.getByText('Light touch')).toBeTruthy();
    await press('Make 3 designs');
    expect(calls('POST', '/rooms/redesigns')[0]![1]!.body).toEqual({
      set_id: SET,
      description: '',
      budget: 'refresh',
      keep: [],
      variations: 3,
    });
  });

  it('a start that answers not_set_up shows the panel, never a made-up design', async () => {
    serve('on', {
      'POST /rooms/redesigns': () =>
        Promise.reject(new ApiError('AI_DISABLED', 503, 'x', { reason: 'not_set_up' })),
    });
    show(<RoomRedesign setId={SET} />);
    await flush();
    await press('Make 3 designs');
    expect(screen.getByText('Not set up yet')).toBeTruthy();
    expect(screen.queryByText('Made with Tatva AI')).toBeNull();
  });

  it('chosen keep items and the change level go with the request', async () => {
    serve('on', {
      'POST /rooms/redesigns': () =>
        Promise.resolve(redesign({}, { status: 'queued', outputs: [] })),
    });
    show(<RoomRedesign setId={SET} />);
    await flush();
    await press('Windows');
    await act(async () => {
      fireEvent.press(screen.getByRole('radio', { name: /Full makeover/ }));
      await Promise.resolve();
    });
    await press('Make 3 designs');
    expect(calls('POST', '/rooms/redesigns')[0]![1]!.body).toMatchObject({
      budget: 'makeover',
      keep: ['windows'],
    });
  });
});

describe('EC-R-06 and EC-R-07 generating and results (EC-009)', () => {
  it('while it works, the stage is the real job step', async () => {
    serve('on', {
      [`GET /rooms/redesigns/${RUN}`]: () =>
        Promise.resolve(
          redesign(
            {},
            { status: 'running', outputs: [], progress: { stage: 'concept', concept: 1, of: 2 } },
          ),
        ),
    });
    show(<RoomRedesign runId={RUN} />);
    await flush();
    expect(screen.getByText('Making design 1 of 2')).toBeTruthy();
    expect(
      screen.getByText("We'll tell you when it's ready. You can leave this screen."),
    ).toBeTruthy();
  });

  it('results carry Tatva AI labels; keeping one saves that variation', async () => {
    serve('on', {
      [`GET /rooms/redesigns/${RUN}`]: () => Promise.resolve(redesign()),
      [`POST /rooms/redesigns/${RUN}/save`]: () =>
        Promise.resolve(redesign({ saved_file_id: OUT[1]!, saved_at: '2026-11-16T06:02:00.000Z' })),
    });
    show(<RoomRedesign runId={RUN} />);
    await flush();
    expect(screen.getByText('Made with Tatva AI')).toBeTruthy();
    expect(
      screen.getByText('Tatva AI image, not a plan. Sizes and products are not checked.'),
    ).toBeTruthy();
    await press('Design 2');
    await press('Keep this one');
    expect(calls('POST', `/rooms/redesigns/${RUN}/save`)[0]![1]!.body).toEqual({ file_id: OUT[1] });
    expect(screen.getByRole('button', { name: 'Kept in your designs' })).toBeTruthy();
  });

  it('before and after: the buttons show the photo or the design, and the divider is adjustable', async () => {
    serve('on', { [`GET /rooms/redesigns/${RUN}`]: () => Promise.resolve(redesign()) });
    show(<RoomRedesign runId={RUN} />);
    await flush();
    expect(screen.getByText('Before')).toBeTruthy();
    expect(screen.getByText('After')).toBeTruthy();
    expect(screen.getByRole('adjustable', { name: 'Before and after divider' })).toBeTruthy();
    expect(dividerAt()).toBe(50);
    await press('Show before');
    expect(dividerAt()).toBe(0);
    await press('Show after');
    expect(dividerAt()).toBe(100);
    await act(async () => {
      fireEvent(screen.getByRole('adjustable'), 'accessibilityAction', {
        nativeEvent: { actionName: 'decrement' },
      });
      await Promise.resolve();
    });
    expect(dividerAt()).toBe(90);
  });

  it('after keeping a design, "See all versions" opens the project timeline', async () => {
    const { router } = jest.requireMock<{ router: { push: jest.Mock } }>('expo-router');
    serve('on', {
      [`GET /rooms/redesigns/${RUN}`]: () =>
        Promise.resolve(redesign({ saved_file_id: OUT[0]!, saved_at: '2026-11-16T06:02:00.000Z' })),
    });
    show(<RoomRedesign runId={RUN} />);
    await flush();
    await press('See all versions');
    expect(router.push).toHaveBeenCalledWith(`/ai/versions/${PROJECT}`);
  });

  it('"Change one part" sends the part and the words, keeping the earlier choices', async () => {
    serve('on', {
      [`GET /rooms/redesigns/${RUN}`]: () => Promise.resolve(redesign()),
      [`POST /rooms/redesigns/${RUN}/revise`]: () =>
        Promise.resolve(
          redesign({ parent_run_id: RUN }, { id: CHILD, status: 'queued', outputs: [] }),
        ),
      [`GET /rooms/redesigns/${CHILD}`]: () =>
        Promise.resolve(
          redesign({ parent_run_id: RUN }, { id: CHILD, status: 'queued', outputs: [] }),
        ),
    });
    show(<RoomRedesign runId={RUN} />);
    await flush();
    await press('Change one part');
    expect(
      screen.getByText(
        "Tatva describes the part to Tatva AI in words, so the edge of the change won't be exact.",
      ),
    ).toBeTruthy();
    await act(async () => {
      fireEvent.press(screen.getByRole('radio', { name: 'Top left' }));
      await Promise.resolve();
    });
    fireEvent.changeText(screen.getByLabelText('What should change there?'), 'a tall plant');
    await press('Make it');
    expect(calls('POST', `/rooms/redesigns/${RUN}/revise`)[0]![1]!.body).toEqual({
      from_file_id: OUT[0],
      description: 'a tall plant',
      area: 'top_left',
      keep: ['windows'],
      budget: 'refresh',
    });
    await flush();
    expect(calls('GET', `/rooms/redesigns/${CHILD}`).length).toBeGreaterThan(0);
  });

  it('a partial run says how many were made', async () => {
    serve('on', {
      [`GET /rooms/redesigns/${RUN}`]: () =>
        Promise.resolve(
          redesign(
            { request: { ...redesign().request, variations: 3 } },
            { status: 'failed', error_code: 'TIMED_OUT' },
          ),
        ),
    });
    show(<RoomRedesign runId={RUN} />);
    await flush();
    expect(
      screen.getByText('2 of 3 designs were made. The rest could not be finished.'),
    ).toBeTruthy();
  });
});
