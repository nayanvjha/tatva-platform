import type { JSX } from 'react';
import { View, type StyleProp, type ViewStyle } from 'react-native';
import Svg, { Path } from 'react-native-svg';
import { BRAND, type BrandKind, type BrandTone } from '../brand';

/**
 * The Tatva wordmark or symbol as SVG on the phone (G-02, TD-52). Give `height` (or `width`); the
 * other follows the mark's ratio. An image named "Tatva".
 */
export function BrandMark({
  kind,
  tone = 'ink',
  width,
  height,
  label = 'Tatva',
  style,
  testID,
}: {
  kind: BrandKind;
  tone?: BrandTone;
  width?: number;
  height?: number;
  label?: string;
  style?: StyleProp<ViewStyle>;
  testID?: string;
}): JSX.Element {
  const m = BRAND[kind];
  const w = width ?? (height ? (height * m.width) / m.height : m.width);
  const h = height ?? (w * m.height) / m.width;
  return (
    <View
      accessible
      accessibilityRole="image"
      accessibilityLabel={label}
      testID={testID}
      style={[{ width: w, height: h }, style]}
    >
      <Svg width={w} height={h} viewBox={`0 0 ${m.width} ${m.height}`}>
        <Path fill={m[tone]} fillRule="evenodd" d={m.d} />
      </Svg>
    </View>
  );
}
