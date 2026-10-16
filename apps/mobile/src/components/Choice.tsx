import { Check, Lock, Minus } from 'lucide-react-native';
import type { ReactNode } from 'react';
import {
  ActivityIndicator,
  Image,
  Pressable,
  StyleSheet,
  View,
  type ImageSourcePropType,
} from 'react-native';
import { color, FONT, radius, size, space } from '@/theme';
import { FieldMessage } from './FieldMessage';
import { Text } from './Text';

/** The reason line under a disabled control (kit k-reason-line: caption, tertiary). */
function Reason({ text }: { text?: string }) {
  return text ? (
    <Text variant="caption" tone="tertiary">
      {text}
    </Text>
  ) : null;
}

/**
 * Checkbox (06 §12.14, kit 40.8): 20 pt box; the whole row is the 44 pt target. Never pre-ticked
 * for consent. `checked="mixed"` is the indeterminate state (a minus); pressing it checks all.
 * Disabled draws the subtle box and disabled ink and says why with `reason`.
 */
export function Checkbox({
  label,
  checked,
  onChange,
  disabled,
  description,
  reason,
}: {
  label: string;
  checked: boolean | 'mixed';
  onChange: (next: boolean) => void;
  disabled?: boolean;
  description?: string;
  reason?: string;
}) {
  const on = checked !== false;
  return (
    <View>
      <Pressable
        accessibilityRole="checkbox"
        accessibilityLabel={label}
        accessibilityHint={disabled ? reason : undefined}
        accessibilityState={{ checked, disabled }}
        disabled={disabled}
        onPress={() => onChange(checked !== true)}
        style={({ pressed }) => [
          styles.row,
          !!description && styles.rowTop,
          pressed && styles.rowPressed,
        ]}
      >
        <View style={[styles.box, on && styles.boxOn, disabled && styles.controlOff]}>
          {on && !disabled ? (
            checked === 'mixed' ? (
              <Minus size={size.iconSm} strokeWidth={2} color={color.textOnAction} />
            ) : (
              <Check size={size.iconSm} strokeWidth={2} color={color.textOnAction} />
            )
          ) : null}
        </View>
        <View style={styles.texts}>
          <Text variant="body" style={disabled ? styles.inkOff : undefined}>
            {label}
          </Text>
          {description ? (
            <Text variant="caption" tone="tertiary">
              {description}
            </Text>
          ) : null}
        </View>
      </Pressable>
      {disabled ? <Reason text={reason} /> : null}
    </View>
  );
}

function RadioMark({ selected, disabled }: { selected: boolean; disabled?: boolean }) {
  return (
    <View style={[styles.circle, selected && styles.circleOn, disabled && styles.controlOff]}>
      {selected ? <View style={[styles.dot, disabled && styles.dotOff]} /> : null}
    </View>
  );
}

/**
 * Radio (06 §12.15, kit 40.9): 20 pt circle; selected is a 2 pt bronze ring with a 10 pt dot.
 * `description` is the caption under the label (kit opt `sub`); `trailing` sits at the row end,
 * for example a StatusPill (A-07 role rows, 56 high).
 */
export function Radio({
  label,
  selected,
  onSelect,
  disabled,
  reason,
  description,
  trailing,
}: {
  label: string;
  selected: boolean;
  onSelect: () => void;
  disabled?: boolean;
  reason?: string;
  description?: string;
  trailing?: ReactNode;
}) {
  return (
    <View>
      <Pressable
        accessibilityRole="radio"
        accessibilityLabel={label}
        accessibilityHint={disabled ? reason : undefined}
        accessibilityState={{ checked: selected, disabled }}
        disabled={disabled}
        onPress={onSelect}
        style={({ pressed }) => [
          styles.row,
          !!description && styles.rowTall,
          pressed && styles.rowPressed,
        ]}
      >
        <RadioMark selected={selected} disabled={disabled} />
        {description ? (
          <View style={styles.texts}>
            <Text variant="body" style={disabled ? styles.inkOff : undefined}>
              {label}
            </Text>
            <Text variant="caption" tone="tertiary">
              {description}
            </Text>
          </View>
        ) : (
          <Text variant="body" style={[styles.texts, disabled ? styles.inkOff : undefined]}>
            {label}
          </Text>
        )}
        {trailing}
      </Pressable>
      {disabled ? <Reason text={reason} /> : null}
    </View>
  );
}

/**
 * ChoiceCard (06 §12.15 variant, kit 40.9): full-width card for single choices such as A-06.
 * Selected: bronze border, soft bronze fill and the 2 pt radio ring. `image` is the picture
 * variant for the A-06 photographic panels: a decorative 4:5 photograph above the label (the
 * label carries the meaning). Disabled greys the text and says why with `reason`.
 */
export function ChoiceCard({
  title,
  description,
  selected,
  onSelect,
  icon,
  image,
  disabled = false,
  reason,
}: {
  title: string;
  description?: string;
  selected: boolean;
  onSelect: () => void;
  icon?: ReactNode;
  image?: ImageSourcePropType;
  disabled?: boolean;
  reason?: string;
}) {
  const texts = (
    <View style={styles.texts}>
      <Text variant="label" style={[styles.cardTitle, disabled && styles.inkOff]}>
        {title}
      </Text>
      {description ? (
        <Text
          variant="small"
          style={{
            color: disabled
              ? color.textDisabled
              : selected
                ? color.textSecondary
                : color.textTertiary,
          }}
        >
          {description}
        </Text>
      ) : null}
    </View>
  );
  return (
    <View style={image ? styles.pictureWrap : undefined}>
      <Pressable
        accessibilityRole="radio"
        accessibilityLabel={description ? `${title}. ${description}` : title}
        accessibilityHint={disabled ? reason : undefined}
        accessibilityState={{ checked: selected, disabled }}
        disabled={disabled}
        onPress={onSelect}
        style={({ pressed }) => [
          styles.card,
          !!image && styles.picture,
          selected && styles.cardOn,
          pressed && !selected && styles.cardPressed,
        ]}
      >
        {image ? (
          <>
            <Image
              source={image}
              style={styles.pictureImage}
              resizeMode="cover"
              accessibilityIgnoresInvertColors
              accessible={false}
            />
            <View style={styles.pictureFoot}>
              {texts}
              <RadioMark selected={selected} disabled={disabled} />
            </View>
          </>
        ) : (
          <>
            {icon}
            {texts}
            <RadioMark selected={selected} disabled={disabled} />
          </>
        )}
      </Pressable>
      {disabled ? <Reason text={reason} /> : null}
    </View>
  );
}

/**
 * Switch (06 §12.16, kit 40.10): 44 × 24 track. Acts immediately; `saving` shows a spinner in
 * the knob; `locked` keeps it on and disabled with the reason (security notices, SC-18);
 * `disabled` draws the subtle track and says why; `error` is the inline failure under the row.
 */
export function Switch({
  label,
  value,
  onChange,
  saving = false,
  locked = false,
  lockedReason = 'Always on for account security',
  disabled = false,
  disabledReason,
  error,
}: {
  label: string;
  value: boolean;
  onChange: (next: boolean) => void;
  saving?: boolean;
  locked?: boolean;
  lockedReason?: string;
  disabled?: boolean;
  disabledReason?: string;
  error?: string | null;
}) {
  const on = locked || value;
  const off = locked || saving || disabled;
  return (
    <View>
      <Pressable
        accessibilityRole="switch"
        accessibilityLabel={label}
        accessibilityHint={locked ? lockedReason : disabled ? disabledReason : undefined}
        accessibilityState={{ checked: on, disabled: off, busy: saving }}
        disabled={off}
        onPress={() => onChange(!value)}
        style={({ pressed }) => [styles.switchRow, pressed && styles.rowPressed]}
      >
        <View style={styles.texts}>
          <Text variant="body" style={disabled ? styles.inkOff : undefined}>
            {label}
          </Text>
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
          ) : disabled && disabledReason ? (
            <Text variant="small" tone="tertiary">
              {disabledReason}
            </Text>
          ) : null}
        </View>
        <View
          style={[
            styles.track,
            on ? styles.trackOn : styles.trackOff,
            locked && styles.locked,
            disabled && !locked && styles.trackDisabled,
          ]}
        >
          <View
            style={[
              styles.knob,
              on ? styles.knobOn : styles.knobOff,
              disabled && !locked && styles.knobDisabled,
            ]}
          >
            {saving ? <ActivityIndicator size="small" color={color.textSecondary} /> : null}
          </View>
        </View>
      </Pressable>
      {error ? <FieldMessage message={error} /> : null}
    </View>
  );
}

const KNOB = size.control;
const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: space[12], minHeight: size.target },
  rowTop: { alignItems: 'flex-start', paddingVertical: space[12] },
  rowTall: { minHeight: size.row },
  rowPressed: { backgroundColor: color.bgSubtle },
  texts: { flex: 1, gap: space[2] },
  inkOff: { color: color.textDisabled },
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
  controlOff: { backgroundColor: color.bgSubtle, borderColor: color.borderDefault },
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
  circleOn: { borderColor: color.borderSelected, borderWidth: size.indicator },
  dot: {
    width: size.control / 2,
    height: size.control / 2,
    borderRadius: radius.ctl,
    backgroundColor: color.actionPrimary,
  },
  dotOff: { backgroundColor: color.textDisabled },
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space[12],
    paddingVertical: space[16],
    paddingHorizontal: space[20],
    borderRadius: radius.card,
    borderWidth: size.hairline,
    borderColor: color.borderSubtle,
    backgroundColor: color.surfaceRaised,
  },
  cardTitle: { fontFamily: FONT.textMedium },
  cardOn: { borderColor: color.borderSelected, backgroundColor: color.surfaceSelected },
  cardPressed: { backgroundColor: color.bgSubtle },
  pictureWrap: { flex: 1 },
  picture: {
    flexDirection: 'column',
    alignItems: 'stretch',
    padding: 0,
    paddingVertical: 0,
    paddingHorizontal: 0,
    gap: 0,
    overflow: 'hidden',
  },
  pictureImage: { width: '100%', aspectRatio: 4 / 5, backgroundColor: color.bgSunken },
  pictureFoot: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: space[8],
    paddingTop: space[12],
    paddingHorizontal: space[12],
    paddingBottom: space[16],
  },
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
  trackDisabled: {
    backgroundColor: color.bgSubtle,
    borderWidth: size.hairline,
    borderColor: color.borderDefault,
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
  knobDisabled: { backgroundColor: color.textDisabled },
});
