import { act, render } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { ToastProvider } from '@/components/Overlays';

/** Shared render and wait helpers for the PR-1 screen tests. */
export const metricsAt = (width: number) => ({
  frame: { x: 0, y: 0, width, height: 800 },
  insets: { top: 0, left: 0, right: 0, bottom: 0 },
});

export const wrap = (node: ReactNode, width = 390) =>
  render(
    <SafeAreaProvider initialMetrics={metricsAt(width)}>
      <ToastProvider>{node}</ToastProvider>
    </SafeAreaProvider>,
  );

export const flush = async () => {
  await act(async () => {
    for (let i = 0; i < 30; i += 1) await Promise.resolve();
  });
};

export const wait = async (ms: number) => {
  await act(async () => {
    await new Promise((r) => setTimeout(r, ms));
  });
};

/** Whether a pressable is disabled, read from its accessibility state. */
export const isDisabled = (el: { props: unknown }) =>
  (el.props as { accessibilityState?: { disabled?: boolean } }).accessibilityState?.disabled ===
  true;
