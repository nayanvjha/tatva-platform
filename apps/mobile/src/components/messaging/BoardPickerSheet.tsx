import type { BoardCard as BoardCardData } from '@tatva/contracts';
import { IdempotencyKeys } from '@tatva/core';
import { router } from 'expo-router';
import { Check, LayoutDashboard } from 'lucide-react-native';
import { useEffect, useRef, useState } from 'react';
import { Image, Pressable, StyleSheet, View } from 'react-native';
import {
  boardProblemOf,
  boardsApi,
  coverOf,
  forgetBoard,
  loadBoardList,
  shareTargetLine,
} from '@/lib/boards';
import { color, radius, size, space } from '@/theme';
import { Button } from '../Button';
import { BOARDS } from '../boards/copy';
import { fmt } from '../canvas/copy';
import { BottomSheet, useToast } from '../Overlays';
import { Banner, ErrorState, Skeleton } from '../States';
import { Text } from '../Text';
import { BOARD_PICKER } from './copy';

type Load =
  { status: 'loading' } | { status: 'failed' } | { status: 'ready'; boards: BoardCardData[] };

/**
 * "Share a board" from inside M-02 (Amendment A composer menus, D-NG-22). B-05 starts from a board
 * and asks for a conversation; here the conversation is known, so the sheet asks for one of the
 * person's own boards (one chosen at a time) and "Send board" posts the same
 * `POST /boards/{id}/shares` B-05 posts. Nothing is sent until the person confirms (the sheet's
 * "Nothing is sent until she confirms"). The server inserts the board card, so the host refreshes
 * the thread on success and the card lands exactly as it does when shared from the board side.
 * Loading is three row skeletons, no boards points to Canvas, and a failed read offers Try again.
 */
export function BoardPickerSheet({
  visible,
  conversationId,
  counterpartName,
  offline,
  onClose,
  onSent,
}: {
  visible: boolean;
  conversationId: string;
  /** The counterpart's name for "Board shared with {name}". */
  counterpartName: string;
  offline: boolean;
  onClose: () => void;
  /** After the server accepted the card: close the sheet and refresh the thread. */
  onSent: () => void;
}) {
  const toast = useToast();
  const keys = useRef(new IdempotencyKeys());
  const [load, setLoad] = useState<Load>({ status: 'loading' });
  const [selected, setSelected] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  // Each opening (and each Try again) starts clean: no choice, no error, the skeleton.
  const openKey = visible ? attempt : null;
  const [readFor, setReadFor] = useState<number | null>(null);
  if (openKey !== readFor) {
    setReadFor(openKey);
    if (openKey !== null) {
      setLoad({ status: 'loading' });
      setSelected(null);
      setError(null);
    }
  }
  // Read the boards each time the sheet opens, so a board made in Canvas meanwhile is listed.
  useEffect(() => {
    if (!visible) return undefined;
    let live = true;
    loadBoardList().then(
      (r) => live && setLoad({ status: 'ready', boards: r.value.data }),
      () => live && setLoad({ status: 'failed' }),
    );
    return () => {
      live = false;
    };
  }, [visible, attempt]);

  const send = () => {
    if (!selected || sending || offline) return;
    const boardId = selected;
    const action = `share:${boardId}:${conversationId}`;
    setSending(true);
    setError(null);
    boardsApi
      .share(
        boardId,
        { kind: 'conversation', conversation_id: conversationId },
        keys.current.keyFor(action),
      )
      .then(
        () => {
          keys.current.release(action);
          setSending(false);
          forgetBoard(boardId);
          toast(BOARDS.sharedWith(counterpartName));
          onSent();
        },
        (err: unknown) => {
          setSending(false);
          const p = boardProblemOf(err);
          setError(p.kind === 'share_target' ? shareTargetLine(p.reason) : BOARDS.sendFailed);
        },
      );
  };

  let body;
  if (load.status === 'loading') {
    body = (
      <View testID="board-picker-loading" accessibilityLabel={BOARD_PICKER.loading}>
        <Skeleton preset="row" />
        <Skeleton preset="row" />
        <Skeleton preset="row" />
      </View>
    );
  } else if (load.status === 'failed') {
    body = (
      <ErrorState
        title={BOARDS.loadFailedTitle}
        message={BOARDS.loadFailedBody}
        onRetry={() => setAttempt((a) => a + 1)}
      />
    );
  } else if (load.boards.length === 0) {
    body = (
      <View style={styles.empty}>
        <Text variant="label">{BOARD_PICKER.emptyTitle}</Text>
        <Text variant="small" tone="secondary">
          {BOARD_PICKER.emptyBody}
        </Text>
        <View style={styles.start}>
          <Button
            label={BOARD_PICKER.toCanvas}
            variant="secondary"
            size="sm"
            fullWidth={false}
            onPress={() => {
              onClose();
              router.navigate('/canvas');
            }}
          />
        </View>
      </View>
    );
  } else {
    body = (
      <View style={styles.list}>
        {load.boards.map((b) => (
          <BoardRow
            key={b.id}
            board={b}
            selected={selected === b.id}
            disabled={sending}
            onPress={() => setSelected(b.id)}
          />
        ))}
      </View>
    );
  }

  return (
    <BottomSheet
      visible={visible}
      onClose={onClose}
      title={BOARD_PICKER.title}
      dismissible={!sending}
      footer={
        selected && load.status === 'ready' ? (
          <Button
            label={BOARDS.sendBoard}
            loadingLabel={BOARDS.sending}
            loading={sending}
            disabled={offline}
            reason={offline ? BOARDS.shareOffline : undefined}
            onPress={send}
          />
        ) : undefined
      }
    >
      <View style={styles.body}>
        <Text variant="small" tone="secondary">
          {BOARDS.sendBody}
        </Text>
        {error ? <Banner tone="danger" title={error} /> : null}
        {body}
      </View>
    </BottomSheet>
  );
}

/**
 * One board to choose: the 56 thumbnail, the name (two lines, A11Y-22) and the item count, with
 * the bronze check when chosen. It draws like BoardCard's row form, which cannot be reused here:
 * that row names itself "Save to {board}" for C-04 (D-NG-22).
 */
function BoardRow({
  board: b,
  selected,
  disabled,
  onPress,
}: {
  board: BoardCardData;
  selected: boolean;
  disabled: boolean;
  onPress: () => void;
}) {
  const cover = coverOf(b)?.uri ?? b.thumbs[0]?.url ?? null;
  const count = fmt.itemCount(b.item_count);
  return (
    <Pressable
      accessibilityRole="radio"
      accessibilityLabel={`${b.name}, ${count}`}
      accessibilityState={{ checked: selected, disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [styles.row, selected && styles.rowOn, pressed && styles.rowPressed]}
    >
      <View style={styles.thumb}>
        {cover ? (
          <Image source={{ uri: cover }} style={styles.fill} accessibilityIgnoresInvertColors />
        ) : (
          <LayoutDashboard
            size={size.iconMd}
            strokeWidth={size.iconStroke}
            absoluteStrokeWidth
            color={color.textTertiary}
          />
        )}
      </View>
      <View style={styles.rowText}>
        <Text variant="label" numberOfLines={2}>
          {b.name}
        </Text>
        <Text variant="caption" tone="secondary">
          {count}
        </Text>
      </View>
      {selected ? (
        <View style={styles.check}>
          <Check
            size={size.iconSm}
            strokeWidth={size.iconStroke}
            absoluteStrokeWidth
            color={color.selectedText}
          />
        </View>
      ) : null}
    </Pressable>
  );
}

const THUMB = space[56];

const styles = StyleSheet.create({
  body: { gap: space[12] },
  list: { gap: space[8] },
  empty: { gap: space[8] },
  start: { alignItems: 'flex-start' },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space[12],
    minHeight: size.row,
    paddingVertical: space[4],
    paddingHorizontal: space[8],
    borderRadius: radius.field,
    borderWidth: size.hairline,
    borderColor: color.borderSubtle,
  },
  rowOn: { borderColor: color.borderSelected, backgroundColor: color.surfaceSelected },
  rowPressed: { backgroundColor: color.bgSubtle },
  thumb: {
    width: THUMB,
    height: THUMB,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.tile,
    backgroundColor: color.bgSunken,
  },
  fill: { width: '100%', height: '100%' },
  rowText: { flex: 1, gap: space[2] },
  check: {
    width: space[24],
    height: space[24],
    borderRadius: radius.ctl,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: color.selectedBg,
  },
});
