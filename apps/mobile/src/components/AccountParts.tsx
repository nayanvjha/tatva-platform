import { ChevronRight, ExternalLink } from 'lucide-react-native';
import { Children, Fragment, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { color, size, space } from '@/theme';
import { Text } from './Text';

/**
 * A-09 group (account sheet x-grp): an eyebrow heading, then rows on the page ground ruled by
 * hairlines above, between and below, with no card fill. An optional caption sits under the rows
 * ("Your public link works once you're verified.").
 */
export function RowGroup({
  title,
  note,
  children,
}: {
  title?: string;
  note?: string;
  children: ReactNode;
}) {
  const rows = Children.toArray(children).filter(Boolean);
  return (
    <View style={styles.group}>
      {title ? (
        <Text variant="eyebrow" tone="tertiary" accessibilityRole="header">
          {title}
        </Text>
      ) : null}
      <View style={styles.rows}>
        {rows.map((row, i) => (
          <Fragment key={i}>
            {i > 0 ? <View style={styles.rule} /> : null}
            {row}
          </Fragment>
        ))}
      </View>
      {note ? (
        <Text variant="caption" tone="tertiary" style={styles.note}>
          {note}
        </Text>
      ) : null}
    </View>
  );
}

/** Trailing slot for a value row that also navigates (kit listrow value with chevron: true). */
export function ValueChevron({ value, dense = false }: { value: ReactNode; dense?: boolean }) {
  return (
    <View style={styles.trail}>
      {typeof value === 'string' ? (
        <Text variant="small" tone="tertiary">
          {value}
        </Text>
      ) : (
        value
      )}
      <ChevronRight
        size={dense ? size.iconSm : size.iconMd}
        strokeWidth={size.iconStroke}
        absoluteStrokeWidth
        color={color.textTertiary}
      />
    </View>
  );
}

/** Trailing icon for a row that leaves the app for the Tatva website. */
export function ExternalMark() {
  return (
    <ExternalLink
      size={size.iconMd}
      strokeWidth={size.iconStroke}
      absoluteStrokeWidth
      color={color.textTertiary}
    />
  );
}

const styles = StyleSheet.create({
  group: { gap: space[4] },
  rows: {
    borderTopWidth: size.hairline,
    borderBottomWidth: size.hairline,
    borderColor: color.borderSubtle,
  },
  rule: { height: size.hairline, backgroundColor: color.borderSubtle },
  note: { paddingTop: space[8] },
  trail: { flexDirection: 'row', alignItems: 'center', gap: space[8] },
});
