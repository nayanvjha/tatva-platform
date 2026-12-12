import { act, fireEvent, render, renderHook, screen } from '@testing-library/react-native';
import type {
  CreateTurnRequest,
  CreateTurnResponse,
  MaskSelection,
  WorkspaceProject,
  WorkspaceReading,
  WorkspaceTurn,
  WorkspaceTurnList,
} from '@tatva/contracts';
import { useState } from 'react';
import type * as ApiModule from '@/lib/api';
import {
  WS_PROJECT,
  wsEdit,
  wsId,
  wsProject,
  wsRun,
  wsTurn,
  wsVersion,
} from '@/lib/testing/workspace-fixtures';
import { useWorkspaceProject, withTurns, type WsResult } from '@/lib/workspace';
import { ChatPanel, type ChatPanelProps } from './ChatPanel';
import { chatAction, chatChips, chatRefusalOf } from './chat-model';
import { t } from './workspace-copy';

// ARD 10 (prompt 10 I.6, G): the phone Chat tab. Every id, reply, planned change and option below
// is a TEST FIXTURE, not AI output.

type RequestOpts = { method?: string; body?: unknown; signal?: AbortSignal };
const mockRequest = jest.fn<Promise<unknown>, [string, RequestOpts?]>();
jest.mock('@/lib/api', () => {
  const actual = jest.requireActual<typeof ApiModule>('@/lib/api');
  return {
    ...actual,
    api: { request: (path: string, opts?: RequestOpts) => mockRequest(path, opts) },
  };
});
jest.mock('@/lib/offline-cache', () => ({
  readCache: () => Promise.resolve(null),
  writeCache: () => undefined,
  dropCache: () => undefined,
}));
jest.mock('@/lib/session/store', () => ({ sessionStore: { get: () => Promise.resolve('token') } }));
jest.mock('@/components/ai/PrivateImage', () => ({ PrivateImage: () => null }));

const flush = async () => {
  await act(async () => {
    for (let i = 0; i < 10; i += 1) await Promise.resolve();
  });
};
const isDisabled = (el: { props: unknown }) =>
  (el.props as { accessibilityState: { disabled?: boolean } }).accessibilityState.disabled;

const READING = {
  v3: { furniture: [{ category: 'sofa' }, { category: 'coffee-table' }] },
} as unknown as WorkspaceReading;
const V1 = wsVersion(1, { kind: 'original', made_with_ai: false, is_current: true });
const V2 = wsVersion(2);
const SELECTION: MaskSelection = { kind: 'box', x: 0.1, y: 0.1, w: 0.4, h: 0.4 } as MaskSelection;

const ok = <T,>(data: T): WsResult<T> => ({ ok: true, data });
const fail = (status: number, code: string, details: Record<string, unknown> = {}) =>
  ({ ok: false, status, code, details }) as const;

const member = (n: number, text: string): WorkspaceTurn =>
  wsTurn(n, { role: 'member', text, status: 'planned' });
const reply = (n: number, over: Partial<WorkspaceTurn> = {}) => wsTurn(n, over);

/** The screen's part: the project with the turns a send answered merged in. */
function Harness({
  start,
  send,
  ...rest
}: Partial<ChatPanelProps> & {
  start: WorkspaceProject;
  send: (b: CreateTurnRequest) => Promise<WsResult<CreateTurnResponse>>;
}) {
  const [p, setP] = useState(start);
  return (
    <ChatPanel
      project={p}
      versionId={V1.id}
      offline={false}
      selection={null}
      loadEarlier={jest.fn()}
      onSeeVersion={jest.fn()}
      onSeeDesigns={jest.fn()}
      askConsent={jest.fn()}
      {...rest}
      send={async (b) => {
        const r = await send(b);
        if (r.ok)
          setP((x) => ({
            ...x,
            turns: withTurns(x.turns, [r.data.member_turn, r.data.assistant_turn]),
          }));
        return r;
      }}
    />
  );
}

const project = (over: Partial<WorkspaceProject> = {}) =>
  wsProject({
    chat_state: 'on',
    reading: READING,
    versions: [V1, V2],
    current_version_id: V1.id,
    ...over,
  });

const answer = (text: string, a: Partial<WorkspaceTurn> = {}): CreateTurnResponse => ({
  member_turn: member(1, text),
  assistant_turn: reply(2, a),
});

beforeEach(() => mockRequest.mockReset());

describe('chat model', () => {
  it('chips: up to three "Change the" from the reading, then the warmer light chip', () => {
    expect(chatChips(READING.v3)).toEqual([
      'Change the sofa',
      'Change the coffee table',
      'Change the floor',
      'Warmer evening light',
    ]);
    expect(chatChips(null)).toEqual(['Warmer evening light']);
  });

  it('reads the error table', () => {
    expect(chatRefusalOf(fail(503, 'AI_DISABLED', { reason: 'not_set_up' }))).toEqual({
      kind: 'not_set_up',
    });
    expect(chatRefusalOf(fail(403, 'AI_CONSENT_REQUIRED'))).toEqual({ kind: 'consent' });
    expect(
      chatRefusalOf(fail(429, 'AI_LIMIT_REACHED', { reset_at: '2026-12-01T00:00:00.000Z' })),
    ).toEqual({ kind: 'limit', resetAt: '2026-12-01T00:00:00.000Z' });
    expect(chatRefusalOf(fail(0, 'NETWORK'))).toEqual({ kind: 'network' });
    expect(chatRefusalOf(fail(400, 'VALIDATION_FAILED'))).toEqual({ kind: 'failed' });
  });

  it('MVP-T46 follow-up: a 503 that is not "not set up" reads as paused, with its own line, and keeps the composer open', () => {
    // No reason given (the kill switch and the spend cap today): the general paused line.
    expect(chatRefusalOf(fail(503, 'AI_DISABLED'))).toEqual({
      kind: 'paused',
      text: 'Tatva AI is not available right now.',
    });
    // A provider outage reads as its own line, not the blanket "not available".
    expect(chatRefusalOf(fail(503, 'AI_DISABLED', { reason: 'provider_unavailable' }))).toEqual({
      kind: 'paused',
      text: "Tatva AI can't be reached right now. Your choices are kept. Try again in a few minutes.",
    });
    expect(chatRefusalOf(fail(503, 'AI_DISABLED', { reason: 'paused' }))).toEqual({
      kind: 'paused',
      text: 'Paused for now. Please try again later.',
    });
    // A 503 that is not AI_DISABLED (a plain server error) is still the generic send-failed
    // banner, not "paused" with made-up words.
    expect(chatRefusalOf(fail(503, 'SERVICE_UNAVAILABLE'))).toEqual({ kind: 'failed' });
  });

  // RR-6: the original photo has no number, so after one design the next edit is version 2.
  it('action line: edit numbers the next version and names the part, selection and whole', () => {
    const p = project();
    const edit = (target: object, kind = 'material') =>
      chatAction(
        reply(2, {
          status: 'queued',
          intent: { kind: 'edit', target, change: 'light oak', edit_kind: kind } as never,
          action: { kind: 'edit', edit_id: wsId(200) },
        }),
        p,
      ).line;
    expect(edit({ label: 'floor' })).toBe('Making version 2: about the floor only');
    expect(edit({ region: 'selection' })).toBe('Making version 2: about your selection only');
    expect(
      chatAction(reply(2, { status: 'queued', intent: null, action: { kind: 'edit' } }), p).line,
    ).toBe('Making version 2: the whole picture');
    expect(chatAction(reply(2, { action: { kind: 'settings' } }), p).line).toBe(
      t('ws.chat.action_settings'),
    );
  });
});

describe('ChatPanel', () => {
  it('empty: one line and the chips; a chip fills the input and sends nothing', () => {
    const send = jest.fn();
    render(<Harness start={project()} send={send} />);
    expect(screen.getByText(t('ws.chat.empty'))).toBeTruthy();
    expect(screen.getAllByTestId('ws-chat-chip')).toHaveLength(4);
    fireEvent.press(screen.getByRole('button', { name: 'Change the sofa' }));
    expect(screen.getByTestId('ws-chat-input').props.value).toBe('Change the sofa');
    expect(send).not.toHaveBeenCalled();
    expect(screen.getByTestId('ws-chat-counter')).toHaveTextContent('15 of 1000');
  });

  it('send: sending and planning while in flight, then the reply with what changes and what stays', async () => {
    let resolve!: (r: WsResult<CreateTurnResponse>) => void;
    const send = jest.fn(
      (_b: CreateTurnRequest) => new Promise<WsResult<CreateTurnResponse>>((r) => (resolve = r)),
    );
    render(<Harness start={project()} send={send} />);
    fireEvent.changeText(screen.getByTestId('ws-chat-input'), 'change the floor to light oak');
    fireEvent.press(screen.getByTestId('ws-chat-send'));
    await flush();
    expect(screen.getByTestId('ws-chat-planning')).toHaveTextContent(t('ws.chat.planning'));
    expect(screen.getAllByText(t('ws.chat.sending')).length).toBeGreaterThan(0);
    expect(isDisabled(screen.getByTestId('ws-chat-send'))).toBe(true);
    const body = send.mock.calls[0]![0];
    expect(body).toEqual({
      text: 'change the floor to light oak',
      version_id: V1.id,
      nonce: expect.any(String) as unknown,
    });
    expect(body.nonce.length).toBeGreaterThanOrEqual(16);
    act(() =>
      resolve(
        ok(
          answer('change the floor to light oak', {
            status: 'queued',
            planned_changes: ['The floor becomes light oak'],
            keep: ['The sofa', 'The walls'],
            intent: {
              kind: 'edit',
              target: { label: 'floor' },
              change: 'light oak',
              edit_kind: 'material',
            },
            action: { kind: 'edit', edit_id: wsId(200) },
          }),
        ),
      ),
    );
    await flush();
    expect(screen.getByText(t('ws.chat.what_changes'))).toBeTruthy();
    expect(screen.getByText('• The floor becomes light oak')).toBeTruthy();
    expect(screen.getByText(t('ws.chat.what_stays'))).toBeTruthy();
    expect(screen.getByText('• The walls')).toBeTruthy();
    expect(screen.getByTestId('ws-chat-action')).toHaveTextContent(
      'Making version 2: about the floor only',
    );
    expect(screen.getByTestId('ws-chat-input').props.value).toBe('');
  });

  it('queued generation shows the existing stage indicator; done shows See the new designs', () => {
    const run = wsRun({ run_id: wsId(21), status: 'running', stage: 'generating' });
    const turn = reply(2, { status: 'queued', action: { kind: 'generation', run_id: run.run_id } });
    const onSeeDesigns = jest.fn();
    const first = render(
      <Harness start={project({ runs: [run], turns: [turn] })} send={jest.fn()} />,
    );
    expect(screen.getByTestId('ws-chat-action')).toHaveTextContent(t('ws.chat.action_generation'));
    expect(screen.getByTestId('ws-stage')).toBeTruthy();
    first.unmount();
    render(
      <Harness
        start={project({
          runs: [{ ...run, status: 'done', stage: 'done' }],
          turns: [{ ...turn, status: 'done' }],
        })}
        send={jest.fn()}
        onSeeDesigns={onSeeDesigns}
      />,
    );
    expect(screen.queryByTestId('ws-stage')).toBeNull();
    fireEvent.press(screen.getByTestId('ws-chat-see-designs'));
    expect(onSeeDesigns).toHaveBeenCalled();
  });

  it('a queued edit shows its stage; a done edit links to "See version N" which selects it', () => {
    const v3 = wsVersion(3, { kind: 'ai_edit', source_version_id: V2.id });
    const queued = reply(2, {
      status: 'queued',
      intent: { kind: 'edit', target: { label: 'floor' }, change: 'oak', edit_kind: 'material' },
      action: { kind: 'edit', edit_id: wsId(200) },
    });
    const first = render(
      <Harness
        start={project({ turns: [queued], edits: [wsEdit({ status: 'running' })] })}
        send={jest.fn()}
      />,
    );
    expect(screen.getByTestId('ws-chat-edit-stage')).toBeTruthy();
    const onSeeVersion = jest.fn();
    first.unmount();
    render(
      <Harness
        start={project({
          versions: [V1, V2, v3],
          turns: [{ ...queued, status: 'done', action: { kind: 'edit', version_id: v3.id } }],
        })}
        send={jest.fn()}
        onSeeVersion={onSeeVersion}
      />,
    );
    fireEvent.press(screen.getByRole('button', { name: 'See version 2' }));
    expect(onSeeVersion).toHaveBeenCalledWith(v3.id);
  });

  it('ask options are buttons that send the option as the next message', async () => {
    const ask = reply(2, {
      status: 'done',
      text: 'Which part should change?',
      intent: { kind: 'ask', question: 'Which part?', options: ['The floor', 'The walls'] },
    });
    const send = jest.fn(() => Promise.resolve(ok(answer('The walls'))));
    render(<Harness start={project({ turns: [member(1, 'change it'), ask] })} send={send} />);
    expect(screen.getByText(t('ws.chat.option_hint'))).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: 'The walls' }));
    await flush();
    expect((send.mock.calls[0] as unknown as [CreateTurnRequest])[0].text).toBe('The walls');
  });

  it('"Use my selection" shows only with a drawn selection and sends it when ticked', async () => {
    const send = jest.fn(() => Promise.resolve(ok(answer('paint this sage'))));
    const { rerender } = render(<Harness start={project()} send={send} />);
    expect(screen.queryByTestId('ws-chat-use-selection')).toBeNull();
    rerender(<Harness start={project()} send={send} selection={SELECTION} />);
    fireEvent.press(screen.getByRole('checkbox', { name: 'Use my selection' }));
    fireEvent.changeText(screen.getByTestId('ws-chat-input'), 'paint this sage');
    fireEvent.press(screen.getByTestId('ws-chat-send'));
    await flush();
    expect((send.mock.calls[0] as unknown as [CreateTurnRequest])[0].selection).toEqual(SELECTION);
  });

  it('not set up: the input is off with the honest line (chat_state and a 503 answer)', async () => {
    const { unmount } = render(
      <Harness start={project({ chat_state: 'not_set_up' })} send={jest.fn()} />,
    );
    expect(screen.getByTestId('ws-chat-not-set-up')).toHaveTextContent(t('ws.chat.not_set_up'));
    expect(screen.getByTestId('ws-chat-input').props.editable).toBe(false);
    unmount();
    render(
      <Harness
        start={project()}
        send={() => Promise.resolve(fail(503, 'AI_DISABLED', { reason: 'not_set_up' }))}
      />,
    );
    fireEvent.changeText(screen.getByTestId('ws-chat-input'), 'warmer light');
    fireEvent.press(screen.getByTestId('ws-chat-send'));
    await flush();
    expect(screen.getByTestId('ws-chat-not-set-up')).toBeTruthy();
    expect(screen.getByTestId('ws-chat-input').props.value).toBe('warmer light');
  });

  it('MVP-T46 follow-up: paused (not "not set up") keeps the box open, and Try again resends', async () => {
    const send = jest
      .fn()
      .mockResolvedValueOnce(fail(503, 'AI_DISABLED', { reason: 'provider_unavailable' }))
      .mockResolvedValueOnce(ok(answer('warmer light')));
    render(<Harness start={project()} send={send} />);
    fireEvent.changeText(screen.getByTestId('ws-chat-input'), 'warmer light');
    fireEvent.press(screen.getByTestId('ws-chat-send'));
    await flush();
    expect(screen.getByTestId('ws-chat-paused')).toHaveTextContent(/Tatva AI can't be reached/);
    expect(screen.queryByTestId('ws-chat-not-set-up')).toBeNull();
    expect(screen.getByTestId('ws-chat-input').props.editable).toBe(true);
    fireEvent.press(screen.getByTestId('ws-chat-retry'));
    await flush();
    expect(send).toHaveBeenCalledTimes(2);
  });

  it('limit reached: the line with the reset date and Send off', async () => {
    render(
      <Harness
        start={project()}
        send={() =>
          Promise.resolve(fail(429, 'AI_LIMIT_REACHED', { reset_at: '2026-12-01T00:00:00.000Z' }))
        }
      />,
    );
    fireEvent.changeText(screen.getByTestId('ws-chat-input'), 'warmer light');
    fireEvent.press(screen.getByTestId('ws-chat-send'));
    await flush();
    expect(screen.getByTestId('ws-chat-limit')).toHaveTextContent(
      'You have used all your chat messages for now. You can chat again on 1 Dec.',
    );
    expect(isDisabled(screen.getByTestId('ws-chat-send'))).toBe(true);
  });

  it('consent needed: opens the consent sheet and sends the same words after agreeing', async () => {
    const results = [fail(403, 'AI_CONSENT_REQUIRED'), ok(answer('warmer light'))];
    const send = jest.fn(() => Promise.resolve(results.shift()!));
    const askConsent = jest.fn((run: () => void) => run());
    render(<Harness start={project()} send={send} askConsent={askConsent} />);
    fireEvent.changeText(screen.getByTestId('ws-chat-input'), 'warmer light');
    fireEvent.press(screen.getByTestId('ws-chat-send'));
    await flush();
    expect(askConsent).toHaveBeenCalled();
    expect(send).toHaveBeenCalledTimes(2);
    const [a, b] = send.mock.calls as unknown as [[CreateTurnRequest], [CreateTurnRequest]];
    expect(b[0].text).toBe(a[0].text);
  });

  it('consent sheet closed: the consent line stays', async () => {
    render(
      <Harness
        start={project()}
        send={() => Promise.resolve(fail(403, 'AI_CONSENT_REQUIRED'))}
        askConsent={jest.fn()}
      />,
    );
    fireEvent.changeText(screen.getByTestId('ws-chat-input'), 'warmer light');
    fireEvent.press(screen.getByTestId('ws-chat-send'));
    await flush();
    expect(screen.getByTestId('ws-chat-consent')).toHaveTextContent(t('ws.chat.consent'), {
      exact: false,
    });
  });

  it('offline: the input is off with the line and the unsent words stay', () => {
    const send = jest.fn();
    const { rerender } = render(<Harness start={project()} send={send} />);
    fireEvent.changeText(screen.getByTestId('ws-chat-input'), 'make it brighter');
    rerender(<Harness start={project()} send={send} offline />);
    expect(screen.getByTestId('ws-chat-offline')).toHaveTextContent(t('ws.chat.offline'));
    const input = screen.getByTestId('ws-chat-input');
    expect(input.props.editable).toBe(false);
    expect(input.props.value).toBe('make it brighter');
    expect(isDisabled(screen.getByTestId('ws-chat-send'))).toBe(true);
    rerender(<Harness start={project()} send={send} />);
    expect(screen.getByTestId('ws-chat-input').props.value).toBe('make it brighter');
    expect(isDisabled(screen.getByTestId('ws-chat-send'))).toBe(false);
  });

  it('a lost answer: Try again resends with the same nonce', async () => {
    const results: WsResult<CreateTurnResponse>[] = [
      { ok: false, status: 0, code: 'NETWORK', details: {} },
      ok(answer('warmer light')),
    ];
    const send = jest.fn(() => Promise.resolve(results.shift()!));
    render(<Harness start={project()} send={send} />);
    fireEvent.changeText(screen.getByTestId('ws-chat-input'), 'warmer light');
    fireEvent.press(screen.getByTestId('ws-chat-send'));
    await flush();
    expect(screen.getByTestId('ws-chat-send-failed')).toHaveTextContent(t('ws.chat.send_failed'), {
      exact: false,
    });
    fireEvent.press(screen.getByTestId('ws-chat-retry'));
    await flush();
    const [a, b] = send.mock.calls as unknown as [[CreateTurnRequest], [CreateTurnRequest]];
    expect(b[0].nonce).toBe(a[0].nonce);
  });

  it('blocked and failed replies render like any reply; failed says nothing was used up', () => {
    render(
      <Harness
        start={project({
          turns: [
            reply(2, {
              status: 'blocked',
              text: 'A change is already being made. Try again when it is done.',
              action: { kind: 'edit' },
            }),
            reply(4, {
              status: 'failed',
              text: 'That did not work.',
              action: { kind: 'edit', use_returned: true, failure_code: 'provider_failed' },
            }),
          ],
        })}
        send={jest.fn()}
      />,
    );
    expect(
      screen.getByText('A change is already being made. Try again when it is done.'),
    ).toBeTruthy();
    expect(screen.queryByTestId('ws-chat-action')).toBeNull();
    expect(screen.getByTestId('ws-chat-failed')).toHaveTextContent(t('ws.chat.failed'), {
      exact: false,
    });
    expect(screen.getByText(t('ws.chat.use_returned'))).toBeTruthy();
  });

  it('"Show earlier messages" pages older turns in when the payload is full', async () => {
    const turns = Array.from({ length: 100 }, (_, i) => member(i + 1, `message ${i + 1}`)).map(
      (x, i) => ({
        ...x,
        created_at: `2026-11-24T${String(10 + Math.floor(i / 60)).padStart(2, '0')}:${String(i % 60).padStart(2, '0')}:00.000Z`,
      }),
    );
    const older = {
      ...member(0, 'the oldest message'),
      id: wsId(299),
      created_at: '2026-11-23T09:00:00.000Z',
    };
    const loadEarlier = jest
      .fn<Promise<WsResult<WorkspaceTurnList>>, [string | null]>()
      .mockResolvedValueOnce(ok({ items: turns.slice(50).reverse(), next: 'c1' }))
      .mockResolvedValueOnce(ok({ items: [older], next: null }));
    render(<Harness start={project({ turns })} send={jest.fn()} loadEarlier={loadEarlier} />);
    fireEvent.press(screen.getByTestId('ws-chat-earlier'));
    await flush();
    expect(loadEarlier.mock.calls.map((c) => c[0])).toEqual([null, 'c1']);
    expect(screen.getByText('the oldest message')).toBeTruthy();
    expect(screen.queryByTestId('ws-chat-earlier')).toBeNull();
  });
});

describe('useWorkspaceProject sendTurn (ARD 10)', () => {
  it('posts the turn, shows both turns at once and reads the project again (no chat poller)', async () => {
    let reads = 0;
    const res = answer('warmer light', { status: 'done', action: { kind: 'settings' } });
    mockRequest.mockImplementation((path, opts) => {
      if (path === `/workspace/projects/${WS_PROJECT}` && !opts?.method) {
        reads += 1;
        // The server's next read carries the new turns too.
        return Promise.resolve(
          project({ turns: reads > 1 ? [res.member_turn, res.assistant_turn] : [] }),
        );
      }
      if (path === `/workspace/projects/${WS_PROJECT}/turns` && opts?.method === 'POST')
        return Promise.resolve(res);
      if (path.startsWith(`/workspace/projects/${WS_PROJECT}/turns?`))
        return Promise.resolve({ items: [], next: null });
      return Promise.reject(new Error(`unexpected ${path}`));
    });
    const { result } = renderHook(() => useWorkspaceProject(WS_PROJECT));
    await flush();
    expect(reads).toBe(1);
    await act(async () => {
      await result.current.sendTurn({
        text: 'warmer light',
        version_id: null,
        nonce: 'n'.repeat(16),
      });
    });
    await flush();
    expect(result.current.project?.turns.map((x) => x.id)).toEqual(
      expect.arrayContaining([res.member_turn.id, res.assistant_turn.id]),
    );
    expect(reads).toBe(2);
    await act(async () => {
      await result.current.olderTurns('c1');
    });
    expect(mockRequest).toHaveBeenCalledWith(
      `/workspace/projects/${WS_PROJECT}/turns?before=c1&limit=50`,
      expect.anything(),
    );
  });
});
