import { render } from '@testing-library/react-native';
import type { ReactElement } from 'react';
import { StyleSheet, type StyleProp, type ViewStyle } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { size } from '@/theme';

const metrics = {
  frame: { x: 0, y: 0, width: 390, height: 844 },
  insets: { top: 0, left: 0, right: 0, bottom: 0 },
};

const provider = (ui: ReactElement) => (
  <SafeAreaProvider initialMetrics={metrics}>{ui}</SafeAreaProvider>
);

/** Renders inside the safe-area provider; `rerender` keeps the provider around the new tree. */
export function wrap(ui: ReactElement) {
  const result = render(provider(ui));
  return { ...result, rerender: (next: ReactElement) => result.rerender(provider(next)) };
}

/** The tapped area of a host node: its own size plus the hit slop on both sides. */
export function hitArea(node: { props: Record<string, unknown> }): { w: number; h: number } {
  const style = StyleSheet.flatten(node.props.style as StyleProp<ViewStyle>) ?? {};
  const slop = node.props.hitSlop as
    number | { top?: number; bottom?: number; left?: number; right?: number } | undefined;
  const sides = (k: 'top' | 'bottom' | 'left' | 'right') =>
    typeof slop === 'number' ? slop : (slop?.[k] ?? 0);
  const num = (v: unknown) => (typeof v === 'number' ? v : 0);
  return {
    w: Math.max(num(style.width), num(style.minWidth)) + sides('left') + sides('right'),
    h: Math.max(num(style.height), num(style.minHeight)) + sides('top') + sides('bottom'),
  };
}

export const TARGET = size.target;

/**
 * The style a Pressable would draw while pressed. The host node carries the resolved idle style;
 * the composite above it still has the style function, so climb to it and call it.
 */
export function pressedStyle(node: { props: Record<string, unknown>; parent: unknown }): ViewStyle {
  let n = node as { props: Record<string, unknown>; parent: unknown } | null;
  while (n && typeof n.props.style !== 'function') {
    n = n.parent as typeof n;
  }
  if (!n) throw new Error('no Pressable above this node');
  const fn = n.props.style as (s: { pressed: boolean }) => StyleProp<ViewStyle>;
  return StyleSheet.flatten(fn({ pressed: true })) ?? {};
}

/** The flattened style of a rendered node, typed. */
export function styleOf(node: { props: Record<string, unknown> }): ViewStyle {
  return StyleSheet.flatten(node.props.style as StyleProp<ViewStyle>) ?? {};
}
