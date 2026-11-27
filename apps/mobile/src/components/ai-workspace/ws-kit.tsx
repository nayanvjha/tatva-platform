/*
 * 05-DESIGN-SYSTEM.md section 9 on the phone: the small themed controls every workspace screen in
 * 02-SCREEN-SPECS.md uses (sections 1 to 4). They read `workspaceColor` (forest green, ivory and
 * antique gold, D-ARD-03), never the app's `color`, so the rest of Tatva is unchanged. Gold is never
 * text; selected states also change weight and add a check mark (gold rule 4).
 */

import { Icon, type IconName } from '@tatva/icons/native';
import type { ReactNode } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, View, type ViewStyle } from 'react-native';
import { Text } from '@/components/Text';
import { radius, size, space, type typography } from '@/theme';
import { workspaceColor as c } from '@/theme/workspace';

type TextRole = keyof typeof typography;

/** Workspace text: a type role and a workspace text colour. */
export function WsText({
  children,
  variant = 'body',
  tone = 'primary',
  live,
  header,
  testID,
  numberOfLines,
}: {
  children: ReactNode;
  variant?: TextRole;
  tone?: 'primary' | 'secondary' | 'tertiary' | 'danger' | 'onInverse';
  live?: boolean;
  header?: boolean;
  testID?: string;
  numberOfLines?: number;
}) {
  const colour = {
    primary: c.textPrimary,
    secondary: c.textSecondary,
    tertiary: c.textTertiary,
    danger: c.dangerText,
    onInverse: c.textOnInverse,
  }[tone];
  return (
    <Text
      variant={variant}
      style={{ color: colour }}
      accessibilityLiveRegion={live ? 'polite' : undefined}
      accessibilityRole={header ? 'header' : undefined}
      testID={testID}
      numberOfLines={numberOfLines}
    >
      {children}
    </Text>
  );
}

/** Workspace button: primary (green), secondary (gold-deep outline on ivory) or tertiary. */
export function WsButton({
  label,
  onPress,
  variant = 'primary',
  disabled = false,
  busy = false,
  icon,
  small = false,
  hint,
  testID,
  accessibilityLabel,
  expanded,
}: {
  label: string;
  onPress: () => void;
  variant?: 'primary' | 'secondary' | 'tertiary';
  disabled?: boolean;
  busy?: boolean;
  icon?: IconName;
  small?: boolean;
  /** Read after the label (the reason under a disabled Generate, for example). */
  hint?: string;
  testID?: string;
  accessibilityLabel?: string;
  /** RR-4: a button that opens or closes a row (the result row's More). */
  expanded?: boolean;
}) {
  const primary = variant === 'primary';
  const fg = disabled ? c.textDisabled : primary ? c.textOnAction : c.textPrimary;
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityHint={hint}
      accessibilityState={{
        disabled: disabled || busy,
        busy,
        ...(expanded !== undefined ? { expanded } : {}),
      }}
      // Disabled stays focusable so the reason can be read (screen spec 3.8).
      disabled={disabled || busy}
      onPress={onPress}
      style={({ pressed }) => [
        k.button,
        small ? k.buttonSmall : k.buttonLarge,
        primary && { backgroundColor: disabled ? c.bgSunken : c.actionPrimary },
        variant === 'secondary' && {
          borderWidth: size.hairline,
          borderColor: c.actionSecondaryBorder,
        },
        pressed && !disabled && { opacity: 0.85 },
      ]}
    >
      {busy ? <ActivityIndicator size="small" color={fg} /> : null}
      {icon && !busy ? <Icon name={icon} size={size.iconSm} color={fg} /> : null}
      <Text variant="label" style={{ color: fg }}>
        {label}
      </Text>
    </Pressable>
  );
}

/** A section of the settings sheet: eyebrow header, optional count, body. */
export function WsSection({
  title,
  aside,
  children,
}: {
  title: string;
  aside?: ReactNode;
  children: ReactNode;
}) {
  return (
    <View style={k.section}>
      <View style={k.sectionHead}>
        <WsText variant="eyebrow" tone="secondary" header>
          {title}
        </WsText>
        {aside}
      </View>
      {children}
    </View>
  );
}

export interface ChipOption<T extends string> {
  value: T;
  label: string;
  /** RR-8: what a screen reader says when the label is short ("N" reads "North"). */
  a11y?: string;
}

/** A single choice chip group (`radiogroup`); wraps. */
export function WsChips<T extends string>({
  label,
  options,
  value,
  onChange,
  disabled = false,
  testID,
}: {
  label: string;
  options: readonly ChipOption<T>[];
  value: T;
  onChange: (v: T) => void;
  disabled?: boolean;
  testID?: string;
}) {
  return (
    <View accessibilityRole="radiogroup" accessibilityLabel={label} style={k.chips} testID={testID}>
      {options.map((o) => {
        const on = o.value === value;
        return (
          <Pressable
            key={o.value}
            accessibilityRole="radio"
            accessibilityLabel={o.a11y ?? o.label}
            accessibilityState={{ checked: on, disabled }}
            onPress={disabled ? undefined : () => onChange(o.value)}
            style={[k.chip, on && k.chipOn, disabled && k.chipOff]}
          >
            {on ? <Icon name="check" size={size.iconSm} color={c.selectedText} /> : null}
            <Text
              variant="label"
              style={{ color: disabled ? c.textDisabled : on ? c.selectedText : c.textPrimary }}
            >
              {o.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

/** Two or three equal segments in a pill track (What stays, Camera mode). */
export function WsSegmented<T extends string>({
  label,
  options,
  value,
  onChange,
  disabled = false,
}: {
  label: string;
  options: readonly ChipOption<T>[];
  value: T;
  onChange: (v: T) => void;
  disabled?: boolean;
}) {
  return (
    <View accessibilityRole="radiogroup" accessibilityLabel={label} style={k.track}>
      {options.map((o) => {
        const on = o.value === value;
        return (
          <Pressable
            key={o.value}
            accessibilityRole="radio"
            accessibilityLabel={o.label}
            accessibilityState={{ checked: on, disabled }}
            onPress={disabled ? undefined : () => onChange(o.value)}
            style={[k.segment, on && k.segmentOn]}
          >
            <Text
              variant="label"
              style={{ color: disabled ? c.textDisabled : on ? c.selectedText : c.textPrimary }}
            >
              {o.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

/** A calm note on the workspace ground (not set up, paused, limit, refresh stopped). */
export function WsNote({
  title,
  body,
  tone = 'neutral',
  action,
  testID,
}: {
  title: string;
  body?: string | null;
  tone?: 'neutral' | 'danger';
  action?: ReactNode;
  testID?: string;
}) {
  const style: ViewStyle = {
    backgroundColor: tone === 'danger' ? c.dangerBg : c.surfaceCard,
    borderColor: tone === 'danger' ? c.dangerText : c.borderSubtle,
  };
  return (
    <View
      style={[k.note, style]}
      accessibilityRole={tone === 'danger' ? 'alert' : 'summary'}
      accessibilityLiveRegion="polite"
      testID={testID}
    >
      <WsText variant="label" tone={tone === 'danger' ? 'danger' : 'primary'}>
        {title}
      </WsText>
      {body ? (
        <WsText variant="small" tone="secondary">
          {body}
        </WsText>
      ) : null}
      {action}
    </View>
  );
}

export const wsStyles = StyleSheet.create({
  gutter: { paddingHorizontal: space[16] },
  row: { flexDirection: 'row', alignItems: 'center', gap: space[8] },
});

const k = StyleSheet.create({
  button: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: space[8],
    borderRadius: radius.ctl,
  },
  buttonLarge: { minHeight: size.buttonLg, paddingHorizontal: space[20] },
  buttonSmall: { minHeight: size.target, paddingHorizontal: space[16] },
  section: { gap: space[12], paddingVertical: space[12] },
  sectionHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: space[8] },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space[4],
    minHeight: size.target,
    paddingHorizontal: size.chipPadX,
    borderRadius: radius.ctl,
    borderWidth: size.hairline,
    borderColor: c.borderControl,
    backgroundColor: c.surfaceCard,
  },
  chipOn: { backgroundColor: c.selectedBg, borderColor: c.borderSelected },
  chipOff: { opacity: 0.6 },
  track: {
    flexDirection: 'row',
    borderRadius: radius.ctl,
    borderWidth: size.hairline,
    borderColor: c.borderSubtle,
    backgroundColor: c.bgSunken,
    padding: space[2],
  },
  segment: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: size.target,
    borderRadius: radius.ctl,
  },
  segmentOn: { backgroundColor: c.selectedBg },
  note: {
    gap: space[4],
    padding: space[12],
    borderRadius: radius.tile,
    borderWidth: size.hairline,
  },
});
