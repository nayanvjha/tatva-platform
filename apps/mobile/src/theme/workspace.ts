import { tokens } from '@tatva/tokens';
import { type color } from './index';

/**
 * AI Redesign workspace colours (D-ARD-03, prompt 02): forest green, ivory and antique gold,
 * built from the scoped `tokens.theme.workspace` set. Same keys as `color` in ./index, so a
 * workspace screen swaps `color` for `workspaceColor` with no other edits. Not used by any
 * screen yet (P04B wires it into the workspace routes only). Gold is never text on a light ground.
 */
const s = tokens.theme.workspace;

export const workspaceColor = {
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
  /** ImageViewer (kit k-viewer); the workspace keeps the neutral dark viewer. */
  viewerBg: s.viewer.bg,
  viewerText: s.viewer.text,
  viewerTextSecondary: s.viewer['text-secondary'],
} as const satisfies Record<keyof typeof color, string>;

/**
 * ARD 04B: the antique gold primitive, for the three places 05-DESIGN-SYSTEM.md allows it (section
 * 10 rule 1), all on the green ground: the camera picker lines and points, and the selected style
 * tile ring. Never text and never on a light ground (gold rules 1 and 2).
 */
export const workspaceAccent = {
  gold: tokens.color['ws-gold'],
} as const;

/**
 * ARD 09: the two luminance values of the region edit mask layer (an SVG `Mask`: white shows the
 * tint, black hides it). Never shown as colours; the tint itself is the overlay scrim.
 */
export const workspaceMask = {
  show: tokens.color.white,
  hide: '#000000',
} as const;
