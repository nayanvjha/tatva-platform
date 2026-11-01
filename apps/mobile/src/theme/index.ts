import { emToPx, tokens } from '@tatva/tokens';
import { Platform, type TextStyle, type ViewStyle } from 'react-native';

/**
 * React Native theme built from @tatva/tokens (spec §9 step 1). Screens read semantic names
 * only; no raw hex, spacing or font values in components (token rule, Rapidry lint pattern).
 */
/**
 * Font family names. The fonts are embedded by the expo-font config plugin (D-P2-07): iOS
 * names an embedded font by its PostScript name, Android by its file name. The root layout
 * also registers the same names at runtime, so a binary built before embedding still works.
 */
export const FONT = Platform.select({
  ios: {
    display: 'Spectral-Medium',
    text: 'IBMPlexSans-Regular',
    textMedium: 'IBMPlexSans-Medium',
  },
  default: {
    display: 'Spectral_500Medium',
    text: 'IBMPlexSans_400Regular',
    textMedium: 'IBMPlexSans_500Medium',
  },
});

/** Large text: the bottom bar labels stop growing at 115 percent (mobile foundations, QA Q33). */
export const TAB_LABEL_MAX_SCALE = 1.15;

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
  borderControl: s.border.control,
  borderStrong: s.border.strong,
  borderSelected: s.border.selected,
  borderError: s.border.error,
  actionPrimaryHover: s.action.primary['bg-hover'],
  actionSecondaryBorder: s.action.secondary.border,
  actionTertiaryText: s.action.tertiary.text,
  actionTertiaryBgHover: s.action.tertiary['bg-hover'],
  destructiveText: s.action.destructive.text,
  destructiveBg: s.action.destructive.bg,
  destructiveBgSoft: s.action.destructive['bg-soft'],
  selectedBg: s.action.selected.bg,
  selectedText: s.action.selected.text,
  focusHalo: s.focus.halo,
  successText: s.status.success.text,
  successBg: s.status.success.bg,
  warningText: s.status.warning.text,
  warningBg: s.status.warning.bg,
  dangerText: s.status.danger.text,
  dangerBg: s.status.danger.bg,
  infoText: s.status.info.text,
  infoBg: s.status.info.bg,
  neutralText: s.status.neutral.text,
  neutralBg: s.status.neutral.bg,
  verifiedIcon: s.verified.icon,
  verifiedText: s.verified.text,
  verifiedBg: s.verified.bg,
  scrim: s.overlay.scrim,
  /** ImageViewer, the only dark surface in the product (kit k-viewer). */
  viewerBg: s.viewer.bg,
  viewerText: s.viewer.text,
  viewerTextSecondary: s.viewer['text-secondary'],
} as const;

export type Tone = 'success' | 'warning' | 'danger' | 'info' | 'neutral';

/** Text and fill per status tone (06 §3.6: status is colour + icon + label, never colour alone). */
export const toneColor: Record<Tone, { text: string; bg: string }> = {
  success: { text: color.successText, bg: color.successBg },
  warning: { text: color.warningText, bg: color.warningBg },
  danger: { text: color.dangerText, bg: color.dangerBg },
  info: { text: color.infoText, bg: color.infoBg },
  neutral: { text: color.neutralText, bg: color.neutralBg },
};

export const space = tokens.space;
/** Window widths where layouts change (768 tablet, 1024 large tablet and desktop). */
export const breakpoint = tokens.breakpoint;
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
  iconSm: tokens.component.icon.size.sm,
  iconButton: tokens.component['icon-button'].size,
  button: {
    sm: {
      height: tokens.component.button.height.sm,
      padX: tokens.component.button['padding-x'].sm,
    },
    md: {
      height: tokens.component.button.height.md,
      padX: tokens.component.button['padding-x'].md,
    },
    lg: {
      height: tokens.component.button.height.lg,
      padX: tokens.component.button['padding-x'].lg,
    },
  },
  buttonGap: tokens.component.button.gap,
  field: tokens.component.field.height,
  fieldPadX: tokens.component.field['padding-x'],
  search: tokens.component.search.height,
  chip: tokens.component.chip.height,
  chipPadX: tokens.component.chip['padding-x'],
  tag: tokens.component.tag.height,
  tagPadX: tokens.component.tag['padding-x'],
  control: tokens.component.control.size,
  switchW: tokens.component.switch.width,
  switchH: tokens.component.switch.height,
  badge: tokens.component.badge['min-size'],
  pill: tokens.component['status-pill'].height,
  row: tokens.component.row['min-height'],
  rowDense: tokens.component.row['min-height-dense'],
  avatar: tokens.component.avatar.size,
  otpCell: tokens.component.otp.cell,
  appBar: tokens.layout['nav-height'].compact,
  /** TextArea minimum height, 140 in the kit (k-field--area). */
  textArea: tokens.space['80'] + tokens.space['56'] + tokens.space['4'],
  /** Stepper value box, 88 wide in the kit (k-stepper__value). */
  stepperValue: tokens.space['80'] + tokens.space['8'],
  /** Inset divider starts at the text column: 40 icon area plus the 12 gap (k-divider--inset). */
  dividerInset: tokens.space['40'] + tokens.space['12'],
  dialogMax: tokens.component.dialog['max-width'],
  sheetMax: tokens.component.sheet['max-width'],
  /** From this width a sheet may become a centred panel (A-07 tablet frame). */
  tabletMin: tokens.breakpoint.md,
  focus: tokens.border.width.focus,
  halo: tokens.border.halo,
} as const;

export const motion = {
  press: tokens.motion.duration.press,
  colour: tokens.motion.duration.colour,
  /** Tab capsule slide (D-TB-03). */
  page: tokens.motion.duration.page,
  sheet: tokens.motion.duration.sheet,
  toast: tokens.motion.duration.toast,
} as const;

type Role = keyof typeof tokens.type.mobile;

interface TypeStyle extends TextStyle {
  fontFamily: string;
  fontSize: number;
  lineHeight: number;
  letterSpacing: number;
}

function typeStyle(role: Role): TypeStyle {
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
} satisfies Record<string, TypeStyle>;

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

// ---------------------------------------------------------------------------------------------
// A4 board canvas (B-04, B-07; prompt 62.1 COLOUR and TYPOGRAPHY). User colours live only inside
// swatches; these are the canvas grounds, the selection and the token-safe named set.

const c = tokens.color;

export const canvasColor = {
  /** The pasteboard around the page (prompt 62.1 sunken #EAE4D8). */
  pasteboard: c['chalk-3'],
  page: { ivory: c['chalk-1'], white: c.white, charcoal: c['ink-1'] },
  /** Selection frame, handles, guides and the active tool. */
  selection: c.brand,
  /** On Charcoal the frame turns Ivory with a bronze inner hairline (prompt 62.1). */
  selectionOnDark: c['chalk-1'],
  handleFill: c.white,
  /** Text label inks (prompt 62.1 Text sheet). */
  ink: { ink: c['ink-1'], graphite: c['ink-2'], bronze: c.brand, ivory: c['chalk-1'] },
  /** Viewer text on a Charcoal page (B-07). */
  onDark: c['ember-text'],
  onDarkSecondary: c['ember-text2'],
  onDarkHairline: c['ink-2'],
  noteCard: c.surface,
} as const;

/** The thirteen named colours of the colour picker (prompt 62.1), values from the tokens. */
export const NAMED_COLOURS: readonly { name: string; hex: string }[] = [
  { name: 'Ivory', hex: c['chalk-1'] },
  { name: 'Linen', hex: c['chalk-2'] },
  { name: 'Sand', hex: c['chalk-3'] },
  { name: 'Bone', hex: c.surface },
  { name: 'White', hex: c.white },
  { name: 'Stone', hex: c.n2 },
  { name: 'Taupe', hex: c.n4 },
  { name: 'Bronze', hex: c.brand },
  { name: 'Honey bronze', hex: c['brand-hover'] },
  { name: 'Olive', hex: c.olive },
  { name: 'Olive mist', hex: c['olive-soft'] },
  { name: 'Graphite', hex: c['ink-2'] },
  { name: 'Charcoal', hex: c['ink-1'] },
];

/** Canvas label sizes in page units, the type-scale steps of prompt 62.1 (Title 32 to Eyebrow 12). */
export const CANVAS_TYPE = { title: 32, heading: 21, body: 15, caption: 13, eyebrow: 12 } as const;
/** Line height over font size for canvas text. */
export const CANVAS_LEADING = 1.3;
/** Note text size in page units (Plex body). */
export const CANVAS_NOTE_TYPE = 15;
