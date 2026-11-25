import { tokens } from '@tatva/tokens';
import type { JSX } from 'react';
import type { StyleProp, ViewStyle } from 'react-native';
import Svg, { G } from 'react-native-svg';
import {
  DEFAULT_ICON_SIZE,
  iconStroke,
  type FillableIconProps,
  type IconProps,
  type IconTone,
  type OutlineIconProps,
} from '../index';
import { LEGACY } from '../legacy/native';
import { FILL_GLYPHS, GLYPHS } from './glyphs';

const s = tokens.semantic;
/** Section 7.1: the phone sets an explicit semantic colour (there is no inherited text colour). */
const TONE: Record<IconTone, string> = {
  default: s.text.secondary,
  active: s.text.primary,
  success: s.status.success.text,
  warning: s.status.warning.text,
  danger: s.status.danger.text,
  info: s.status.info.text,
  'on-image': s.text['on-image'],
  inherit: s.text.secondary,
};

export type NativeIconExtra = { style?: StyleProp<ViewStyle>; testID?: string };

/**
 * Tatva icon for the phone (G-02, ICON_SPECIFICATION.md section 9), drawn with react-native-svg.
 * Same names and props as the web Icon. The Tatva drawing when it passed the grid checklist, else
 * its Lucide stand-in (phase 1). Default colour `text-secondary` unless `color` or `tone` is set.
 */
export function Icon(props: FillableIconProps<NativeIconExtra>): JSX.Element;
export function Icon(props: OutlineIconProps<NativeIconExtra>): JSX.Element;
export function Icon({
  name,
  size = DEFAULT_ICON_SIZE,
  px,
  filled,
  label,
  tone = 'default',
  color,
  style,
  testID,
}: IconProps<NativeIconExtra>): JSX.Element {
  const dim = px ?? size;
  const stroke = iconStroke(dim);
  const colour = color ?? TONE[tone];
  const a11y = label
    ? { accessible: true, accessibilityRole: 'image' as const, accessibilityLabel: label }
    : {
        accessible: false,
        accessibilityElementsHidden: true,
        importantForAccessibility: 'no-hide-descendants' as const,
      };
  const Glyph = (filled ? FILL_GLYPHS[name] : undefined) ?? GLYPHS[name];
  if (Glyph) {
    return (
      <Svg
        {...a11y}
        testID={testID}
        style={style}
        width={dim}
        height={dim}
        viewBox="0 0 24 24"
        color={colour}
      >
        <G
          fill="none"
          stroke="currentColor"
          strokeWidth={Math.round(((stroke * 24) / dim) * 1000) / 1000}
          strokeLinecap="square"
          strokeLinejoin="miter"
          strokeMiterlimit={4}
        >
          <Glyph />
        </G>
      </Svg>
    );
  }
  const Legacy = LEGACY[name];
  if (!Legacy) throw new Error(`Icon: "${String(name)}" has neither a drawing nor a legacy glyph`);
  return (
    <Legacy
      {...a11y}
      // Lucide hides a glyph with no aria-* prop; a labelled icon must stay announced.
      {...(label ? { 'aria-label': label } : {})}
      testID={testID}
      style={style}
      size={dim}
      color={colour}
      strokeWidth={stroke}
      absoluteStrokeWidth
    />
  );
}
