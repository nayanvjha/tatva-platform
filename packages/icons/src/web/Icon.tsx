import type { CSSProperties, JSX } from 'react';
import {
  DEFAULT_ICON_SIZE,
  iconStroke,
  type FillableIconProps,
  type IconProps,
  type IconTone,
  type OutlineIconProps,
} from '../index';
import { LEGACY } from '../legacy/web';
import { FILL_GLYPHS, GLYPHS } from './glyphs';

/** Section 7: icons draw in currentColor; a tone points currentColor at a semantic token. */
const TONE: Record<IconTone, string | undefined> = {
  default: 'var(--tv-text-secondary)',
  active: 'var(--tv-text-primary)',
  success: 'var(--tv-status-success-text)',
  warning: 'var(--tv-status-warning-text)',
  danger: 'var(--tv-status-danger-text)',
  info: 'var(--tv-status-info-text)',
  'on-image': 'var(--tv-text-on-image)',
  inherit: undefined,
};

export type WebIconExtra = {
  className?: string;
  style?: CSSProperties;
  'data-testid'?: string;
};

/**
 * Tatva icon for the web (G-02, ICON_SPECIFICATION.md section 9). Renders the Tatva drawing when
 * the name has passed the grid checklist, else its Lucide stand-in (phase 1), never a blank box.
 * Default tone is `inherit` (currentColor), so an icon takes its control's text colour.
 */
export function Icon(props: FillableIconProps<WebIconExtra>): JSX.Element;
export function Icon(props: OutlineIconProps<WebIconExtra>): JSX.Element;
export function Icon({
  name,
  size = DEFAULT_ICON_SIZE,
  px,
  filled,
  label,
  tone = 'inherit',
  color,
  className,
  style,
  'data-testid': testId,
}: IconProps<WebIconExtra>): JSX.Element {
  const dim = px ?? size;
  const stroke = iconStroke(dim);
  const colour = color ?? TONE[tone];
  const shared = {
    className: className ? `tv-icon ${className}` : 'tv-icon',
    style: colour ? { color: colour, ...style } : style,
    'data-icon': name,
    'data-testid': testId,
    focusable: 'false' as const,
    ...(label ? { role: 'img', 'aria-label': label } : { 'aria-hidden': true as const }),
  };
  // A filled request for a name with no filled drawing falls back to the outline.
  const Glyph = (filled ? FILL_GLYPHS[name] : undefined) ?? GLYPHS[name];
  if (Glyph) {
    return (
      <svg
        {...shared}
        data-icon-phase="tatva"
        data-filled={filled && FILL_GLYPHS[name] ? 'true' : undefined}
        xmlns="http://www.w3.org/2000/svg"
        viewBox="0 0 24 24"
        width={dim}
        height={dim}
        fill="none"
        stroke="currentColor"
        strokeWidth={Math.round(((stroke * 24) / dim) * 1000) / 1000}
        strokeLinecap="square"
        strokeLinejoin="miter"
        strokeMiterlimit={4}
      >
        <Glyph />
      </svg>
    );
  }
  const Legacy = LEGACY[name];
  if (!Legacy) throw new Error(`Icon: "${String(name)}" has neither a drawing nor a legacy glyph`);
  return (
    <Legacy
      {...shared}
      data-icon-phase="legacy"
      size={dim}
      strokeWidth={stroke}
      absoluteStrokeWidth
    />
  );
}
