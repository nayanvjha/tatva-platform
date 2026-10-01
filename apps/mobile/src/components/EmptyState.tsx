import type { LucideIcon } from 'lucide-react-native';
import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { color, radius, size, space } from '@/theme';
import { Text } from './Text';

/** 06 §12.36: icon in a 64 pt circle, title-2, one line of body, at most one action. */
export function EmptyState({
  icon: Icon,
  title,
  body,
  action,
  tone = 'neutral',
}: {
  icon: LucideIcon;
  title: string;
  body: string;
  action?: ReactNode;
  tone?: 'neutral' | 'danger';
}) {
  return (
    <View style={styles.root}>
      <View
        style={styles.icon}
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
      >
        <Icon
          size={size.iconLg}
          strokeWidth={size.iconStroke}
          absoluteStrokeWidth
          color={tone === 'danger' ? color.dangerText : color.textSecondary}
        />
      </View>
      <Text variant="title2" accessibilityRole="header">
        {title}
      </Text>
      <Text variant="body" tone="secondary">
        {body}
      </Text>
      {action && <View style={styles.action}>{action}</View>}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { gap: space[12], maxWidth: size.readingMax, width: '100%' },
  icon: {
    width: size.emptyIconCircle,
    height: size.emptyIconCircle,
    borderRadius: radius.ctl,
    backgroundColor: color.surfaceRaised,
    borderWidth: size.hairline,
    borderColor: color.borderSubtle,
    alignItems: 'center',
    justifyContent: 'center',
  },
  action: { marginTop: space[8] },
});
