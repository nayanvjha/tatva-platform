import { Text as RNText, type TextProps } from 'react-native';
import { color, typography, type TypeRole } from '@/theme';

type Tone = 'primary' | 'secondary' | 'tertiary' | 'danger' | 'onInverse' | 'link';

const toneColor: Record<Tone, string> = {
  primary: color.textPrimary,
  secondary: color.textSecondary,
  tertiary: color.textTertiary,
  danger: color.dangerText,
  onInverse: color.textOnInverse,
  link: color.textLink,
};

/** Every string in the app goes through a type role; no ad hoc font sizes. */
export function Text({
  variant = 'body',
  tone = 'primary',
  style,
  ...props
}: TextProps & { variant?: TypeRole; tone?: Tone }) {
  return <RNText {...props} style={[typography[variant], { color: toneColor[tone] }, style]} />;
}
