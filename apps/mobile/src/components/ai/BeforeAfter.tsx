import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import { Button } from '@/components/Button';
import { Tag } from '@/components/Display';
import { color, radius, space } from '@/theme';
import { PrivateImage } from './PrivateImage';
import { VERSIONS } from './redesign-copy';

const STEP = 10;
const clamp = (n: number) => Math.max(0, Math.min(100, Math.round(n)));

export interface BeforeAfterLabels {
  before: string;
  after: string;
  divider: string;
  showBefore: string;
  showAfter: string;
}

/**
 * EC-011 before and after (spec 6.5, EC-R-07): the design over the person's photo with a divider
 * that starts in the middle and follows a drag. The accessible route is the two buttons "Show
 * before" and "Show after", and the divider itself is an adjustable control (swipe up or down with a
 * screen reader moves it by a tenth). Both images come through the owner's private file link.
 *
 * ARD 04B: the frame takes the image's own aspect ratio (4:3 when not given), the divider drag is a
 * gesture-handler `Pan` (horizontal only, so it no longer fights the page scroll), and the
 * workspace passes its own words. Existing callers pass nothing new and see no change.
 */
export function BeforeAfter({
  beforeId,
  afterId,
  afterLabel,
  aspect = 4 / 3,
  labels,
}: {
  beforeId: string;
  afterId: string;
  afterLabel: string;
  /** Width over height of the picture. */
  aspect?: number;
  labels?: BeforeAfterLabels;
}) {
  const [pos, setPos] = useState(50);
  const [width, setWidth] = useState(0);
  const words = labels ?? {
    before: VERSIONS.before,
    after: VERSIONS.afterTag,
    divider: VERSIONS.divider,
    showBefore: VERSIONS.showBefore,
    showAfter: VERSIONS.showAfter,
  };
  const follow = (x: number) => {
    if (width > 0) setPos(clamp((x / width) * 100));
  };
  const drag = Gesture.Pan()
    .runOnJS(true)
    .activeOffsetX([-4, 4])
    .failOffsetY([-12, 12])
    .onBegin((e) => follow(e.x))
    .onUpdate((e) => follow(e.x));
  const tap = Gesture.Tap()
    .runOnJS(true)
    .onEnd((e) => follow(e.x));

  return (
    <View style={s.wrap}>
      <GestureDetector gesture={Gesture.Exclusive(drag, tap)}>
        <View
          style={[s.frame, { aspectRatio: aspect }]}
          onLayout={(e) => setWidth(e.nativeEvent.layout.width)}
          testID="before-after-frame"
        >
          <PrivateImage fileId={beforeId} style={StyleSheet.absoluteFill} label={words.before} />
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
            accessibilityLabel={words.divider}
            accessibilityValue={{ min: 0, max: 100, now: pos, text: VERSIONS.dividerValue(pos) }}
            accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
            onAccessibilityAction={(e) =>
              setPos((p) => clamp(p + (e.nativeEvent.actionName === 'increment' ? STEP : -STEP)))
            }
          />
          <View style={[s.corner, s.left]} pointerEvents="none">
            <Tag label={words.after} />
          </View>
          <View style={[s.corner, s.right]} pointerEvents="none">
            <Tag label={labels ? words.before : VERSIONS.beforeTag} />
          </View>
        </View>
      </GestureDetector>
      <View style={s.buttons}>
        <Button
          label={words.showBefore}
          variant="tertiary"
          size="sm"
          fullWidth={false}
          onPress={() => setPos(0)}
        />
        <Button
          label={words.showAfter}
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
