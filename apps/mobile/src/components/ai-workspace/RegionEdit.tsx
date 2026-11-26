/*
 * ARD 09 (prompt 09 G, 03-FLOWS-AND-STATES.md 1.12 and 2.2): "Change one part" on the phone. One
 * hook holds region edit mode for the project screen: the selection (kept while the sheet snaps,
 * while offline and after a failed edit so "Try again" reopens it), the tool, the type of change,
 * the words, the optional inspiration photo, the press with its nonce, and the edit it is watching.
 * The screen places the pieces: the mask editor in the canvas, the edit bar as the sheet content,
 * "Make this change" as the sheet footer, and the stage line or the result note over the canvas.
 *
 * States: selecting, empty selection, objects loading or not set up, submitting, editing with the
 * real stages, success (the new version selected, compare with the version before), the edit ready
 * while the current version moved ("Show it"), failure with its reason and "Nothing was used up."
 * when the use came back, limit with the reset date, not set up, consent (the existing sheet) and
 * offline (the bar is off, the selection stays).
 */

import type {
  EditKind,
  EditRegionRequest,
  MaskSelection,
  RedesignVersion,
  WorkspaceEdit,
  WorkspaceProject,
} from '@tatva/contracts';
import { uuidV4 } from '@tatva/core';
import { useRef, useState, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import type { WorkspaceProjectHook } from '@/lib/workspace';
import { radius, size, space } from '@/theme';
import { workspaceColor as c } from '@/theme/workspace';
import { EditApplyBar, EditBar } from './EditBar';
import {
  activeEditOf,
  editBarState,
  editFailed,
  editFailureLine,
  editNothingUsed,
  editRefusalOf,
  editStageLine,
  opsPaint,
  opsToSelection,
  selectedLabels,
  selectionCoversNothing,
  segmentsView,
  toggleSegment,
  type BrushSize,
  type EditRefusal,
} from './edit-model';
import { MaskEditor, useMaskHistory, type MaskTool } from './MaskEditor';
import { t } from './workspace-copy';
import { versionName } from './workspace-model';
import { WsButton, WsText } from './ws-kit';

export interface RegionEditPieces {
  open: boolean;
  canvas: ReactNode;
  settings: (openFull?: () => void) => ReactNode;
  footer: ReactNode;
  /** The stage line of an edit in progress, or the result of the watched edit (over the canvas). */
  overlay: ReactNode;
}

export interface RegionEditApi {
  /** Open edit mode on a version (the selection starts empty unless it is the same version). */
  start: (version: RedesignVersion) => void;
  pieces: (p: WorkspaceProject) => RegionEditPieces;
  /**
   * ARD 10: the area drawn in the mask editor and the version it was drawn on, or null when nothing
   * is drawn. The selection stays after Cancel, so the Chat tab can send it ("Use my selection").
   */
  drawn: { versionId: string; selection: MaskSelection } | null;
}

export function useRegionEdit({
  ws,
  online,
  withConsent,
  askConsent,
  reloadAi,
  onCompare,
}: {
  ws: Pick<WorkspaceProjectHook, 'startEdit' | 'startSegments' | 'select'>;
  online: boolean;
  withConsent: (run: () => void) => void;
  askConsent: (run: () => void, onCancel?: () => void) => void;
  reloadAi: () => void;
  /** Show compare between the new version and the one it was made from. */
  onCompare: () => void;
}): RegionEditApi {
  const history = useMaskHistory();
  const [base, setBase] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [tool, setTool] = useState<MaskTool>('brush');
  const [brush, setBrush] = useState<BrushSize>('medium');
  const [kind, setKind] = useState<EditKind>('colour');
  const [instruction, setInstruction] = useState('');
  const [referenceId, setReferenceId] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [refusal, setRefusal] = useState<EditRefusal | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [findBusy, setFindBusy] = useState(false);
  const [watched, setWatched] = useState<string | null>(null);
  const [handled, setHandled] = useState<string | null>(null);
  const [dismissed, setDismissed] = useState<string | null>(null);
  /** The nonce of a press whose answer was lost: a resend reuses it. */
  const nonce = useRef<string | null>(null);

  const start = (v: RedesignVersion) => {
    if (base !== v.id) {
      history.clear();
      setInstruction('');
      setReferenceId(null);
      setTool('brush');
    }
    nonce.current = null;
    setBase(v.id);
    setRefusal(null);
    setNote(null);
    setOpen(true);
  };

  const cancel = () => {
    setOpen(false);
    setRefusal(null);
    setNote(null);
  };

  function pieces(p: WorkspaceProject): RegionEditPieces {
    const version = base ? (p.versions.find((v) => v.id === base) ?? null) : null;
    const segView = version ? segmentsView(p.segments, version.id) : 'off';
    const segItems = segView === 'ready' ? (p.segments?.items ?? []) : [];
    const segRun = segView === 'ready' ? (p.segments?.run_id ?? null) : null;
    const active = activeEditOf(p);
    const watchedEdit: WorkspaceEdit | null =
      (watched && (p.edits ?? []).find((e) => e.id === watched)) || null;

    // Success: select the new version once (unless the current version moved meanwhile).
    if (
      watchedEdit &&
      watchedEdit.status === 'done' &&
      watchedEdit.result_version_id &&
      handled !== watchedEdit.id
    ) {
      setHandled(watchedEdit.id);
      if (!watchedEdit.current_moved) {
        ws.select({ kind: 'version', versionId: watchedEdit.result_version_id });
        history.clear();
        setInstruction('');
      }
    }

    const hasSelection = opsPaint(history.ops);
    const notSetUp = p.edits_state === 'not_set_up' || refusal?.kind === 'not_set_up';
    const state = editBarState({
      kind,
      instruction,
      max: p.limits.prompt_max_chars,
      hasSelection,
      online,
      notSetUp,
      sending,
      busy: !!active || refusal?.kind === 'busy',
      limit: refusal?.kind === 'limit' ? { resetAt: refusal.resetAt } : null,
      uses: p.edit_uses ?? null,
      retry: refusal?.kind === 'network' && nonce.current !== null,
    });

    async function send() {
      if (!version || sending) return;
      if (state.local && selectionCoversNothing(history.ops, 4 / 3, segItems)) {
        setNote(t('ws.edit.select_first'));
        return;
      }
      const selection = state.local ? opsToSelection(history.ops) : null;
      const press = nonce.current ?? uuidV4();
      nonce.current = press;
      const body: EditRegionRequest = {
        base_version_id: version.id,
        kind,
        instruction: instruction.trim(),
        nonce: press,
        ...(selection ? { selection } : {}),
        ...(referenceId ? { reference_ids: [referenceId] } : {}),
      };
      setSending(true);
      setRefusal(null);
      setNote(null);
      const r = await ws.startEdit(body);
      setSending(false);
      if (r.ok) {
        nonce.current = null;
        setWatched(r.data.edit_id);
        setDismissed(null);
        setOpen(false);
        return;
      }
      if (r.aborted) return;
      if (r.status !== 0) nonce.current = null;
      const why = editRefusalOf(r);
      if (why.kind === 'consent') {
        reloadAi();
        askConsent(() => void send());
        return;
      }
      setRefusal(why);
      setNote(
        why.kind === 'busy' || why.kind === 'limit' || why.kind === 'not_set_up' ? null : why.text,
      );
    }

    async function findObjects() {
      if (!version || findBusy) return;
      setFindBusy(true);
      const r = await ws.startSegments({ version_id: version.id });
      setFindBusy(false);
      if (!r.ok && !r.aborted)
        setNote(
          r.status === 404 || r.code === 'AI_DISABLED'
            ? t('ws.edit.segments_unavailable')
            : editRefusalOf(r).text,
        );
    }

    const canvas =
      open && version ? (
        <MaskEditor
          fileId={version.file_id}
          label={versionName(version)}
          history={history}
          tool={tool === 'tap' && segItems.length === 0 ? 'brush' : tool}
          onTool={setTool}
          brush={brush}
          onBrush={setBrush}
          segments={segItems}
          segmentRunId={segRun}
          onToggleSegment={(label) =>
            segRun && history.set(toggleSegment(history.ops, segRun, label))
          }
        />
      ) : null;

    const settings = (openFull?: () => void) =>
      open && version ? (
        <EditBar
          kind={kind}
          onKind={(k) => {
            setKind(k);
            if (refusal?.kind === 'network') setRefusal(null);
          }}
          instruction={instruction}
          onInstruction={setInstruction}
          max={p.limits.prompt_max_chars}
          references={p.references.filter((r) => r.status === 'ready')}
          referenceId={referenceId}
          onReference={setReferenceId}
          segmentsView={segView}
          segments={segItems}
          selectedLabels={selectedLabels(history.ops)}
          onToggleSegment={(label) =>
            segRun && history.set(toggleSegment(history.ops, segRun, label))
          }
          onFindObjects={() => void findObjects()}
          findBusy={findBusy}
          offline={!online}
          scope={state.scope}
          note={note}
          onCancel={cancel}
          onFocus={openFull}
        />
      ) : null;

    const footer =
      open && version ? (
        <EditApplyBar state={state} onPress={() => withConsent(() => void send())} />
      ) : null;

    let overlay: ReactNode = null;
    if (active) {
      overlay = (
        <View style={s.panel} accessibilityLiveRegion="polite" testID="ws-edit-stage">
          <WsText variant="body" live>
            {editStageLine(active)}
          </WsText>
          <WsText variant="small" tone="secondary">
            {t('ws.edit.rest_kept')}
          </WsText>
        </View>
      );
    } else if (watchedEdit && dismissed !== watchedEdit.id && !open) {
      const close = () => setDismissed(watchedEdit.id);
      if (watchedEdit.status === 'done' && watchedEdit.result_version_id) {
        const resultId = watchedEdit.result_version_id;
        overlay = watchedEdit.current_moved ? (
          <View style={s.panel} testID="ws-edit-ready">
            <WsText variant="body">{t('ws.edit.ready_not_current')}</WsText>
            <WsButton
              testID="ws-edit-show"
              label={t('ws.edit.show_it')}
              variant="secondary"
              small
              onPress={() => {
                ws.select({ kind: 'version', versionId: resultId });
                close();
              }}
            />
          </View>
        ) : (
          <View style={s.panel} testID="ws-edit-done">
            <WsText variant="body">{t('ws.edit.done')}</WsText>
            <WsButton
              testID="ws-edit-compare"
              label={t('ws.edit.compare_previous')}
              variant="secondary"
              small
              onPress={() => {
                ws.select({ kind: 'version', versionId: resultId });
                onCompare();
                close();
              }}
            />
          </View>
        );
      } else if (editFailed(watchedEdit)) {
        overlay = (
          <View style={s.panel} accessibilityRole="alert" testID="ws-edit-failed">
            <WsText variant="body">{editFailureLine(watchedEdit)}</WsText>
            {editNothingUsed(watchedEdit) ? (
              <WsText variant="small" tone="secondary">
                {t('ws.edit.nothing_used')}
              </WsText>
            ) : null}
            {version ? (
              <WsButton
                testID="ws-edit-retry"
                label={t('ws.edit.retry')}
                variant="secondary"
                small
                onPress={() => {
                  close();
                  start(version);
                }}
              />
            ) : null}
          </View>
        );
      }
    }

    return { open: open && !!version, canvas, settings, footer, overlay };
  }

  const drawnSelection = base && opsPaint(history.ops) ? opsToSelection(history.ops) : null;
  const drawn = base && drawnSelection ? { versionId: base, selection: drawnSelection } : null;

  return { start, pieces, drawn };
}

const s = StyleSheet.create({
  panel: {
    gap: space[4],
    padding: space[12],
    borderRadius: radius.tile,
    backgroundColor: c.surfaceCard,
    borderWidth: size.hairline,
    borderColor: c.borderSubtle,
  },
});
