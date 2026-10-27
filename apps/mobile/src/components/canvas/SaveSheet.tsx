import { Plus } from 'lucide-react-native';
import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { color, motion, radius, size, space } from '@/theme';
import { Button } from '../Button';
import { BottomSheet } from '../Overlays';
import { Select, type SelectOption } from '../Select';
import { Banner } from '../States';
import { Text } from '../Text';
import { TextField } from '../TextField';
import { BoardCard, type BoardCover } from './BoardCard';
import { COPY, fmt } from './copy';

export interface BoardOption {
  id: string;
  name: string;
  itemCount: number;
  roomLabel?: string | null;
  cover?: BoardCover | null;
  thumbs?: readonly string[];
  /** The board is at its item limit (`{n}` from settings): the row is disabled. */
  full?: number;
  /** The item is already on this board. */
  hasItem?: boolean;
}

/** What the last save did; null while the person is still choosing. */
export type SaveSheetResult = 'saved' | 'duplicate' | 'error' | 'gone' | null;

/**
 * SaveSheet (component 69.19, prompt 60.4, resolution R2): one tap on a bookmark saves to the
 * suggested board and this sheet opens saying where, "Saved to {board}", with Change and Undo
 * (Undo lasts 4,000 ms). Change lists the boards, most recently used first, and the first row
 * creates one inline with a name and a room. A first-time person lands directly in the create
 * form, prefilled from the room. Duplicate board names are allowed (a helper notes it); saving
 * the same item twice says "Already on this board". A guest never sees a board list, only the
 * sign-in prompt. Offline disables every row with its reason. The sheet never has a public or
 * shared switch: sharing is B-05. The screen owns the data and the requests; this is the view.
 */
export function SaveSheet({
  visible,
  onClose,
  guest = false,
  offline = false,
  suggestedBoard,
  savedBoard,
  boards,
  result = null,
  roomOptions,
  defaultRoom,
  creating = false,
  boardLimitReached,
  onSave,
  onCreateBoard,
  onChange,
  onUndo,
  onRetry,
  onSignIn,
  onOpenBoards,
  undoMs = motion.toast,
  saveKey = '',
}: {
  visible: boolean;
  onClose: () => void;
  guest?: boolean;
  offline?: boolean;
  suggestedBoard?: BoardOption | null;
  /** The board the item was saved to, for "Saved to {board}". Defaults to the suggested board. */
  savedBoard?: BoardOption | null;
  boards: readonly BoardOption[];
  result?: SaveSheetResult;
  roomOptions: readonly SelectOption[];
  /** The room the first board starts with, "Bedroom": prefills the name and the Room field. */
  defaultRoom?: SelectOption;
  creating?: boolean;
  /** Number of boards when the person is at the limit `{n}`; undefined when there is room. */
  boardLimitReached?: number;
  onSave: (boardId: string) => void;
  onCreateBoard: (name: string, roomType: string | null) => void;
  onChange?: () => void;
  onUndo?: () => void;
  onRetry?: () => void;
  onSignIn?: () => void;
  onOpenBoards?: () => void;
  undoMs?: number;
  /** Changes with every save so the Undo window restarts. */
  saveKey?: string | number;
}) {
  const [view, setView] = useState<'auto' | 'choosing' | 'creating'>('auto');
  const [name, setName] = useState(defaultRoom?.label ?? '');
  const [room, setRoom] = useState<string | null>(defaultRoom?.value ?? null);
  const [touched, setTouched] = useState(false);
  const [wasVisible, setWasVisible] = useState(visible);
  const [expired, setExpired] = useState<string | null>(null);

  // A sheet that opens again starts fresh, with the first board named from the item's room
  // (state adjusted during render, the pattern ImageViewer uses).
  if (wasVisible !== visible) {
    setWasVisible(visible);
    if (visible) {
      setView('auto');
      setTouched(false);
      setName(defaultRoom?.label ?? '');
      setRoom(defaultRoom?.value ?? null);
    }
  }

  // A new save (from Change or the create form) shows its result again.
  const [lastKey, setLastKey] = useState(saveKey);
  if (lastKey !== saveKey) {
    setLastKey(saveKey);
    setView('auto');
  }

  const first = boards.length === 0;
  const auto: 'guest' | 'result' | 'creating' | 'choosing' = guest
    ? 'guest'
    : result
      ? 'result'
      : first
        ? 'creating'
        : 'choosing';
  const shown = guest ? 'guest' : view === 'auto' ? auto : view;

  // Undo is offered for 4,000 ms after a save (resolution R2). `saveKey` changes on every save.
  const stamp = `${saveKey}|${savedBoard?.id ?? suggestedBoard?.id ?? ''}`;
  useEffect(() => {
    if (result !== 'saved') return undefined;
    const t = setTimeout(() => setExpired(stamp), undoMs);
    return () => clearTimeout(t);
  }, [result, stamp, undoMs]);
  const undoOpen = expired !== stamp;

  const trimmed = name.trim();
  const nameError = touched && trimmed.length === 0 ? COPY['C04.nameEmpty'] : null;
  const sameName = boards.some((b) => b.name.trim().toLowerCase() === trimmed.toLowerCase());
  const title = shown === 'creating' && first ? COPY['C04.noBoards.title'] : COPY['C04.title'];

  const submit = () => {
    setTouched(true);
    if (trimmed.length === 0) return;
    onCreateBoard(trimmed, room);
  };

  const target = savedBoard ?? suggestedBoard ?? null;

  return (
    <BottomSheet visible={visible} onClose={onClose} title={title} dismissible={!creating}>
      <View style={styles.body}>
        {shown === 'guest' ? (
          <View style={styles.block}>
            <Text variant="body" tone="secondary">
              {COPY['C04.guest']}
            </Text>
            <Button label={COPY['C04.signIn']} onPress={onSignIn ?? (() => undefined)} />
          </View>
        ) : null}

        {offline && shown !== 'guest' ? (
          <Banner tone="warning" title={COPY['C04.offline.banner']} />
        ) : null}

        {shown === 'result' ? (
          <View style={styles.block} accessibilityLiveRegion="polite">
            {result === 'saved' ? (
              <>
                <Text variant="body">{fmt.savedTo(target?.name ?? '')}</Text>
                <View style={styles.actions}>
                  <Button
                    label={COPY['C04.change']}
                    variant="secondary"
                    size="md"
                    fullWidth={false}
                    onPress={() => {
                      onChange?.();
                      setView('choosing');
                    }}
                  />
                  {undoOpen ? (
                    <Button
                      label={COPY['C04.undo']}
                      variant="tertiary"
                      size="md"
                      fullWidth={false}
                      onPress={onUndo ?? (() => undefined)}
                    />
                  ) : null}
                </View>
              </>
            ) : null}
            {result === 'duplicate' ? (
              <>
                <Text variant="body">{COPY['C04.alreadyOnBoard']}</Text>
                <Button label={COPY['C04.done']} size="md" fullWidth={false} onPress={onClose} />
              </>
            ) : null}
            {result === 'error' ? (
              <>
                <Text variant="body" tone="danger">
                  {COPY['C04.saveFailed']}
                </Text>
                <Button
                  label={COPY['C04.tryAgain']}
                  variant="secondary"
                  size="md"
                  fullWidth={false}
                  onPress={onRetry ?? (() => undefined)}
                />
              </>
            ) : null}
            {result === 'gone' ? (
              <>
                <Text variant="body">{COPY['C04.itemGone']}</Text>
                <Button label={COPY['C04.done']} size="md" fullWidth={false} onPress={onClose} />
              </>
            ) : null}
          </View>
        ) : null}

        {shown === 'choosing' ? (
          <View style={styles.block}>
            {boardLimitReached !== undefined ? (
              <Banner
                tone="warning"
                title={fmt.boardLimit(boardLimitReached)}
                action={
                  onOpenBoards ? (
                    <Button
                      label={COPY['C04.openBoards']}
                      variant="tertiary"
                      size="sm"
                      fullWidth={false}
                      onPress={onOpenBoards}
                    />
                  ) : undefined
                }
              />
            ) : null}
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={COPY['C04.create']}
              accessibilityState={{ disabled: offline || boardLimitReached !== undefined }}
              disabled={offline || boardLimitReached !== undefined}
              onPress={() => setView('creating')}
              style={styles.createRow}
            >
              <View style={styles.plus}>
                <Plus
                  size={size.iconMd}
                  strokeWidth={size.iconStroke}
                  absoluteStrokeWidth
                  color={color.textPrimary}
                />
              </View>
              <Text variant="label">{COPY['C04.create']}</Text>
            </Pressable>
            {boards.map((b) => (
              <View key={b.id}>
                <BoardCard
                  variant="row"
                  name={b.name}
                  itemCount={b.itemCount}
                  roomLabel={b.roomLabel}
                  cover={b.cover}
                  thumbs={b.thumbs}
                  full={b.full}
                  saved={b.hasItem}
                  selected={b.id === suggestedBoard?.id && !b.hasItem}
                  onPress={offline ? undefined : () => onSave(b.id)}
                />
                {offline ? (
                  <Text variant="caption" tone="tertiary" style={styles.reason}>
                    {COPY['C04.offline.row']}
                  </Text>
                ) : null}
              </View>
            ))}
            <Text variant="caption" tone="tertiary">
              {COPY['C04.footer.private']}
            </Text>
          </View>
        ) : null}

        {shown === 'creating' ? (
          <View style={styles.block}>
            {first ? (
              <Text variant="body" tone="secondary">
                {COPY['C04.noBoards.body']}
              </Text>
            ) : null}
            <TextField
              label={COPY['C04.boardName']}
              value={name}
              onChangeText={setName}
              maxLength={60}
              showCounter
              error={nameError}
              helper={sameName && trimmed ? fmt.duplicateName(trimmed) : undefined}
            />
            <Select
              label={COPY['C04.room']}
              value={room}
              options={[...roomOptions]}
              onChange={setRoom}
              placeholder={COPY['C04.roomPlaceholder']}
              optional
            />
            <Text variant="caption" tone="tertiary">
              {COPY['C04.footer.private']}
            </Text>
            <Button
              label={COPY['C04.createAndSave']}
              loading={creating}
              loadingLabel={COPY['C04.creating']}
              disabled={offline}
              reason={offline ? COPY['C04.offline.row'] : undefined}
              onPress={submit}
            />
            {first ? (
              <Button label={COPY['C04.notNow']} variant="tertiary" onPress={onClose} />
            ) : (
              <Button
                label={COPY['C04.change']}
                variant="tertiary"
                onPress={() => setView('choosing')}
              />
            )}
          </View>
        ) : null}
      </View>
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  body: { gap: space[16] },
  block: { gap: space[12] },
  actions: { flexDirection: 'row', gap: space[8], flexWrap: 'wrap' },
  createRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space[12],
    minHeight: size.row,
    paddingHorizontal: space[8],
  },
  plus: {
    width: space[56],
    height: space[56],
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.tile,
    backgroundColor: color.bgSunken,
  },
  reason: { paddingHorizontal: space[8] },
});
