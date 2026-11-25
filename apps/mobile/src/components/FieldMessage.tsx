import { Icon } from '@tatva/icons/native';
import { StyleSheet, View } from 'react-native';
import { color, space } from '@/theme';
import { Text } from './Text';

/** Inline error under a field: icon + text, announced to screen readers (06 §12.1 error state). */
export function FieldMessage({ message, nativeID }: { message: string; nativeID?: string }) {
  return (
    <View
      style={styles.row}
      accessibilityLiveRegion="polite"
      accessibilityRole="alert"
      nativeID={nativeID}
    >
      <Icon name="status-attention" size={16} color={color.dangerText} />
      <Text variant="small" tone="danger" style={styles.text}>
        {message}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', gap: space[8], alignItems: 'flex-start' },
  text: { flex: 1 },
});
