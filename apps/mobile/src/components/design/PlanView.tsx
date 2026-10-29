import type { DesignScene, SceneObject, ValidationReport } from '@tatva/contracts';
import { doorSweep, footprint, libraryMaterial, pointInPolygon, windowZone } from '@tatva/design';
import { useState } from 'react';
import {
  StyleSheet,
  View,
  type GestureResponderEvent,
  type LayoutChangeEvent,
  type ViewProps,
} from 'react-native';
import Svg, { G, Line, Path, Polygon, Rect, Text as SvgText } from 'react-native-svg';
import { color, space } from '@/theme';

const PAD = 24;

type Point = { x: number; y: number };

function severityOf(report: ValidationReport | null, id: string): 'error' | 'warning' | null {
  if (!report) return null;
  let worst: 'error' | 'warning' | null = null;
  for (const f of report.findings) {
    if (!f.object_ids.includes(id)) continue;
    if (f.severity === 'error') return 'error';
    if (f.severity === 'warning') worst = 'warning';
  }
  return worst;
}

/**
 * The plan view (master prompt §10): the room drawn to scale from the scene graph, with doors and
 * their sweep, windows, the false ceiling band and every object footprint. Tap selects; dragging a
 * selected, unlocked object moves it, and the move is committed (snapped) on release. Colours of
 * objects come from their material swatch; the outline shows the worst finding on the object.
 */
export function PlanView({
  scene,
  report,
  selectedId,
  onSelect,
  onMove,
  interactive = true,
  maxHeight,
}: {
  scene: DesignScene;
  report: ValidationReport | null;
  selectedId?: string | null;
  onSelect?: (id: string | null) => void;
  onMove?: (id: string, x: number, y: number) => void;
  interactive?: boolean;
  maxHeight?: number;
}) {
  const [width, setWidth] = useState(0);
  const [drag, setDrag] = useState<{
    id: string;
    dx: number;
    dy: number;
    x: number;
    y: number;
  } | null>(null);
  const W = scene.room.width.value_mm;
  const D = scene.room.depth.value_mm;
  const avail = Math.max(1, width - PAD * 2);
  const k = Math.min(avail / W, maxHeight ? (maxHeight - PAD * 2) / D : Infinity);
  const h = D * k + PAD * 2;
  const toPx = (p: Point) => ({ x: PAD + p.x * k, y: PAD + p.y * k });

  const toMm = (x: number, y: number) => ({ x: (x - PAD) / k, y: (y - PAD) / k });
  const hit = (x: number, y: number): SceneObject | undefined => {
    const p = toMm(x, y);
    const objs = [...scene.objects].reverse();
    return (
      objs.find((o) => !o.floor_layer && pointInPolygon(p, footprint(o))) ??
      objs.find((o) => pointInPolygon(p, footprint(o)))
    );
  };
  // Touch handling with the View responder props: the drag in progress is state, set only in
  // the handlers, and the move is committed (the editor snaps it) on release.
  const handlers: ViewProps = interactive
    ? {
        onStartShouldSetResponder: () => true,
        onResponderGrant: (e: GestureResponderEvent) => {
          const { locationX, locationY } = e.nativeEvent;
          const o = hit(locationX, locationY);
          onSelect?.(o?.id ?? null);
          if (o && !o.locked) {
            const p = toMm(locationX, locationY);
            setDrag({ id: o.id, dx: o.x_mm - p.x, dy: o.y_mm - p.y, x: o.x_mm, y: o.y_mm });
          } else setDrag(null);
        },
        onResponderMove: (e: GestureResponderEvent) => {
          if (!drag) return;
          const p = toMm(e.nativeEvent.locationX, e.nativeEvent.locationY);
          setDrag({ ...drag, x: p.x + drag.dx, y: p.y + drag.dy });
        },
        onResponderRelease: () => {
          const d = drag;
          setDrag(null);
          if (!d) return;
          const o = scene.objects.find((x) => x.id === d.id);
          if (o && Math.hypot(d.x - o.x_mm, d.y - o.y_mm) > 10) onMove?.(d.id, d.x, d.y);
        },
        // Keep a drag once it has started; otherwise let the screen's scroll take over.
        onResponderTerminationRequest: () => drag === null,
        onResponderTerminate: () => setDrag(null),
      }
    : {};

  const floor = libraryMaterial(scene.room.floor_material_id)?.swatch_hex ?? color.bgSubtle;
  const poly = (pts: readonly Point[]) =>
    pts
      .map((p) => {
        const q = toPx(p);
        return `${q.x},${q.y}`;
      })
      .join(' ');
  const objects = [...scene.objects].sort((a, b) => Number(b.floor_layer) - Number(a.floor_layer));

  return (
    <View
      style={[styles.box, { height: width ? h : space[80] * 3 }]}
      onLayout={(e: LayoutChangeEvent) => setWidth(e.nativeEvent.layout.width)}
      {...handlers}
      accessibilityLabel={`Plan of ${scene.room.name}, ${W} by ${D} millimetres, ${scene.objects.length} pieces`}
      testID="plan-view"
    >
      {width ? (
        <Svg width={width} height={h}>
          <Rect x={PAD} y={PAD} width={W * k} height={D * k} fill={floor} />
          {Array.from({ length: Math.floor(W / 500) }, (_, i) => (
            <Line
              key={`gx${i}`}
              x1={PAD + (i + 1) * 500 * k}
              y1={PAD}
              x2={PAD + (i + 1) * 500 * k}
              y2={PAD + D * k}
              stroke={color.borderSubtle}
              strokeWidth={0.5}
            />
          ))}
          {Array.from({ length: Math.floor(D / 500) }, (_, i) => (
            <Line
              key={`gy${i}`}
              x1={PAD}
              y1={PAD + (i + 1) * 500 * k}
              x2={PAD + W * k}
              y2={PAD + (i + 1) * 500 * k}
              stroke={color.borderSubtle}
              strokeWidth={0.5}
            />
          ))}
          {scene.ceiling.style !== 'none' && scene.ceiling.band_mm > 0 ? (
            <Rect
              x={PAD + scene.ceiling.band_mm * k}
              y={PAD + scene.ceiling.band_mm * k}
              width={Math.max(0, (W - 2 * scene.ceiling.band_mm) * k)}
              height={Math.max(0, (D - 2 * scene.ceiling.band_mm) * k)}
              rx={
                scene.ceiling.style === 'rounded_corners' ? scene.ceiling.corner_radius_mm * k : 0
              }
              fill="none"
              stroke={color.textTertiary}
              strokeDasharray="4 4"
              strokeWidth={1}
            />
          ) : null}
          {objects.map((o) => {
            const live = drag?.id === o.id ? { ...o, x_mm: drag.x, y_mm: drag.y } : o;
            const pts = footprint(live);
            const sev = severityOf(report, o.id);
            const selected = o.id === selectedId;
            const stroke = selected
              ? color.actionPrimary
              : sev === 'error'
                ? color.dangerText
                : sev === 'warning'
                  ? color.warningText
                  : color.borderStrong;
            const fill = libraryMaterial(o.material_id)?.swatch_hex ?? color.surfaceCard;
            const front = [pts[2]!, pts[3]!];
            const c = toPx({ x: live.x_mm, y: live.y_mm });
            const big = Math.min(o.width_mm, o.depth_mm) * k > 36;
            return (
              <G key={o.id} testID={`plan-object-${o.id}`}>
                <Polygon
                  points={poly(pts)}
                  fill={fill}
                  fillOpacity={o.floor_layer ? 0.45 : 0.9}
                  stroke={stroke}
                  strokeWidth={selected ? 3 : sev ? 2 : 1}
                  strokeDasharray={o.locked ? '3 2' : undefined}
                />
                {!o.floor_layer ? (
                  <Polygon
                    points={poly(front)}
                    stroke={color.textPrimary}
                    strokeWidth={2}
                    fill="none"
                  />
                ) : null}
                {big ? (
                  <SvgText
                    x={c.x}
                    y={c.y}
                    fontSize={10}
                    textAnchor="middle"
                    fill={color.textPrimary}
                  >
                    {o.category.replace('_', ' ')}
                  </SvgText>
                ) : null}
              </G>
            );
          })}
          <Rect
            x={PAD}
            y={PAD}
            width={W * k}
            height={D * k}
            fill="none"
            stroke={color.textPrimary}
            strokeWidth={4}
          />
          {scene.room.openings.map((op) => {
            if (op.kind === 'window') {
              const z = windowZone(op, W, D, 1);
              return (
                <Polygon
                  key={op.id}
                  points={poly(z)}
                  stroke={color.infoText}
                  strokeWidth={5}
                  fill="none"
                />
              );
            }
            const gap = windowZone(op, W, D, 1);
            const sweep = doorSweep(op, W, D);
            const arc = sweep
              ? `M ${poly([sweep[0]!])} L ${poly([sweep[1]!])} ${sweep
                  .slice(2)
                  .map((p) => `L ${poly([p])}`)
                  .join(' ')} Z`
              : null;
            return (
              <G key={op.id}>
                <Polygon points={poly(gap)} stroke={color.bgPage} strokeWidth={5} fill="none" />
                {arc ? (
                  <Path
                    d={arc}
                    stroke={color.textSecondary}
                    strokeWidth={1}
                    fill="none"
                    strokeDasharray="2 3"
                  />
                ) : null}
              </G>
            );
          })}
        </Svg>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  box: { width: '100%', backgroundColor: color.bgPage },
});
