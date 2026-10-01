import type { ReactNode } from 'react';
import { View, type ViewProps } from 'react-native';
import { space } from '@/theme';

type Gap = 0 | 2 | 4 | 8 | 12 | 16 | 20 | 24 | 32 | 40 | 48 | 56 | 64 | 80;

/** Vertical stack with a token gap. */
export function Stack({
  gap = 16,
  children,
  style,
  ...rest
}: ViewProps & { gap?: Gap; children: ReactNode }) {
  return (
    <View {...rest} style={[{ gap: space[gap] }, style]}>
      {children}
    </View>
  );
}

/** Horizontal row with a token gap; wraps when asked. */
export function Row({
  gap = 8,
  align = 'center',
  justify = 'flex-start',
  wrap = false,
  children,
  style,
  ...rest
}: ViewProps & {
  gap?: Gap;
  align?: 'flex-start' | 'center' | 'flex-end' | 'stretch';
  justify?: 'flex-start' | 'center' | 'flex-end' | 'space-between';
  wrap?: boolean;
  children: ReactNode;
}) {
  return (
    <View
      {...rest}
      style={[
        {
          flexDirection: 'row',
          alignItems: align,
          justifyContent: justify,
          gap: space[gap],
          flexWrap: wrap ? 'wrap' : 'nowrap',
        },
        style,
      ]}
    >
      {children}
    </View>
  );
}
