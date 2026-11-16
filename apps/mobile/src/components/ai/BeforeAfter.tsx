import { useMemo, useState } from 'react';
import { PanResponder, StyleSheet, View } from 'react-native';
import { Button } from '@/components/Button';
import { Tag } from '@/components/Display';
import { color, radius, space } from '@/theme';
import { PrivateImage } from './PrivateImage';
import { VERSIONS } from './redesign-copy';

const STEP = 10;
const clamp = (n: number) => Math.max(0, Math.min(100, Math.round(n)));

/**
 * EC-011 before and after (spec 6.5, EC-R-07): the design over the person's photo with a divider
 * that starts in the middle and follows a drag. The accessible route is the two buttons "Show
 * before" and "Show after", and the divider itself is an adjustable control (swipe up or down with a
 * screen reader moves it by a tenth). Both images come through the owner's private file link.
 */
export function BeforeAfter({
  beforeId,
  afterId,
  afterLabel,
}: {
  beforeId: string;
  afterId: string;
  afterLabel: string;
}) {
  const [pos, setPos] = useState(50);
  const [width, setWidth] = useState(0);
  const pan = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onMoveShouldSetPanResponder: () => true,
        onPanResponderGrant: (e) => {
          if (width > 0) setPos(clamp((e.nativeEvent.locationX / width) * 100));
        },
        onPanResponderMove: (e) => {
          if (width > 0) setPos(clamp((e.nativeEvent.locationX / width) * 100));
        },
      }),
    [width],
  );

  return (
    <View style={s.wrap}>
      <View
        style={s.frame}
        onLayout={(e) => setWidth(e.nativeEvent.layout.width)}
        {...pan.panHandlers}
      >
        <PrivateImage fileId={beforeId} style={StyleSheet.absoluteFill} label={VERSIONS.before} />
        <View
          style={[s.clip, { width: `${pos}%` }]}
          accessibilityElementsHidden={pos === 0}
          importantForAccessibility={pos === 0 ? 'no-hide-descendants' : 'auto'}
        >
          <PrivateImage fileId={afterId} style={[s.full, { width }]} label={afterLabel} />
        </View>
        <View
          style={[s.divider, { left: `${pos}%` }]}
          accessible
          accessibilityRole="adjustable"
          accessibilityLabel={VERSIONS.divider}
          accessibilityValue={{ min: 0, max: 100, now: pos, text: VERSIONS.dividerValue(pos) }}
          accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
          onAccessibilityAction={(e) =>
            setPos((p) => clamp(p + (e.nativeEvent.actionName === 'increment' ? STEP : -STEP)))
          }
        />
        <View style={[s.corner, s.left]} pointerEvents="none">
          <Tag label={VERSIONS.afterTag} />
        </View>
        <View style={[s.corner, s.right]} pointerEvents="none">
          <Tag label={VERSIONS.beforeTag} />
        </View>
      </View>
      <View style={s.buttons}>
        <Button
          label={VERSIONS.showBefore}
          variant="tertiary"
          size="sm"
          fullWidth={false}
          onPress={() => setPos(0)}
        />
        <Button
          label={VERSIONS.showAfter}
          variant="tertiary"
          size="sm"
          fullWidth={false}
          onPress={() => setPos(100)}
        />
      </View>
    </View>
  );
}

const s = StyleSheet.create({
  wrap: { gap: space[8] },
  frame: {
    width: '100%',
    aspectRatio: 4 / 3,
    borderRadius: radius.ctl,
    overflow: 'hidden',
    backgroundColor: color.bgSunken,
  },
  clip: { position: 'absolute', top: 0, bottom: 0, left: 0, overflow: 'hidden' },
  full: { height: '100%' },
  divider: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    width: space[4],
    marginLeft: -space[2],
    backgroundColor: color.actionPrimary,
  },
  corner: { position: 'absolute', top: space[8] },
  left: { left: space[8] },
  right: { right: space[8] },
  buttons: { flexDirection: 'row', gap: space[8] },
});
