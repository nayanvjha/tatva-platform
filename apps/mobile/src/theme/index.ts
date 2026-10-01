import { emToPx, tokens } from '@tatva/tokens';
import type { TextStyle, ViewStyle } from 'react-native';

/**
 * React Native theme built from @tatva/tokens (spec §9 step 1). Screens read semantic names
 * only; no raw hex, spacing or font values in components (token rule, Rapidry lint pattern).
 */
export const FONT = {
  display: 'Spectral_500Medium',
  text: 'IBMPlexSans_400Regular',
  textMedium: 'IBMPlexSans_500Medium',
} as const;

const s = tokens.semantic;

export const color = {
  bgPage: s.bg.page,
  bgSubtle: s.bg.subtle,
  bgSunken: s.bg.sunken,
  surfaceCard: s.surface.card,
  surfaceRaised: s.surface.raised,
  surfaceSelected: s.surface.selected,
  surfaceInverse: s.surface.inverse,
  textPrimary: s.text.primary,
  textSecondary: s.text.secondary,
  textTertiary: s.text.tertiary,
  textDisabled: s.text.disabled,
  textLink: s.text.link,
  textOnAction: s.text['on-action'],
  textOnInverse: s.text['on-inverse'],
  borderSubtle: s.border.subtle,
  borderDefault: s.border.default,
  actionPrimary: s.action.primary.bg,
  actionPrimaryPressed: s.action.primary['bg-pressed'],
  focusRing: s.focus.ring,
  dangerText: s.status.danger.text,
  dangerBg: s.status.danger.bg,
  infoText: s.status.info.text,
  infoBg: s.status.info.bg,
  neutralText: s.status.neutral.text,
  neutralBg: s.status.neutral.bg,
} as const;

export const space = tokens.space;
export const radius = tokens.radius;
export const size = {
  target: tokens.component.target.min,
  buttonLg: tokens.component.button.height.lg,
  buttonPadLg: tokens.component.button['padding-x'].lg,
  iconMd: tokens.component.icon.size.md,
  iconLg: tokens.component.icon.size.lg,
  iconStroke: 1.5,
  emptyIconCircle: tokens.component.category.size,
  bottomNav: tokens.layout['bottom-nav-height'],
  hairline: tokens.border.width.hairline,
  indicator: tokens.border.width.indicator,
  gutter: tokens.layout.gutter.compact,
  readingMax: tokens.layout['reading-max'],
} as const;

type Role = keyof typeof tokens.type.mobile;

function typeStyle(role: Role): TextStyle {
  const t = tokens.type.mobile[role];
  const display = t.fontFamily[0] === 'Spectral';
  const family = display ? FONT.display : t.fontWeight >= 500 ? FONT.textMedium : FONT.text;
  return {
    fontFamily: family,
    fontSize: t.fontSize,
    lineHeight: t.lineHeight,
    letterSpacing: emToPx(t.letterSpacing, t.fontSize),
    ...(role === 'eyebrow' ? { textTransform: 'uppercase' as const } : {}),
  };
}

export const typography = {
  display: typeStyle('display'),
  title1: typeStyle('title-1'),
  title2: typeStyle('title-2'),
  title3: typeStyle('title-3'),
  bodyLg: typeStyle('body-lg'),
  body: typeStyle('body'),
  small: typeStyle('small'),
  caption: typeStyle('caption'),
  label: typeStyle('label'),
  eyebrow: typeStyle('eyebrow'),
} satisfies Record<string, TextStyle>;

export type TypeRole = keyof typeof typography;

/** The token's first shadow layer maps to iOS shadow props; Android uses elevation. */
function shadow(
  layers: readonly { color: string; offsetX: number; offsetY: number; blur: number }[],
  elevation: number,
): ViewStyle {
  const layer = layers[layers.length - 1]!;
  const alpha = Number(/,\s*([\d.]+)\)$/.exec(layer.color)?.[1] ?? '0.12');
  return {
    shadowColor: color.textPrimary,
    shadowOpacity: alpha,
    shadowRadius: layer.blur / 2,
    shadowOffset: { width: layer.offsetX, height: layer.offsetY / 2 },
    elevation,
  };
}

export const elevation = {
  soft: shadow(tokens.shadow.soft, 2),
  lift: shadow(tokens.shadow.lift, 8),
} as const;
