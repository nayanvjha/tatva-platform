import { Check, CircleAlert, Ellipsis, Lock, Redo2, Smartphone, Undo2 } from 'lucide-react-native';
import { ActivityIndicator, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { color, size, space } from '@/theme';
import { Button } from '../Button';
import { IconButton } from '../IconButton';
import { Text } from '../Text';
import { EDITOR } from './copy';

export type TopStatus =
  'Saving' | 'Saved' | 'Saved on this phone' | "Couldn't save. Retrying" | 'Read-only' | null;

/**
 * The B-04 top bar (prompt 62.1 LAYOUT 1): "Done" at the start, the board name over the save
 * status in the middle, Undo, Redo and "More options" at the end. The status is a polite live
 * region (prompt 62.1 ACCESSIBILITY). Read-only (a suspended owner) shows the lock and no Undo or
 * Redo.
 */
export function EditorTopBar({
  name,
  status,
  canUndo,
  canRedo,
  readOnly = false,
  onDone,
  onUndo,
  onRedo,
  onMore,
}: {
  name: string;
  status: TopStatus;
  canUndo: boolean;
  canRedo: boolean;
  readOnly?: boolean;
  onDone: () => void;
  onUndo: () => void;
  onRedo: () => void;
  onMore: () => void;
}) {
  const insets = useSafeAreaInsets();
  const line = readOnly ? EDITOR.readOnly : status;
  const danger = line === EDITOR.couldNotSave;
  return (
    <View style={[styles.bar, { paddingTop: insets.top }]}>
      <View style={styles.row}>
        <Button
          variant="tertiary"
          size="sm"
          fullWidth={false}
          label={EDITOR.done}
          onPress={onDone}
        />
        <View
          style={styles.middle}
          accessible
          accessibilityLiveRegion="polite"
          accessibilityLabel={line ? `${name}. ${line}.` : name}
        >
          <Text variant="label" numberOfLines={1} style={styles.centre}>
            {name}
          </Text>
          {line ? (
            <View style={styles.status} testID="save-status">
              <StatusIcon line={line} />
              <Text variant="caption" tone={danger ? 'danger' : 'tertiary'} numberOfLines={1}>
                {line}
              </Text>
            </View>
          ) : null}
        </View>
        {readOnly ? null : (
          <>
            <IconButton icon={Undo2} label={EDITOR.undo} onPress={onUndo} disabled={!canUndo} />
            <IconButton icon={Redo2} label={EDITOR.redo} onPress={onRedo} disabled={!canRedo} />
          </>
        )}
        <IconButton icon={Ellipsis} label={EDITOR.moreOptions} onPress={onMore} />
      </View>
    </View>
  );
}

function StatusIcon({ line }: { line: string }) {
  const s = size.iconSm;
  if (line === EDITOR.saving) return <ActivityIndicator size="small" color={color.textTertiary} />;
  if (line === EDITOR.saved)
    return <Check size={s} strokeWidth={size.iconStroke} color={color.textTertiary} />;
  if (line === EDITOR.savedOnPhone)
    return <Smartphone size={s} strokeWidth={size.iconStroke} color={color.textTertiary} />;
  if (line === EDITOR.readOnly)
    return <Lock size={s} strokeWidth={size.iconStroke} color={color.textTertiary} />;
  return <CircleAlert size={s} strokeWidth={size.iconStroke} color={color.dangerText} />;
}

const styles = StyleSheet.create({
  bar: {
    backgroundColor: color.surfaceRaised,
    borderBottomWidth: size.hairline,
    borderBottomColor: color.borderSubtle,
  },
  row: {
    minHeight: size.appBar,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: space[4],
    gap: space[4],
  },
  middle: { flex: 1, alignItems: 'center' },
  centre: { textAlign: 'center' },
  status: { flexDirection: 'row', alignItems: 'center', gap: space[4] },
});
