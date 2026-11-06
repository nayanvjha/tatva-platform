import type { DesignSceneAny } from '@tatva/contracts';
import { isometricFaces } from '@tatva/design';
import { useMemo, useState } from 'react';
import { StyleSheet, View, type LayoutChangeEvent } from 'react-native';
import Svg, { G, Polygon } from 'react-native-svg';
import { color, space } from '@/theme';

/**
 * The 3D view: extruded footprints from the same scene graph as the plan, in a fixed isometric
 * projection that can be turned by quarter turns. Massing only; the visualisation stage renders.
 * TB-8 (D-TB-65): columns and beams come as grey boxes from the engine, with their own ids.
 */
export function IsoView({
  scene,
  turn = 0,
  selectedId,
}: {
  scene: DesignSceneAny;
  turn?: number;
  selectedId?: string | null;
}) {
  const [width, setWidth] = useState(0);
  const faces = useMemo(() => isometricFaces(scene, turn), [scene, turn]);
  const box = useMemo(() => {
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const f of faces) {
      for (const p of f.points) {
        minX = Math.min(minX, p.x);
        minY = Math.min(minY, p.y);
        maxX = Math.max(maxX, p.x);
        maxY = Math.max(maxY, p.y);
      }
    }
    return { minX, minY, w: maxX - minX, h: maxY - minY };
  }, [faces]);
  const height = width ? (width * box.h) / box.w : space[80] * 3;
  const pts = (f: (typeof faces)[number]) => f.points.map((p) => `${p.x},${p.y}`).join(' ');
  return (
    <View
      style={[styles.box, { height }]}
      onLayout={(e: LayoutChangeEvent) => setWidth(e.nativeEvent.layout.width)}
      testID="iso-view"
      accessibilityLabel={`3D massing view of ${scene.room.name}`}
    >
      {width ? (
        <Svg width={width} height={height} viewBox={`${box.minX} ${box.minY} ${box.w} ${box.h}`}>
          {faces.map((f, i) => (
            <G key={i}>
              <Polygon
                points={pts(f)}
                fill={f.fill}
                stroke={
                  f.object_id && f.object_id === selectedId
                    ? color.actionPrimary
                    : color.borderStrong
                }
                strokeWidth={f.object_id && f.object_id === selectedId ? 24 : 6}
              />
              {f.shade > 0 ? (
                <Polygon points={pts(f)} fill={color.textPrimary} fillOpacity={f.shade} />
              ) : null}
            </G>
          ))}
        </Svg>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  box: { width: '100%', backgroundColor: color.bgPage },
});
