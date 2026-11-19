import type { DesignSceneAny, SceneObject, ValidationReport } from '@tatva/contracts';
import {
  beamRect,
  beamsOf,
  columnRect,
  columnsOf,
  doorSweep,
  footprint,
  libraryMaterial,
  notchRects,
  pointInPolygon,
  roomOutline,
  servicesOf,
  windowZone,
} from '@tatva/design';
import { useEffect, useState } from 'react';
import {
  StyleSheet,
  View,
  type GestureResponderEvent,
  type LayoutChangeEvent,
  type ViewProps,
} from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Svg, { Circle, G, Line, Path, Polygon, Rect, Text as SvgText } from 'react-native-svg';
import { color, space } from '@/theme';
import { Button } from '@/components/Button';
import { DS, SERVICE_TAG } from './copy';
import {
  FIT_VIEW,
  HANDLE_HIT_PT,
  handlePoint,
  resizeFromHandle,
  PinchPanTracker,
  clearDims,
  hatchLines,
  mmLabel,
  roomSideDims,
  servicePointAt,
  toContent,
  type DimLine,
  type PlanXf,
} from './planGeometry';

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
 *
 * TB-8: the outline follows the room's notches (hatched), a wall thickness is an outer band,
 * columns are grey, beams dashed strips and service points labelled dots on their wall. Pinch
 * zooms 1x to 4x and two fingers move the plan (D-TB-62); one finger still drags a piece, through
 * the View responder, which a pinch or a two-finger pan cancels when it starts. Dimension lines
 * (D-TB-63) show the room's sides and the selected piece's clear distances when `dimensions` is on.
 */
export function PlanView({
  scene,
  report,
  selectedId,
  selectedIds,
  onSelect,
  onMove,
  onResize,
  interactive = true,
  maxHeight,
  dimensions = false,
  canDrag = true,
  zoomable = false,
}: {
  scene: DesignSceneAny;
  report: ValidationReport | null;
  selectedId?: string | null;
  /** Select several (D-TB-64): every piece in the set is outlined as selected. */
  selectedIds?: readonly string[];
  onSelect?: (id: string | null) => void;
  onMove?: (id: string, x: number, y: number) => void;
  /** EC-012 stage 3 (D-EC-1211): the selected piece's corner handle; no handle when absent. */
  onResize?: (id: string, width_mm: number, depth_mm: number) => void;
  interactive?: boolean;
  maxHeight?: number;
  dimensions?: boolean;
  /** False while selecting several: a tap toggles, nothing moves. */
  canDrag?: boolean;
  /** Pinch zoom, two-finger pan and a "Fit" button (the editor). The view is kept here so a
   * pinch re-renders only the plan, not the whole editor (low-end Android). */
  zoomable?: boolean;
}) {
  const [width, setWidth] = useState(0);
  const [view, setView] = useState<PlanXf>(FIT_VIEW);
  const [track] = useState(() => new PinchPanTracker());
  useEffect(() => {
    track.sync(view);
  }, [track, view]);
  const [drag, setDrag] = useState<{
    id: string;
    /** EC-012 stage 3: a drag of the corner handle resizes; any other drag moves. */
    mode: 'move' | 'resize';
    dx: number;
    dy: number;
    x: number;
    y: number;
    w: number;
    d: number;
  } | null>(null);
  const W = scene.room.width.value_mm;
  const D = scene.room.depth.value_mm;
  const avail = Math.max(1, width - PAD * 2);
  const k = Math.min(avail / W, maxHeight ? (maxHeight - PAD * 2) / D : Infinity);
  const h = D * k + PAD * 2;
  const toPx = (p: Point) => ({ x: PAD + p.x * k, y: PAD + p.y * k });

  const toMm = (x: number, y: number) => {
    const c = toContent(track.current(), x, y);
    return { x: (c.x - PAD) / k, y: (c.y - PAD) / k };
  };
  const columns = columnsOf(scene);
  const hit = (x: number, y: number): SceneObject | undefined => {
    const p = toMm(x, y);
    const objs = [...scene.objects].reverse();
    return (
      objs.find((o) => !o.floor_layer && pointInPolygon(p, footprint(o))) ??
      objs.find((o) => pointInPolygon(p, footprint(o)))
    );
  };
  const hitColumn = (x: number, y: number) => {
    const p = toMm(x, y);
    return columns.find((c) => {
      const r = columnRect(c);
      return p.x >= r.minX && p.x <= r.maxX && p.y >= r.minY && p.y <= r.maxY;
    });
  };
  // Touch handling with the View responder props: the drag in progress is state, set only in
  // the handlers, and the move is committed (the editor snaps it) on release.
  const handlers: ViewProps = interactive
    ? {
        onStartShouldSetResponder: () => true,
        onResponderGrant: (e: GestureResponderEvent) => {
          const { locationX, locationY } = e.nativeEvent;
          const sel = scene.objects.find((x) => x.id === selectedId);
          if (onResize && canDrag && sel && !sel.locked) {
            const p = toMm(locationX, locationY);
            const hp = handlePoint(sel);
            const reach = HANDLE_HIT_PT / (k * track.current().s);
            if (Math.hypot(p.x - hp.x, p.y - hp.y) <= reach) {
              const { x_mm: x, y_mm: y, width_mm: w, depth_mm: d } = sel;
              setDrag({ id: sel.id, mode: 'resize', dx: 0, dy: 0, x, y, w, d });
              return;
            }
          }
          const o = hit(locationX, locationY);
          onSelect?.(o?.id ?? hitColumn(locationX, locationY)?.id ?? null);
          if (o && !o.locked && canDrag) {
            const p = toMm(locationX, locationY);
            setDrag({
              id: o.id,
              mode: 'move',
              dx: o.x_mm - p.x,
              dy: o.y_mm - p.y,
              x: o.x_mm,
              y: o.y_mm,
              w: o.width_mm,
              d: o.depth_mm,
            });
          } else setDrag(null);
        },
        onResponderMove: (e: GestureResponderEvent) => {
          if (!drag) return;
          const p = toMm(e.nativeEvent.locationX, e.nativeEvent.locationY);
          if (drag.mode === 'resize') {
            const o = scene.objects.find((x) => x.id === drag.id);
            if (!o) return;
            const r = resizeFromHandle(o, p);
            setDrag({ ...drag, w: r.width_mm, d: r.depth_mm });
          } else setDrag({ ...drag, x: p.x + drag.dx, y: p.y + drag.dy });
        },
        onResponderRelease: () => {
          const d = drag;
          setDrag(null);
          if (!d) return;
          const o = scene.objects.find((x) => x.id === d.id);
          if (!o) return;
          if (d.mode === 'resize') {
            if (d.w !== o.width_mm || d.d !== o.depth_mm) onResize?.(d.id, d.w, d.d);
          } else if (Math.hypot(d.x - o.x_mm, d.y - o.y_mm) > 10) onMove?.(d.id, d.x, d.y);
        },
        // Keep a drag once it has started; otherwise let the screen's scroll take over.
        onResponderTerminationRequest: () => drag === null,
        onResponderTerminate: () => setDrag(null),
      }
    : {};

  // Pinch and two-finger pan (D-TB-62). Both apply their change since the last event to the
  // current view, so they compose when they run together.
  const boxH = width ? h : 0;
  const canZoom = zoomable && interactive && width > 0;
  const fit = view.s === 1 && view.tx === 0 && view.ty === 0;
  const pinch = Gesture.Pinch()
    .runOnJS(true)
    .enabled(canZoom)
    .onStart(() => track.startPinch())
    .onUpdate((e) => setView(track.pinch(e.scale, e.focalX, e.focalY, width, boxH)));
  const pan = Gesture.Pan()
    .runOnJS(true)
    .enabled(canZoom)
    .minPointers(2)
    .maxPointers(2)
    .onStart(() => track.startPan())
    .onUpdate((e) => setView(track.pan(e.translationX, e.translationY, width, boxH)));
  const gesture = Gesture.Simultaneous(pinch, pan);

  const floor = libraryMaterial(scene.room.floor_material_id)?.swatch_hex ?? color.bgSubtle;
  const outline = poly0(roomOutline(scene));
  const thickness = scene.schema_version === 2 ? scene.room.wall_thickness_mm : null;
  const selectedObj = scene.objects.find((o) => o.id === selectedId);
  const dims: DimLine[] = dimensions
    ? [...roomSideDims(scene), ...(selectedObj ? clearDims(scene, selectedObj) : [])]
    : [];
  const chosen = new Set(selectedIds ?? (selectedId ? [selectedId] : []));
  // EC-012 stage 3 (D-EC-1211): one selected, unlocked piece shows its corner handle.
  const handleObj = onResize && canDrag && selectedObj && !selectedObj.locked ? selectedObj : null;
  const handleAt = handleObj
    ? toPx(
        handlePoint(
          drag?.id === handleObj.id
            ? { ...handleObj, x_mm: drag.x, y_mm: drag.y, width_mm: drag.w, depth_mm: drag.d }
            : handleObj,
        ),
      )
    : null;
  function poly0(pts: readonly Point[]) {
    return pts
      .map((p) => {
        const q = toPx(p);
        return `${q.x},${q.y}`;
      })
      .join(' ');
  }
  const poly = poly0;
  const objects = [...scene.objects].sort((a, b) => Number(b.floor_layer) - Number(a.floor_layer));

  return (
    <View style={styles.frame}>
      <GestureDetector gesture={gesture}>
        <View
          style={[styles.box, { height: width ? h : space[80] * 3 }]}
          onLayout={(e: LayoutChangeEvent) => setWidth(e.nativeEvent.layout.width)}
          {...handlers}
          accessibilityLabel={`Plan of ${scene.room.name}, ${W} by ${D} millimetres, ${scene.objects.length} pieces`}
          testID="plan-view"
        >
          {width ? (
            <Svg width={width} height={h}>
              <G transform={`translate(${view.tx} ${view.ty}) scale(${view.s})`}>
                {thickness ? (
                  <Polygon
                    points={outline}
                    fill="none"
                    stroke={color.borderStrong}
                    strokeOpacity={0.6}
                    strokeWidth={thickness * k * 2}
                    strokeLinejoin="miter"
                    testID="plan-wall-band"
                  />
                ) : null}
                <Polygon points={outline} fill={floor} />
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
                {notchRects(scene).map(({ notch, rect }) => (
                  <G key={`notch-${notch.corner}`} testID={`plan-notch-${notch.corner}`}>
                    <Rect
                      x={PAD + rect.minX * k}
                      y={PAD + rect.minY * k}
                      width={(rect.maxX - rect.minX) * k}
                      height={(rect.maxY - rect.minY) * k}
                      fill={color.bgSunken}
                    />
                    {hatchLines(rect, 200).map(([a, b], i) => {
                      const p = toPx(a);
                      const q = toPx(b);
                      return (
                        <Line
                          key={i}
                          x1={p.x}
                          y1={p.y}
                          x2={q.x}
                          y2={q.y}
                          stroke={color.borderStrong}
                          strokeWidth={0.75}
                        />
                      );
                    })}
                  </G>
                ))}
                {scene.ceiling.style !== 'none' && scene.ceiling.band_mm > 0 ? (
                  <Rect
                    x={PAD + scene.ceiling.band_mm * k}
                    y={PAD + scene.ceiling.band_mm * k}
                    width={Math.max(0, (W - 2 * scene.ceiling.band_mm) * k)}
                    height={Math.max(0, (D - 2 * scene.ceiling.band_mm) * k)}
                    rx={
                      scene.ceiling.style === 'rounded_corners'
                        ? scene.ceiling.corner_radius_mm * k
                        : 0
                    }
                    fill="none"
                    stroke={color.textTertiary}
                    strokeDasharray="4 4"
                    strokeWidth={1}
                  />
                ) : null}
                {objects.map((o) => {
                  const live =
                    drag?.id === o.id
                      ? { ...o, x_mm: drag.x, y_mm: drag.y, width_mm: drag.w, depth_mm: drag.d }
                      : o;
                  const pts = footprint(live);
                  const sev = severityOf(report, o.id);
                  const selected = chosen.has(o.id);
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
                {handleAt ? (
                  <Circle
                    cx={handleAt.x}
                    cy={handleAt.y}
                    r={9 / view.s}
                    fill={color.surfaceCard}
                    stroke={color.actionPrimary}
                    strokeWidth={2 / view.s}
                    testID="resize-handle"
                  />
                ) : null}
                {columns.map((c) => {
                  const r = columnRect(c);
                  return (
                    <Rect
                      key={c.id}
                      testID={`plan-column-${c.id}`}
                      x={PAD + r.minX * k}
                      y={PAD + r.minY * k}
                      width={(r.maxX - r.minX) * k}
                      height={(r.maxY - r.minY) * k}
                      fill={color.textTertiary}
                      stroke={c.id === selectedId ? color.actionPrimary : color.textPrimary}
                      strokeWidth={c.id === selectedId ? 3 : 1}
                    />
                  );
                })}
                {beamsOf(scene).map((b) => {
                  const r = beamRect(scene, b);
                  return (
                    <Rect
                      key={b.id}
                      testID={`plan-beam-${b.id}`}
                      x={PAD + r.minX * k}
                      y={PAD + r.minY * k}
                      width={(r.maxX - r.minX) * k}
                      height={(r.maxY - r.minY) * k}
                      fill={color.textTertiary}
                      fillOpacity={0.12}
                      stroke={b.id === selectedId ? color.actionPrimary : color.textSecondary}
                      strokeWidth={b.id === selectedId ? 2 : 1}
                      strokeDasharray="6 4"
                    />
                  );
                })}
                <Polygon
                  points={outline}
                  fill="none"
                  stroke={color.textPrimary}
                  strokeWidth={4}
                  strokeLinejoin="miter"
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
                      <Polygon
                        points={poly(gap)}
                        stroke={color.bgPage}
                        strokeWidth={5}
                        fill="none"
                      />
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
                {servicesOf(scene).map((sp) => {
                  const at = servicePointAt(scene, sp);
                  const c = toPx(at);
                  const on = sp.id === selectedId;
                  return (
                    <G key={sp.id} testID={`plan-service-${sp.id}`}>
                      <Circle
                        cx={c.x}
                        cy={c.y}
                        r={on ? 6 : 4.5}
                        fill={color.warningText}
                        stroke={on ? color.actionPrimary : color.bgPage}
                        strokeWidth={on ? 2 : 1}
                      />
                      <SvgText
                        x={c.x + at.inward.x * 12}
                        y={c.y + at.inward.y * 12 + 3}
                        fontSize={8}
                        textAnchor="middle"
                        fill={color.textPrimary}
                      >
                        {SERVICE_TAG[sp.kind]}
                      </SvgText>
                    </G>
                  );
                })}
                {dims.map((d) => (
                  <Dimension key={d.id} d={d} toPx={toPx} />
                ))}
              </G>
            </Svg>
          ) : null}
        </View>
      </GestureDetector>
      {zoomable && !fit ? (
        <View style={styles.fit}>
          <Button
            label={DS.fit}
            accessibilityLabel="Fit the plan to the screen"
            variant="secondary"
            size="sm"
            fullWidth={false}
            onPress={() => {
              track.sync(FIT_VIEW);
              setView(FIT_VIEW);
            }}
          />
        </View>
      ) : null}
    </View>
  );
}

/** One dimension line: offset from the measured stretch, end ticks and the mm label. */
function Dimension({ d, toPx }: { d: DimLine; toPx: (p: Point) => Point }) {
  const off = d.kind === 'side' ? 11 : 0;
  const a = toPx(d.a);
  const b = toPx(d.b);
  const ax = a.x + d.normal.x * off;
  const ay = a.y + d.normal.y * off;
  const bx = b.x + d.normal.x * off;
  const by = b.y + d.normal.y * off;
  const tick = 3;
  const mx = (ax + bx) / 2 + d.normal.x * (d.kind === 'side' ? 6 : 7);
  const my = (ay + by) / 2 + d.normal.y * (d.kind === 'side' ? 6 : 7);
  const vertical = Math.abs(bx - ax) < Math.abs(by - ay);
  const tone = d.kind === 'side' ? color.textSecondary : color.actionPrimary;
  return (
    <G testID={`plan-dim-${d.id}`}>
      <Line x1={ax} y1={ay} x2={bx} y2={by} stroke={tone} strokeWidth={0.75} />
      <Line
        x1={ax - d.normal.x * tick}
        y1={ay - d.normal.y * tick}
        x2={ax + d.normal.x * tick}
        y2={ay + d.normal.y * tick}
        stroke={tone}
        strokeWidth={0.75}
      />
      <Line
        x1={bx - d.normal.x * tick}
        y1={by - d.normal.y * tick}
        x2={bx + d.normal.x * tick}
        y2={by + d.normal.y * tick}
        stroke={tone}
        strokeWidth={0.75}
      />
      <SvgText
        x={mx}
        y={my + 3}
        fontSize={8}
        textAnchor="middle"
        fill={tone}
        transform={vertical ? `rotate(-90 ${mx} ${my})` : undefined}
      >
        {mmLabel(d.mm)}
      </SvgText>
    </G>
  );
}

const styles = StyleSheet.create({
  frame: { width: '100%' },
  box: { width: '100%', backgroundColor: color.bgPage, overflow: 'hidden' },
  fit: { position: 'absolute', top: space[8], right: space[8] },
});
