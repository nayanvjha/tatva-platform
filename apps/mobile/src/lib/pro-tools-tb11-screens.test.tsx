import { act, fireEvent, render, screen } from '@testing-library/react-native';
import type { DocumentCardPayload, Me, ProDocument, ProToolsStatus } from '@tatva/contracts';
import { router } from 'expo-router';
import type { ReactNode } from 'react';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import type * as Zod from 'zod';
import { ComposerMenu } from '@/components/messaging/ComposerMenu';
import { ToastProvider } from '@/components/Overlays';
import { DOC_CARD, PRO, REVIEW, TOOLS_MENU } from '@/components/pro-tools/copy';
import { DocumentMessageCard } from '@/components/pro-tools/DocumentMessageCard';
import { ProToolScreen } from '@/components/pro-tools/ProToolScreen';
import { ApiError } from '@/lib/api';
import type * as ApiModule from '@/lib/api';

/**
 * TB11.3 (D-TB-97 to D-TB-114, prompt 67): the composer's "Draft with Tatva AI" rows, the tool screen (notes
 * and shared boards only, draft, edit, review with the tick, send), "Write it myself", the quotation's
 * send gate, and the document card. The API is mocked by path.
 */

type Opts = { method?: string; body?: unknown };
const mockRequest = jest.fn<Promise<unknown>, [string, Opts?]>();
jest.mock('@/lib/api', () => {
  const actual = jest.requireActual<typeof ApiModule>('@/lib/api');
  return { ...actual, api: { request: (path: string, opts?: Opts) => mockRequest(path, opts) } };
});

jest.mock('expo-router', () => ({
  router: { push: jest.fn(), replace: jest.fn(), back: jest.fn(), canGoBack: () => true },
}));

const mockAuth = { state: { kind: 'signed_in', me: null as unknown as Me }, setMe: jest.fn() };
jest.mock('@/lib/auth', () => {
  const { z } = jest.requireActual<typeof Zod>('zod');
  return { useAuth: () => mockAuth, NoContent: z.undefined() };
});

const CONV = '00000000-0000-4000-8000-0000000000c1';
const RUN = '00000000-0000-4000-8000-0000000000b1';
const DOC = '00000000-0000-4000-8000-0000000000d1';
const BOARD = '00000000-0000-4000-8000-0000000000e1';
const AT = '2026-11-07T08:00:00.000Z';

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
    for (let i = 0; i < 20; i += 1) await Promise.resolve();
  });
};

const aiStatus = {
  enabled: true,
  paused: false,
  consent: { required: false, given_at: AT, notice_id: RUN, notice_version: '0.1' },
  active_run_id: null,
  capabilities: {},
  data_processing_regions: ['local'],
};
const tools: ProToolsStatus = {
  available: true,
  reason: null,
  client_name: 'Arjun Mehta',
  tools: {
    client_brief: { enabled: true, remaining: 10 },
    quotation: { enabled: true, remaining: 5 },
    client_update: { enabled: true, remaining: 10 },
  },
  shared_boards: [{ board_id: BOARD, name: 'Kitchen ideas', item_count: 3 }],
};
const base = {
  id: DOC,
  conversation_id: CONV,
  version: 1,
  made_with_ai: true,
  figures_removed: false,
  ai_run_id: RUN,
  replaces_document_id: null,
  sent_at: null,
  sent_message_id: null,
  created_at: AT,
  updated_at: AT,
};
const briefDoc: ProDocument = {
  ...base,
  tool: 'client_brief',
  title: 'Brief for Arjun Mehta',
  figures_removed: true,
  body: {
    sections: {
      client: 'Arjun Mehta',
      home: '',
      rooms: ['Kitchen'],
      style: '',
      needs: ['Tall storage'],
      must_keeps: 'The marble flooring.',
      budget_as_stated: '',
      open_questions: [],
    },
  },
};
const quoteBody = {
  groups: [
    {
      name: 'Kitchen',
      lines: [
        {
          description: 'Base units',
          unit: 'running_ft' as const,
          qty: null,
          rate_paise: null,
          to_be_confirmed: false,
        },
      ],
    },
  ],
  gst_mode: null,
  gst_rate_percent: null,
  inclusions: '',
  exclusions: '',
  terms: '',
  valid_until: null,
};
const quoteDoc: ProDocument = {
  ...base,
  tool: 'quotation',
  title: 'Quotation for kitchen',
  body: quoteBody,
  totals: {
    subtotal_paise: 0,
    gst_paise: null,
    total_paise: 0,
    priced_lines: 0,
    unpriced_lines: 1,
    to_be_confirmed_lines: 0,
  },
  gaps: ['unpriced_lines', 'gst_mode', 'valid_until'],
};
const updateDoc: ProDocument = {
  ...base,
  tool: 'client_update',
  title: 'Site update, Sat 7 Nov 2026',
  made_with_ai: false,
  ai_run_id: null,
  body: { text: 'Hello Arjun, the frames are fixed.' },
};

function routes(extra: Record<string, unknown> = {}) {
  mockRequest.mockImplementation((path: string, opts?: Opts) => {
    const key = `${opts?.method ?? 'GET'} ${path}`;
    if (key in extra) return Promise.resolve(extra[key]);
    if (path === '/ai/status') return Promise.resolve(aiStatus);
    if (path === `/conversations/${CONV}/pro-tools`) return Promise.resolve(tools);
    if (key === `GET /conversations/${CONV}/pro-documents`) return Promise.resolve({ data: [] });
    if (path === `/ai/runs/${RUN}`)
      return Promise.resolve({
        id: RUN,
        status: 'done',
        progress: { stage: 'validating' },
        error_code: null,
      });
    return Promise.reject(new Error(`unexpected ${key}`));
  });
}

beforeEach(() => {
  mockRequest.mockReset();
  jest.mocked(router.back).mockClear();
});

describe('composer Tools menu (67.4, D-TB-99)', () => {
  const menu = (pro: boolean, aiTools: ('client_brief' | 'quotation' | 'client_update')[]) =>
    wrap(
      <ComposerMenu
        visible
        pro={pro}
        first="Arjun"
        boards
        onClose={() => undefined}
        onCallLink={() => undefined}
        onShareBoard={() => undefined}
        aiTools={aiTools}
        onAiTool={onTool}
      />,
    );
  const onTool = jest.fn();
  it('shows "Draft with Tatva AI" with the tools that are on, for the professional only', () => {
    menu(true, ['client_brief', 'quotation']);
    expect(screen.getByText(TOOLS_MENU.eyebrow.toUpperCase())).toBeTruthy();
    fireEvent.press(screen.getByTestId('tools-quotation'));
    expect(onTool).toHaveBeenCalledWith('quotation');
    expect(screen.queryByTestId('tools-client_update')).toBeNull();
  });
  it('shows no Tatva AI rows for a homeowner or when every tool is off', () => {
    menu(false, ['client_brief']);
    expect(screen.queryByText(TOOLS_MENU.eyebrow.toUpperCase())).toBeNull();
  });
});

describe('client brief (AI-07, option 2)', () => {
  it('sends the notes and the ticked board, never a message, then opens the draft', async () => {
    routes({
      [`POST /conversations/${CONV}/pro-tools/client_brief/drafts`]: {
        id: RUN,
        status: 'queued',
        progress: { stage: 'queued' },
      },
      [`POST /conversations/${CONV}/pro-documents`]: briefDoc,
    });
    wrap(<ProToolScreen conversationId={CONV} tool="client_brief" />);
    await flush();
    expect(screen.getByText(PRO.scopeBrief)).toBeTruthy();
    expect(screen.getByText('Kitchen ideas')).toBeTruthy();
    fireEvent.changeText(screen.getByTestId('pro-notes'), 'Arjun wants tall storage.');
    fireEvent.press(screen.getByTestId('pro-draft'));
    await flush();
    const draft = mockRequest.mock.calls.find(([p]) => p.endsWith('/client_brief/drafts'));
    expect(draft?.[1]?.body).toEqual({ notes: 'Arjun wants tall storage.', board_ids: [BOARD] });
    await flush();
    const create = mockRequest.mock.calls.find(
      ([p, o]) => p.endsWith('/pro-documents') && o?.method === 'POST',
    );
    expect(create?.[1]?.body).toEqual({ tool: 'client_brief', run_id: RUN });
    expect(screen.getByTestId('pro-editing')).toBeTruthy();
    expect(screen.getByText(PRO.figuresRemoved)).toBeTruthy();
  });
});

describe('Tatva AI failure messages (MVP-T46)', () => {
  const draftOnce = async (answer: unknown) => {
    routes();
    const base = mockRequest.getMockImplementation()!;
    mockRequest.mockImplementation((path: string, opts?: Opts) =>
      path.endsWith('/client_brief/drafts') ? Promise.reject(answer) : base(path, opts),
    );
    wrap(<ProToolScreen conversationId={CONV} tool="client_brief" />);
    await flush();
    fireEvent.changeText(screen.getByTestId('pro-notes'), 'Arjun wants tall storage.');
    fireEvent.press(screen.getByTestId('pro-draft'));
    await flush();
  };

  it('names provider down instead of the general failure', async () => {
    await draftOnce(new ApiError('AI_DISABLED', 503, 'r', { reason: 'provider_unavailable' }));
    expect(
      screen.getByText(
        "Tatva AI can't be reached right now. Your choices are kept. Try again in a few minutes.",
      ),
    ).toBeTruthy();
    expect(screen.queryByText(PRO.failed)).toBeNull();
  });

  it('names paused (kill switch or monthly spend cap) and a refusal', async () => {
    await draftOnce(new ApiError('AI_DISABLED', 503, 'r', { reason: 'paused' }));
    expect(
      screen.getByText('Tatva AI is paused for now. Your work is safe. Try again later.'),
    ).toBeTruthy();
  });

  it('keeps the policy words for a refusal, and the general words for anything else', async () => {
    await draftOnce(new ApiError('AI_POLICY_BLOCKED', 422, 'r'));
    expect(screen.getByText(PRO.policy)).toBeTruthy();
  });

  it('negative: an unknown error keeps the general failure', async () => {
    await draftOnce(new ApiError('UNEXPECTED_RESPONSE', 500, 'r'));
    expect(screen.getByText(PRO.failed)).toBeTruthy();
  });
});

describe('write it myself and the review tick', () => {
  it('makes a document without Tatva AI, and sends only after the tick', async () => {
    routes({
      [`POST /conversations/${CONV}/pro-documents`]: updateDoc,
      [`PATCH /pro-documents/${DOC}`]: updateDoc,
      [`POST /pro-documents/${DOC}/send`]: { id: RUN },
    });
    wrap(<ProToolScreen conversationId={CONV} tool="client_update" />);
    await flush();
    fireEvent.changeText(screen.getByTestId('pro-notes'), 'frames fixed');
    fireEvent.press(screen.getByTestId('pro-write-myself'));
    await flush();
    const create = mockRequest.mock.calls.find(
      ([p, o]) => p.endsWith('/pro-documents') && o?.method === 'POST',
    );
    expect(create?.[1]?.body).toEqual({ tool: 'client_update', notes: 'frames fixed' });
    expect(mockRequest.mock.calls.some(([p]) => p.includes('/drafts'))).toBe(false);
    fireEvent.press(screen.getByTestId('pro-review'));
    await flush();
    expect(screen.getByText(REVIEW.seenManual('Arjun'))).toBeTruthy();
    expect(
      (screen.getByTestId('pro-send').props as { accessibilityState?: { disabled?: boolean } })
        .accessibilityState?.disabled,
    ).toBe(true);
    fireEvent.press(screen.getByLabelText(REVIEW.tick.client_update));
    fireEvent.press(screen.getByTestId('pro-send'));
    await flush();
    const send = mockRequest.mock.calls.find(([p]) => p.endsWith('/send'));
    expect(send?.[1]?.body).toEqual({ reviewed: true });
    expect(router.back).toHaveBeenCalled();
  });
});

describe('quotation (AI-08)', () => {
  it('keeps send off while lines are unpriced, and shows what is missing', async () => {
    routes({
      [`GET /conversations/${CONV}/pro-documents`]: { data: [quoteDoc] },
      [`PATCH /pro-documents/${DOC}`]: quoteDoc,
    });
    wrap(<ProToolScreen conversationId={CONV} tool="quotation" />);
    await flush();
    fireEvent.press(screen.getByTestId(`pro-draft-${DOC}`));
    expect(screen.getByTestId('line-amount-0').props.children).toBe(
      'Amount: Add quantity and rate',
    );
    fireEvent.changeText(screen.getByTestId('line-qty-0'), '14');
    fireEvent.changeText(screen.getByTestId('line-rate-0'), '9,500');
    expect(screen.getByTestId('line-amount-0').props.children).toBe('Amount: ₹1,33,000');
    fireEvent.press(screen.getByTestId('pro-review'));
    await flush();
    expect(screen.getByText(REVIEW.incomplete)).toBeTruthy();
    fireEvent.press(screen.getByLabelText(REVIEW.tick.quotation));
    expect(
      (screen.getByTestId('pro-send').props as { accessibilityState?: { disabled?: boolean } })
        .accessibilityState?.disabled,
    ).toBe(true);
  });
});

describe('document card (67.4, D-TB-104)', () => {
  it('labels a quotation as a draft from the business, with the professional total and no pay control', () => {
    const card: DocumentCardPayload = {
      type: 'document',
      document_id: DOC,
      tool: 'quotation',
      version: 1,
      title: 'Quotation for kitchen',
      author_name: 'Meera Khanna',
      business_name: 'Khanna Design Studio',
      made_with_ai: true,
      sent_at: AT,
      body: {
        ...quoteBody,
        gst_mode: 'exclusive',
        gst_rate_percent: 18,
        valid_until: '2026-11-30',
      },
      totals: {
        subtotal_paise: 13_300_000,
        gst_paise: 2_394_000,
        total_paise: 15_694_000,
        priced_lines: 1,
        unpriced_lines: 0,
        to_be_confirmed_lines: 0,
      },
    };
    wrap(<DocumentMessageCard doc={card} mine={false} time="1:30 pm" />);
    expect(screen.getByText(DOC_CARD.quotationTitle('Khanna Design Studio'))).toBeTruthy();
    expect(screen.getByText('Total ₹1,56,940 excl. GST')).toBeTruthy();
    fireEvent.press(screen.getByTestId('document-card'));
    expect(screen.getByText(DOC_CARD.footer)).toBeTruthy();
    expect(screen.queryByText(/accept|pay now|approve/i)).toBeNull();
  });
});
