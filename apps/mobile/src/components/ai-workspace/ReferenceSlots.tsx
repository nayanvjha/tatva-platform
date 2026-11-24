/*
 * ARD 08 (prompt 08 E.19 to E.21 and G; 02-SCREEN-SPECS.md section 3.7) on the phone: the
 * "Inspiration (optional)" section of the settings sheet, after Fine-tune. Up to
 * `limits.max_references` slots in a horizontal row. An empty slot opens the photo library (the AI
 * room photo picker); the picture goes up as a private `ai_reference` file with a real percentage
 * and Cancel (`lib/upload.ts`, the same pipeline as the room photo), waits until the file is ready,
 * then is attached with `POST /workspace/projects/:id/references`. A filled slot shows the
 * thumbnail, the role chip (a sheet with the six roles and their one-line meanings), the status and
 * Remove. The reference rows are the truth: nothing here writes `settings.references`.
 * The one poller in `useWorkspaceProject` follows `pending` and `analysing` rows.
 */

import {
  REFERENCE_ROLE_ORDER,
  colourName,
  type ReferenceRole,
  type WorkspaceProject,
  type WorkspaceReference,
} from '@tatva/contracts';
import * as SecureStore from 'expo-secure-store';
import { ImagePlus } from 'lucide-react-native';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Image, Modal, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { PrivateImage } from '@/components/ai/PrivateImage';
import { PHOTO } from '@/components/ai/room-copy';
import { aiApi } from '@/lib/ai';
import { ApiError } from '@/lib/api';
import { deviceCheck, pickRoomPhoto } from '@/lib/room-photo';
import { pollUntilSettled, uploadFile, UploadFailed, type PickedImage } from '@/lib/upload';
import { failureOf, type WsResult } from '@/lib/workspace';
import { radius, size, space } from '@/theme';
import { workspaceColor as c } from '@/theme/workspace';
import { t, type WsKey } from './workspace-copy';
import {
  REFERENCE_MIN_EDGE,
  REFUSAL_KEYS,
  referenceErrorLine,
  referenceReading,
  referenceWords,
} from './workspace-model';
import { WsButton, WsNote, WsSection, WsText } from './ws-kit';

/** The one-time note is shown until the first add (kept on the phone). */
export const REFS_NOTE_KEY = 'ws.refs.note_seen';
/** The role a new reference starts with (screen spec 3.7: Default Style). */
export const DEFAULT_REFERENCE_ROLE: ReferenceRole = 'style';

export const roleLabel = (r: ReferenceRole) => t(`ws.refs.role_${r}` as WsKey);
export const roleHint = (r: ReferenceRole) => t(`ws.refs.role_${r}_hint` as WsKey);

/** One picture on its way up (before it is a reference row). */
export interface ReferenceUpload {
  key: string;
  uri: string;
  /** 0 to 100, the upload task's real progress. */
  percent: number;
}

type AnyResult = WsResult<unknown>;

/**
 * The upload steps as state: pick, check on the phone (type, size, the 640 px short edge), upload as
 * `ai_reference` with progress, wait for the file to be ready, attach. A picture that could not be
 * attached is deleted again. `add` is the project hook's `addReference`.
 */
export function useReferenceUploads({
  max,
  add,
}: {
  max: number;
  add: (fileId: string, role: ReferenceRole) => Promise<WsResult<WorkspaceProject>>;
}) {
  const [uploads, setUploads] = useState<ReferenceUpload[]>([]);
  const [error, setError] = useState<string | null>(null);
  const ctrls = useRef(new Map<string, { ctrl: AbortController; fileId: string | null }>());
  const seq = useRef(0);
  const addRef = useRef(add);
  useEffect(() => {
    addRef.current = add;
  });
  useEffect(() => {
    const live = ctrls.current;
    return () => {
      for (const v of live.values()) v.ctrl.abort();
      live.clear();
    };
  }, []);

  const drop = (key: string) => {
    ctrls.current.delete(key);
    setUploads((list) => list.filter((u) => u.key !== key));
  };

  const start = useCallback(
    async (picked: PickedImage) => {
      setError(null);
      const refused = deviceCheck(picked);
      if (refused) return setError(t(`ws.err.ai_photo_refused_${refused}` as WsKey));
      if (Math.min(picked.width, picked.height) < REFERENCE_MIN_EDGE)
        return setError(t('ws.refs.err_too_small'));
      seq.current += 1;
      const key = `upload-${seq.current}`;
      const ctrl = new AbortController();
      const entry = { ctrl, fileId: null as string | null };
      ctrls.current.set(key, entry);
      setUploads((list) => [...list, { key, uri: picked.uri, percent: 0 }]);
      const setPercent = (p: number) =>
        setUploads((list) =>
          list.map((u) => (u.key === key ? { ...u, percent: Math.round(p * 100) } : u)),
        );
      const forget = () => {
        if (entry.fileId) void aiApi.removeFile(entry.fileId).catch(() => undefined);
      };
      try {
        const up = await uploadFile(picked, 'ai_reference', {
          signal: ctrl.signal,
          onCreated: (id) => {
            entry.fileId = id;
          },
          onProgress: (p) => {
            if (!ctrl.signal.aborted) setPercent(p);
          },
        });
        if (ctrl.signal.aborted) return;
        const settled = await pollUntilSettled(up.fileId, up.status, ctrl.signal);
        if (ctrl.signal.aborted) return;
        if (settled !== 'ready') {
          forget();
          drop(key);
          return setError(t('ws.err.unknown'));
        }
        const r = await addRef.current(up.fileId, DEFAULT_REFERENCE_ROLE);
        if (ctrl.signal.aborted) return;
        drop(key);
        if (!r.ok) {
          forget();
          setError(referenceErrorLine(r, max));
        }
      } catch (err) {
        if (ctrl.signal.aborted) return;
        forget();
        drop(key);
        if (err instanceof UploadFailed && err.kind === 'too_large')
          return setError(t('ws.err.ai_photo_refused_too_large'));
        if (err instanceof ApiError || !(err instanceof UploadFailed))
          return setError(referenceErrorLine(failureOf(err), max));
        setError(t('ws.err.network'));
      }
    },
    [max],
  );

  const pick = useCallback(async () => {
    setError(null);
    const got = await pickRoomPhoto('library');
    if (got === 'denied') return setError(PHOTO.photosDenied);
    if (got) await start(got);
  }, [start]);

  const cancel = useCallback((key: string) => {
    const entry = ctrls.current.get(key);
    if (!entry) return;
    entry.ctrl.abort();
    if (entry.fileId) void aiApi.removeFile(entry.fileId).catch(() => undefined);
    ctrls.current.delete(key);
    setUploads((list) => list.filter((u) => u.key !== key));
  }, []);

  return { uploads, error, setError, start, pick, cancel };
}

/** Whether the one-time note was seen; null while it is being read. */
function useNoteSeen(): [boolean | null, () => void] {
  const [seen, setSeen] = useState<boolean | null>(null);
  useEffect(() => {
    let live = true;
    SecureStore.getItemAsync(REFS_NOTE_KEY)
      .then((v) => live && setSeen(!!v))
      .catch(() => live && setSeen(false));
    return () => {
      live = false;
    };
  }, []);
  const dismiss = useCallback(() => {
    setSeen(true);
    void SecureStore.setItemAsync(REFS_NOTE_KEY, '1').catch(() => undefined);
  }, []);
  return [seen, dismiss];
}

export interface ReferenceSlotsProps {
  references: readonly WorkspaceReference[];
  /** `on` or `not_set_up` (the host does not render the section when `off`). */
  state: 'on' | 'not_set_up';
  max: number;
  offline: boolean;
  uploads: readonly ReferenceUpload[];
  /** The last upload or attach problem, in plain words. */
  uploadError: string | null;
  onAdd: () => void;
  onCancelUpload: (key: string) => void;
  onRole: (refId: string, role: ReferenceRole) => Promise<AnyResult>;
  onRetry: (refId: string) => Promise<AnyResult>;
  onRemove: (refId: string) => Promise<AnyResult>;
}

export function ReferenceSlots({
  references,
  state,
  max,
  offline,
  uploads,
  uploadError,
  onAdd,
  onCancelUpload,
  onRole,
  onRetry,
  onRemove,
}: ReferenceSlotsProps) {
  const [noteSeen, dismissNote] = useNoteSeen();
  const [busy, setBusy] = useState<string[]>([]);
  const [actionError, setActionError] = useState<string | null>(null);
  const [roleFor, setRoleFor] = useState<WorkspaceReference | null>(null);

  const rows = [...references].sort((a, b) => a.created_at.localeCompare(b.created_at));
  const used = rows.length + uploads.length;
  const full = used >= max;
  const notSetUp = state === 'not_set_up';
  const addOff = notSetUp || offline || full;
  const reason = notSetUp
    ? t('ws.refs.not_set_up')
    : offline
      ? t('ws.refs.offline')
      : full
        ? t('ws.refs.full', { max })
        : null;
  const emptySlots = Math.max(0, max - used);

  const act = async (refId: string, run: () => Promise<AnyResult>) => {
    setBusy((b) => [...b, refId]);
    setActionError(null);
    const r = await run();
    setBusy((b) => b.filter((x) => x !== refId));
    if (!r.ok) setActionError(referenceErrorLine(r, max));
    return r.ok;
  };

  const add = () => {
    if (addOff) return;
    if (!noteSeen) dismissNote();
    onAdd();
  };

  const error = actionError ?? uploadError;

  return (
    <View testID="ws-refs">
      <WsSection title={t('ws.refs.title')}>
        <WsText variant="small" tone="secondary">
          {t('ws.refs.help', { max })}
        </WsText>
        {noteSeen === false && !addOff ? (
          <WsNote title={t('ws.refs.note')} testID="ws-refs-note" />
        ) : null}
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={s.row}
          testID="ws-refs-row"
        >
          {rows.map((ref, i) => (
            <FilledSlot
              key={ref.id}
              reference={ref}
              n={i + 1}
              busy={busy.includes(ref.id) || offline}
              onRole={() => setRoleFor(ref)}
              onRetry={() => void act(ref.id, () => onRetry(ref.id))}
              onRemove={() => void act(ref.id, () => onRemove(ref.id))}
            />
          ))}
          {uploads.map((u) => (
            <UploadSlot key={u.key} upload={u} onCancel={() => onCancelUpload(u.key)} />
          ))}
          {Array.from({ length: emptySlots }, (_, i) =>
            i === 0 ? (
              <Pressable
                key="add"
                testID="ws-refs-add"
                accessibilityRole="button"
                accessibilityLabel={t('ws.refs.add')}
                accessibilityHint={reason ?? undefined}
                accessibilityState={{ disabled: addOff }}
                onPress={addOff ? undefined : add}
                style={[s.slot, s.empty, addOff && s.off]}
              >
                <ImagePlus
                  size={size.iconMd}
                  color={addOff ? c.textDisabled : c.textPrimary}
                  strokeWidth={size.iconStroke}
                />
                <WsText variant="caption" tone={addOff ? 'tertiary' : 'primary'}>
                  {t('ws.refs.add')}
                </WsText>
              </Pressable>
            ) : (
              <View
                key={`empty-${i}`}
                style={[s.slot, s.empty, s.placeholder]}
                importantForAccessibility="no-hide-descendants"
                accessibilityElementsHidden
              />
            ),
          )}
        </ScrollView>
        {reason ? (
          <WsText variant="small" tone="secondary" testID="ws-refs-reason">
            {reason}
          </WsText>
        ) : null}
        {error ? (
          <WsText variant="small" tone="danger" live testID="ws-refs-error">
            {error}
          </WsText>
        ) : null}
      </WsSection>
      {roleFor ? (
        <RoleSheet
          value={roleFor.role}
          busy={busy.includes(roleFor.id)}
          onClose={() => setRoleFor(null)}
          onPick={(role) => {
            const id = roleFor.id;
            if (role === roleFor.role) return setRoleFor(null);
            void act(id, () => onRole(id, role)).then((ok) => ok && setRoleFor(null));
          }}
        />
      ) : null}
    </View>
  );
}

/**
 * The section as the project screen uses it: the upload steps plus the project hook's reference
 * actions. Not rendered when `references_state` is `off`. Consent comes first (`withConsent`), so
 * no picker opens before the member has agreed (TB2.4 rule).
 */
export function ReferenceSection({
  project,
  offline,
  withConsent,
  addReference,
  patchReference,
  removeReference,
}: {
  project: Pick<WorkspaceProject, 'references' | 'references_state' | 'limits'>;
  offline: boolean;
  withConsent: (run: () => void) => void;
  addReference: (body: {
    file_id: string;
    role: ReferenceRole;
  }) => Promise<WsResult<WorkspaceProject>>;
  patchReference: (
    refId: string,
    body: { role: ReferenceRole } | { retry: true },
  ) => Promise<WsResult<WorkspaceProject>>;
  removeReference: (refId: string) => Promise<WsResult<undefined>>;
}) {
  const max = project.limits.max_references;
  const up = useReferenceUploads({
    max,
    add: (file_id, role) => addReference({ file_id, role }),
  });
  if (project.references_state === 'off') return null;
  return (
    <ReferenceSlots
      references={project.references}
      state={project.references_state}
      max={max}
      offline={offline}
      uploads={up.uploads}
      uploadError={up.error}
      onAdd={() => withConsent(() => void up.pick())}
      onCancelUpload={up.cancel}
      onRole={(id, role) => patchReference(id, { role })}
      onRetry={(id) => patchReference(id, { retry: true })}
      onRemove={removeReference}
    />
  );
}

function FilledSlot({
  reference: ref,
  n,
  busy,
  onRole,
  onRetry,
  onRemove,
}: {
  reference: WorkspaceReference;
  n: number;
  busy: boolean;
  onRole: () => void;
  onRetry: () => void;
  onRemove: () => void;
}) {
  const refused = ref.status === 'refused';
  const failed = ref.status === 'failed';
  const reading = referenceReading(ref);
  const palette = ref.status === 'ready' ? (ref.analysis?.palette ?? []).slice(0, 6) : [];
  const words = ref.status === 'ready' ? referenceWords(ref.analysis) : [];
  const refusal = refused ? (ref.analysis?.refusal ?? 'not_an_interior') : null;
  return (
    <View
      style={s.slotCol}
      testID={`ws-ref-${ref.id}`}
      accessibilityLabel={t('ws.refs.alt', { n })}
    >
      <View style={[s.slot, refused && s.dimmed]}>
        <PrivateImage
          fileId={ref.file_id}
          variant="thumb"
          style={s.thumb}
          label={t('ws.refs.alt', { n })}
        />
      </View>
      {!refused && !failed ? (
        <Pressable
          testID={`ws-ref-role-${ref.id}`}
          accessibilityRole="button"
          accessibilityLabel={`${t('ws.refs.role')}: ${roleLabel(ref.role)}`}
          accessibilityState={{ disabled: busy }}
          onPress={busy ? undefined : onRole}
          style={s.roleChip}
        >
          <WsText variant="caption">{roleLabel(ref.role)}</WsText>
        </Pressable>
      ) : null}
      {reading ? (
        <WsText variant="caption" tone="secondary" live testID={`ws-ref-reading-${ref.id}`}>
          {t('ws.refs.reading')}
        </WsText>
      ) : null}
      {palette.length > 0 ? (
        <View style={s.dots} testID={`ws-ref-palette-${ref.id}`}>
          {palette.map((hex, j) => (
            <View
              key={`${hex}-${j}`}
              accessible
              accessibilityRole="image"
              accessibilityLabel={colourName(hex)}
              testID="ws-ref-dot"
              style={[s.dot, { backgroundColor: hex }]}
            />
          ))}
        </View>
      ) : null}
      {words.length > 0 ? (
        <WsText variant="caption" tone="secondary" testID={`ws-ref-words-${ref.id}`}>
          {words.join(', ')}
        </WsText>
      ) : null}
      {refusal ? (
        <WsText variant="caption" tone="danger" testID={`ws-ref-refused-${ref.id}`}>
          {t(REFUSAL_KEYS[refusal])}
        </WsText>
      ) : null}
      {failed ? (
        <>
          <WsText variant="caption" tone="danger" testID={`ws-ref-failed-${ref.id}`}>
            {t('ws.refs.failed')}
          </WsText>
          <WsButton
            label={t('ws.refs.retry')}
            variant="secondary"
            small
            disabled={busy}
            onPress={onRetry}
            testID={`ws-ref-retry-${ref.id}`}
          />
        </>
      ) : null}
      <WsButton
        label={t('ws.refs.remove')}
        variant="tertiary"
        small
        disabled={busy}
        onPress={onRemove}
        testID={`ws-ref-remove-${ref.id}`}
        accessibilityLabel={`${t('ws.refs.remove')} ${n}`}
      />
    </View>
  );
}

function UploadSlot({ upload, onCancel }: { upload: ReferenceUpload; onCancel: () => void }) {
  const line = t('ws.refs.uploading', { percent: upload.percent });
  return (
    <View style={s.slotCol} testID="ws-ref-uploading">
      <View style={[s.slot, s.dimmed]}>
        <Image
          source={{ uri: upload.uri }}
          style={s.thumb}
          resizeMode="cover"
          accessibilityIgnoresInvertColors
        />
      </View>
      <View
        accessible
        accessibilityRole="progressbar"
        accessibilityLabel={line}
        accessibilityValue={{ min: 0, max: 100, now: upload.percent }}
        style={s.track}
      >
        <View style={[s.fill, { width: `${upload.percent}%` }]} />
      </View>
      <WsText variant="caption" live>
        {line}
      </WsText>
      <WsButton label={t('ws.refs.cancel')} variant="tertiary" small onPress={onCancel} />
    </View>
  );
}

/** The role picker: the six roles with their one-line meanings, as a sheet. */
export function RoleSheet({
  value,
  busy,
  onPick,
  onClose,
}: {
  value: ReferenceRole;
  busy: boolean;
  onPick: (role: ReferenceRole) => void;
  onClose: () => void;
}) {
  return (
    <Modal transparent animationType="slide" visible onRequestClose={onClose}>
      <Pressable
        style={s.scrim}
        accessibilityRole="button"
        accessibilityLabel={t('ws.refs.cancel')}
        onPress={onClose}
      />
      <View style={s.sheet} testID="ws-refs-role-sheet">
        <WsText variant="label" header>
          {t('ws.refs.role')}
        </WsText>
        <View accessibilityRole="radiogroup" accessibilityLabel={t('ws.refs.role')} style={s.roles}>
          {REFERENCE_ROLE_ORDER.map((role) => {
            const on = role === value;
            return (
              <Pressable
                key={role}
                testID={`ws-refs-role-${role}`}
                accessibilityRole="radio"
                accessibilityLabel={roleLabel(role)}
                accessibilityHint={roleHint(role)}
                accessibilityState={{ checked: on, disabled: busy }}
                onPress={busy ? undefined : () => onPick(role)}
                style={[s.roleRow, on && s.roleOn]}
              >
                <WsText variant="label">{roleLabel(role)}</WsText>
                <WsText variant="small" tone="secondary">
                  {roleHint(role)}
                </WsText>
              </Pressable>
            );
          })}
        </View>
        <WsButton label={t('ws.refs.cancel')} variant="tertiary" small onPress={onClose} />
      </View>
    </Modal>
  );
}

const SLOT = space[80] + space[16];

const s = StyleSheet.create({
  row: { gap: space[12] },
  slotCol: { width: SLOT, gap: space[4] },
  slot: {
    width: SLOT,
    height: SLOT,
    borderRadius: radius.tile,
    overflow: 'hidden',
    backgroundColor: c.bgSunken,
  },
  empty: {
    alignItems: 'center',
    justifyContent: 'center',
    gap: space[4],
    padding: space[8],
    borderWidth: size.hairline,
    borderStyle: 'dashed',
    borderColor: c.borderControl,
  },
  placeholder: { borderColor: c.borderSubtle },
  off: { opacity: 0.6 },
  dimmed: { opacity: 0.4 },
  thumb: { width: SLOT, height: SLOT },
  roleChip: {
    alignSelf: 'flex-start',
    minHeight: size.target,
    justifyContent: 'center',
    paddingHorizontal: size.chipPadX,
    borderRadius: radius.ctl,
    borderWidth: size.hairline,
    borderColor: c.borderControl,
    backgroundColor: c.surfaceCard,
  },
  dots: { flexDirection: 'row', flexWrap: 'wrap', gap: space[4] },
  dot: {
    width: space[16],
    height: space[16],
    borderRadius: radius.ctl,
    borderWidth: size.hairline,
    borderColor: c.borderSubtle,
  },
  track: {
    height: space[4],
    borderRadius: radius.ctl,
    backgroundColor: c.borderSubtle,
    overflow: 'hidden',
  },
  fill: { height: '100%', backgroundColor: c.actionPrimary },
  scrim: { flex: 1, backgroundColor: c.scrim },
  sheet: {
    gap: space[12],
    padding: space[16],
    paddingBottom: space[32],
    borderTopLeftRadius: radius.tile,
    borderTopRightRadius: radius.tile,
    backgroundColor: c.bgPage,
  },
  roles: { gap: space[8] },
  roleRow: {
    gap: space[2],
    minHeight: size.target,
    padding: space[12],
    borderRadius: radius.tile,
    borderWidth: size.hairline,
    borderColor: c.borderControl,
    backgroundColor: c.surfaceCard,
  },
  roleOn: { backgroundColor: c.selectedBg, borderColor: c.borderSelected },
});
