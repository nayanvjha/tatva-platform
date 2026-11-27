/*
 * 02-SCREEN-SPECS.md section 4.8 "Version history" on the phone: the strip under the canvas with the
 * newest kept versions first and the current one marked, and "All versions" opening the full
 * history screen. Thumbnails use the `thumb` variant. Empty until a design is kept
 * (`ws.versions.empty`). ARD 06: concepts are stored as versions before they are kept, so each
 * version made for a concept says "Kept" or "Not kept" (read from the project's concepts).
 *
 * ARD 10 (prompt 10 E "Frontend app" 2): `VersionHistory`, the full history in a sheet: a tree
 * (branches and edits indented under their `source_version_id`), each row with its name (`label`
 * or "Version N"), kind chip and time; compare any two with the existing `BeforeAfter`, restore
 * with Undo for 10 seconds, branch (a copy in the same project, then selected) and rename inline
 * (60 characters). The rules are shared with `RedesignVersions.tsx` (`lib/version-history.ts`).
 *
 * RR-6: names read "Original room", "Version 1: <concept label or style>" (`versionTitle`, from
 * labels the payload already carries; the member's own name wins); the version on the canvas has
 * a "Selected" mark and the one in use an "In use" mark; "Use this version" under the strip makes
 * the selected one the version in use in one tap (a restore: the pointer moves, no copy is made).
 */

import type {
  RedesignVersion,
  RedesignVersionKind,
  RedesignVersionList,
  WorkspaceRun,
} from '@tatva/contracts';
import { useEffect, useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, TextInput, View } from 'react-native';
import { BeforeAfter } from '@/components/ai/BeforeAfter';
import { PrivateImage } from '@/components/ai/PrivateImage';
import {
  isVersionConflict,
  labelProblem,
  nextComparePick,
  versionDisplayName,
  versionTree,
} from '@/lib/version-history';
import type { WsResult } from '@/lib/workspace';
import { radius, size, space, typography } from '@/theme';
import { workspaceColor as c } from '@/theme/workspace';
import { t, type WsKey } from './workspace-copy';
import {
  errorLine,
  shortDate,
  versionKept,
  versionName,
  versionsNewestFirst,
} from './workspace-model';
import { WsButton, WsNote, WsText } from './ws-kit';

/** RR-6: a version's display name; callers pass `versionTitle` with the project's context. */
export type VersionNamer = (v: RedesignVersion) => string;

export function VersionList({
  versions,
  currentId,
  selectedId,
  onView,
  onAll,
  runs = [],
  edit,
  nameOf = versionName,
  use,
}: {
  /** RR-6: the name of each version (default: the older `versionName`). */
  nameOf?: VersionNamer;
  /**
   * RR-6: "Use this version" for the selected version when it is not the one in use. `run` is the
   * screen's restore; the button is off while it runs or when the screen is read only.
   */
  use?: {
    disabled: boolean;
    run: (versionId: string) => Promise<WsResult<RedesignVersionList>>;
  };
  /**
   * ARD 09: "Change one part" on the selected version (only while `edits_state` is not `off`);
   * `notSetUp` shows it switched off with the reason.
   */
  edit?: { notSetUp: boolean; onEdit: () => void };
  versions: readonly RedesignVersion[];
  /** The project's runs, to tell kept concept versions from unkept ones. */
  runs?: readonly Pick<WorkspaceRun, 'concepts'>[];
  currentId: string | null;
  selectedId: string | null;
  onView: (v: RedesignVersion) => void;
  /** RR-4: absent on the project screen, where "All versions" sits in the result row's More. */
  onAll?: () => void;
}) {
  const list = versionsNewestFirst(versions);
  const selected = list.find((v) => v.id === selectedId) ?? null;
  return (
    <View style={s.outer}>
      <View style={s.wrap} testID="ws-versions">
        {list.length === 0 ? (
          <WsText variant="caption" tone="secondary">
            {t('ws.versions.empty')}
          </WsText>
        ) : (
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            accessibilityLabel={t('ws.versions.strip_label')}
            contentContainerStyle={s.row}
          >
            {list.map((v) => {
              const current = v.id === currentId;
              const on = v.id === selectedId;
              const kept = versionKept(v, runs);
              const keptWord =
                kept === null ? null : kept ? t('ws.canvas.kept') : t('ws.canvas.not_kept');
              const name = [
                nameOf(v),
                keptWord,
                current ? t('ws.versions.in_use') : null,
                on ? t('ws.versions.selected') : null,
              ]
                .filter(Boolean)
                .join(', ');
              return (
                <Pressable
                  key={v.id}
                  testID={`ws-version-${v.id}`}
                  accessibilityRole="button"
                  accessibilityLabel={name}
                  accessibilityState={{ selected: on }}
                  onPress={() => onView(v)}
                  style={[s.item, on && s.itemOn]}
                >
                  <PrivateImage fileId={v.file_id} variant="thumb" style={s.thumb} label={name} />
                  {current ? (
                    <View style={s.badge}>
                      <WsText variant="caption">{t('ws.versions.in_use')}</WsText>
                    </View>
                  ) : null}

                  {keptWord ? (
                    <View style={[s.keptTag, kept && s.keptTagOn]}>
                      <WsText variant="caption" tone={kept ? 'onInverse' : 'secondary'}>
                        {keptWord}
                      </WsText>
                    </View>
                  ) : null}
                  {on ? (
                    <View style={s.selectedTag} testID={`ws-version-selected-${v.id}`}>
                      <WsText variant="caption" tone="onInverse">
                        {t('ws.versions.selected')}
                      </WsText>
                    </View>
                  ) : null}
                </Pressable>
              );
            })}
          </ScrollView>
        )}
        {edit ? (
          <View style={s.edit}>
            <WsButton
              testID="ws-edit-region"
              label={t('ws.canvas.edit_region')}
              variant="secondary"
              small
              disabled={edit.notSetUp}
              hint={edit.notSetUp ? t('ws.edit.not_set_up') : undefined}
              onPress={edit.onEdit}
            />
            {edit.notSetUp ? (
              <WsText variant="caption" tone="secondary" testID="ws-edit-not-set-up">
                {t('ws.edit.not_set_up')}
              </WsText>
            ) : null}
          </View>
        ) : null}
        {list.length > 0 && onAll ? (
          <WsButton label={t('ws.versions.all')} variant="tertiary" small onPress={onAll} />
        ) : null}
      </View>
      {selected ? (
        <SelectedLine
          version={selected}
          name={nameOf(selected)}
          inUse={selected.id === currentId}
          use={use}
        />
      ) : null}
    </View>
  );
}

/**
 * RR-6: "Selected: <name>" under the strip, with "Use this version" when it is not the one in use
 * (one tap; a second tap while it runs sends nothing).
 */
function SelectedLine({
  version,
  name,
  inUse,
  use,
}: {
  version: RedesignVersion;
  name: string;
  inUse: boolean;
  use?: { disabled: boolean; run: (versionId: string) => Promise<WsResult<RedesignVersionList>> };
}) {
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<Note | null>(null);
  const alive = useRef(true);
  useEffect(
    () => () => {
      alive.current = false;
    },
    [],
  );
  const press = async () => {
    if (!use || busy) return;
    setBusy(true);
    setNote(null);
    const r = await use.run(version.id);
    if (!alive.current) return;
    setBusy(false);
    if (r.ok) setNote({ tone: 'neutral', text: t('ws.versions.use_done') });
    else if (!r.aborted)
      setNote(
        isVersionConflict(r.code)
          ? { tone: 'neutral', text: t('ws.versions.conflict') }
          : { tone: 'danger', text: t('ws.versions.use_failed') },
      );
  };
  return (
    <View style={s.selectedLine} testID="ws-version-selected-line">
      <WsText variant="caption" tone="secondary" live>
        {`${t('ws.versions.selected')}: ${name}${inUse ? `, ${t('ws.versions.in_use')}` : ''}`}
      </WsText>
      {use && !inUse ? (
        <WsButton
          testID="ws-version-use"
          label={busy ? t('ws.versions.using') : t('ws.versions.use_this')}
          accessibilityLabel={`${t('ws.versions.use_this')}: ${name}`}
          variant="secondary"
          small
          disabled={use.disabled || busy}
          onPress={() => void press()}
        />
      ) : null}
      {note ? (
        <WsText
          variant="caption"
          tone={note.tone === 'danger' ? 'danger' : 'secondary'}
          live
          testID="ws-version-use-note"
        >
          {note.text}
        </WsText>
      ) : null}
    </View>
  );
}

export const UNDO_MS = 10_000;

const KIND_KEY: Record<RedesignVersionKind, WsKey> = {
  original: 'ws.versions.kind_original',
  ai_redesign: 'ws.versions.kind_ai_redesign',
  ai_edit: 'ws.versions.kind_ai_edit',
  copy: 'ws.versions.kind_copy',
};

/** "Version N", or the member's name for it. */
export const historyName = (v: RedesignVersion) =>
  versionDisplayName(v, (number) => t('ws.versions.version_n', { number }));

const timeOf = (iso: string) => {
  const d = new Date(iso);
  const time = d.toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' });
  return `${shortDate(iso)}, ${time}`;
};

type Note = { tone: 'neutral' | 'danger'; text: string };

export function VersionHistory({
  versions,
  currentId,
  selectedId,
  readOnly,
  onView,
  restore,
  branch,
  rename,
  nameOf = historyName,
}: {
  /** RR-6: the name of each version (default: "Version N" or the member's name). */
  nameOf?: VersionNamer;
  versions: readonly RedesignVersion[];
  currentId: string | null;
  selectedId: string | null;
  /** Offline or the 24 h copy: every change is off. */
  readOnly: boolean;
  onView: (v: RedesignVersion) => void;
  /** The hook's restore: the expected current version is the one on screen. */
  restore: (versionId: string) => Promise<WsResult<RedesignVersionList>>;
  branch: (versionId: string) => Promise<WsResult<RedesignVersionList>>;
  rename: (versionId: string, label: string) => Promise<WsResult<RedesignVersion>>;
}) {
  const rows = versionTree(versions);
  const [picks, setPicks] = useState<string[]>([]);
  const [comparing, setComparing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<Note | null>(null);
  const [undo, setUndo] = useState<{ previous: string; restored: string } | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const undoTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(
    () => () => {
      if (undoTimer.current) clearTimeout(undoTimer.current);
    },
    [],
  );

  const offerUndo = (next: { previous: string; restored: string } | null) => {
    if (undoTimer.current) clearTimeout(undoTimer.current);
    undoTimer.current = null;
    setUndo(next);
    if (next) undoTimer.current = setTimeout(() => setUndo(null), UNDO_MS);
  };

  const failed = (r: { code: string; details: Record<string, unknown> }): Note =>
    isVersionConflict(r.code)
      ? { tone: 'neutral', text: t('ws.versions.conflict') }
      : { tone: 'danger', text: errorLine(r) };

  async function doRestore(id: string) {
    const previous = currentId;
    setBusy(true);
    setNote(null);
    const r = await restore(id);
    setBusy(false);
    if (r.ok) {
      setNote({ tone: 'neutral', text: t('ws.versions.restored') });
      offerUndo(previous ? { previous, restored: id } : null);
      return;
    }
    if (!r.aborted) setNote(failed(r));
    offerUndo(null);
  }

  async function doUndo() {
    if (!undo) return;
    const back = undo.previous;
    offerUndo(null);
    setBusy(true);
    setNote(null);
    // The hook sends the restored version as the expected current one.
    const r = await restore(back);
    setBusy(false);
    if (!r.ok && !r.aborted) setNote(failed(r));
  }

  async function doBranch(id: string) {
    setBusy(true);
    setNote(null);
    const r = await branch(id);
    setBusy(false);
    if (r.ok) setNote({ tone: 'neutral', text: t('ws.versions.branched') });
    else if (!r.aborted) setNote(failed(r));
  }

  const problem = editing ? labelProblem(draft) : null;
  async function doRename() {
    if (!editing || problem) return;
    setBusy(true);
    setNote(null);
    const r = await rename(editing, draft.trim());
    setBusy(false);
    if (r.ok) {
      setEditing(null);
      setNote({ tone: 'neutral', text: t('ws.versions.renamed') });
    } else if (!r.aborted) setNote(failed(r));
  }

  const a = versions.find((v) => v.id === picks[0]) ?? null;
  const b = versions.find((v) => v.id === picks[1]) ?? null;

  if (rows.length === 0)
    return (
      <WsText variant="small" tone="secondary">
        {t('ws.versions.empty')}
      </WsText>
    );

  return (
    <View style={s.history} testID="ws-history">
      {note ? (
        <WsNote
          tone={note.tone}
          title={note.text}
          testID="ws-history-note"
          action={
            undo ? (
              <WsButton
                testID="ws-history-undo"
                label={t('ws.versions.undo_restore')}
                variant="secondary"
                small
                disabled={busy || readOnly}
                onPress={() => void doUndo()}
              />
            ) : undefined
          }
        />
      ) : null}

      {versions.length > 1 ? (
        <WsButton
          testID="ws-history-compare"
          label={comparing ? t('ws.versions.compare_close') : t('ws.versions.compare')}
          variant="secondary"
          small
          onPress={() => {
            setComparing((v) => !v);
            setPicks([]);
          }}
        />
      ) : null}
      {comparing && !(a && b) ? (
        <WsText variant="caption" tone="secondary" live>
          {t('ws.versions.compare_pick')}
        </WsText>
      ) : null}
      {comparing && a && b ? (
        <View style={s.compare} testID="ws-history-pair">
          <WsText variant="label" live>
            {t('ws.versions.compare_with', { a: nameOf(a), b: nameOf(b) })}
          </WsText>
          <BeforeAfter
            beforeId={a.file_id}
            afterId={b.file_id}
            afterLabel={nameOf(b)}
            labels={{
              before: nameOf(a),
              after: nameOf(b),
              divider: t('ws.compare.slider'),
              showBefore: t('ws.compare.left', { name: nameOf(a) }),
              showAfter: t('ws.compare.right', { name: nameOf(b) }),
            }}
          />
        </View>
      ) : null}

      {rows.map(({ version: v, depth }) => {
        const current = v.id === currentId;
        const on = v.id === selectedId;
        const picked = picks.includes(v.id);
        const name = nameOf(v);
        const kind = t(KIND_KEY[v.kind]);
        return (
          <View
            key={v.id}
            testID={`ws-history-row-${v.id}`}
            style={[s.rowItem, { marginLeft: Math.min(depth, 4) * space[16] }, on && s.rowOn]}
          >
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={[
                name,
                kind,
                current ? t('ws.versions.in_use') : null,
                on ? t('ws.versions.selected') : null,
              ]
                .filter(Boolean)
                .join(', ')}
              accessibilityState={{ selected: on }}
              onPress={() => onView(v)}
              style={s.rowMain}
            >
              <PrivateImage fileId={v.file_id} variant="thumb" style={s.thumb} label={name} />
              <View style={s.rowText}>
                <WsText variant="label">{name}</WsText>
                <View style={s.chipRow}>
                  <View style={s.kindChip}>
                    <WsText variant="caption">{kind}</WsText>
                  </View>
                  {current ? (
                    <View style={[s.kindChip, s.currentChip]}>
                      <WsText variant="caption">{t('ws.versions.in_use')}</WsText>
                    </View>
                  ) : null}
                  {on ? (
                    <View style={[s.kindChip, s.selectedChip]}>
                      <WsText variant="caption" tone="onInverse">
                        {t('ws.versions.selected')}
                      </WsText>
                    </View>
                  ) : null}
                </View>
                <WsText variant="caption" tone="secondary">
                  {timeOf(v.created_at)}
                </WsText>
              </View>
            </Pressable>

            {editing === v.id ? (
              <View style={s.rename}>
                <TextInput
                  testID="ws-history-rename-input"
                  accessibilityLabel={t('ws.versions.rename_label')}
                  value={draft}
                  onChangeText={setDraft}
                  autoFocus
                  style={s.field}
                />
                {problem === 'too_long' ? (
                  <WsText variant="caption" tone="danger" live>
                    {t('ws.versions.rename_too_long')}
                  </WsText>
                ) : null}
                <View style={s.actions}>
                  <WsButton
                    testID="ws-history-rename-save"
                    label={t('ws.versions.rename_save')}
                    small
                    disabled={busy || readOnly || problem !== null}
                    onPress={() => void doRename()}
                  />
                  <WsButton
                    label={t('ws.versions.rename_cancel')}
                    variant="tertiary"
                    small
                    onPress={() => setEditing(null)}
                  />
                </View>
              </View>
            ) : (
              <View style={s.actions}>
                {comparing ? (
                  <WsButton
                    testID={`ws-history-pick-${v.id}`}
                    label={t('ws.versions.compare')}
                    accessibilityLabel={`${t('ws.versions.compare')}: ${name}`}
                    variant={picked ? 'primary' : 'secondary'}
                    small
                    onPress={() => setPicks((ps) => nextComparePick(ps, v.id))}
                  />
                ) : null}
                <WsButton
                  testID={`ws-history-restore-${v.id}`}
                  label={t('ws.versions.use_this')}
                  accessibilityLabel={`${t('ws.versions.use_this')}: ${name}`}
                  variant="secondary"
                  small
                  disabled={current || busy || readOnly}
                  onPress={() => void doRestore(v.id)}
                />
                <WsButton
                  testID={`ws-history-branch-${v.id}`}
                  label={t('ws.versions.branch')}
                  accessibilityLabel={`${t('ws.versions.branch')}: ${name}`}
                  variant="secondary"
                  small
                  disabled={busy || readOnly}
                  onPress={() => void doBranch(v.id)}
                />
                <WsButton
                  testID={`ws-history-rename-${v.id}`}
                  label={t('ws.versions.rename')}
                  accessibilityLabel={`${t('ws.versions.rename')}: ${name}`}
                  variant="tertiary"
                  small
                  disabled={busy || readOnly}
                  onPress={() => {
                    setEditing(v.id);
                    setDraft(v.label ?? '');
                  }}
                />
              </View>
            )}
          </View>
        );
      })}
    </View>
  );
}

const s = StyleSheet.create({
  history: { gap: space[12] },
  compare: { gap: space[8] },
  rowItem: {
    gap: space[8],
    padding: space[8],
    borderRadius: radius.tile,
    borderWidth: size.hairline,
    borderColor: c.borderSubtle,
    backgroundColor: c.surfaceCard,
  },
  rowOn: { borderColor: c.borderSelected, borderWidth: 2 },
  rowMain: { flexDirection: 'row', gap: space[12], alignItems: 'center', minHeight: size.target },
  rowText: { flex: 1, gap: space[2] },
  chipRow: { flexDirection: 'row', gap: space[4], flexWrap: 'wrap' },
  kindChip: {
    paddingHorizontal: space[4],
    borderRadius: radius.xs,
    backgroundColor: c.bgSunken,
  },
  currentChip: { backgroundColor: c.selectedBg },
  selectedChip: { backgroundColor: c.surfaceInverse },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: space[8] },
  rename: { gap: space[4] },
  field: {
    ...typography.body,
    color: c.textPrimary,
    minHeight: size.field,
    paddingHorizontal: space[12],
    borderRadius: radius.field,
    borderWidth: size.hairline,
    borderColor: c.borderControl,
  },
  keptTag: {
    position: 'absolute',
    top: space[2],
    right: space[2],
    paddingHorizontal: space[4],
    borderRadius: radius.xs,
    backgroundColor: c.bgSunken,
  },
  keptTagOn: { backgroundColor: c.surfaceInverse },
  outer: { gap: space[4] },
  selectedLine: { gap: space[4] },
  // Under the picture (not on it), so it never covers the Kept or In use marks.
  selectedTag: {
    alignItems: 'center',
    paddingHorizontal: space[4],
    borderBottomLeftRadius: radius.xs,
    borderBottomRightRadius: radius.xs,
    backgroundColor: c.surfaceInverse,
  },
  wrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: space[8],
    minHeight: size.target,
  },
  edit: { gap: space[2], maxWidth: '100%' },
  row: { gap: space[8] },
  item: { borderRadius: radius.img, borderWidth: 2, borderColor: c.bgPage },
  itemOn: { borderColor: c.borderSelected },
  thumb: {
    width: space[64],
    height: space[48],
    borderRadius: radius.img,
    backgroundColor: c.bgSunken,
  },
  badge: {
    position: 'absolute',
    bottom: space[2],
    left: space[2],
    paddingHorizontal: space[4],
    borderRadius: radius.xs,
    backgroundColor: c.selectedBg,
  },
});
