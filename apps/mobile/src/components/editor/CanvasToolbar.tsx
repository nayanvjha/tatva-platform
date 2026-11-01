import type { LucideIcon } from 'lucide-react-native';
import { Pressable, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { canvasColor, color, size, space } from '@/theme';
import { Text } from '../Text';
import { EDITOR } from './copy';

export interface Tool {
  key: string;
  label: string;
  icon: LucideIcon;
  onPress: () => void;
  disabled?: boolean;
  /** The tool whose sheet is open: bronze (prompt 62.1 COLOUR). */
  active?: boolean;
}

/**
 * CanvasToolbar (component 69, prompt 62.1): white, hairline top, equal-width tools with the icon
 * over a label that is never hidden (not even at 360 wide), each at least 44 by 44 with 8 between.
 * Four tools with nothing selected (Add, Note, Colour, Text; "Photo" waits for the photo policy,
 * D-A4-10) and six with an item selected. The row is one accessible toolbar, "Board tools".
 */
export function CanvasToolbar({ tools }: { tools: Tool[] }) {
  const insets = useSafeAreaInsets();
  return (
    <View
      testID="canvas-toolbar"
      accessibilityRole="toolbar"
      accessibilityLabel={EDITOR.boardTools}
      style={[styles.bar, { paddingBottom: insets.bottom + space[8] }]}
    >
      {tools.map((t) => {
        const tint = t.disabled
          ? color.textDisabled
          : t.active
            ? canvasColor.selection
            : color.textPrimary;
        const Icon = t.icon;
        return (
          <Pressable
            key={t.key}
            testID={`tool-${t.key}`}
            accessibilityRole="button"
            accessibilityLabel={t.label}
            accessibilityState={{ disabled: Boolean(t.disabled), selected: Boolean(t.active) }}
            disabled={t.disabled}
            onPress={t.onPress}
            style={styles.tool}
          >
            <Icon
              size={size.iconLg}
              strokeWidth={size.iconStroke}
              absoluteStrokeWidth
              color={tint}
            />
            <Text
              variant="caption"
              numberOfLines={1}
              style={{ color: t.disabled ? color.textTertiary : tint }}
            >
              {t.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  bar: {
    flexDirection: 'row',
    gap: space[8],
    paddingTop: space[8],
    paddingHorizontal: space[8],
    backgroundColor: color.surfaceRaised,
    borderTopWidth: size.hairline,
    borderTopColor: color.borderSubtle,
  },
  tool: {
    flex: 1,
    minHeight: size.target,
    minWidth: size.target,
    alignItems: 'center',
    justifyContent: 'center',
    gap: space[2],
  },
});
