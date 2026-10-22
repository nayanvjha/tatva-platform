import { StyleSheet, View } from 'react-native';
import { color, size, space } from '@/theme';
import { Button } from '../Button';
import { BottomSheet } from '../Overlays';
import { Text } from '../Text';
import { ORDERING } from './copy';

/**
 * "How results are ordered" (H-30, H-31, DISCOVERY-004): the server's `ordering_explained`, one
 * ruled line per rule, the no-payment line last in weight 500. The user cannot change the order.
 * Without the server text the app does not invent one ("Ordering sheet, text missing").
 */
export function OrderingSheet({
  visible,
  onClose,
  text,
}: {
  visible: boolean;
  onClose: () => void;
  text: string | null;
}) {
  const lines = text ? text.split('\n').filter(Boolean) : [];
  return (
    <BottomSheet
      visible={visible}
      onClose={onClose}
      title={ORDERING.title}
      tabletPanel
      footer={<Button label={ORDERING.close} variant="secondary" onPress={onClose} />}
    >
      {lines.length === 0 ? (
        <Text variant="body">{ORDERING.missing}</Text>
      ) : (
        <View>
          {lines.map((line, i) => (
            <View key={line} style={[styles.line, i === lines.length - 1 && styles.last]}>
              <Text variant="body" style={i === lines.length - 1 ? styles.strong : undefined}>
                {line}
              </Text>
            </View>
          ))}
        </View>
      )}
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  line: {
    paddingVertical: space[12],
    borderBottomWidth: size.hairline,
    borderBottomColor: color.borderSubtle,
  },
  last: { borderBottomWidth: 0 },
  strong: { fontWeight: '500' },
});
