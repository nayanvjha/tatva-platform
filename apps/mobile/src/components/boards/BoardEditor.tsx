import { RoomType, type BoardDetail } from '@tatva/contracts';
import { IdempotencyKeys, ROOM_LABEL } from '@tatva/core';
import { router, useNavigation } from 'expo-router';
import { Link, Lock, Trash2 } from 'lucide-react-native';
import { useEffect, useRef, useState } from 'react';
import type { TextInput } from 'react-native';
import { StyleSheet, View } from 'react-native';
import {
  boardProblemOf,
  boardsApi,
  forgetBoard,
  isSignedOut,
  keepBoardDraft,
  loadBoard,
  takeBoardDraft,
} from '@/lib/boards';
import { color, size, space } from '@/theme';
import { Divider, ListRow } from '../Display';
import { Button } from '../Button';
import { FilterChips } from '../canvas/FilterChips';
import { Dialog, useToast } from '../Overlays';
import { PushedScreen } from '../PushedScreen';
import { Banner, ErrorState, Skeleton, useOffline } from '../States';
import { Text } from '../Text';
import { TextField } from '../TextField';
import { useSignedOutReturn } from './BoardNotices';
import { openCanvasOn } from './CanvasSegments';
import { BOARDS } from './copy';
import { DeleteBoardDialog } from './DeleteBoardDialog';
import { useCanvasSummary } from '@/lib/editor/canvas-summary';
import { ApiError } from '@/lib/api';
import { useCommunityEnabled } from '@/lib/community';
import { boardDetailsApi, DESCRIPTION_MAX } from '@/lib/member-controls';
import { MEMBER } from '../community/copy';
import { useReadOnlyBoards } from './MyBoards';

const NAME_MAX = 60;
const COUNTER_FROM = 50;
const ROOMS = RoomType.options.map((id) => ({ id, label: ROOM_LABEL[id] }));

/**
 * B-03 Create or edit board (prompt 61.3): name (counter after 50 of 60), room as single-select
 * chips, and the privacy line (private, or shared with "Manage sharing"). Empty name, board limit,
 * save failure and offline each say so; leaving with changes asks "Discard changes?"; edit mode
 * adds "Delete board" with the dialog that names what is deleted and kept. Covers from photos are
 * not built (own photos are out of MB-3); the cover is chosen from B-02's "Set as cover".
 *
 * A3 (Part 10, tatva-boards B-03 frames): create focuses the name with a Done key; room chips
 * wrap and are off while saving; offline says "Your typing is kept." at the top; the shared row
 * reads "Shared in {n} conversations" (the detail's count, D-A3-13) with "Manage sharing" in the
 * row; "Discard changes?" is not a danger action and has no body; "Delete board" is danger text
 * below a Divider, and its dialog mentions the people shared with only for a shared board. An
 * expired session mid-task keeps the typed name and room for the next open of the form and
 * returns to Boards (a new board) or the board (an edit) after sign-in (T-G01, D-A3-23).
 */
export function BoardEditor({ boardId }: { boardId?: string }) {
  const editing = boardId !== undefined;
  // A4: the delete sentence names the canvas layout when the board has one.
  const canvasSummary = useCanvasSummary(boardId ?? '', editing);
  const toast = useToast();
  const offline = useOffline();
  const readOnly = useReadOnlyBoards();
  const navigation = useNavigation();
  const keys = useRef(new IdempotencyKeys());
  const [board, setBoard] = useState<BoardDetail | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [kept] = useState(() => (editing ? null : takeBoardDraft()));
  const [name, setName] = useState(kept?.name ?? '');
  const [room, setRoom] = useState<RoomType | null>(kept?.room ?? null);
  const nameRef = useRef<TextInput>(null);
  const signedOut = useSignedOutReturn();
  const [touched, setTouched] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [limit, setLimit] = useState<number | null>(null);
  const [leave, setLeave] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const pending = useRef<(() => void) | null>(null);
  const done = useRef(false);
  // TC-6a (D-TC-92): the description, edit mode only, while the community is on. `null` until read.
  const community = useCommunityEnabled();
  const describe = editing && community;
  const [savedDescription, setSavedDescription] = useState<string | null>(null);
  const [description, setDescription] = useState('');
  const [descriptionError, setDescriptionError] = useState<string | null>(null);
  useEffect(() => {
    if (!boardId || !describe) return;
    boardDetailsApi.own(boardId, 'B-03').then(
      (d) => {
        setSavedDescription(d.description ?? '');
        setDescription(d.description ?? '');
      },
      () => setSavedDescription(null),
    );
  }, [boardId, describe]);
  const descriptionChanged =
    describe && savedDescription !== null && description.trim() !== savedDescription;

  useEffect(() => {
    if (!boardId) return;
    loadBoard(boardId).then(
      (r) => {
        setBoard(r.value);
        setName(r.value.name);
        setRoom(r.value.room_type);
      },
      () => setLoadFailed(true),
    );
  }, [boardId]);

  const changed = editing
    ? !!board && (name !== board.name || room !== board.room_type || descriptionChanged)
    : name.trim().length > 0 || room !== null;
  const changedRef = useRef(changed);
  useEffect(() => {
    changedRef.current = changed;
  });

  // Back (AppBar, Android, gesture) with changes opens "Discard changes?".
  useEffect(
    () =>
      navigation.addListener('beforeRemove', (e) => {
        if (!changedRef.current || done.current) return;
        e.preventDefault();
        pending.current = () => navigation.dispatch(e.data.action);
        setLeave(true);
      }),
    [navigation],
  );

  const trimmed = name.trim();
  const nameError = touched && trimmed.length === 0 ? BOARDS.nameEmpty : null;

  const submit = () => {
    setTouched(true);
    if (trimmed.length === 0 || offline || saving) return;
    setSaving(true);
    setError(null);
    const request = editing
      ? boardsApi.update(boardId, {
          ...(trimmed !== board?.name ? { name: trimmed } : {}),
          ...(room !== board?.room_type ? { room_type: room } : {}),
          ...(descriptionChanged ? { description: description.trim() } : {}),
        })
      : boardsApi.create(
          { name: trimmed, ...(room ? { room_type: room } : {}) },
          keys.current.keyFor('create'),
        );
    request.then(
      (saved) => {
        setSaving(false);
        done.current = true;
        forgetBoard(saved.id);
        if (editing) {
          toast(BOARDS.changesSaved);
          router.back();
        } else {
          keys.current.release('create');
          toast(BOARDS.boardCreated);
          // A4 (tatva-boards "B-01 / First board tip"): after the first board, the tip once.
          boardsApi.limits().then(
            (l) => {
              if (l.boards.used === 1) toast(BOARDS.firstBoardTip);
            },
            () => undefined,
          );
          router.replace(`/boards/${saved.id}`);
        }
      },
      (err: unknown) => {
        setSaving(false);
        if (isSignedOut(err)) {
          done.current = true;
          if (editing) {
            signedOut(BOARDS.signedOutBoard(board?.name ?? trimmed), `/boards/${boardId}`);
          } else {
            keepBoardDraft({ name, room });
            openCanvasOn('boards');
            signedOut(BOARDS.signedOutForm, '/canvas');
          }
          return;
        }
        if (err instanceof ApiError && err.code === 'BLOCKED_TEXT') {
          // TC-15 (D-EV-05): the name is screened too, and the server does not say which field.
          if (description.trim().length > 0) setDescriptionError(MEMBER.descriptionBlocked);
          setError(BOARDS.textBlocked);
          return;
        }
        const p = boardProblemOf(err);
        if (p.kind === 'board_limit') setLimit(p.limit);
        else setError(BOARDS.saveFailed);
      },
    );
  };

  const title = editing ? BOARDS.editTitle : BOARDS.create;

  if (editing && !board) {
    return (
      <PushedScreen title={title}>
        {loadFailed ? (
          <ErrorState
            title={BOARDS.openFailedTitle}
            message={BOARDS.openFailedBody}
            onRetry={() => {
              setLoadFailed(false);
              loadBoard(boardId).then(
                (r) => {
                  setBoard(r.value);
                  setName(r.value.name);
                  setRoom(r.value.room_type);
                },
                () => setLoadFailed(true),
              );
            }}
          />
        ) : (
          <Skeleton lines={4} />
        )}
      </PushedScreen>
    );
  }

  const shared = (board?.shares.conversation_count ?? 0) > 0;
  return (
    <PushedScreen
      title={title}
      footerEdge
      footer={
        readOnly ? undefined : (
          <Button
            label={editing ? BOARDS.saveChanges : BOARDS.createBoard}
            loadingLabel={editing ? BOARDS.saving : BOARDS.creating}
            loading={saving}
            disabled={offline || limit !== null || (editing && !changed)}
            reason={offline ? BOARDS.formOffline : undefined}
            onPress={submit}
          />
        )
      }
    >
      <View style={styles.body}>
        {offline ? (
          <Banner tone="warning" title={BOARDS.offlineTitle} message={BOARDS.typingKept} />
        ) : null}
        {error ? <Banner tone="danger" title={error} /> : null}
        {limit !== null ? (
          <Banner
            tone="warning"
            title={BOARDS.limitReached(limit)}
            action={
              <Button
                label={BOARDS.manageBoards}
                variant="tertiary"
                size="sm"
                fullWidth={false}
                onPress={() => router.replace('/boards')}
              />
            }
          />
        ) : null}
        <TextField
          ref={nameRef}
          label={BOARDS.nameLabel}
          autoFocus={!editing}
          returnKeyType="done"
          onSubmitEditing={() => nameRef.current?.blur()}
          value={name}
          onChangeText={(v) => setName(v.slice(0, NAME_MAX))}
          maxLength={NAME_MAX}
          showCounter={name.length >= COUNTER_FROM}
          counterStyle="of"
          helper={BOARDS.nameHelper}
          error={nameError}
          editable={!saving && !readOnly}
        />
        {describe && savedDescription !== null ? (
          <TextField
            label={MEMBER.description}
            multiline
            value={description}
            onChangeText={(v) => {
              setDescriptionError(null);
              setDescription(v.slice(0, DESCRIPTION_MAX));
            }}
            maxLength={DESCRIPTION_MAX}
            showCounter
            counterStyle="of"
            helper={MEMBER.descriptionHelp}
            error={descriptionError}
            editable={!saving && !readOnly}
          />
        ) : null}
        <View style={styles.group}>
          <Text variant="label">{BOARDS.room}</Text>
          <FilterChips
            variant="room"
            wrap
            disabled={saving}
            chips={ROOMS}
            selected={room ? [room] : []}
            onToggle={(id) => setRoom(room === id ? null : (id as RoomType))}
          />
        </View>
        <View style={styles.privacy}>
          {shared ? (
            <Link size={size.iconMd} strokeWidth={size.iconStroke} color={color.textSecondary} />
          ) : (
            <Lock size={size.iconMd} strokeWidth={size.iconStroke} color={color.textSecondary} />
          )}
          <View style={styles.flex}>
            <Text variant="label">
              {shared ? BOARDS.sharedIn(board?.shares.conversation_count ?? 0) : BOARDS.private}
            </Text>
            <Text variant="small" tone="secondary">
              {shared ? BOARDS.sharedInBody : BOARDS.privateBody}
            </Text>
          </View>
          {shared && editing ? (
            <Button
              label={BOARDS.manageSharing}
              variant="tertiary"
              size="sm"
              fullWidth={false}
              onPress={() => router.push(`/boards/${boardId}/share`)}
            />
          ) : null}
        </View>
        {editing && !readOnly ? (
          <View>
            <Divider />
            <ListRow
              title={BOARDS.deleteBoard}
              icon={Trash2}
              destructive
              trailing={<></>}
              disabled={offline}
              disabledReason={BOARDS.formOffline}
              onPress={() => setDeleting(true)}
            />
          </View>
        ) : null}
      </View>
      <Dialog
        visible={leave}
        title={BOARDS.discardTitle}
        confirmLabel={BOARDS.discard}
        cancelLabel={BOARDS.keepEditing}
        onCancel={() => setLeave(false)}
        onConfirm={() => {
          setLeave(false);
          done.current = true;
          pending.current?.();
        }}
      />
      <DeleteBoardDialog
        board={
          deleting && board ? { ...board, shared, canvas: (canvasSummary.onPage ?? 0) > 0 } : null
        }
        goToList
        onCancel={() => setDeleting(false)}
        onDeleted={() => {
          done.current = true;
          setDeleting(false);
        }}
      />
    </PushedScreen>
  );
}

const styles = StyleSheet.create({
  body: { gap: space[24] },
  group: { gap: space[8] },
  privacy: { flexDirection: 'row', gap: space[12], alignItems: 'flex-start' },
  flex: { flex: 1, gap: space[2] },
});
