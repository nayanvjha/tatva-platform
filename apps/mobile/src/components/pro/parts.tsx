import { Check, CircleDashed, X, type LucideIcon } from 'lucide-react-native';
import { useEffect, useState, type ReactNode } from 'react';
import {
  Pressable,
  StyleSheet,
  useWindowDimensions,
  View,
  type DimensionValue,
} from 'react-native';
import { color, FONT, radius, size, space } from '@/theme';
import { Button } from '../Button';
import { Card, ListRow } from '../Display';
import { Text } from '../Text';

/**
 * Category tile (pro-onboarding x-tile): two columns, at least 64 high, radius 12, raised with a
 * subtle border; icon 20 in secondary ink. Selected is a 2 pt bronze border, the subtle bronze
 * fill, weight 500 and a 16 tick top right, so selection is never colour alone.
 */
export function CategoryTile({
  label,
  icon: Icon,
  selected,
  multi = false,
  disabled = false,
  onPress,
}: {
  label: string;
  icon?: LucideIcon;
  selected: boolean;
  multi?: boolean;
  disabled?: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole={multi ? 'checkbox' : 'radio'}
      accessibilityLabel={label}
      accessibilityState={{ checked: selected, disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [styles.tile, selected && styles.tileOn, pressed && styles.pressed]}
    >
      {Icon ? (
        <Icon
          size={size.iconMd}
          strokeWidth={size.iconStroke}
          absoluteStrokeWidth
          color={color.textSecondary}
        />
      ) : null}
      <Text variant="body" style={[styles.flex, selected && styles.medium]}>
        {label}
      </Text>
      {selected ? (
        <View style={styles.tick}>
          <Check size={size.iconSm} strokeWidth={2} color={color.actionPrimary} />
        </View>
      ) : null}
    </Pressable>
  );
}

/** Two-column tile grid; one column when the text is very large (sheet decision, 200%). */
export function TileGrid({
  children,
  label,
  multi,
}: {
  children: ReactNode;
  label: string;
  multi?: boolean;
}) {
  return (
    <View
      accessibilityRole={multi ? undefined : 'radiogroup'}
      accessibilityLabel={label}
      style={styles.grid}
    >
      {children}
    </View>
  );
}

/**
 * One cell of the tile grid: half the width less half the gap; the full width from a font scale
 * of 1.5 so single words such as "Contractor" never break (pro-onboarding, Text at 200%).
 */
export function TileCell({ children }: { children: ReactNode }) {
  const { fontScale } = useWindowDimensions();
  return (
    <View testID="tile-cell" style={fontScale >= 1.5 ? styles.cellFull : styles.cell}>
      {children}
    </View>
  );
}

/**
 * Service chip (pro-onboarding x-schip): a toggle button 44 high; selected is a leading tick, a
 * bronze border and the soft fill. The label wraps to two lines at most.
 */
export function ServiceChip({
  label,
  selected,
  disabled = false,
  onPress,
}: {
  label: string;
  selected: boolean;
  disabled?: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={selected ? `${label}, selected` : label}
      accessibilityState={{ selected, disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [styles.chip, selected && styles.chipOn, pressed && styles.pressed]}
    >
      {selected ? <Check size={size.iconSm} strokeWidth={2} color={color.actionPrimary} /> : null}
      <Text variant="label" numberOfLines={2} style={styles.chipText}>
        {label}
      </Text>
    </Pressable>
  );
}

/**
 * A chosen item as a removable chip, 44 high, two lines at most (P-02 other categories, P-03
 * localities). The whole chip is the "Remove {name}" button.
 */
export function SelectedChip({
  label,
  onRemove,
  disabled = false,
}: {
  label: string;
  onRemove: () => void;
  disabled?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Remove ${label}`}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onRemove}
      style={({ pressed }) => [styles.chip, styles.chipOn, pressed && styles.pressed]}
    >
      <Text variant="label" numberOfLines={2} style={styles.chipText}>
        {label}
      </Text>
      <X size={size.iconSm} strokeWidth={size.iconStroke} color={color.textSecondary} />
    </Pressable>
  );
}

/**
 * A 56 row with a trailing 20 checkbox (P-03 localities, "All of Gurugram"); the title is weight
 * 500 when ticked. The whole row is the target.
 */
export function CheckRow({
  label,
  checked,
  disabled = false,
  onPress,
}: {
  label: string;
  checked: boolean;
  disabled?: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="checkbox"
      accessibilityLabel={label}
      accessibilityState={{ checked, disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [styles.checkRow, pressed && styles.rowPressed]}
    >
      <Text variant="body" style={[styles.flex, checked && styles.medium]}>
        {label}
      </Text>
      <View style={[styles.box, checked && styles.boxOn]}>
        {checked ? <Check size={size.iconSm} strokeWidth={2} color={color.textOnAction} /> : null}
      </View>
    </Pressable>
  );
}

/** A link-styled text action, 44 high (Why we ask, Clear all, Edit, Open portfolio). */
export function LinkAction({
  label,
  onPress,
  disabled = false,
  accessibilityLabel,
  icon: Icon,
}: {
  label: string;
  onPress: () => void;
  disabled?: boolean;
  accessibilityLabel?: string;
  icon?: LucideIcon;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={styles.link}
    >
      <Text variant="label" style={{ color: disabled ? color.textDisabled : color.textLink }}>
        {label}
      </Text>
      {Icon ? (
        <Icon
          size={size.iconSm}
          strokeWidth={size.iconStroke}
          color={disabled ? color.textDisabled : color.textLink}
        />
      ) : null}
    </Pressable>
  );
}

/** A message line with an icon in a status tone (pro-onboarding x-msg). */
export function ToneLine({
  icon: Icon,
  text,
  tone = 'warning',
}: {
  icon: LucideIcon;
  text: string;
  tone?: 'warning' | 'danger' | 'neutral';
}) {
  const ink =
    tone === 'warning'
      ? color.warningText
      : tone === 'danger'
        ? color.dangerText
        : color.textTertiary;
  return (
    <View style={styles.toneLine} accessibilityLiveRegion="polite" accessibilityRole="text">
      <View style={styles.toneIcon}>
        <Icon size={size.iconSm} strokeWidth={size.iconStroke} color={ink} />
      </View>
      <Text variant="caption" style={[styles.flex, { color: ink }]}>
        {text}
      </Text>
    </View>
  );
}

/**
 * "You're using Tatva as a homeowner." (pro-onboarding roleCard): replaces the content and
 * carries the only primary action; one tap switches and the step reloads.
 */
export function RoleCard({
  onSwitch,
  switching,
  error,
}: {
  onSwitch: () => void;
  switching: boolean;
  error?: string | null;
}) {
  return (
    <Card>
      <Text variant="title3" accessibilityRole="header">
        You&apos;re using Tatva as a homeowner.
      </Text>
      <Text variant="small" tone="secondary">
        Switch to your professional profile to continue.
      </Text>
      <Button
        label="Switch to professional"
        size="md"
        loading={switching}
        loadingLabel="Switching"
        onPress={onSwitch}
      />
      {error ? (
        <Text variant="small" tone="danger" accessibilityRole="alert">
          {error}
        </Text>
      ) : null}
    </Card>
  );
}

/**
 * Named missing items (pro-profile x-finish): "Finish your profile" on P-12, "Still to add" on
 * P-07. No counter, no percentage; each row goes to its fix, or says when it arrives.
 */
export function FinishList({
  title,
  eyebrow = false,
  line,
  items,
  card = false,
}: {
  title: string;
  eyebrow?: boolean;
  line?: string;
  items: { label: string; onPress?: () => void; later?: string }[];
  card?: boolean;
}) {
  return (
    <View
      accessibilityRole="list"
      accessibilityLabel={title}
      style={[styles.finish, card && styles.finishCard]}
    >
      <View style={styles.finishHead}>
        <Text variant={eyebrow ? 'eyebrow' : 'label'} accessibilityRole="header">
          {title}
        </Text>
        {line ? (
          <Text variant="caption" tone="tertiary">
            {line}
          </Text>
        ) : null}
      </View>
      {items.map((i) => (
        <ListRow
          key={i.label}
          dense
          icon={CircleDashed}
          title={i.label}
          supporting={i.later}
          onPress={i.onPress}
        />
      ))}
    </View>
  );
}

/** A dashed box with one link (P-07 empty Work and About). */
export function DashedBox({ children }: { children: ReactNode }) {
  return <View style={styles.dashed}>{children}</View>;
}

/** A static block on the sunken ground, shown after 300 ms like the kit Skeleton. */
export function Bone({
  width = '100%',
  height,
  round = false,
}: {
  width?: DimensionValue;
  height: number;
  round?: boolean;
}) {
  return (
    <View style={[styles.bone, { width, height, borderRadius: round ? radius.ctl : radius.xs }]} />
  );
}

/** Holds skeleton bones back for 300 ms so fast loads never flash; labelled for readers. */
export function Bones({ label = 'Loading', children }: { label?: string; children: ReactNode }) {
  const [shown, setShown] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setShown(true), 300);
    return () => clearTimeout(t);
  }, []);
  return (
    <View accessibilityLabel={label} accessibilityState={{ busy: true }} style={styles.bones}>
      {shown ? (
        <View
          importantForAccessibility="no-hide-descendants"
          accessibilityElementsHidden
          style={styles.bones}
        >
          {children}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  medium: { fontFamily: FONT.textMedium },
  pressed: { transform: [{ scale: 0.98 }] },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: space[8] },
  cell: { width: '48.5%', flexGrow: 1 },
  cellFull: { width: '100%' },
  tile: {
    minHeight: space[64],
    flexDirection: 'row',
    alignItems: 'center',
    gap: space[12],
    borderWidth: size.hairline,
    borderColor: color.borderSubtle,
    borderRadius: radius.tile,
    backgroundColor: color.surfaceRaised,
    paddingVertical: space[12],
    paddingLeft: space[12],
    paddingRight: space[24],
  },
  // Selected: 2 pt bronze border; the padding gives back the extra point so nothing shifts.
  tileOn: {
    borderWidth: size.indicator,
    borderColor: color.borderSelected,
    // brand-subtle (the kit tile's "action-subtle" fill).
    backgroundColor: color.actionTertiaryBgHover,
    paddingVertical: space[12] - size.hairline,
    paddingLeft: space[12] - size.hairline,
  },
  tick: { position: 'absolute', top: space[4] + space[2], right: space[4] + space[2] },
  chip: {
    minHeight: size.target,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space[8],
    paddingVertical: space[12],
    paddingHorizontal: space[16],
    borderRadius: radius.ctl,
    borderWidth: size.hairline,
    borderColor: color.borderDefault,
    backgroundColor: color.surfaceRaised,
    maxWidth: '100%',
  },
  chipOn: { backgroundColor: color.surfaceSelected, borderColor: color.borderSelected },
  chipText: { flexShrink: 1, color: color.textPrimary },
  checkRow: {
    minHeight: size.row,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space[12],
    paddingVertical: space[8],
  },
  rowPressed: { backgroundColor: color.bgSubtle },
  box: {
    width: size.control,
    height: size.control,
    borderRadius: radius.xs,
    borderWidth: size.hairline * 2,
    borderColor: color.borderControl,
    alignItems: 'center',
    justifyContent: 'center',
  },
  boxOn: { backgroundColor: color.actionPrimary, borderColor: color.actionPrimary },
  link: {
    minHeight: size.target,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space[8],
    alignSelf: 'flex-start',
  },
  toneLine: { flexDirection: 'row', gap: space[8], alignItems: 'flex-start' },
  toneIcon: { paddingTop: space[2] },
  finish: {
    borderWidth: size.hairline,
    borderColor: color.borderSubtle,
    borderRadius: radius.tile,
    paddingTop: space[12],
    paddingHorizontal: space[16],
    paddingBottom: space[4],
  },
  finishCard: { backgroundColor: color.surfaceCard, paddingTop: space[8] },
  finishHead: { gap: space[2], paddingBottom: space[4] },
  dashed: {
    borderWidth: size.hairline,
    borderStyle: 'dashed',
    borderColor: color.borderControl,
    borderRadius: radius.tile,
    padding: space[16],
    gap: space[4],
    alignItems: 'flex-start',
  },
  bone: { backgroundColor: color.bgSunken },
  bones: { gap: space[12] },
});
