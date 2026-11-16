import type { PlanScene } from '@tatva/contracts';
import { planIsometricFaces } from '@tatva/design';
import { useMemo, useState } from 'react';
import { StyleSheet, View, type LayoutChangeEvent } from 'react-native';
import Svg, { Polygon } from 'react-native-svg';
import { Button } from '@/components/Button';
import { Banner } from '@/components/States';
import { Text } from '@/components/Text';
import { color, radius, space } from '@/theme';
import { PLAN_APP } from './copy';

/**
 * DS-041 items 8 and 9 (BF-151): the simple 3D view, an isometric massing view drawn with
 * `react-native-svg` from the pure `planIsometricFaces` (no new native module, so it ships as an
 * app update without a store build). Quarter-turn buttons; a plan over the face cap shows the
 * "too large" message instead of drawing.
 */
export function PlanIso({ plan, levelId }: { plan: PlanScene; levelId: string }) {
  const [width, setWidth] = useState(0);
  const [turn, setTurn] = useState(0);
  const iso = useMemo(() => planIsometricFaces(plan, turn, levelId), [plan, turn, levelId]);
  const box = useMemo(() => {
    const xs = iso.faces.flatMap((f) => f.points.map((p) => p.x));
    const ys = iso.faces.flatMap((f) => f.points.map((p) => p.y));
    if (!xs.length) return null;
    const minX = Math.min(...xs);
    const minY = Math.min(...ys);
    return { minX, minY, w: Math.max(...xs) - minX || 1, h: Math.max(...ys) - minY || 1 };
  }, [iso]);

  if (iso.over_cap) return <Banner tone="info" title={PLAN_APP.tooLarge} />;
  if (!box)
    return (
      <Text variant="bodyLg" tone="secondary">
        {PLAN_APP.isoEmpty}
      </Text>
    );
  const height = width ? Math.min((width * box.h) / box.w, width * 1.2) : space[80] * 3;
  const stroke = box.w / Math.max(width, 1);
  return (
    <View style={styles.frame}>
      <View
        style={[styles.box, { height }]}
        onLayout={(e: LayoutChangeEvent) => setWidth(e.nativeEvent.layout.width)}
        accessible
        accessibilityLabel={`3D view of ${plan.name}. The room list has every room in words.`}
        testID="plan-iso"
      >
        {width ? (
          <Svg width={width} height={height} viewBox={`${box.minX} ${box.minY} ${box.w} ${box.h}`}>
            {iso.faces.map((f, i) => (
              <Polygon
                key={i}
                points={f.points.map((p) => `${p.x},${p.y}`).join(' ')}
                fill={f.fill}
                fillOpacity={1 - f.shade}
                stroke={color.borderStrong}
                strokeWidth={stroke}
              />
            ))}
          </Svg>
        ) : null}
      </View>
      <View style={styles.turns}>
        <Button
          label={PLAN_APP.turnLeft}
          variant="secondary"
          size="md"
          fullWidth={false}
          onPress={() => setTurn((t) => (t + 3) % 4)}
        />
        <Button
          label={PLAN_APP.turnRight}
          variant="secondary"
          size="md"
          fullWidth={false}
          onPress={() => setTurn((t) => (t + 1) % 4)}
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  frame: { gap: space[8] },
  box: {
    width: '100%',
    overflow: 'hidden',
    backgroundColor: color.bgSubtle,
    borderRadius: radius.tile,
  },
  turns: { flexDirection: 'row', gap: space[8] },
});
