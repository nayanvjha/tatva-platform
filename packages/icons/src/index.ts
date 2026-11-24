// @tatva/icons (G-02): the platform-free part of the registry. `@tatva/icons/web` and
// `@tatva/icons/native` hold the Icon component for each platform.
import { DRAWN_ICON_NAMES, FILLABLE_ICON_NAMES, ICON_NAMES } from './names';
import type { FillableIconName, IconName } from './names';

export * from './names';

/** Optical sizes (ICON_SPECIFICATION.md section 4). 20 is the default. */
export const ICON_SIZES = [16, 20, 24, 32] as const;
export type IconSize = (typeof ICON_SIZES)[number];
export const DEFAULT_ICON_SIZE: IconSize = 20;

/** Semantic colour roles (section 7). `inherit` takes the surrounding text colour. */
export type IconTone =
  'default' | 'active' | 'success' | 'warning' | 'danger' | 'info' | 'on-image' | 'inherit';

/** Rendered stroke weight in pixels at each size (section 4): 1.25 at 16, 1.5 at 20 and 24, 2 at 32. */
export function iconStroke(px: number): number {
  if (px <= 17) return 1.25;
  if (px >= 30) return 2;
  return 1.5;
}

const NAMES: ReadonlySet<string> = new Set(ICON_NAMES);
const FILLABLE: ReadonlySet<string> = new Set(FILLABLE_ICON_NAMES);
const DRAWN: ReadonlySet<string> = new Set(DRAWN_ICON_NAMES);

export function isIconName(value: string): value is IconName {
  return NAMES.has(value);
}

/** True when the name has a filled variant; narrows so `filled` type-checks. */
export function isFillable(name: IconName): name is FillableIconName {
  return FILLABLE.has(name);
}

/** Phase 2 (`tatva`, a passing drawing) or phase 1 (`legacy`, the Lucide stand-in). */
export function iconPhase(name: IconName): 'tatva' | 'legacy' {
  return DRAWN.has(name) ? 'tatva' : 'legacy';
}

/** Props shared by the web and phone Icon (section 9). */
export interface IconCommonProps {
  /** Optical size, default 20. */
  size?: IconSize;
  /**
   * A pixel size off the scale, kept from screens drawn before G-02 (TD-51 drift: 12, 14, 18, 28).
   * The 24 master is scaled. New code uses `size`.
   */
  px?: number;
  /** When set the icon is an image with this accessible name; when absent it is hidden from assistive tech. */
  label?: string;
  /** Semantic colour role. */
  tone?: IconTone;
  /** An explicit colour (phone: a theme colour; web: any CSS colour). Wins over `tone`. */
  color?: string;
}

/** `filled` is allowed only for a fillable name (typed overload). */
export type FillableIconProps<Extra = object> = IconCommonProps &
  Extra & { name: FillableIconName; filled?: boolean };
export type OutlineIconProps<Extra = object> = IconCommonProps &
  Extra & { name: IconName; filled?: false };
export type IconProps<Extra = object> = FillableIconProps<Extra> | OutlineIconProps<Extra>;
