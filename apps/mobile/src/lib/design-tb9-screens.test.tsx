import { act, fireEvent, render, screen } from '@testing-library/react-native';
import {
  AssistantLayoutsResult,
  AssistantSession,
  type AiRun,
  type AiStatus,
  type AssistantTurn,
  type BriefConflict,
  type DesignProject,
  type DesignSceneV2,
  type Me,
} from '@tatva/contracts';
import {
  adaptRoom,
  createBlankScene,
  measurement,
  objectFromLibrary,
  upgradeScene,
  validateScene,
  DEMO_LIBRARY,
} from '@tatva/design';
import type { ReactNode } from 'react';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import type * as Zod from 'zod';
import { AI_TAG } from '@/components/ai/copy';
import { AssistantScreen } from '@/components/design/assistant/AssistantScreen';
import { DS } from '@/components/design/copy';
import { DesignEditor } from '@/components/design/DesignEditor';
import { ToastProvider } from '@/components/Overlays';
import type * as ApiModule from '@/lib/api';
import { resetAiReported } from './ai';

/**
 * TB9.3 (D-TB-82): the design assistant on the phone. The editor chip only on a 200, a turn with
 * the AI tag, clashes in amber with the engine's numbers, layouts (and layouts anyway) in the
 * adapt candidates view, the fixed copy for a blocked turn, the stale retry with the same
 * `client_turn_id`, the report calls, start over, and the AI errors. The API is mocked by path;
 * the engine is the real one.
 */

type Opts = { method?: string; body?: unknown; idempotencyKey?: string };
const mockRequest = jest.fn<Promise<unknown>, [string, Opts?]>();
jest.mock('@/lib/api', () => {
  const actual = jest.requireActual<typeof ApiModule>('@/lib/api');
  return { ...actual, api: { request: (path: string, opts?: Opts) => mockRequest(path, opts) } };
});
const { ApiError } = jest.requireActual<typeof ApiModule>('@/lib/api');

const mockPush = jest.fn<void, unknown[]>();
const mockReplace = jest.fn<void, unknown[]>();
jest.mock('expo-router', () => ({
  router: {
    push: (...a: unknown[]) => mockPush(...a),
    replace: (...a: unknown[]) => mockReplace(...a),
    back: jest.fn(),
    canGoBack: () => true,
  },
  Redirect: () => null,
}));

const mockAuth = { state: { kind: 'signed_in', me: null as unknown as Me }, setMe: jest.fn() };
jest.mock('@/lib/auth', () => {
  const { z } = jest.requireActual<typeof Zod>('zod');
  return { useAuth: () => mockAuth, useActiveRole: () => null, NoContent: z.undefined() };
});

const ID = '00000000-0000-4000-8000-000000000991';
const RUN = '00000000-0000-4000-8000-0000000009a1';
const OUT = '00000000-0000-4000-8000-0000000009b1';
const AT = '2026-11-06T08:00:00.000Z';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

const metrics = {
  frame: { x: 0, y: 0, width: 390, height: 844 },
  insets: { top: 0, left: 0, right: 0, bottom: 0 },
};
const wrap = (node: ReactNode) =>
  render(
    <SafeAreaProvider initialMetrics={metrics}>
      <ToastProvider>{node}</ToastProvider>
    </SafeAreaProvider>,
  );
const flush = async () => {
  await act(async () => {
    for (let i = 0; i < 10; i += 1) await Promise.resolve();
  });
};

const tape = (mm: number) => measurement(mm, 'tape', { onSite: true });

function bedroom(): DesignSceneV2 {
  const s = createBlankScene({
    name: 'Our bedroom',
    roomType: 'bedroom',
    width: tape(3_600),
    depth: tape(4_200),
    ceilingHeight: tape(2_900),
  });
  s.room.openings = [
    {
      id: 'door-1',
      kind: 'door',
      wall: 'south',
      offset_mm: 2_300,
      width: tape(900),
      height_mm: 2_100,
      sill_mm: 0,
      swing: 'in_right',
    },
    {
      id: 'window-1',
      kind: 'window',
      wall: 'north',
      offset_mm: 1_000,
      width: tape(1_500),
      height_mm: 1_200,
      sill_mm: 900,
      swing: null,
    },
  ];
  const wardrobe = DEMO_LIBRARY.find((i) => i.category === 'wardrobe')!;
  s.objects = [objectFromLibrary(wardrobe.id, 'wardrobe-1', 3_000, 2_000)];
  return upgradeScene(s);
}

function project(scene: DesignSceneV2 = bedroom(), version = 3): DesignProject {
  return {
    id: ID,
    title: 'Our bedroom',
    room_type: 'bedroom',
    visibility: 'private',
    version,
    scene: scene as unknown as DesignProject['scene'],
    validation: validateScene(scene),
    attribution: null,
    created_at: AT,
    updated_at: AT,
  };
}

const WEIGHTS = { storage: 3, seating: 0, circulation: 2, light: 1, privacy: 1, work: 2 };

const CLASH: BriefConflict = {
  id: 'bed_too_wide:bed',
  kind: 'bed_too_wide',
  rule_id: 'BED-01',
  message: 'A king bed leaves too little room beside it in this room.',
  numbers: [
    { value: 1_830, unit: 'mm', source: 'king bed width' },
    { value: 600, unit: 'mm', source: 'BED-01 side clearance' },
  ],
};

let turnN = 0;
function turn(over: Partial<AssistantTurn> = {}): AssistantTurn {
  turnN += 1;
  return {
    id: `00000000-0000-4000-8000-${String(turnN).padStart(12, '0')}`,
    client_turn_id: `00000000-0000-4000-9000-${String(turnN).padStart(12, '0')}`,
    at: AT,
    member_text: 'Two of us, a king bed, and a desk to work from',
    reply: 'Got it: a bedroom for two with a king bed and a desk.',
    ask: null,
    intent: 'continue',
    state_after: 'briefing',
    run_id: RUN,
    blocked: null,
    tools: ['get_project_state', 'update_brief'],
    conflicts: [],
    ...over,
  };
}

function session(over: Partial<AssistantSession> = {}): AssistantSession {
  return AssistantSession.parse({
    project_id: ID,
    state: 'intake',
    brief: {
      room_use: 'bedroom',
      people: 2,
      must_keep: ['wardrobe-1'],
      wants: {
        bed_size: 'king',
        wardrobe: true,
        desk: true,
        seating: 0,
        storage: false,
        tv: false,
        puja_unit: false,
      },
      light_note: null,
      privacy_note: null,
      style_ids: [],
      weights: WEIGHTS,
      told_lengths: [],
    },
    turns: [],
    open_conflicts: [],
    version: 0,
    created_at: null,
    updated_at: null,
    ...over,
  });
}

function layouts(anyway: boolean): AssistantLayoutsResult {
  const scene = bedroom();
  return AssistantLayoutsResult.parse({
    method: 'rule_based_layout_v1',
    dna: null,
    candidates: adaptRoom({ ...scene, objects: [] }, { weights: WEIGHTS, people: 2 }),
    weights: WEIGHTS,
    conflicts: anyway ? [CLASH] : [],
    anyway,
  });
}

const aiStatus: AiStatus = {
  enabled: true,
  paused: false,
  consent: {
    required: false,
    given_at: '2026-11-01T06:00:00.000Z',
    notice_id: '00000000-0000-4000-8000-0000000000a1',
    notice_version: '0.1-placeholder',
  },
  active_run_id: null,
  capabilities: {
    room_analysis: { enabled: true },
    design_brief: { enabled: true },
    room_redesign: { enabled: false },
    moodboard: { enabled: true },
  },
  data_processing_regions: ['local'],
};

const aiRun = (): AiRun => ({
  id: RUN,
  capability: 'design_assistant',
  status: 'done',
  created_at: AT,
  kept_count: 0,
  cover_output_id: null,
  progress: { stage: 'storing' },
  output: { blocked: null },
  outputs: [
    {
      id: OUT,
      variant_index: 0,
      file_id: null,
      kept: false,
      feedback: null,
      feedback_text: null,
    },
  ],
  provenance: {
    provider: 'fake',
    model_id: 'fake-text-1',
    region: 'local',
    prompt_version: '0.0.0-skeleton',
    data_left_india: false,
  },
  error_code: null,
  finished_at: AT,
});

type Handler = (opts: Opts | undefined) => unknown;

/** Answers by method and path; a handler may throw to answer an error. Unknown paths reject. */
function serve(routes: Record<string, Handler>) {
  mockRequest.mockImplementation((path, opts) => {
    const key = `${opts?.method ?? 'GET'} ${path}`;
    const h = routes[key];
    if (!h) return Promise.reject(new Error(`unmocked ${key}`));
    try {
      return Promise.resolve(h(opts));
    } catch (e) {
      return Promise.reject(e instanceof Error ? e : new Error(String(e)));
    }
  });
}

const P = `/design/projects/${ID}`;
const A = `${P}/assistant`;
const calls = (key: string) =>
  mockRequest.mock.calls.filter(([p, o]) => `${o?.method ?? 'GET'} ${p}` === key);
const notFound = () => {
  throw new ApiError('NOT_FOUND', 404, 'req-1');
};

function base(over: Record<string, Handler> = {}) {
  serve({
    [`GET ${P}`]: () => project(),
    [`GET ${A}`]: () => session(),
    'GET /ai/status': () => aiStatus,
    ...over,
  });
}

beforeEach(() => {
  mockRequest.mockReset();
  mockPush.mockReset();
  mockReplace.mockReset();
  resetAiReported();
});

describe('the editor chip "Talk it through" (D-TB-82)', () => {
  it('is hidden when the assistant read answers 404', async () => {
    base({ [`GET ${A}`]: notFound });
    wrap(<DesignEditor project={project()} onSaved={() => undefined} />);
    await flush();
    expect(calls(`GET ${A}`)).toHaveLength(1);
    expect(screen.queryByTestId('talk-it-through')).toBeNull();
  });

  it('shows on a 200 and opens the assistant', async () => {
    base();
    wrap(<DesignEditor project={project()} onSaved={() => undefined} />);
    await flush();
    fireEvent.press(screen.getByTestId('talk-it-through'));
    expect(mockPush).toHaveBeenCalledWith(`/design/${ID}/assistant`);
  });
});

describe('the assistant screen', () => {
  it('sends a turn and draws the reply on the left with Tatva AI tag and Report', async () => {
    const t = turn({
      ask: {
        question: 'Who works at the desk?',
        suggestions: ['Just me', 'Both of us'],
      },
      state_after: 'await_user',
    });
    base({
      [`POST ${A}/turns`]: () => ({
        session: session({ state: 'await_user', turns: [t], version: 1 }),
        turn: t,
      }),
    });
    wrap(<AssistantScreen id={ID} />);
    await flush();
    expect(screen.getByTestId('assistant-empty')).toBeTruthy();
    fireEvent.changeText(screen.getByTestId('assistant-input'), t.member_text);
    fireEvent.press(screen.getByTestId('assistant-send'));
    await flush();

    const body = calls(`POST ${A}/turns`)[0]![1]!.body as { text: string; client_turn_id: string };
    expect(body.text).toBe(t.member_text);
    expect(body.client_turn_id).toMatch(UUID);
    expect(screen.getByTestId('member-bubble-0')).toBeTruthy();
    const bubble = screen.getByTestId('assistant-bubble-0');
    expect(bubble).toHaveTextContent(new RegExp(t.reply));
    expect(bubble).toHaveTextContent(/Who works at the desk\?/);
    expect(screen.getAllByLabelText(AI_TAG).length).toBeGreaterThan(0);
    expect(screen.getByTestId('assistant-report-0')).toBeTruthy();
    expect(screen.getByText('Test answer')).toBeTruthy();
    // The box is emptied after a send; a suggestion sends its own words.
    expect(screen.getByTestId('assistant-input').props.value).toBe('');
    expect(screen.getByTestId('assistant-suggestion-1')).toBeTruthy();
  });

  it('sends a suggestion chip as the next message', async () => {
    const t = turn({ ask: { question: 'How many people?', suggestions: ['Two'] } });
    const next = turn({ member_text: 'Two' });
    base({
      [`GET ${A}`]: () => session({ state: 'await_user', turns: [t], version: 1 }),
      [`POST ${A}/turns`]: () => ({
        session: session({ state: 'briefing', turns: [t, next], version: 2 }),
        turn: next,
      }),
    });
    wrap(<AssistantScreen id={ID} />);
    await flush();
    fireEvent.press(screen.getByTestId('assistant-suggestion-0'));
    await flush();
    expect((calls(`POST ${A}/turns`)[0]![1]!.body as { text: string }).text).toBe('Two');
    expect(screen.getByTestId('assistant-bubble-1')).toBeTruthy();
  });

  it('draws "What I heard" with the weights as dots and the kept piece by name', async () => {
    base({ [`GET ${A}`]: () => session({ turns: [turn()], state: 'briefing', version: 1 }) });
    wrap(<AssistantScreen id={ID} />);
    await flush();
    const panel = screen.getByTestId('brief-panel');
    expect(panel).toHaveTextContent(/King bed, Wardrobe, Desk/);
    expect(panel).toHaveTextContent(/Wardrobe/);
    expect(screen.getByLabelText('Storage: 3 of 3')).toBeTruthy();
    expect(screen.getByTestId('brief-weight-storage')).toBeTruthy();
    expect(screen.queryAllByTestId('brief-weight-storage-on')).toHaveLength(3);
    expect(screen.queryAllByTestId('brief-weight-seating-on')).toHaveLength(0);
    expect(screen.queryAllByTestId('brief-weight-work-on')).toHaveLength(2);
  });

  it('shows a clash in amber with the rule and the engine numbers; Change the brief keeps you here', async () => {
    base({
      [`GET ${A}`]: () =>
        session({
          state: 'conflict',
          turns: [turn({ state_after: 'conflict', conflicts: [CLASH] })],
          open_conflicts: [CLASH],
          version: 1,
        }),
    });
    wrap(<AssistantScreen id={ID} />);
    await flush();
    const card = screen.getByTestId(`clash-${CLASH.id}`);
    expect(card).toHaveTextContent(/A king bed leaves too little room/);
    expect(card).toHaveTextContent(/BED-01/);
    expect(screen.getByTestId(`clash-${CLASH.id}-number-0`)).toHaveTextContent(
      '1,830 mm (king bed width)',
    );
    expect(screen.getByTestId(`clash-${CLASH.id}-number-1`)).toHaveTextContent(
      '600 mm (BED-01 side clearance)',
    );
    fireEvent.press(screen.getByTestId(`clash-${CLASH.id}-change`));
    expect(screen.queryByTestId('show-layouts')).toBeNull();
    expect(screen.getByTestId('show-layouts-anyway')).toHaveTextContent(
      'Show layouts anyway (1 clash)',
    );
  });

  it('shows layouts anyway, draws "Why this one" and applies a layout as adapt does', async () => {
    const result = layouts(true);
    base({
      [`GET ${A}`]: () =>
        session({ state: 'conflict', turns: [turn()], open_conflicts: [CLASH], version: 1 }),
      [`POST ${A}/layouts`]: () => result,
      [`PUT ${P}/scene`]: (o) => {
        const b = o!.body as { base_version: number; scene: DesignSceneV2 };
        return project(b.scene, b.base_version + 1);
      },
    });
    wrap(<AssistantScreen id={ID} />);
    await flush();
    fireEvent.press(screen.getByTestId('show-layouts-anyway'));
    await flush();
    expect(calls(`POST ${A}/layouts`)[0]![1]!.body).toEqual({ anyway: true });
    expect(screen.getByTestId('candidates')).toBeTruthy();
    const first = result.candidates[0]!;
    expect(screen.getByTestId(`why-${first.strategy}`)).toHaveTextContent(/Ranked for you/);
    fireEvent.press(screen.getAllByText(DS.useLayout)[0]!);
    await flush();
    const saved = calls(`PUT ${P}/scene`)[0]![1]!.body as { base_version: number };
    expect(saved.base_version).toBe(3);
    expect(mockReplace).toHaveBeenCalledWith(`/design/${ID}/edit`);
  });

  it('shows plain "Show layouts" when the brief is ready, and reads a 409 as clashes', async () => {
    base({
      [`GET ${A}`]: () => session({ state: 'ready', turns: [turn()], version: 1 }),
      [`POST ${A}/layouts`]: () => {
        throw new ApiError('DESIGN_BRIEF_CONFLICT', 409, 'req-2', { conflicts: [CLASH] });
      },
    });
    wrap(<AssistantScreen id={ID} />);
    await flush();
    expect(screen.queryByTestId('show-layouts-anyway')).toBeNull();
    fireEvent.press(screen.getByTestId('show-layouts'));
    await flush();
    expect(calls(`POST ${A}/layouts`)[0]![1]!.body).toEqual({});
    expect(screen.getByTestId(`clash-${CLASH.id}`)).toBeTruthy();
    expect(screen.getByTestId('show-layouts-anyway')).toBeTruthy();
  });

  it('draws a blocked turn as the fixed copy with a small note', async () => {
    const t = turn({
      reply: "I can't answer that one. Tell me about the room and I'll keep going.",
      blocked: 'untraced_number',
      ask: { question: 'Should not show', suggestions: ['Nope'] },
    });
    base({ [`GET ${A}`]: () => session({ state: 'briefing', turns: [t], version: 1 }) });
    wrap(<AssistantScreen id={ID} />);
    await flush();
    expect(screen.getByTestId('assistant-bubble-0')).toHaveTextContent(/I can't answer that one/);
    expect(screen.getByTestId('assistant-blocked-0')).toHaveTextContent(DS.blockedNote);
    expect(screen.queryByText(/Should not show/)).toBeNull();
    expect(screen.queryByTestId('assistant-suggestions')).toBeNull();
  });

  it('after 409 DESIGN_ASSISTANT_STALE reloads and resends the same client_turn_id', async () => {
    const t = turn();
    let attempt = 0;
    base({
      [`POST ${A}/turns`]: () => {
        attempt += 1;
        if (attempt === 1) throw new ApiError('DESIGN_ASSISTANT_STALE', 409, 'req-3');
        return { session: session({ state: 'briefing', turns: [t], version: 2 }), turn: t };
      },
    });
    wrap(<AssistantScreen id={ID} />);
    await flush();
    fireEvent.changeText(screen.getByTestId('assistant-input'), 'A king bed please');
    fireEvent.press(screen.getByTestId('assistant-send'));
    await flush();
    const sends = calls(`POST ${A}/turns`).map(([, o]) => o!.body as { client_turn_id: string });
    expect(sends).toHaveLength(2);
    expect(sends[1]!.client_turn_id).toBe(sends[0]!.client_turn_id);
    expect(calls(`GET ${A}`)).toHaveLength(2);
    expect(screen.getByTestId('assistant-bubble-0')).toBeTruthy();
  });

  it('keeps the client_turn_id when the same text is sent again after a failure', async () => {
    let attempt = 0;
    const t = turn();
    base({
      [`POST ${A}/turns`]: () => {
        attempt += 1;
        if (attempt === 1) throw new ApiError('UNEXPECTED_RESPONSE', 500, 'req-4');
        return { session: session({ turns: [t], version: 1 }), turn: t };
      },
    });
    wrap(<AssistantScreen id={ID} />);
    await flush();
    fireEvent.changeText(screen.getByTestId('assistant-input'), 'Keep the wardrobe');
    fireEvent.press(screen.getByTestId('assistant-send'));
    await flush();
    expect(screen.getByText(DS.sendFailed)).toBeTruthy();
    expect(screen.getByTestId('assistant-input').props.value).toBe('Keep the wardrobe');
    fireEvent.press(screen.getByTestId('assistant-send'));
    await flush();
    const ids = calls(`POST ${A}/turns`).map(
      ([, o]) => (o!.body as { client_turn_id: string }).client_turn_id,
    );
    expect(ids[1]).toBe(ids[0]);
  });

  it('reports a reply: reads the run for its output, then files the report with a key', async () => {
    base({
      [`GET ${A}`]: () => session({ state: 'briefing', turns: [turn()], version: 1 }),
      [`GET /ai/runs/${RUN}`]: () => aiRun(),
      [`POST /ai/runs/${RUN}/report`]: () => ({ id: 'rep-1' }),
    });
    wrap(<AssistantScreen id={ID} />);
    await flush();
    fireEvent.press(screen.getByTestId('assistant-report-0'));
    fireEvent.press(screen.getByText('Spam'));
    fireEvent.press(screen.getByText('Send report'));
    await flush();
    const order = mockRequest.mock.calls.map(([p, o]) => `${o?.method ?? 'GET'} ${p}`);
    const read = order.indexOf(`GET /ai/runs/${RUN}`);
    const filed = order.indexOf(`POST /ai/runs/${RUN}/report`);
    expect(read).toBeGreaterThanOrEqual(0);
    expect(filed).toBeGreaterThan(read);
    const opts = calls(`POST /ai/runs/${RUN}/report`)[0]![1]!;
    expect(opts.body).toEqual({ output_id: OUT, reason: 'spam' });
    expect(opts.idempotencyKey).toBeTruthy();
    expect(screen.getByTestId('assistant-reported-0')).toBeTruthy();
    expect(screen.queryByTestId('assistant-report-0')).toBeNull();
  });

  it('starts over after the confirm and reads the empty session again', async () => {
    let cleared = false;
    base({
      [`GET ${A}`]: () =>
        cleared ? session() : session({ state: 'briefing', turns: [turn()], version: 1 }),
      [`DELETE ${A}`]: () => {
        cleared = true;
        return undefined;
      },
    });
    wrap(<AssistantScreen id={ID} />);
    await flush();
    fireEvent.press(screen.getByTestId('start-over'));
    expect(screen.getByText(DS.startOverTitle)).toBeTruthy();
    const buttons = screen.getAllByText(DS.startOverConfirm);
    fireEvent.press(buttons[buttons.length - 1]!);
    await flush();
    expect(calls(`DELETE ${A}`)).toHaveLength(1);
    expect(calls(`GET ${A}`)).toHaveLength(2);
    expect(screen.getByTestId('assistant-empty')).toBeTruthy();
    expect(screen.queryByTestId('start-over')).toBeNull();
  });

  it('says when the limit resets, names paused, provider down and refused, and asks for consent', async () => {
    let answer: InstanceType<typeof ApiError> = new ApiError('AI_LIMIT_REACHED', 429, 'r', {
      reset_at: '2026-11-09T00:00:00.000Z',
    });
    base({
      [`POST ${A}/turns`]: () => {
        throw answer;
      },
    });
    wrap(<AssistantScreen id={ID} />);
    await flush();
    const sendOnce = async () => {
      fireEvent.changeText(screen.getByTestId('assistant-input'), 'Hello');
      fireEvent.press(screen.getByTestId('assistant-send'));
      await flush();
    };
    await sendOnce();
    expect(screen.getByText(DS.limitReached)).toBeTruthy();
    expect(screen.getByText(/You can send more from/)).toBeTruthy();

    // MVP-T46: the shared Tatva AI words. The kill switch and the monthly spend cap are paused,
    // the outside service failing is "can't be reached", neither is the general "not sent".
    answer = new ApiError('AI_DISABLED', 503, 'r');
    await sendOnce();
    expect(screen.getByText('Tatva AI is paused for now')).toBeTruthy();
    expect(screen.getByText('Your work is safe. Try again later.')).toBeTruthy();

    answer = new ApiError('AI_DISABLED', 503, 'r', { reason: 'provider_unavailable' });
    await sendOnce();
    expect(screen.getByText("Tatva AI can't be reached right now")).toBeTruthy();

    answer = new ApiError('AI_POLICY_BLOCKED', 422, 'r');
    await sendOnce();
    expect(
      screen.getByText("We can't work with this. Try a different photo or description."),
    ).toBeTruthy();

    answer = new ApiError('AI_CONSENT_REQUIRED', 403, 'r');
    await sendOnce();
    expect(screen.getByText(DS.consentNeeded)).toBeTruthy();
  });

  it('shows a calm note when the assistant read answers 404', async () => {
    base({ [`GET ${A}`]: notFound });
    wrap(<AssistantScreen id={ID} />);
    await flush();
    expect(screen.getByText(DS.unavailable)).toBeTruthy();
  });
});
