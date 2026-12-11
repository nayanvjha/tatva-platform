import { act, fireEvent, screen } from '@testing-library/react-native';
import type { AiRun, AiStatus, BriefCardPayload, Me, Message } from '@tatva/contracts';
import * as RN from 'react-native';
import type * as Zod from 'zod';
import { AiHub } from '@/components/ai/AiHub';
import { BriefBuilder } from '@/components/ai/BriefBuilder';
import { BriefDocument } from '@/components/ai/BriefDocument';
import { BoardMoodboardRow } from '@/components/ai/BoardMoodboardRow';
import { MoodboardScreen } from '@/components/ai/MoodboardScreen';
import { RelatedIdeasRail } from '@/components/ai/RelatedIdeasRail';
import { renderMessage, type RenderContext } from '@/components/messaging/MessageRenderer';
import type * as ApiModule from '@/lib/api';
import { ApiError } from '@/lib/api';
import { baseMe, show } from '@/lib/testing/fixtures';

// TB3.5: AI-01 "Start from a brief", AI-05 design brief, AI-06 AI moodboard and the brief card in
// M-02. Tests live outside src/app so expo-router never treats them as routes.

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
const mockReplace = jest.fn<void, unknown[]>();
jest.mock('expo-router', () => ({
  router: {
    push: (...a: unknown[]) => mockPush(...a),
    replace: (...a: unknown[]) => mockReplace(...a),
    back: jest.fn(),
    canGoBack: () => true,
  },
}));

const mockAuth = { state: { kind: 'signed_in', me: null as unknown as Me }, setMe: jest.fn() };
jest.mock('@/lib/auth', () => {
  const { z } = jest.requireActual<typeof Zod>('zod');
  return { useAuth: () => mockAuth, NoContent: z.undefined() };
});

const RUN = '00000000-0000-4000-8000-0000000000b1';
const CONV = '00000000-0000-4000-8000-0000000000c1';

const status = (caps: Partial<Record<string, boolean>> = {}): AiStatus => ({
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
    room_analysis: { enabled: caps.room_analysis ?? true },
    design_brief: { enabled: caps.design_brief ?? true },
    room_redesign: { enabled: caps.room_redesign ?? false },
    moodboard: { enabled: caps.moodboard ?? true },
  },
  data_processing_regions: ['local'],
});

const SECTIONS = {
  summary: 'A warmer, calmer living room that keeps the sofa and the flooring.',
  room_today: 'Off-white walls, beige tiles and dark wood furniture.',
  direction: 'Warm modern: oak, linen and plaster, with soft, warm lighting.',
  must_keep: 'The sofa and the flooring.',
  needs: 'More storage and a corner to work from home.',
  timeline: 'In 1 to 3 months',
  questions_for_professional: ['Can the television wall take panelling?'],
};

const run = (over: Partial<AiRun> = {}, output: Record<string, unknown> | null = null): AiRun => ({
  id: RUN,
  capability: 'design_brief',
  status: 'done',
  created_at: '2026-11-05T06:00:00.000Z',
  kept_count: 0,
  cover_output_id: null,
  progress: { stage: 'storing' },
  output: output ?? { sections: SECTIONS, flags: { injection_suspected: false } },
  outputs: [],
  provenance: {
    provider: 'fake',
    model_id: 'fake-text-1',
    region: 'local',
    prompt_version: '0.0.0-skeleton',
    data_left_india: false,
  },
  error_code: null,
  finished_at: '2026-11-05T06:00:05.000Z',
  ...over,
});

const MOOD = {
  colours: [
    { hex: '#efe8dc', name: 'Lime wash' },
    { hex: '#c8a27a', name: 'Oak' },
    { hex: '#7d5d2e', name: 'Teak' },
    { hex: '#3f4a3c', name: 'Deep green' },
  ],
  materials: ['oak', 'cane', 'brass'],
  furniture_direction: ['sofa', 'armchair'],
  one_line: 'Warm wood, woven cane and one deep green.',
  flags: { injection_suspected: false },
};

const conversation = {
  id: CONV,
  status: 'active',
  origin: 'enquiry',
  counterpart: {
    kind: 'professional',
    professional_id: '00000000-0000-4000-8000-0000000000d1',
    slug: 'ananya-sethi',
    display_name: 'Ananya Sethi',
    cover: null,
    is_former_member: false,
    available: true,
  },
  category: {
    id: '00000000-0000-4000-8000-0000000000e1',
    slug: 'interiors',
    name: 'Interior design',
  },
  locality: null,
  last_message: null,
  last_message_at: null,
};

type Routes = Record<string, (opts?: RequestOpts) => Promise<unknown>>;
function serve(over: Routes = {}, st: AiStatus = status()) {
  mockRequest.mockImplementation((path: string, opts?: RequestOpts) => {
    const key = `${opts?.method ?? 'GET'} ${path}`;
    const hit = Object.keys(over).find((k) => key === k || key.startsWith(k));
    if (hit) return over[hit]!(opts);
    if (key === 'GET /ai/status') return Promise.resolve(st);
    if (key === 'GET /taxonomy/styles') return Promise.resolve({ data: [] });
    if (key.startsWith('GET /boards')) return Promise.resolve({ data: [], next_cursor: null });
    if (key.startsWith('GET /ideas')) return Promise.resolve({ data: [], next_cursor: null });
    if (key.startsWith('GET /ai/runs/')) return Promise.resolve(run());
    return Promise.reject(new Error(`unexpected ${key}`));
  });
}
const calls = (method: string, prefix: string) =>
  mockRequest.mock.calls.filter(
    ([p, o]) => (o?.method ?? 'GET') === method && p.startsWith(prefix),
  );
const flush = async (n = 12) => {
  await act(async () => {
    for (let i = 0; i < n; i += 1) await Promise.resolve();
  });
};
function allText(): string {
  return screen
    .UNSAFE_getAllByType(RN.Text)
    .map((t) => {
      const c = (t.props as { children?: unknown }).children;
      if (typeof c === 'string') return c;
      return Array.isArray(c) ? c.filter((x) => typeof x === 'string').join('') : '';
    })
    .join('\n');
}

beforeEach(() => {
  mockRequest.mockReset();
  mockPush.mockReset();
  mockReplace.mockReset();
  mockAuth.state = { kind: 'signed_in', me: baseMe };
});

describe('AI-01 Start from a brief', () => {
  it('shows only while design_brief is enabled and opens the questions', async () => {
    serve({}, status({ design_brief: false }));
    const first = show(<AiHub />);
    await flush();
    expect(screen.queryByTestId('ai-start-brief')).toBeNull();
    first.unmount();
    serve();
    show(<AiHub />);
    await flush();
    fireEvent.press(screen.getByTestId('ai-start-brief'));
    expect(mockPush).toHaveBeenCalledWith('/ai/brief/new');
  });
});

describe('AI-01 Design your wall (Wall Studio)', () => {
  it('shows only while room_redesign is enabled and opens the photo step for a redesign', async () => {
    serve();
    const first = show(<AiHub />);
    await flush();
    expect(screen.queryByTestId('ai-start-wall')).toBeNull();
    first.unmount();
    serve({}, status({ room_redesign: true }));
    show(<AiHub />);
    await flush();
    fireEvent.press(screen.getByTestId('ai-start-wall'));
    expect(mockPush).toHaveBeenCalledWith({
      pathname: '/ai/room-photo',
      params: { intent: 'redesign' },
    });
  });
});

describe('AI-05 the questions (D-TB-24)', () => {
  it('has five steps and never a budget question, and writes the brief without a budget', async () => {
    serve({ 'POST /ai/briefs': () => Promise.resolve(run({ status: 'queued', output: null })) });
    show(<BriefBuilder />);
    await flush();
    expect(screen.getByTestId('ai-brief-step')).toHaveTextContent('Step 1 of 5');
    expect(screen.getByText('Choose a room to continue.')).toBeTruthy();
    fireEvent.press(screen.getByText('Living room'));
    fireEvent.press(screen.getByText('Continue'));
    expect(screen.getByTestId('ai-brief-step')).toHaveTextContent('Step 2 of 5');
    fireEvent.press(screen.getByText('Continue'));
    fireEvent.press(screen.getByText('More storage'));
    fireEvent.press(screen.getByText('Continue'));
    fireEvent.press(screen.getByText('Nothing, start fresh'));
    fireEvent.press(screen.getByText('Continue'));
    fireEvent.press(screen.getByText('In 1 to 3 months'));
    expect(allText()).not.toMatch(/budget/i);
    fireEvent.press(screen.getByText('Continue'));
    // TB-6 (D-TB-44): the optional board step, skipped here.
    expect(screen.getByTestId('ai-brief-step')).toHaveTextContent('Optional');
    fireEvent.press(screen.getByText('Skip'));
    expect(screen.getByText("Here's what we'll use")).toBeTruthy();
    fireEvent.press(screen.getByText('Write my brief'));
    await flush();
    const [, opts] = calls('POST', '/ai/briefs')[0]!;
    expect(opts?.body).toEqual({
      room_type: 'living',
      style_ids: [],
      needs: 'More storage',
      must_keep: '',
      timeline: 'in_1_to_3_months',
    });
    expect(JSON.stringify(opts?.body)).not.toContain('budget');
    expect(mockReplace).toHaveBeenCalledWith(`/ai/brief/${RUN}`);
  });

  it('starts at step 2 from a room reading, with its furniture offered as things to keep', async () => {
    serve();
    show(<BriefBuilder room="living" analysisRunId={RUN} keep={['Sofa', 'Tv unit']} />);
    await flush();
    expect(screen.getByTestId('ai-brief-step')).toHaveTextContent('Step 2 of 5');
    fireEvent.press(screen.getByText('Continue'));
    fireEvent.press(screen.getByText('Better light'));
    fireEvent.press(screen.getByText('Continue'));
    expect(screen.getByText('Sofa')).toBeTruthy();
    expect(
      screen.getByText('Windows, doors and walls are for a professional to assess on site.'),
    ).toBeTruthy();
  });
});

describe('AI-05 the brief (D-TB-25, D-TB-30)', () => {
  it('shows every section with Tatva AI tag, the test answer and the review bar', async () => {
    serve();
    show(<BriefDocument id={RUN} />);
    await flush();
    expect(screen.getByTestId('ai-brief-document')).toBeTruthy();
    expect(
      screen.getByText('Made with Tatva AI from your answers. Review before sending.'),
    ).toBeTruthy();
    expect(screen.getByText('Test answer')).toBeTruthy();
    for (const title of [
      'Summary',
      'The room today',
      'Direction',
      'Must keep',
      'What the room needs',
      'Timeline',
      'Questions for the professional',
    ]) {
      expect(screen.getByText(title)).toBeTruthy();
    }
    expect(screen.getByText('Make a moodboard from this brief')).toBeTruthy();
    // The timeline is the person's answer, not editable here.
    expect(screen.queryByLabelText('Edit Timeline')).toBeNull();
  });

  it('edits a section, refuses a phone number on the phone, and restores Tatva AI draft', async () => {
    serve({ 'PATCH /ai/briefs/': () => Promise.resolve(run()) });
    show(<BriefDocument id={RUN} />);
    await flush();
    fireEvent.press(screen.getByLabelText('Edit Summary'));
    const field = screen.getByDisplayValue(SECTIONS.summary);
    fireEvent.changeText(field, 'Call me on 98765 43210');
    fireEvent.press(screen.getByText('Done'));
    await flush();
    expect(
      screen.getByText("Tatva doesn't share phone numbers. Remove it to save this section."),
    ).toBeTruthy();
    expect(calls('PATCH', '/ai/briefs/')).toHaveLength(0);
    fireEvent.press(screen.getByText('Restore Tatva AI draft'));
    fireEvent.changeText(screen.getByDisplayValue(SECTIONS.summary), 'A calmer room.');
    fireEvent.press(screen.getByText('Done'));
    await flush();
    expect(calls('PATCH', `/ai/briefs/${RUN}`)[0]![1]?.body).toEqual({
      sections: { summary: 'A calmer room.' },
    });
  });

  it('sends to a professional only after the confirm dialog, then opens the conversation', async () => {
    serve({
      'GET /conversations': () =>
        Promise.resolve({
          data: [conversation],
          next_cursor: null,
          server_time: '2026-11-05T06:00:00.000Z',
        }),
      'POST /ai/runs/': () => Promise.resolve({}),
    });
    show(<BriefDocument id={RUN} />);
    await flush();
    fireEvent.press(screen.getByText('Send to a professional'));
    await flush();
    fireEvent.press(screen.getByText('Ananya Sethi'));
    expect(screen.getByText('Send this brief to Ananya Sethi?')).toBeTruthy();
    expect(calls('POST', '/ai/runs/')).toHaveLength(0);
    fireEvent.press(screen.getByText('Send brief'));
    await flush();
    expect(calls('POST', `/ai/runs/${RUN}/share`)[0]![1]?.body).toEqual({ conversation_id: CONV });
    expect(mockPush).toHaveBeenCalledWith(`/messages/${CONV}`);
  });

  it('a sent version is locked and an edit becomes a new version', async () => {
    const sent = run(
      {},
      {
        sections: SECTIONS,
        flags: { injection_suspected: false },
        versions: [
          {
            version: 1,
            sections: SECTIONS,
            edited_at: '2026-11-05T06:01:00.000Z',
            after_send: false,
            sent_at: '2026-11-05T06:02:00.000Z',
            conversation_id: CONV,
          },
        ],
      },
    );
    serve({
      'GET /ai/runs/': () => Promise.resolve(sent),
      'PATCH /ai/briefs/': () => Promise.resolve(sent),
    });
    show(<BriefDocument id={RUN} />);
    await flush();
    expect(screen.getByText('This version was sent.')).toBeTruthy();
    fireEvent.press(screen.getByLabelText('Edit Summary'));
    fireEvent.changeText(screen.getByDisplayValue(SECTIONS.summary), 'A new version.');
    fireEvent.press(screen.getByText('Edit as a new version'));
    await flush();
    expect(calls('PATCH', `/ai/briefs/${RUN}`)[0]![1]?.body).toEqual({
      new_version: true,
      sections: { summary: 'A new version.' },
    });
  });

  it('a blocked brief says why and offers no send', async () => {
    serve({ 'GET /ai/runs/': () => Promise.resolve(run({ status: 'blocked_policy' }, {})) });
    show(<BriefDocument id={RUN} />);
    await flush();
    expect(screen.getByText(/We couldn't write a brief from these answers/)).toBeTruthy();
    expect(screen.queryByText('Send to a professional')).toBeNull();
  });

  it('T46 follow-up: a failed moodboard start says so, not nothing', async () => {
    serve({ 'POST /ai/moodboards': () => Promise.reject(new Error('network')) });
    show(<BriefDocument id={RUN} />);
    await flush();
    fireEvent.press(screen.getByText('Make a moodboard from this brief'));
    await flush();
    expect(screen.getByText("The moodboard didn't start. Try again.")).toBeTruthy();
    expect(mockPush).not.toHaveBeenCalled();
  });

  it('T46 follow-up: a known Tatva AI refusal reads its own line, not the generic fallback', async () => {
    serve({
      'POST /ai/moodboards': () =>
        Promise.reject(new ApiError('AI_DISABLED', 503, 'r', { reason: 'paused' })),
    });
    show(<BriefDocument id={RUN} />);
    await flush();
    fireEvent.press(screen.getByText('Make a moodboard from this brief'));
    await flush();
    expect(screen.getByText(/Tatva AI is paused for now/)).toBeTruthy();
    expect(screen.queryByText("The moodboard didn't start. Try again.")).toBeNull();
  });

  it('T46 follow-up: trying again after a failed start sends a fresh request and opens it', async () => {
    let first = true;
    serve({
      'POST /ai/moodboards': () => {
        if (first) {
          first = false;
          return Promise.reject(new Error('network'));
        }
        return Promise.resolve(run({ capability: 'moodboard' }, MOOD));
      },
    });
    show(<BriefDocument id={RUN} />);
    await flush();
    fireEvent.press(screen.getByText('Make a moodboard from this brief'));
    await flush();
    expect(screen.getByText("The moodboard didn't start. Try again.")).toBeTruthy();
    fireEvent.press(screen.getByText('Make a moodboard from this brief'));
    await flush();
    expect(calls('POST', '/ai/moodboards')).toHaveLength(2);
    expect(mockPush).toHaveBeenCalledWith(`/ai/moodboard/${RUN}`);
  });
});

describe('AI-06 the moodboard (D-TB-26 to D-TB-28)', () => {
  const moodRun = run({ capability: 'moodboard' }, MOOD);

  it('shows colours, materials and furniture as words and swatches, with no picture', async () => {
    serve({ 'GET /ai/runs/': () => Promise.resolve(moodRun) });
    show(<MoodboardScreen id={RUN} />);
    await flush();
    expect(screen.getByTestId('ai-mood-board')).toBeTruthy();
    expect(screen.getByText('Lime wash')).toBeTruthy();
    expect(screen.getByText('Cane')).toBeTruthy();
    expect(screen.getByText('Armchair')).toBeTruthy();
    expect(screen.UNSAFE_queryAllByType(RN.Image)).toHaveLength(0);
    expect(
      screen.getByText('Colours and words only. No pictures are made for this moodboard.'),
    ).toBeTruthy();
  });

  it('swaps one item through a child run, removes one with undo, and saves as a board', async () => {
    serve({
      'GET /ai/runs/': () => Promise.resolve(moodRun),
      'POST /ai/moodboards/': (o) =>
        Promise.resolve(
          (o?.body as { facet?: string } | undefined)?.facet
            ? run({ id: '00000000-0000-4000-8000-0000000000b2', capability: 'moodboard' }, MOOD)
            : { board_id: '00000000-0000-4000-8000-0000000000f9' },
        ),
    });
    show(<MoodboardScreen id={RUN} />);
    await flush();
    fireEvent.press(screen.getAllByLabelText('Swap Oak')[0]!);
    await flush();
    expect(calls('POST', `/ai/moodboards/${RUN}/swap`)[0]![1]?.body).toEqual({
      facet: 'colour',
      index: 1,
    });
    fireEvent.press(screen.getByLabelText('Remove Teak'));
    expect(screen.queryByTestId('ai-mood-colour-2')).toBeNull();
    expect(screen.getByText('Undo')).toBeTruthy();
    fireEvent.press(screen.getByText('Save as board'));
    await flush();
    expect(mockReplace).toHaveBeenCalledWith('/boards/00000000-0000-4000-8000-0000000000f9');
  });
});

describe('the brief card in M-02 (D-TB-30, D-TB-31)', () => {
  const card: BriefCardPayload = {
    type: 'brief',
    run_id: RUN,
    version: 1,
    title: 'Living room brief',
    room_type: 'living',
    sections: SECTIONS,
    sent_at: '2026-11-05T06:02:00.000Z',
    run_deleted: false,
  };
  const message = (over: Partial<Message> = {}): Message => ({
    id: '00000000-0000-4000-8000-000000000a99',
    kind: 'brief',
    sender: 'counterpart',
    body: null,
    call_link: null,
    system_event: null,
    attachments: [],
    hidden: false,
    hidden_state: null,
    reported_by_me: false,
    client_msg_id: null,
    created_at: '2026-11-05T06:02:00.000Z',
    brief: card,
    ...over,
  });
  const ctx: RenderContext = {
    viewer: 'professional',
    counterpartFirst: 'Priya',
    readOnly: false,
    offline: false,
  };

  it('the professional opens the sections from the snapshot', () => {
    show(<>{renderMessage(message(), ctx)}</>);
    expect(screen.getByText('Living room brief')).toBeTruthy();
    fireEvent.press(screen.getByTestId('brief-card'));
    expect(screen.getByTestId('brief-card-sections')).toBeTruthy();
    expect(screen.getByText(SECTIONS.summary)).toBeTruthy();
  });

  it('the owner sees a deleted brief as deleted', () => {
    show(
      <>
        {renderMessage(message({ sender: 'me', brief: { ...card, run_deleted: true } }), {
          ...ctx,
          viewer: 'homeowner',
        })}
      </>,
    );
    expect(
      screen.getByText('You deleted this brief. The professional still has the copy you sent.'),
    ).toBeTruthy();
  });

  it('a kind this build does not know still draws a neutral line', () => {
    show(<>{renderMessage(message({ kind: 'ai_image', brief: undefined }), ctx)}</>);
    expect(screen.queryByTestId('brief-card')).toBeNull();
  });
});

describe('TB-6 boards and Tatva AI (D-TB-39, D-TB-43, D-TB-44)', () => {
  const BOARD = '00000000-0000-4000-8000-0000000000c9';

  it('the optional board step sends the board, with notes only when ticked', async () => {
    serve({
      'GET /boards': () =>
        Promise.resolve({ data: [{ id: BOARD, name: 'Calm hall' }], next_cursor: null }),
      'POST /ai/briefs': () => Promise.resolve(run({ status: 'queued', output: null })),
    });
    show(<BriefBuilder room="living" />);
    await flush();
    fireEvent.press(screen.getByText('Continue'));
    fireEvent.press(screen.getByText('More storage'));
    fireEvent.press(screen.getByText('Continue'));
    fireEvent.press(screen.getByText('Nothing, start fresh'));
    fireEvent.press(screen.getByText('Continue'));
    fireEvent.press(screen.getByText('Continue'));
    expect(screen.getByText('Use one of your boards?')).toBeTruthy();
    expect(screen.queryByText('Include my notes')).toBeNull();
    fireEvent.press(screen.getByText('Calm hall'));
    fireEvent.press(screen.getByText('Include my notes'));
    fireEvent.press(screen.getByText('Continue'));
    fireEvent.press(screen.getByText('Write my brief'));
    await flush();
    expect(calls('POST', '/ai/briefs')[0]![1]?.body).toMatchObject({
      board_id: BOARD,
      include_notes: true,
    });
  });

  it('the related rail shows real ideas for the room and hides when there are none', async () => {
    serve({
      'GET /ideas': () =>
        Promise.resolve({
          data: [
            {
              id: '00000000-0000-4000-8000-0000000000aa',
              image: { display: 'https://img.test/a.jpg', thumb: null, alt: 'A warm living room' },
              professional: { display_name: 'Ananya Sethi' },
            },
          ],
          next_cursor: null,
        }),
    });
    show(<RelatedIdeasRail room="living" style="warm-modern" />);
    await flush();
    expect(screen.getByText('Related ideas')).toBeTruthy();
    expect(calls('GET', '/ideas')[0]![0]).toBe('/ideas?limit=6&room=living&style=warm-modern');
    fireEvent.press(screen.getByLabelText('A warm living room. Ananya Sethi'));
    expect(mockPush).toHaveBeenCalledWith('/ideas/00000000-0000-4000-8000-0000000000aa');
  });

  it('the rail is hidden without a room or without ideas', async () => {
    serve();
    const a = show(<RelatedIdeasRail room={null} />);
    await flush();
    expect(screen.queryByTestId('ai-related-ideas')).toBeNull();
    expect(calls('GET', '/ideas')).toHaveLength(0);
    a.unmount();
    show(<RelatedIdeasRail room="living" />);
    await flush();
    expect(screen.queryByTestId('ai-related-ideas')).toBeNull();
  });

  it('"Make a moodboard from this board" shows while moodboard is on and starts from the board', async () => {
    serve({
      'POST /ai/moodboards': () =>
        Promise.resolve(run({ capability: 'moodboard', status: 'queued', output: null })),
    });
    show(<BoardMoodboardRow boardId={BOARD} room="living" />);
    await flush();
    fireEvent.press(screen.getByText('Make a moodboard from this board'));
    await flush();
    expect(calls('POST', '/ai/moodboards')[0]![1]?.body).toEqual({ from: { board_id: BOARD } });
    expect(mockPush).toHaveBeenCalledWith({
      pathname: '/ai/moodboard/[id]',
      params: { id: RUN, room: 'living' },
    });
  });

  it('the moodboard row is hidden while moodboard is off', async () => {
    serve({}, status({ moodboard: false }));
    show(<BoardMoodboardRow boardId={BOARD} room={null} />);
    await flush();
    expect(screen.queryByText('Make a moodboard from this board')).toBeNull();
  });
});
