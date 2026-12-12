// @vitest-environment jsdom
import type {
  CreateTurnRequest,
  CreateTurnResponse,
  MaskSelection,
  RedesignVersion,
  WorkspaceEdit,
  WorkspaceReading,
  WorkspaceRun,
  WorkspaceTurn,
  WorkspaceTurnList,
} from '@tatva/contracts';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { seriousViolations } from '@/components/plan-studio/a11y/axe-check';
import type { MemberResult } from '@/lib/member-api';
import { ChatPanel, type ChatPanelProps } from './ChatPanel';
import { actionView, chipWords, orderedTurns } from './chat-model';
import { ContextPanel } from './ContextPanel';
import { WS } from './workspace-copy';

/**
 * ARD 10 (prompt 10 I.5, J.4): the Chat tab. Every turn, reply, run, edit and version here is a
 * TEST FIXTURE shaped like the API's answer; nothing is sent and nothing is real AI output.
 */

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ID = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const V1 = ID(1);
const V2 = ID(2);
const RUN = ID(3);
const EDIT = ID(4);
const EDIT_RUN = ID(5);

const version = (id: string, number: number): RedesignVersion => ({
  id,
  project_id: ID(9),
  number,
  kind: number === 1 ? 'original' : 'ai_redesign',
  file_id: ID(20 + number),
  original_file_id: ID(21),
  made_with_ai: number !== 1,
  run_id: null,
  source_version_id: null,
  note: null,
  label: null,
  is_current: number === 2,
  created_at: '2026-11-24T10:00:00.000Z',
});

let seq = 100;
const turn = (over: Partial<WorkspaceTurn>): WorkspaceTurn => ({
  id: ID(seq++),
  role: 'assistant',
  text: 'TEST FIXTURE reply',
  intent: null,
  planned_changes: null,
  keep: [],
  action: null,
  status: 'done',
  run_id: null,
  created_at: `2026-11-24T10:${String(seq % 60).padStart(2, '0')}:00.000Z`,
  ...over,
});

const reading = {
  v3: { furniture: [{ category: 'sofa' }, { category: 'coffee-table' }] },
} as unknown as WorkspaceReading;

const run = (over: Partial<WorkspaceRun> = {}): WorkspaceRun => ({
  run_id: RUN,
  status: 'running',
  stage: 'generating',
  concept: 1,
  of: 2,
  error_code: null,
  use_returned: false,
  concepts: [],
  spec_id: null,
  seed: null,
  seed_applied: null,
  brief_source: null,
  description_dropped: false,
  references_as_words: 0,
  created_at: '2026-11-24T10:00:00.000Z',
  ...over,
});

const edit = (over: Partial<WorkspaceEdit> = {}): WorkspaceEdit => ({
  id: EDIT,
  base_version_id: V2,
  kind: 'material',
  scope: 'local',
  instruction: 'light oak',
  status: 'running',
  stage: 'compositing',
  run_id: EDIT_RUN,
  result_version_id: null,
  failure_code: null,
  use_returned: false,
  current_moved: false,
  created_at: '2026-11-24T10:00:00.000Z',
  ...over,
});

type Project = ChatPanelProps['project'];
const project = (over: Partial<Project> = {}): Project => ({
  turns: [],
  chat_state: 'on',
  reading,
  versions: [version(V1, 1), version(V2, 2)],
  runs: [],
  edits: [],
  ...over,
});

const ok = <T,>(data: T): MemberResult<T> => ({ ok: true, status: 200, data });
const no = (status: number, code: string, details: Record<string, unknown> = {}) =>
  ({ ok: false, status, code, details }) as const;

const answered = (text: string, assistant: Partial<WorkspaceTurn> = {}) =>
  ok<CreateTurnResponse>({
    member_turn: turn({ role: 'member', text, status: 'done' }),
    assistant_turn: turn(assistant),
  });

let host: HTMLDivElement;
let root: Root;
let send: ReturnType<
  typeof vi.fn<(b: CreateTurnRequest) => Promise<MemberResult<CreateTurnResponse>>>
>;
let earlier: ReturnType<
  typeof vi.fn<(before: string | null) => Promise<MemberResult<WorkspaceTurnList>>>
>;
const onSeeVersion = vi.fn();
const onSeeDesigns = vi.fn();
const onConsentNeeded = vi.fn();

beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  send = vi.fn((b: CreateTurnRequest) => Promise.resolve(answered(b.text)));
  earlier = vi.fn(() => Promise.resolve(ok<WorkspaceTurnList>({ items: [], next: null })));
  onSeeVersion.mockReset();
  onSeeDesigns.mockReset();
  onConsentNeeded.mockReset();
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

const flush = () => act(async () => await new Promise((r) => setTimeout(r, 0)));

function show(p: Project, over: Partial<ChatPanelProps> = {}) {
  act(() =>
    root.render(
      <ChatPanel
        project={p}
        versionId={V2}
        selection={null}
        online
        send={send}
        earlier={earlier}
        withConsent={(go) => go()}
        onConsentNeeded={onConsentNeeded}
        onSeeVersion={onSeeVersion}
        onSeeDesigns={onSeeDesigns}
        {...over}
      />,
    ),
  );
}

const box = () => host.querySelector<HTMLTextAreaElement>('textarea[data-chat-input]')!;
const sendButton = () => host.querySelector<HTMLButtonElement>('button[data-chat-send]')!;
const buttonNamed = (name: string) =>
  [...host.querySelectorAll('button')].find((b) => b.textContent === name);
const text = () => host.textContent ?? '';

function type(value: string) {
  // eslint-disable-next-line @typescript-eslint/unbound-method
  const set = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!;
  act(() => {
    set.call(box(), value);
    box().dispatchEvent(new Event('input', { bubbles: true }));
  });
}
const key = (k: string, shiftKey = false) =>
  act(() => {
    box().dispatchEvent(new KeyboardEvent('keydown', { key: k, shiftKey, bubbles: true }));
  });
const click = (el: Element | null | undefined) => {
  act(() => {
    (el as HTMLElement).dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });
};

describe('chat model', () => {
  it('chips come from the room reading, then warmer light', () => {
    expect(chipWords({ reading })).toEqual([
      'Change the sofa',
      'Change the coffee table',
      'Change the floor',
      'Warmer evening light',
    ]);
    expect(chipWords({ reading: null })).toEqual(['Warmer evening light']);
  });

  it('turns come in time order without repeats', () => {
    const a = turn({ id: ID(1), created_at: '2026-11-24T10:00:00.000Z' });
    const b = turn({ id: ID(2), created_at: '2026-11-24T11:00:00.000Z' });
    expect(orderedTurns([b], [a, b]).map((x) => x.id)).toEqual([ID(1), ID(2)]);
  });

  it('a queued edit reads as done from its finished edit', () => {
    const t1 = turn({ status: 'queued', action: { kind: 'edit', edit_id: EDIT } });
    const v = actionView(t1, {
      ...project(),
      edits: [edit({ status: 'done', result_version_id: V2 })],
    });
    expect(v).toMatchObject({ state: 'done', version: { id: V2 } });
  });
});

describe('ChatPanel', () => {
  it('empty: the line and chips from the reading; a chip fills the box and does not send', async () => {
    show(project());
    expect(text()).toContain(WS['ws.chat.empty']);
    const chips = [...host.querySelectorAll('[data-chat-chips] button')].map((b) => b.textContent);
    expect(chips).toEqual([
      'Change the sofa',
      'Change the coffee table',
      'Change the floor',
      'Warmer evening light',
    ]);
    click(buttonNamed('Change the sofa'));
    expect(box().value).toBe('Change the sofa');
    expect(send).not.toHaveBeenCalled();
    expect(text()).toContain('15 of 1000');
    expect(await seriousViolations(host)).toEqual([]);
  });

  it('Enter sends, Shift+Enter does not; the body has the version on screen and a nonce', async () => {
    show(project());
    type('change the floor to light oak');
    key('Enter', true);
    expect(send).not.toHaveBeenCalled();
    key('Enter');
    await flush();
    expect(send).toHaveBeenCalledTimes(1);
    const body = send.mock.calls[0]![0];
    expect(body).toMatchObject({ text: 'change the floor to light oak', version_id: V2 });
    expect(body.selection).toBeUndefined();
    expect(body.nonce.length).toBeGreaterThanOrEqual(16);
    expect(box().value).toBe('');
  });

  it('shows sending and planning while the message is in flight', async () => {
    let finish: (r: MemberResult<CreateTurnResponse>) => void = () => undefined;
    send.mockImplementation(() => new Promise((r) => (finish = r)));
    show(project());
    type('make it warmer');
    click(sendButton());
    expect(sendButton().textContent).toBe(WS['ws.chat.sending']);
    expect(host.querySelector('[data-chat-state="planning"]')?.textContent).toBe(
      WS['ws.chat.planning'],
    );
    expect(host.querySelector('[data-pending]')?.textContent).toContain('make it warmer');
    finish(answered('make it warmer'));
    await flush();
    expect(host.querySelector('[data-chat-state="planning"]')).toBeNull();
  });

  it('a reply lists what will change, what stays, and the action line with the stage', async () => {
    const member = turn({ role: 'member', text: 'light oak floor' });
    const reply = turn({
      text: 'I will change the floor only.',
      intent: {
        kind: 'edit',
        target: { label: 'floor' },
        change: 'light oak',
        edit_kind: 'material',
      },
      planned_changes: ['Floor: light oak planks'],
      keep: ['Sofa', 'Walls'],
      status: 'queued',
      action: { kind: 'edit', edit_id: EDIT, run_id: EDIT_RUN },
    });
    show(project({ turns: [member, reply], edits: [edit()] }));
    const changes = host.querySelector('[data-chat-changes]')!;
    expect(changes.textContent).toContain(WS['ws.chat.what_changes']);
    expect(changes.textContent).toContain('Floor: light oak planks');
    const keep = host.querySelector('[data-chat-keep]')!;
    expect(keep.textContent).toContain(WS['ws.chat.what_stays']);
    expect(keep.querySelectorAll('li')).toHaveLength(2);
    const action = host.querySelector('[data-chat-action="queued"]')!;
    expect(action.textContent).toContain('Making version 3: about the floor only');
    expect(action.querySelector('[data-edit-stage="compositing"]')).not.toBeNull();
    expect(await seriousViolations(host)).toEqual([]);
  });

  it('no keep list when keep is empty; generation stages come from the run', () => {
    const reply = turn({
      planned_changes: ['A Japandi restyle'],
      keep: [],
      status: 'queued',
      action: { kind: 'generation', run_id: RUN },
    });
    show(project({ turns: [reply], runs: [run()] }));
    expect(host.querySelector('[data-chat-keep]')).toBeNull();
    const action = host.querySelector('[data-chat-action="queued"]')!;
    expect(action.textContent).toContain(WS['ws.chat.action_generation']);
    expect(action.querySelector('[data-stage="generating"]')?.textContent).toContain(
      'Making concept 1 of 2',
    );
  });

  it('selection and whole-picture lines, and settings', () => {
    const sel = turn({
      status: 'queued',
      intent: {
        kind: 'edit',
        target: { region: 'selection' },
        change: 'sage',
        edit_kind: 'colour',
      },
      action: { kind: 'edit', edit_id: EDIT },
    });
    show(project({ turns: [sel] }));
    expect(text()).toContain('Making version 3: about your selection only');
    const whole = turn({
      status: 'queued',
      intent: { kind: 'edit', target: { label: 'room' }, change: 'warm', edit_kind: 'lighting' },
      action: { kind: 'edit', edit_id: EDIT },
    });
    show(project({ turns: [whole] }));
    expect(text()).toContain('Making version 3: the whole picture');
    const settings = turn({ status: 'done', action: { kind: 'settings' } });
    show(project({ turns: [settings] }));
    expect(text()).toContain(WS['ws.chat.action_settings']);
  });

  it('done: "See version N" selects that version; done generation: see the new designs', () => {
    const done = turn({ status: 'done', action: { kind: 'edit', version_id: V2 } });
    const gen = turn({ status: 'done', action: { kind: 'generation', run_id: RUN } });
    show(project({ turns: [done, gen] }));
    click(buttonNamed('See version 2'));
    expect(onSeeVersion).toHaveBeenCalledWith(V2);
    click(buttonNamed(WS['ws.chat.see_designs']));
    expect(onSeeDesigns).toHaveBeenCalled();
  });

  it('failed with nothing used up; a blocked reply shows its own words and no action line', () => {
    const failed = turn({
      status: 'failed',
      action: { kind: 'edit', edit_id: EDIT, failure_code: 'CHECK_FAILED', use_returned: true },
    });
    const blocked = turn({
      status: 'blocked',
      text: 'TEST FIXTURE: a change like this is already being made.',
      action: { kind: 'none' },
    });
    show(project({ turns: [failed, blocked] }));
    const f = host.querySelector('[data-chat-action="failed"]')!;
    expect(f.textContent).toContain(WS['ws.chat.failed']);
    expect(f.textContent).toContain(WS['ws.chat.use_returned']);
    const b = host.querySelector('[data-turn-status="blocked"]')!;
    expect(b.textContent).toContain('already being made');
    expect(b.querySelector('[data-chat-action]')).toBeNull();
  });

  it('ask options are buttons that send the option as the next message', async () => {
    const ask = turn({
      text: 'Which part of the floor?',
      intent: {
        kind: 'ask',
        question: 'Which part?',
        options: ['The whole floor', 'Only the rug'],
      },
      status: 'done',
    });
    show(project({ turns: [ask] }));
    expect(text()).toContain(WS['ws.chat.option_hint']);
    click(buttonNamed('Only the rug'));
    await flush();
    expect(send.mock.calls[0]![0].text).toBe('Only the rug');
  });

  it('"Use my selection" shows only with a drawn area and sends it when ticked', async () => {
    show(project());
    expect(host.querySelector('[data-chat-selection]')).toBeNull();
    const selection: MaskSelection = {
      kind: 'stroke',
      mode: 'paint',
      width: 0.04,
      points: [
        [0.1, 0.1],
        [0.2, 0.2],
      ],
    } as unknown as MaskSelection;
    show(project(), { selection });
    const check = host.querySelector<HTMLInputElement>('[data-chat-selection]')!;
    expect(check.closest('label')?.textContent).toContain(WS['ws.chat.use_selection']);
    click(check);
    type('paint this wall sage green');
    click(sendButton());
    await flush();
    expect(send.mock.calls[0]![0].selection).toEqual(selection);
  });

  it('not set up: the box is disabled and says so', () => {
    show(project({ chat_state: 'not_set_up' }));
    expect(box().disabled).toBe(true);
    expect(sendButton().disabled).toBe(true);
    expect(text()).toContain(WS['ws.chat.not_set_up']);
  });

  it('a 503 answer turns to not set up; a limit answer shows the date', async () => {
    send.mockResolvedValueOnce(no(503, 'AI_DISABLED', { reason: 'not_set_up' }));
    show(project());
    type('hello');
    click(sendButton());
    await flush();
    expect(text()).toContain(WS['ws.chat.not_set_up']);
    expect(box().disabled).toBe(true);

    send.mockResolvedValueOnce(
      no(429, 'AI_LIMIT_REACHED', { reset_at: '2026-11-30T00:00:00.000Z' }),
    );
    act(() => root.unmount());
    root = createRoot(host);
    show(project());
    type('hello');
    click(sendButton());
    await flush();
    expect(text()).toContain(
      'You have used all your chat messages for now. You can chat again on 30 Nov.',
    );
    expect(sendButton().disabled).toBe(true);
  });

  it('MVP-T46 follow-up: a provider outage reads its own line, keeps the box usable, and offers retry', async () => {
    send.mockResolvedValueOnce(no(503, 'AI_DISABLED', { reason: 'provider_unavailable' }));
    show(project());
    type('hello');
    click(sendButton());
    await flush();
    expect(text()).toContain("Tatva AI can't be reached right now");
    expect(box().disabled).toBe(false);
    expect(host.querySelector('[data-chat-state="paused"]')).toBeTruthy();
  });

  it('consent needed: says so, and Try again sends once allowed', async () => {
    send.mockResolvedValueOnce(no(403, 'AI_CONSENT_REQUIRED'));
    show(project());
    type('hello');
    click(sendButton());
    await flush();
    expect(text()).toContain(WS['ws.chat.consent']);
    expect(onConsentNeeded).toHaveBeenCalled();
    click(buttonNamed(WS['ws.chat.retry']));
    await flush();
    expect(send).toHaveBeenCalledTimes(2);
  });

  it('a network failure keeps the words and retries with the same nonce', async () => {
    send.mockResolvedValueOnce(no(0, 'NETWORK'));
    show(project());
    type('hello');
    click(sendButton());
    await flush();
    expect(text()).toContain(WS['ws.chat.send_failed']);
    expect(box().value).toBe('hello');
    click(buttonNamed(WS['ws.chat.retry']));
    await flush();
    expect(send.mock.calls[1]![0].nonce).toBe(send.mock.calls[0]![0].nonce);
    type('hello');
    click(sendButton());
    await flush();
    expect(send.mock.calls[2]![0].nonce).not.toBe(send.mock.calls[0]![0].nonce);
  });

  it('offline: send is off and the words stay', () => {
    show(project(), { online: false });
    type('hello');
    expect(sendButton().disabled).toBe(true);
    expect(text()).toContain(WS['ws.chat.offline']);
  });

  it('"Show earlier messages" reads older turns with GET turns', async () => {
    const many = Array.from({ length: 100 }, (_, i) =>
      turn({
        id: ID(1000 + i),
        created_at: `2026-11-24T11:${String(i % 60).padStart(2, '0')}:00.000Z`,
      }),
    );
    const old = turn({
      id: ID(5000),
      text: 'TEST FIXTURE oldest',
      created_at: '2026-11-20T10:00:00.000Z',
    });
    earlier
      .mockResolvedValueOnce(ok({ items: many.slice(50), next: 'c1' }))
      .mockResolvedValueOnce(ok({ items: [old], next: null }));
    show(project({ turns: many }));
    click(buttonNamed(WS['ws.chat.earlier']));
    await flush();
    expect(earlier.mock.calls.map((c) => c[0])).toEqual([null, 'c1']);
    const items = [...host.querySelectorAll('[data-chat-list] > li')];
    expect(items[0]?.textContent).toContain('TEST FIXTURE oldest');
    expect(buttonNamed(WS['ws.chat.earlier'])).toBeUndefined();
  });

  it('the Chat tab is in the context panel only when the page passes it', () => {
    const actions = {
      onView: vi.fn(),
      onRestore: vi.fn(),
      onBranch: vi.fn(),
      onRename: vi.fn(() => Promise.resolve(true)),
      onPick: vi.fn(),
      onShare: null,
      onExport: null,
    };
    const panel = (chat: React.ReactNode) => (
      <ContextPanel
        versions={[]}
        currentId={null}
        picked={[]}
        busy={false}
        readOnly={false}
        actions={actions}
        details={null}
        chat={chat}
      />
    );
    act(() => root.render(panel(null)));
    expect([...host.querySelectorAll('[role="tab"]')].map((x) => x.textContent)).not.toContain(
      WS['ws.chat.title'],
    );
    act(() => root.render(panel(<p>TEST FIXTURE chat</p>)));
    const tab = [...host.querySelectorAll('[role="tab"]')].find(
      (x) => x.textContent === WS['ws.chat.title'],
    );
    click(tab);
    expect(text()).toContain('TEST FIXTURE chat');
  });
});
