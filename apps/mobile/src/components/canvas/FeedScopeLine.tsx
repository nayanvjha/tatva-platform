import { StyleSheet, View } from 'react-native';
import { Button } from '@/components/Button';
import { Text } from '@/components/Text';
import { space } from '@/theme';
import { PREFS } from './prefs-copy';

/**
 * MB-7 "Why these" (prompt 08 sections 5.2 and 9): one line above the chips, never a banner. With
 * the filter on: "Because you chose {labels}" and "Show everything". After "Show everything":
 * "Showing everything" and "Use my preferences". On a thin first page the server widened:
 * "Showing everything: not enough {label} ideas yet".
 */
export function FeedScopeLine({
  labels,
  showingEverything,
  widened,
  onShowEverything,
  onUseMine,
  onEdit,
}: {
  labels: readonly string[];
  showingEverything: boolean;
  widened: boolean;
  onShowEverything: () => void;
  onUseMine: () => void;
  /** TC-6a (D-TC-94): "Edit interests" opens ST-05 while the community is on. */
  onEdit?: () => void;
}) {
  if (labels.length === 0) return null;
  if (widened && !showingEverything) {
    return (
      <View style={line.row} testID="feed-scope-line">
        <Text variant="small" tone="secondary" style={line.text}>
          {PREFS.widened(labels[0]!)}
        </Text>
        {onEdit ? <Button label={PREFS.editInterests} variant="tertiary" onPress={onEdit} /> : null}
      </View>
    );
  }
  return (
    <View style={line.row} testID="feed-scope-line">
      <Text variant="small" tone="secondary" style={line.text} numberOfLines={2}>
        {showingEverything ? PREFS.showingEverything : PREFS.because([...labels])}
      </Text>
      <Button
        label={showingEverything ? PREFS.useMine : PREFS.showEverything}
        variant="tertiary"
        onPress={showingEverything ? onUseMine : onShowEverything}
      />
      {onEdit ? <Button label={PREFS.editInterests} variant="tertiary" onPress={onEdit} /> : null}
    </View>
  );
}

const line = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: space[8] },
  text: { flex: 1 },
});
