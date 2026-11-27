import { fireEvent, render, screen } from '@testing-library/react-native';
import type { CreateTurnRequest, WorkspaceProject, WorkspaceTurn } from '@tatva/contracts';
import type { ComponentType } from 'react';
import {
  wsConcept,
  wsEdit,
  wsId,
  wsProject,
  wsRun,
  wsTurn,
  wsVersion,
} from '@/lib/testing/workspace-fixtures';
import { ChatPanel, type ChatPanelProps } from './ChatPanel';
import { chatAction, chatFirst, hasResult, retryWords, workingTurnId } from './chat-model';
import { WS, t } from './workspace-copy';
import { stageLine } from './workspace-model';

// RR-5: chat first, pictures and one progress bubble in the thread, Try again without a second
// charge. Every id, reply and picture below is a TEST FIXTURE, not AI output.

jest.mock('@/components/ai/PrivateImage', () => {
  const { View } = jest.requireActual<{ View: ComponentType<{ testID?: string }> }>('react-native');
  return {
    PrivateImage: ({ fileId }: { fileId: string }) => <View testID={`thumb-${fileId}`} />,
  };
});

const V1 = wsVersion(1, { kind: 'original', made_with_ai: false, is_current: true });
const V2 = wsVersion(2, { kind: 'ai_edit', source_version_id: V1.id });
const done = (concepts = [wsConcept(1, false, { version_id: null })]) =>
  wsRun({ status: 'done', stage: 'done', concept: 1, of: 1, concepts });

const member = (n: number, text: string): WorkspaceTurn =>
  wsTurn(n, { role: 'member', text, status: 'done' });
const editTurn = (n: number, over: Partial<WorkspaceTurn> = {}): WorkspaceTurn =>
  wsTurn(n, {
    status: 'queued',
    intent: {
      kind: 'edit',
      target: { label: 'sofa' },
      change: 'beige',
      edit_kind: 'colour',
    } as never,
    action: { kind: 'edit', edit_id: wsId(200), run_id: wsId(201) },
    ...over,
  });
const genTurn = (n: number, over: Partial<WorkspaceTurn> = {}): WorkspaceTurn =>
  wsTurn(n, {
    status: 'queued',
    intent: { kind: 'generate', direction: 'warm lighting' } as never,
    action: { kind: 'generation', run_id: wsId(20) },
    ...over,
  });

describe('chat first', () => {
  it('a result is a stored concept or a version that is not the photo', () => {
    expect(hasResult(wsProject())).toBe(false);
    expect(hasResult(wsProject({ versions: [V1] }))).toBe(false);
    expect(hasResult(wsProject({ versions: [V1, V2] }))).toBe(true);
    expect(hasResult(wsProject({ runs: [done()] }))).toBe(true);
    expect(hasResult(wsProject({ runs: [done([wsConcept(1, false, { file_id: null })])] }))).toBe(
      false,
    );
    expect(hasResult(wsProject({ runs: [wsRun()] }))).toBe(false);
  });
  it('only while chat is on', () => {
    expect(chatFirst(wsProject({ chat_state: 'on', runs: [done()] }))).toBe(true);
    expect(chatFirst(wsProject({ chat_state: 'not_set_up', runs: [done()] }))).toBe(false);
    expect(chatFirst(wsProject({ chat_state: 'off', runs: [done()] }))).toBe(false);
    expect(chatFirst(wsProject({ runs: [done()] }))).toBe(false);
    expect(chatFirst(wsProject({ chat_state: 'on' }))).toBe(false);
  });
});

describe('pictures and progress (chat model)', () => {
  it("a finished edit shows its version's picture, which selects that version", () => {
    const p = wsProject({ versions: [V1, V2] });
    const a = chatAction(
      editTurn(2, { status: 'done', action: { kind: 'edit', version_id: V2.id } }),
      p,
    );
    expect(a.pictures).toEqual([
      // RR-6: the first design after the original photo is Version 1.
      { fileId: V2.file_id, label: 'Version 1', select: { kind: 'version', versionId: V2.id } },
    ]);
    expect(a.working).toBe(false);
  });
  it("a finished generation shows each stored concept's picture, which selects that concept", () => {
    const v = wsVersion(3);
    const run = done([
      wsConcept(1, false, { version_id: v.id }),
      wsConcept(2, false, { file_id: null }),
      wsConcept(3, false, { review: 'held', file_id: wsId(63) }),
      wsConcept(4),
    ]);
    const a = chatAction(genTurn(2, { status: 'done' }), wsProject({ versions: [v], runs: [run] }));
    expect(a.pictures).toEqual([
      {
        fileId: wsConcept(1).file_id,
        // RR-6: numbered among the designs (this project's only one), not by the stored number.
        label: 'Version 1',
        select: { kind: 'concept', runId: run.run_id, outputId: wsConcept(1).output_id },
      },
      {
        fileId: wsConcept(4).file_id,
        label: 'Design 2',
        select: { kind: 'concept', runId: run.run_id, outputId: wsConcept(4).output_id },
      },
    ]);
  });
  it('a queued turn is working while its run or edit is active, not once it ends', () => {
    const running = wsRun({ stage: 'generating' });
    expect(chatAction(genTurn(2), wsProject({ runs: [running] })).working).toBe(true);
    expect(chatAction(genTurn(2), wsProject({ runs: [running] })).run).toBe(running);
    // The payload has not caught up with the new run yet: still working ("Starting your change").
    expect(chatAction(genTurn(2), wsProject()).working).toBe(true);
    expect(chatAction(editTurn(2), wsProject({ edits: [wsEdit()] })).working).toBe(true);
    expect(
      chatAction(editTurn(2), wsProject({ edits: [wsEdit({ status: 'done' })] })).working,
    ).toBe(false);
    expect(chatAction(wsTurn(2), wsProject()).working).toBe(false);
  });
  it('one progress bubble: the newest working turn', () => {
    const turns = [genTurn(2), member(3, 'make the sofa beige'), editTurn(4)];
    const p = wsProject({ runs: [wsRun()], edits: [wsEdit()] });
    expect(workingTurnId(turns, p)).toBe(turns[2]!.id);
    expect(workingTurnId([wsTurn(2)], p)).toBeNull();
  });
  it('Try again only when the failure gave its use back, with the words it answered', () => {
    const failed = (returned: boolean) =>
      editTurn(3, {
        status: 'failed',
        action: { kind: 'edit', failure_code: 'PROVIDER_UNAVAILABLE', use_returned: returned },
      });
    const p = wsProject();
    const turns = [member(2, 'Make the sofa beige'), failed(true)];
    expect(retryWords(turns, turns[1]!.id, p)).toBe('Make the sofa beige');
    const charged = [member(2, 'Make the sofa beige'), failed(false)];
    expect(retryWords(charged, charged[1]!.id, p)).toBeNull();
    expect(retryWords(turns, turns[0]!.id, p)).toBeNull();
  });
  it('the new words have no em dash', () => {
    for (const k of [
      'ws.chat.picture_version',
      'ws.chat.picture_design',
      'ws.chat.picture_hint',
      'ws.chat.working',
      'ws.chat.refine_placeholder',
      'ws.chat.refine_empty',
    ] as const)
      expect(WS[k]).not.toMatch(/—/);
  });
});

describe('the thread (ChatPanel)', () => {
  const props = (p: WorkspaceProject, over: Partial<ChatPanelProps> = {}): ChatPanelProps => ({
    project: p,
    versionId: V1.id,
    offline: false,
    selection: null,
    send: jest.fn(),
    loadEarlier: jest.fn(),
    onSeeVersion: jest.fn(),
    onSeeDesigns: jest.fn(),
    askConsent: jest.fn(),
    ...over,
  });

  it('a turn that made a version shows its thumbnail; tapping it selects that version', () => {
    const onSelect = jest.fn();
    const p = wsProject({
      chat_state: 'on',
      versions: [V1, V2],
      turns: [
        member(1, 'Make the sofa beige'),
        editTurn(2, { status: 'done', action: { kind: 'edit', version_id: V2.id } }),
      ],
    });
    render(<ChatPanel {...props(p, { onSelect })} />);
    expect(screen.getByTestId(`thumb-${V2.file_id}`)).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: 'Version 1' }));
    expect(onSelect).toHaveBeenCalledWith({ kind: 'version', versionId: V2.id });
    // "See version 2" stays for anyone who prefers the words.
    expect(screen.getByTestId('ws-chat-see-version')).toBeTruthy();
  });

  it('one progress bubble follows the real run stage (no timer)', () => {
    const run = wsRun({ stage: 'generating', concept: 2, of: 3 });
    const p = wsProject({
      chat_state: 'on',
      runs: [run],
      turns: [member(1, 'Warm lighting'), genTurn(2), member(3, 'more plants'), genTurn(4)],
    });
    render(<ChatPanel {...props(p)} />);
    expect(screen.getAllByTestId('ws-chat-progress')).toHaveLength(1);
    expect(screen.getByTestId('ws-stage-line').props.children).toBe(stageLine(run));
  });

  it('an edit in progress shows its stage line in the bubble', () => {
    const p = wsProject({
      chat_state: 'on',
      edits: [wsEdit()],
      turns: [member(1, 'Make the sofa beige'), editTurn(2)],
    });
    render(<ChatPanel {...props(p)} />);
    expect(screen.getByTestId('ws-chat-progress')).toBeTruthy();
    expect(screen.getByTestId('ws-chat-edit-stage')).toBeTruthy();
  });

  it('Try again on a failed turn sends the same words as a new turn, once', () => {
    const send = jest.fn<Promise<never>, [CreateTurnRequest]>(() => new Promise(() => undefined));
    const p = wsProject({
      chat_state: 'on',
      turns: [
        member(1, 'Make the sofa beige'),
        editTurn(2, {
          status: 'failed',
          action: { kind: 'edit', failure_code: 'PROVIDER_UNAVAILABLE', use_returned: true },
        }),
      ],
    });
    render(<ChatPanel {...props(p, { send })} />);
    expect(screen.getByText(t('ws.chat.failed'))).toBeTruthy();
    expect(screen.getByText(t('ws.chat.use_returned'))).toBeTruthy();
    fireEvent.press(screen.getByTestId('ws-chat-turn-retry'));
    fireEvent.press(screen.getByTestId('ws-chat-turn-retry'));
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0]![0]).toMatchObject({
      text: 'Make the sofa beige',
      version_id: V1.id,
    });
  });

  it('no Try again when the failed step kept its use', () => {
    const p = wsProject({
      chat_state: 'on',
      turns: [
        member(1, 'Make the sofa beige'),
        editTurn(2, { status: 'failed', action: { kind: 'edit', failure_code: 'CHECK_FAILED' } }),
      ],
    });
    render(<ChatPanel {...props(p)} />);
    expect(screen.getByTestId('ws-chat-failed')).toBeTruthy();
    expect(screen.queryByTestId('ws-chat-turn-retry')).toBeNull();
  });
});
