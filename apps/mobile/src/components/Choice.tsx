import { Check, Lock } from 'lucide-react-native';
import type { ReactNode } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, View } from 'react-native';
import { color, radius, size, space } from '@/theme';
import { Text } from './Text';

/** Checkbox (06 §12.14): 20 pt box; the whole row is the 44 pt target. Never pre-ticked for consent. */
export function Checkbox({
  label,
  checked,
  onChange,
  disabled,
  description,
}: {
  label: string;
  checked: boolean;
  onChange: (next: boolean) => void;
  disabled?: boolean;
  description?: string;
}) {
  return (
    <Pressable
      accessibilityRole="checkbox"
      accessibilityLabel={label}
      accessibilityState={{ checked, disabled }}
      disabled={disabled}
      onPress={() => onChange(!checked)}
      style={styles.row}
    >
      <View style={[styles.box, checked && styles.boxOn, disabled && styles.off]}>
        {checked ? <Check size={size.iconSm} strokeWidth={2} color={color.textOnAction} /> : null}
      </View>
      <View style={styles.texts}>
        <Text variant="body" tone={disabled ? 'tertiary' : 'primary'}>
          {label}
        </Text>
        {description ? (
          <Text variant="small" tone="tertiary">
            {description}
          </Text>
        ) : null}
      </View>
    </Pressable>
  );
}

/** Radio (06 §12.15): 20 pt circle with a 10 pt dot when selected. */
export function Radio({
  label,
  selected,
  onSelect,
  disabled,
}: {
  label: string;
  selected: boolean;
  onSelect: () => void;
  disabled?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="radio"
      accessibilityLabel={label}
      accessibilityState={{ checked: selected, disabled }}
      disabled={disabled}
      onPress={onSelect}
      style={styles.row}
    >
      <View style={[styles.circle, selected && styles.circleOn]}>
        {selected ? <View style={styles.dot} /> : null}
      </View>
      <Text variant="body" tone={disabled ? 'tertiary' : 'primary'} style={styles.texts}>
        {label}
      </Text>
    </Pressable>
  );
}

/** Choice card (06 §12.15 variant): full-width card for A-06 role and similar single choices. */
export function ChoiceCard({
  title,
  description,
  selected,
  onSelect,
  icon,
}: {
  title: string;
  description?: string;
  selected: boolean;
  onSelect: () => void;
  icon?: ReactNode;
}) {
  return (
    <Pressable
      accessibilityRole="radio"
      accessibilityLabel={description ? `${title}. ${description}` : title}
      accessibilityState={{ checked: selected }}
      onPress={onSelect}
      style={({ pressed }) => [
        styles.card,
        selected && styles.cardOn,
        pressed && !selected && styles.cardPressed,
      ]}
    >
      {icon}
      <View style={styles.texts}>
        <Text variant="label">{title}</Text>
        {description ? (
          <Text variant="small" tone="tertiary">
            {description}
          </Text>
        ) : null}
      </View>
      <View style={[styles.circle, selected && styles.circleOn]}>
        {selected ? <View style={styles.dot} /> : null}
      </View>
    </Pressable>
  );
}

/**
 * Switch (06 §12.16): 44 × 24 track. Acts immediately; `saving` shows a spinner in the knob;
 * `locked` keeps it on and disabled with the reason (security notices, SC-18).
 */
export function Switch({
  label,
  value,
  onChange,
  saving = false,
  locked = false,
  lockedReason = 'Always on for account security',
}: {
  label: string;
  value: boolean;
  onChange: (next: boolean) => void;
  saving?: boolean;
  locked?: boolean;
  lockedReason?: string;
}) {
  const on = locked || value;
  return (
    <Pressable
      accessibilityRole="switch"
      accessibilityLabel={label}
      accessibilityHint={locked ? lockedReason : undefined}
      accessibilityState={{ checked: on, disabled: locked || saving, busy: saving }}
      disabled={locked || saving}
      onPress={() => onChange(!value)}
      style={styles.switchRow}
    >
      <View style={styles.texts}>
        <Text variant="body">{label}</Text>
        {locked ? (
          <View style={styles.lockedRow}>
            <Lock
              size={size.iconSm}
              strokeWidth={size.iconStroke}
              absoluteStrokeWidth
              color={color.textTertiary}
            />
            <Text variant="small" tone="tertiary">
              {lockedReason}
            </Text>
          </View>
        ) : null}
      </View>
      <View style={[styles.track, on ? styles.trackOn : styles.trackOff, locked && styles.locked]}>
        <View style={[styles.knob, on ? styles.knobOn : styles.knobOff]}>
          {saving ? <ActivityIndicator size="small" color={color.textSecondary} /> : null}
        </View>
      </View>
    </Pressable>
  );
}

const KNOB = size.control;
const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: space[12], minHeight: size.target },
  texts: { flex: 1, gap: space[2] },
  box: {
    width: size.control,
    height: size.control,
    borderRadius: radius.xs,
    borderWidth: size.hairline,
    borderColor: color.borderControl,
    backgroundColor: color.surfaceRaised,
    alignItems: 'center',
    justifyContent: 'center',
  },
  boxOn: { backgroundColor: color.actionPrimary, borderColor: color.actionPrimary },
  off: { opacity: 0.5 },
  circle: {
    width: size.control,
    height: size.control,
    borderRadius: radius.ctl,
    borderWidth: size.hairline,
    borderColor: color.borderControl,
    backgroundColor: color.surfaceRaised,
    alignItems: 'center',
    justifyContent: 'center',
  },
  circleOn: { borderColor: color.borderSelected },
  dot: {
    width: size.control / 2,
    height: size.control / 2,
    borderRadius: radius.ctl,
    backgroundColor: color.actionPrimary,
  },
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space[12],
    padding: space[16],
    borderRadius: radius.card,
    borderWidth: size.hairline,
    borderColor: color.borderSubtle,
    backgroundColor: color.surfaceRaised,
  },
  cardOn: { borderColor: color.borderSelected, backgroundColor: color.surfaceSelected },
  cardPressed: { backgroundColor: color.bgSubtle },
  switchRow: { flexDirection: 'row', alignItems: 'center', gap: space[12], minHeight: size.row },
  lockedRow: { flexDirection: 'row', alignItems: 'center', gap: space[4] },
  track: {
    width: size.switchW,
    height: size.switchH,
    borderRadius: radius.ctl,
    justifyContent: 'center',
    paddingHorizontal: space[2],
  },
  trackOn: { backgroundColor: color.actionPrimary },
  trackOff: {
    backgroundColor: color.surfaceRaised,
    borderWidth: size.hairline,
    borderColor: color.borderControl,
  },
  locked: { opacity: 0.6 },
  knob: {
    width: KNOB,
    height: KNOB,
    borderRadius: radius.ctl,
    alignItems: 'center',
    justifyContent: 'center',
  },
  knobOn: { alignSelf: 'flex-end', backgroundColor: color.surfaceRaised },
  knobOff: { alignSelf: 'flex-start', backgroundColor: color.textTertiary },
});
