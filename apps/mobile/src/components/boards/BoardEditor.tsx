import { RoomType, type BoardDetail } from '@tatva/contracts';
import { IdempotencyKeys, ROOM_LABEL } from '@tatva/core';
import { router, useNavigation } from 'expo-router';
import { Link, Lock, Trash2 } from 'lucide-react-native';
import { useEffect, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { boardProblemOf, boardsApi, forgetBoard, loadBoard } from '@/lib/boards';
import { color, size, space } from '@/theme';
import { Button } from '../Button';
import { FilterChips } from '../canvas/FilterChips';
import { Dialog, useToast } from '../Overlays';
import { PushedScreen } from '../PushedScreen';
import { Banner, ErrorState, Skeleton, useOffline } from '../States';
import { Text } from '../Text';
import { TextField } from '../TextField';
import { BOARDS } from './copy';
import { DeleteBoardDialog } from './DeleteBoardDialog';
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
 */
export function BoardEditor({ boardId }: { boardId?: string }) {
  const editing = boardId !== undefined;
  const toast = useToast();
  const offline = useOffline();
  const readOnly = useReadOnlyBoards();
  const navigation = useNavigation();
  const keys = useRef(new IdempotencyKeys());
  const [board, setBoard] = useState<BoardDetail | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [name, setName] = useState('');
  const [room, setRoom] = useState<RoomType | null>(null);
  const [touched, setTouched] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [limit, setLimit] = useState<number | null>(null);
  const [leave, setLeave] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const pending = useRef<(() => void) | null>(null);
  const done = useRef(false);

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
    ? !!board && (name !== board.name || room !== board.room_type)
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
          router.replace(`/boards/${saved.id}`);
        }
      },
      (err: unknown) => {
        setSaving(false);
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
          label={BOARDS.nameLabel}
          value={name}
          onChangeText={(v) => setName(v.slice(0, NAME_MAX))}
          maxLength={NAME_MAX}
          showCounter={name.length >= COUNTER_FROM}
          counterStyle="of"
          helper={BOARDS.nameHelper}
          error={nameError}
          editable={!saving && !readOnly}
        />
        <View style={styles.group}>
          <Text variant="label">{BOARDS.room}</Text>
          <FilterChips
            variant="room"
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
            <Text variant="label">{shared ? BOARDS.shared : BOARDS.private}</Text>
            <Text variant="small" tone="secondary">
              {shared ? BOARDS.sharedBody : BOARDS.privateBody}
            </Text>
          </View>
        </View>
        {shared && editing ? (
          <Button
            label={BOARDS.manageSharing}
            variant="tertiary"
            size="md"
            fullWidth={false}
            onPress={() => router.push(`/boards/${boardId}/share`)}
          />
        ) : null}
        {editing && !readOnly ? (
          <Button
            label={BOARDS.deleteBoard}
            icon={Trash2}
            variant="destructive"
            size="md"
            disabled={offline}
            reason={offline ? BOARDS.formOffline : undefined}
            onPress={() => setDeleting(true)}
          />
        ) : null}
      </View>
      <Dialog
        visible={leave}
        title={BOARDS.discardTitle}
        body={BOARDS.discardBody}
        confirmLabel={BOARDS.discard}
        cancelLabel={BOARDS.keepEditing}
        destructive
        onCancel={() => setLeave(false)}
        onConfirm={() => {
          setLeave(false);
          done.current = true;
          pending.current?.();
        }}
      />
      <DeleteBoardDialog
        board={deleting && board ? board : null}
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
