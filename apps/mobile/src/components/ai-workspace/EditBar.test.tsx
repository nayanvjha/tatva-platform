import { act, fireEvent, render, screen } from '@testing-library/react-native';
import type { EditRegionRequest, WorkspaceProject } from '@tatva/contracts';
import { Pressable, View } from 'react-native';
import { State } from 'react-native-gesture-handler';
import { fireGestureHandler, getByGestureTestId } from 'react-native-gesture-handler/jest-utils';
import { wsEdit, wsId, wsProject, wsSegment, wsVersion } from '@/lib/testing/workspace-fixtures';
import { ProjectPayload, type WsResult } from '@/lib/workspace';
import { EditApplyBar, EditBar } from './EditBar';
import {
  editBarState,
  editFailureLine,
  editNothingUsed,
  editRefusalOf,
  editStageLine,
  editUsesLine,
  segmentsView,
  type EditBarInput,
} from './edit-model';
import { useRegionEdit } from './RegionEdit';
import { VersionList } from './VersionList';
import { t } from './workspace-copy';
import { pollBusy, pollSignature, versionKind } from './workspace-model';

// ARD 09 (prompt 09 I.7, G): the phone edit bar, its disabled reasons, scope lines, offline, the
// error table and the region edit flow (open, paint, send with a nonce, resend, stages, success,
// failure). Every id, label and word below is a TEST FIXTURE, not AI output.

jest.mock('@/lib/session/store', () => ({ sessionStore: { get: () => Promise.resolve('token') } }));
jest.mock('@/components/ai/PrivateImage', () => ({ PrivateImage: () => null }));

const isDisabled = (el: { props: unknown }) =>
  (el.props as { accessibilityState: { disabled?: boolean } }).accessibilityState.disabled;
const checked = (el: { props: unknown }) =>
  (el.props as { accessibilityState: { checked?: boolean } }).accessibilityState.checked;
const flush = async () => {
  await act(async () => {
    for (let i = 0; i < 10; i += 1) await Promise.resolve();
  });
};

const input = (over: Partial<EditBarInput> = {}): EditBarInput => ({
  kind: 'colour',
  instruction: 'make the sofa deep olive',
  max: 1000,
  hasSelection: true,
  online: true,
  notSetUp: false,
  sending: false,
  busy: false,
  limit: null,
  uses: { remaining: 4, reset_at: '2026-11-30T00:00:00.000Z' },
  retry: false,
  ...over,
});

describe('editBarState (the Make this change button)', () => {
  it('ready: the uses line from edit_uses and the local scope line', () => {
    const s = editBarState(input());
    expect(s.disabled).toBe(false);
    expect(s.label).toBe('Make this change');
    expect(s.line).toBe('Uses 1 of 4 left until 30 Nov');
    expect(s.scope).toBe(t('ws.edit.rest_kept'));
    expect(s.local).toBe(true);
    expect(editUsesLine({ remaining: 2 })).toBe('Uses 1 of 2 left');
    expect(editUsesLine({})).toBeNull();
  });

  it('nothing selected: disabled with the reason, except Lighting (the whole picture)', () => {
    const empty = editBarState(input({ hasSelection: false }));
    expect(empty.disabled).toBe(true);
    expect(empty.line).toBe('Select a part of the picture first, or choose Lighting.');
    const light = editBarState(input({ hasSelection: false, kind: 'lighting' }));
    expect(light.disabled).toBe(false);
    expect(light.scope).toBe('This changes the light in the whole picture.');
    expect(light.local).toBe(false);
  });

  it.each([
    ['offline', { online: false }, t('ws.edit.offline')],
    ['not set up', { notSetUp: true }, 'Changing one part is not set up yet.'],
    ['sending', { sending: true }, 'Sending your change'],
    ['another edit running', { busy: true }, t('ws.edit.busy')],
    [
      'limit with a date',
      { limit: { resetAt: '2026-12-01T00:00:00.000Z' } },
      'You have used all your changes for now. More from 1 Dec.',
    ],
    [
      'no uses left',
      { uses: { remaining: 0, reset_at: '2026-12-01T00:00:00.000Z' } },
      t('ws.edit.limit', { date: '1 Dec' }),
    ],
    ['no words', { instruction: '   ' }, t('ws.edit.instruction')],
    ['markup', { instruction: 'a <b> sofa' }, t('ws.err.validation_failed')],
  ] as const)('%s: disabled with its reason', (_name, over, line) => {
    const s = editBarState(input(over));
    expect(s.disabled).toBe(true);
    expect(s.line).toBe(line);
  });

  it('a lost answer: the button reads Try again', () => {
    expect(editBarState(input({ retry: true })).label).toBe('Try again');
  });
});

describe('the ARD 09 error table', () => {
  const r = (status: number, code: string, details: Record<string, unknown> = {}) =>
    editRefusalOf({ status, code, details });
  it('maps every refusal of POST .../edits', () => {
    expect(r(503, 'AI_DISABLED', { reason: 'no_adapter' })).toEqual({
      kind: 'not_set_up',
      text: t('ws.edit.not_set_up'),
    });
    expect(r(403, 'AI_CONSENT_REQUIRED').kind).toBe('consent');
    expect(r(429, 'AI_LIMIT_REACHED', { reset_at: '2026-12-01T00:00:00.000Z' })).toEqual({
      kind: 'limit',
      resetAt: '2026-12-01T00:00:00.000Z',
      text: 'You have used all your changes for now. More from 1 Dec.',
    });
    expect(r(409, 'AI_RUN_IN_PROGRESS').text).toBe(t('ws.edit.busy'));
    const rule = (name: string) =>
      r(400, 'VALIDATION_FAILED', { issues: [{ path: '$.selection', rule: name }] }).text;
    expect(rule('selection_required')).toBe(t('ws.edit.select_first'));
    expect(rule('mask_empty')).toBe(t('ws.edit.select_first'));
    expect(rule('mask_size_mismatch')).toBe(t('ws.edit.mask_invalid'));
    expect(rule('mask_too_large_for_local')).toBe(t('ws.edit.mask_too_large'));
    expect(r(404, 'NOT_FOUND').text).toBe(t('ws.err.not_found'));
    expect(r(0, 'NETWORK').kind).toBe('network');
  });

  it('maps every run outcome, with "Nothing was used up." only when it is not said already', () => {
    const failed = (failure_code: string, use_returned = true) =>
      wsEdit({ status: 'failed', stage: 'failed', failure_code, use_returned });
    expect(editFailureLine(failed('INPUT_REJECTED'))).toBe(t('ws.edit.provider_refused'));
    expect(editFailureLine(failed('PROVIDER_BAD_REQUEST'))).toBe(t('ws.edit.provider_refused'));
    expect(editFailureLine(failed('POLICY_BLOCKED'))).toBe(t('ws.edit.blocked'));
    expect(editFailureLine(failed('CHECK_FAILED'))).toBe(t('ws.edit.check_failed'));
    expect(editFailureLine(failed('TIMED_OUT'))).toBe(t('ws.edit.try_again'));
    expect(editFailureLine(failed('PROVIDER_UNAVAILABLE'))).toBe(t('ws.edit.try_again'));
    expect(editNothingUsed(failed('TIMED_OUT'))).toBe(true);
    expect(editNothingUsed(failed('TIMED_OUT', false))).toBe(false);
    expect(editNothingUsed(failed('POLICY_BLOCKED'))).toBe(false);
  });

  it('shows the real stage, never a percentage', () => {
    expect(editStageLine(wsEdit({ stage: 'preparing_mask' }))).toBe('Preparing your selection');
    expect(editStageLine(wsEdit({ stage: 'compositing' }))).toBe(
      'Putting the rest of your picture back',
    );
  });
});

describe('payload and poller', () => {
  it('reads a payload from before ARD 09 as edits off', () => {
    const old = wsProject() as Partial<WorkspaceProject>;
    delete old.edits;
    delete old.edits_state;
    delete old.edit_uses;
    delete old.segments;
    const parsed = ProjectPayload.parse({
      ...old,
      limits: { max_concepts: 4, prompt_max_chars: 1000, max_references: 3 },
    });
    expect(parsed.edits_state).toBe('off');
    expect(parsed.edits).toEqual([]);
    expect(parsed.segments.state).toBe('off');
    expect(parsed.limits.edit_feather_px).toBe(0);
  });

  it('keeps polling while an edit runs or objects are being found, and notices a stage change', () => {
    expect(pollBusy(wsProject())).toBe(false);
    expect(pollBusy(wsProject({ edits: [wsEdit({ status: 'queued', stage: 'queued' })] }))).toBe(
      true,
    );
    expect(pollBusy(wsProject({ edits: [wsEdit({ status: 'done', stage: 'done' })] }))).toBe(false);
    expect(
      pollBusy(
        wsProject({
          segments: { state: 'loading', run_id: wsId(230), version_id: null, items: [] },
        }),
      ),
    ).toBe(true);
    const a = pollSignature(wsProject({ edits: [wsEdit({ stage: 'preparing_mask' })] }));
    const b = pollSignature(wsProject({ edits: [wsEdit({ stage: 'compositing' })] }));
    expect(a).not.toBe(b);
  });

  it('objects of another version count as none asked; Tatva AI edit versions are named', () => {
    const seg = { state: 'ready' as const, run_id: wsId(230), version_id: wsId(81), items: [] };
    expect(segmentsView(seg, wsId(81))).toBe('ready');
    expect(segmentsView(seg, wsId(82))).toBe('none');
    expect(segmentsView({ ...seg, state: 'not_set_up' }, wsId(82))).toBe('not_set_up');
    expect(versionKind(wsVersion(2, { kind: 'ai_edit' }))).toBe('Tatva AI edit');
  });
});

describe('EditBar', () => {
  const bar = (over: Partial<React.ComponentProps<typeof EditBar>> = {}) => {
    const props: React.ComponentProps<typeof EditBar> = {
      kind: 'colour',
      onKind: jest.fn(),
      instruction: 'olive',
      onInstruction: jest.fn(),
      max: 1000,
      references: [],
      referenceId: null,
      onReference: jest.fn(),
      segmentsView: 'off',
      segments: [],
      selectedLabels: [],
      onToggleSegment: jest.fn(),
      onFindObjects: jest.fn(),
      offline: false,
      scope: t('ws.edit.rest_kept'),
      note: null,
      onCancel: jest.fn(),
      ...over,
    };
    render(<EditBar {...props} />);
    return props;
  };

  it('offers the six kinds, the counter, the scope line and the lasso note', () => {
    const props = bar();
    for (const name of ['Material', 'Colour', 'Replace', 'Remove', 'Add', 'Lighting'])
      expect(screen.getByRole('radio', { name })).toBeTruthy();
    expect(checked(screen.getByRole('radio', { name: 'Colour' }))).toBe(true);
    fireEvent.press(screen.getByRole('radio', { name: 'Lighting' }));
    expect(props.onKind).toHaveBeenCalledWith('lighting');
    expect(screen.getByTestId('ws-edit-counter')).toHaveTextContent('5 of 1000');
    expect(screen.getByTestId('ws-edit-scope')).toHaveTextContent(t('ws.edit.rest_kept'));
    expect(screen.getByTestId('ws-edit-lasso')).toHaveTextContent(
      'On the web you can also draw a lasso.',
    );
    fireEvent.press(screen.getByTestId('ws-edit-cancel'));
    expect(props.onCancel).toHaveBeenCalled();
  });

  it('offline: says the selection is kept', () => {
    bar({ offline: true });
    expect(screen.getByTestId('ws-edit-offline')).toHaveTextContent(t('ws.edit.offline'));
  });

  it.each([
    ['loading', 'ws-edit-segments-loading', 'Finding objects in your room'],
    ['not_set_up', 'ws-edit-segments-unavailable', t('ws.edit.segments_unavailable')],
    ['failed', 'ws-edit-segments-failed', t('ws.edit.segments_failed')],
  ] as const)('objects %s', (view, id, text) => {
    bar({ segmentsView: view });
    expect(screen.getByTestId(id)).toHaveTextContent(text);
  });

  it('objects ready: chips toggle and show which are selected; none asked: Find objects', () => {
    const sofa = wsSegment('sofa', { c0: 0, r0: 1, c1: 1, r1: 2 });
    const props = bar({ segmentsView: 'ready', segments: [sofa], selectedLabels: ['sofa'] });
    expect(checked(screen.getByTestId('ws-edit-object-sofa'))).toBe(true);
    fireEvent.press(screen.getByTestId('ws-edit-object-sofa'));
    expect(props.onToggleSegment).toHaveBeenCalledWith('sofa');
  });

  it('none asked: Find objects (off while offline)', () => {
    const props = bar({ segmentsView: 'none' });
    fireEvent.press(screen.getByTestId('ws-edit-find'));
    expect(props.onFindObjects).toHaveBeenCalled();
  });

  it('EditApplyBar shows the reason under the disabled button', () => {
    render(
      <EditApplyBar state={editBarState(input({ hasSelection: false }))} onPress={jest.fn()} />,
    );
    expect(isDisabled(screen.getByTestId('ws-edit-apply'))).toBe(true);
    expect(screen.getByTestId('ws-edit-line')).toHaveTextContent(t('ws.edit.select_first'));
  });
});

describe('Change one part on the version strip', () => {
  const v = wsVersion(1);
  it('shows the entry when edits are on and switches it off with the reason when not set up', () => {
    const onEdit = jest.fn();
    const { rerender } = render(
      <VersionList
        versions={[v]}
        currentId={v.id}
        selectedId={v.id}
        onView={jest.fn()}
        onAll={jest.fn()}
        edit={{ notSetUp: false, onEdit }}
      />,
    );
    fireEvent.press(screen.getByTestId('ws-edit-region'));
    expect(onEdit).toHaveBeenCalled();
    rerender(
      <VersionList
        versions={[v]}
        currentId={v.id}
        selectedId={v.id}
        onView={jest.fn()}
        onAll={jest.fn()}
        edit={{ notSetUp: true, onEdit }}
      />,
    );
    expect(isDisabled(screen.getByTestId('ws-edit-region'))).toBe(true);
    expect(screen.getByTestId('ws-edit-not-set-up')).toHaveTextContent(t('ws.edit.not_set_up'));
    rerender(
      <VersionList
        versions={[v]}
        currentId={v.id}
        selectedId={v.id}
        onView={jest.fn()}
        onAll={jest.fn()}
      />,
    );
    expect(screen.queryByTestId('ws-edit-region')).toBeNull();
  });
});

// ---- the region edit flow (RegionEdit) ------------------------------------------------------------

type StartEdit = (b: EditRegionRequest) => Promise<WsResult<{ edit_id: string; run_id: string }>>;

function Flow({
  p,
  ws,
  online = true,
  askConsent,
}: {
  p: WorkspaceProject;
  ws: { startEdit: StartEdit; startSegments: jest.Mock; select: jest.Mock };
  online?: boolean;
  askConsent: jest.Mock;
}) {
  const edit = useRegionEdit({
    ws,
    online,
    withConsent: (run) => run(),
    askConsent,
    reloadAi: () => undefined,
    onCompare: () => undefined,
  });
  const pc = edit.pieces(p);
  return (
    <View>
      <Pressable testID="open" onPress={() => edit.start(p.versions[0]!)} />
      {pc.open ? <View testID="edit-open" /> : null}
      {pc.canvas}
      {pc.settings()}
      {pc.footer}
      {pc.overlay}
    </View>
  );
}

describe('region edit flow', () => {
  const base = wsVersion(1, { is_current: true });
  const project = (over: Partial<WorkspaceProject> = {}) =>
    wsProject({
      versions: [base],
      current_version_id: base.id,
      edits_state: 'on',
      edit_uses: { remaining: 3, reset_at: '2026-11-30T00:00:00.000Z' },
      ...over,
    });
  const setup = (p = project(), online = true) => {
    const ws = {
      startEdit: jest.fn<ReturnType<StartEdit>, Parameters<StartEdit>>(),
      startSegments: jest.fn(),
      select: jest.fn(),
    };
    const askConsent = jest.fn();
    const view = render(<Flow p={p} ws={ws} online={online} askConsent={askConsent} />);
    fireEvent.press(screen.getByTestId('open'));
    act(() => {
      fireEvent(screen.getByTestId('ws-mask-stage'), 'layout', {
        nativeEvent: { layout: { x: 0, y: 0, width: 400, height: 300 } },
      });
    });
    return { ws, askConsent, view };
  };
  const paint = () =>
    act(() => {
      fireGestureHandler(getByGestureTestId('ws-mask-paint'), [
        { state: State.BEGAN, x: 100, y: 150 },
        { state: State.ACTIVE, x: 100, y: 150 },
        { x: 300, y: 150 },
        { state: State.END, x: 300, y: 150 },
      ]);
    });
  const apply = async () => {
    await act(async () => {
      fireEvent.press(screen.getByTestId('ws-edit-apply'));
      await Promise.resolve();
    });
    await flush();
  };

  it('sends vectors with a fresh nonce, and a resend after a lost answer reuses it', async () => {
    const { ws } = setup();
    expect(screen.getByTestId('ws-edit-line')).toHaveTextContent(t('ws.edit.select_first'));
    paint();
    fireEvent.changeText(screen.getByTestId('ws-edit-instruction'), 'make the sofa deep olive');
    expect(screen.getByTestId('ws-edit-line')).toHaveTextContent('Uses 1 of 3 left until 30 Nov');
    ws.startEdit.mockResolvedValueOnce({ ok: false, status: 0, code: 'NETWORK', details: {} });
    await apply();
    const first = ws.startEdit.mock.calls[0]![0];
    expect(first).toMatchObject({
      base_version_id: base.id,
      kind: 'colour',
      instruction: 'make the sofa deep olive',
      selection: {
        kind: 'brush',
        strokes: [
          {
            mode: 'paint',
            width: 0.08,
            points: [
              [0.25, 0.5],
              [0.75, 0.5],
            ],
          },
        ],
      },
    });
    expect(first.nonce.length).toBeGreaterThanOrEqual(16);
    expect(screen.getByTestId('ws-edit-note')).toHaveTextContent(t('ws.err.network'));
    expect(screen.getByTestId('ws-edit-apply')).toHaveTextContent('Try again');
    ws.startEdit.mockResolvedValueOnce({
      ok: true,
      data: { edit_id: wsId(200), run_id: wsId(201) },
    });
    await apply();
    expect(ws.startEdit.mock.calls[1]![0].nonce).toBe(first.nonce);
    // Edit mode closes once the server took the edit.
    expect(screen.queryByTestId('edit-open')).toBeNull();
  });

  it('Lighting with nothing selected sends no selection', async () => {
    const { ws } = setup();
    fireEvent.press(screen.getByRole('radio', { name: 'Lighting' }));
    expect(screen.getByTestId('ws-edit-scope')).toHaveTextContent(t('ws.edit.whole_scope'));
    fireEvent.changeText(screen.getByTestId('ws-edit-instruction'), 'warm evening light');
    ws.startEdit.mockResolvedValueOnce({
      ok: true,
      data: { edit_id: wsId(200), run_id: wsId(201) },
    });
    await apply();
    expect(ws.startEdit.mock.calls[0]![0]).not.toHaveProperty('selection');
  });

  it.each([
    [
      429,
      'AI_LIMIT_REACHED',
      { reset_at: '2026-12-01T00:00:00.000Z' },
      'ws-edit-line',
      'You have used all your changes for now. More from 1 Dec.',
    ],
    [409, 'AI_RUN_IN_PROGRESS', {}, 'ws-edit-line', t('ws.edit.busy')],
    [503, 'AI_DISABLED', { reason: 'not_set_up' }, 'ws-edit-line', t('ws.edit.not_set_up')],
    [
      400,
      'VALIDATION_FAILED',
      { issues: [{ path: '$.selection', rule: 'mask_too_large_for_local' }] },
      'ws-edit-note',
      t('ws.edit.mask_too_large'),
    ],
  ] as const)('%s %s keeps edit mode with its words', async (status, code, details, id, text) => {
    const { ws } = setup();
    paint();
    fireEvent.changeText(screen.getByTestId('ws-edit-instruction'), 'olive');
    ws.startEdit.mockResolvedValueOnce({ ok: false, status, code, details });
    await apply();
    expect(screen.getByTestId('edit-open')).toBeTruthy();
    expect(screen.getByTestId(id)).toHaveTextContent(text);
  });

  it('403 consent opens the consent sheet and sends again after agreeing', async () => {
    const { ws, askConsent } = setup();
    paint();
    fireEvent.changeText(screen.getByTestId('ws-edit-instruction'), 'olive');
    ws.startEdit.mockResolvedValueOnce({
      ok: false,
      status: 403,
      code: 'AI_CONSENT_REQUIRED',
      details: {},
    });
    await apply();
    expect(askConsent).toHaveBeenCalledTimes(1);
    ws.startEdit.mockResolvedValueOnce({
      ok: true,
      data: { edit_id: wsId(200), run_id: wsId(201) },
    });
    await act(async () => {
      const agreed = (askConsent.mock.calls as [() => void][])[0]![0];
      agreed();
      await Promise.resolve();
    });
    await flush();
    expect(ws.startEdit).toHaveBeenCalledTimes(2);
  });

  it('offline: the bar is off and the selection is kept', () => {
    setup(project(), false);
    paint();
    expect(isDisabled(screen.getByTestId('ws-edit-apply'))).toBe(true);
    expect(screen.getByTestId('ws-edit-line')).toHaveTextContent(t('ws.edit.offline'));
    expect(screen.getByTestId('ws-mask-op-0')).toBeTruthy();
  });

  it('follows the stages, then selects the new version and offers compare', async () => {
    const { ws, view } = setup();
    paint();
    fireEvent.changeText(screen.getByTestId('ws-edit-instruction'), 'olive');
    ws.startEdit.mockResolvedValueOnce({
      ok: true,
      data: { edit_id: wsId(200), run_id: wsId(201) },
    });
    await apply();
    const next = (edit: ReturnType<typeof wsEdit>) => (
      <Flow p={project({ edits: [edit] })} ws={ws} askConsent={jest.fn()} />
    );
    view.rerender(next(wsEdit({ stage: 'compositing' })));
    expect(screen.getByTestId('ws-edit-stage')).toHaveTextContent(
      'Putting the rest of your picture back',
      { exact: false },
    );
    const result = wsId(82);
    view.rerender(next(wsEdit({ status: 'done', stage: 'done', result_version_id: result })));
    expect(ws.select).toHaveBeenCalledWith({ kind: 'version', versionId: result });
    expect(screen.getByTestId('ws-edit-done')).toHaveTextContent(t('ws.edit.done'), {
      exact: false,
    });
    expect(screen.getByTestId('ws-edit-compare')).toBeTruthy();
  });

  it('ready while the current version moved: "Your edit is ready." with Show it', async () => {
    const { ws, view } = setup();
    paint();
    fireEvent.changeText(screen.getByTestId('ws-edit-instruction'), 'olive');
    ws.startEdit.mockResolvedValueOnce({
      ok: true,
      data: { edit_id: wsId(200), run_id: wsId(201) },
    });
    await apply();
    const result = wsId(82);
    view.rerender(
      <Flow
        p={project({
          edits: [
            wsEdit({
              status: 'done',
              stage: 'done',
              result_version_id: result,
              current_moved: true,
            }),
          ],
        })}
        ws={ws}
        askConsent={jest.fn()}
      />,
    );
    expect(ws.select).not.toHaveBeenCalled();
    expect(screen.getByTestId('ws-edit-ready')).toHaveTextContent('Your edit is ready.', {
      exact: false,
    });
    fireEvent.press(screen.getByTestId('ws-edit-show'));
    expect(ws.select).toHaveBeenCalledWith({ kind: 'version', versionId: result });
  });

  it('failure: the reason, "Nothing was used up." and Try again reopens with the selection', async () => {
    const { ws, view } = setup();
    paint();
    fireEvent.changeText(screen.getByTestId('ws-edit-instruction'), 'olive');
    ws.startEdit.mockResolvedValueOnce({
      ok: true,
      data: { edit_id: wsId(200), run_id: wsId(201) },
    });
    await apply();
    view.rerender(
      <Flow
        p={project({
          edits: [
            wsEdit({
              status: 'failed',
              stage: 'failed',
              failure_code: 'TIMED_OUT',
              use_returned: true,
            }),
          ],
        })}
        ws={ws}
        askConsent={jest.fn()}
      />,
    );
    expect(screen.getByTestId('ws-edit-failed')).toHaveTextContent(
      `${t('ws.edit.try_again')}${t('ws.edit.nothing_used')}`,
      { exact: false },
    );
    fireEvent.press(screen.getByTestId('ws-edit-retry'));
    expect(screen.getByTestId('edit-open')).toBeTruthy();
    // The selection is still there: Clear selection is on.
    expect(isDisabled(screen.getByTestId('ws-mask-clear'))).toBe(false);
    expect(screen.getByTestId('ws-edit-instruction').props.value).toBe('olive');
  });
});
