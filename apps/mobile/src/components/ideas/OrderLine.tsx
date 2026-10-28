import { Info } from 'lucide-react-native';
import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Button } from '@/components/Button';
import { BottomSheet } from '@/components/Overlays';
import { Text } from '@/components/Text';
import { formatTime } from '@/lib/dates';
import { color, size, space } from '@/theme';
import { IDEAS } from './copy';

/**
 * C-01 "How ideas are ordered" (tatva-canvas `ord()` and F4 `ordSheet`): one quiet link at the end
 * of the line above the grid, opening a sheet with the published sentence and "Done". The order
 * cannot be changed, so the sheet has no controls. Offline the line also says when the cached
 * page was loaded ("Last updated 8:40 pm").
 */
export function OrderLine({ updatedAt }: { updatedAt?: string | null }) {
  const [open, setOpen] = useState(false);
  return (
    <View style={styles.row}>
      {updatedAt ? (
        <Text variant="caption" tone="tertiary">
          {IDEAS.lastUpdated(formatTime(updatedAt))}
        </Text>
      ) : null}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={IDEAS.orderLink}
        onPress={() => setOpen(true)}
        style={({ pressed }) => [styles.link, pressed && styles.pressed]}
      >
        <Info
          size={size.iconSm}
          strokeWidth={size.iconStroke}
          absoluteStrokeWidth
          color={color.textLink}
        />
        <Text variant="small" tone="link">
          {IDEAS.orderLink}
        </Text>
      </Pressable>
      <BottomSheet
        visible={open}
        onClose={() => setOpen(false)}
        title={IDEAS.orderTitle}
        footer={<Button label={IDEAS.done} variant="secondary" onPress={() => setOpen(false)} />}
      >
        <Text variant="bodyLg">{IDEAS.orderBody}</Text>
      </BottomSheet>
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'flex-end',
    gap: space[12],
    paddingHorizontal: size.gutter,
    // The sheet tucks the line between the chips and the grid (margin -8 0 -12).
    marginTop: -space[8],
    marginBottom: -space[12],
  },
  link: { flexDirection: 'row', alignItems: 'center', gap: space[4], minHeight: size.target },
  pressed: { opacity: 0.7 },
});
