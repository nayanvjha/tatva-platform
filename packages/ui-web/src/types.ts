/**
 * Shared prop shapes (G-01, 04_DESIGN_SYSTEM.md section 14). The web kit and, later, the phone kit
 * (`packages/ui-native`, not created yet) import these so the same component has the same props
 * on both platforms and a mismatch fails type checking. Platform-only props (DOM events, refs)
 * stay in each component.
 */
import type { ReactNode } from 'react';

export type ButtonVariant =
  'primary' | 'secondary' | 'tertiary' | 'destructive' | 'destructive-confirm' | 'on-image';
export type ButtonSize = 'sm' | 'md' | 'lg' | 'xl';

export interface ButtonProps {
  variant?: ButtonVariant;
  size?: ButtonSize;
  loading?: boolean;
  /** The present participle shown while loading ("Saving"). */
  loadingLabel?: ReactNode;
  disabled?: boolean;
  icon?: ReactNode;
  children: ReactNode;
}

export type IconButtonVariant = 'plain' | 'outline' | 'filled' | 'on-image';
export type IconButtonSize = 24 | 32 | 44;

export interface IconButtonProps {
  /** Required: the accessible name, and the tooltip on the web. */
  label: string;
  size?: IconButtonSize;
  variant?: IconButtonVariant;
  /** A toggle: announced as pressed and drawn with a fill, never colour alone. */
  selected?: boolean;
  badge?: number;
  /** Above this the badge reads "{cap}+". */
  badgeCap?: number;
  disabled?: boolean;
  /** Why it is disabled; read out with the button. */
  disabledReason?: string;
  loading?: boolean;
  /** The keyboard shortcut, shown in the tooltip ("Ctrl+Z"). */
  shortcut?: string;
  /** False hides the tooltip (the label is still the accessible name). */
  tooltip?: boolean;
}

export interface MenuItemProps {
  id: string;
  /** Text only; never HTML. */
  label: string;
  onSelect: () => void;
  /** The shortcut, shown at the end of the row in text.tertiary. */
  hint?: string;
  /** A registry icon name (G-02 `IconName`, drawn at 16) or a node. */
  icon?: ReactNode;
  disabled?: boolean;
  /** Destructive items go last and use the danger text colour. */
  destructive?: boolean;
  /** Draws a hairline separator above this item. */
  separatorBefore?: boolean;
}

export type RatioName = 'portrait' | 'landscape' | 'wide' | 'square' | 'panorama';

export interface ImageFrameProps {
  src?: string | null;
  /** Required for content images; "" for decorative ones. */
  alt: string;
  ratio: RatioName;
  /** Ratio from 768 px up. */
  ratioMd?: RatioName;
  /** Ratio from 1024 px up. */
  ratioLg?: RatioName;
  /** Focal point stored with the asset, x and y from 0 to 1. */
  focal?: { x: number; y: number };
  /** A decoded thumbhash as a data URL, shown while loading. */
  placeholder?: string;
  caption?: ReactNode;
  credit?: ReactNode;
}

export interface SegmentedOption<T extends string> {
  value: T;
  label: string;
}

export type TextRole =
  | 'display-xl'
  | 'display-l'
  | 'display'
  | 'title-1'
  | 'title-2'
  | 'title-3'
  | 'pull-quote'
  | 'body-lg'
  | 'body'
  | 'small'
  | 'caption'
  | 'credit'
  | 'label'
  | 'eyebrow';

export type TextTone = 'primary' | 'secondary' | 'tertiary' | 'link' | 'danger' | 'success';
