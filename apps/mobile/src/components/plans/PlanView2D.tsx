import type { PlanScene } from '@tatva/contracts';
import { analysePlan, pointAt } from '@tatva/design';
import { useMemo, useState } from 'react';
import { StyleSheet, View, type LayoutChangeEvent } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Svg, { G, Line, Path, Polygon, Text as SvgText } from 'react-native-svg';
import { Button } from '@/components/Button';
import { color, radius, space } from '@/theme';
import type { RoomRow } from '@/lib/plan-view-model';
import { PLAN_APP } from './copy';

/**
 * DS-041 item 6 (BF-151): the read-only 2D plan of one floor. Walls, doors with their swing arcs,
 * windows and room fills come from the engine's analysis (`analysePlan`); each room shows its name
 * and size when it fits. Pinch to zoom and drag to pan (the installed gesture handler, no new
 * native module); "Fit" puts the whole floor back. Tapping a room selects it (for "this room" in
 * the sheet and for the room list). Nothing here edits the plan.
 */

const ROOM_FILL = color.bgSubtle;
const ROOM_FILL_SELECTED = color.surfaceSelected;
const WALL = color.textPrimary;
const WINDOW = color.infoText;
const PAD_MM = 600;
const MIN_SCALE = 1;
const MAX_SCALE = 6;

type View2 = { s: number; tx: number; ty: number };
const FIT: View2 = { s: 1, tx: 0, ty: 0 };

export function PlanView2D({
  plan,
  levelId,
  rows,
  selectedRoomId,
  onSelectRoom,
}: {
  plan: PlanScene;
  levelId: string;
  rows: readonly RoomRow[];
  selectedRoomId: string | null;
  onSelectRoom: (id: string | null) => void;
}) {
  const [width, setWidth] = useState(0);
  const [view, setView] = useState<View2>(FIT);
  const [start, setStart] = useState<View2>(FIT);
  const an = useMemo(() => analysePlan(plan, levelId), [plan, levelId]);
  const box = useMemo(() => {
    const xs: number[] = [];
    const ys: number[] = [];
    for (const g of an.walls.values()) {
      xs.push(g.a.x, g.b.x);
      ys.push(g.a.y, g.b.y);
    }
    if (!xs.length) return null;
    const minX = Math.min(...xs) - PAD_MM;
    const minY = Math.min(...ys) - PAD_MM;
    return { minX, minY, w: Math.max(...xs) + PAD_MM - minX, h: Math.max(...ys) + PAD_MM - minY };
  }, [an]);
  const height = box && width ? Math.min((width * box.h) / box.w, width * 1.4) : space[80] * 3;
  const mmPerPx = box && width ? Math.max(box.w / width, box.h / height) : 1;
  const font = 13 * mmPerPx;

  const pinch = Gesture.Pinch()
    .runOnJS(true)
    .onStart(() => setStart(view))
    .onUpdate((e) =>
      setView({ ...start, s: Math.min(MAX_SCALE, Math.max(MIN_SCALE, start.s * e.scale)) }),
    );
  const pan = Gesture.Pan()
    .runOnJS(true)
    .minDistance(8)
    .onStart(() => setStart(view))
    .onUpdate((e) =>
      setView((v) => ({ ...v, tx: start.tx + e.translationX, ty: start.ty + e.translationY })),
    );
  const gesture = Gesture.Simultaneous(pinch, pan);

  const label = `Plan of ${plan.name}, ${rows.length} rooms. ${PLAN_APP.roomList} has every room in words.`;
  const pts = (ps: readonly { x: number; y: number }[]) => ps.map((p) => `${p.x},${p.y}`).join(' ');

  return (
    <View style={styles.frame}>
      <GestureDetector gesture={gesture}>
        <View
          style={[styles.box, { height }]}
          onLayout={(e: LayoutChangeEvent) => setWidth(e.nativeEvent.layout.width)}
          accessible
          accessibilityLabel={label}
          testID="plan-2d"
        >
          {box && width ? (
            <View
              style={{
                transform: [{ translateX: view.tx }, { translateY: view.ty }, { scale: view.s }],
              }}
            >
              <Svg
                width={width}
                height={height}
                viewBox={`${box.minX} ${box.minY} ${box.w} ${box.h}`}
              >
                {an.rooms.map((g) =>
                  g.polygon ? (
                    <Polygon
                      key={g.room.id}
                      points={pts(g.polygon)}
                      fill={g.room.id === selectedRoomId ? ROOM_FILL_SELECTED : ROOM_FILL}
                      onPress={() => onSelectRoom(g.room.id === selectedRoomId ? null : g.room.id)}
                      testID={`plan-room-${g.room.id}`}
                    />
                  ) : null,
                )}
                {[...an.walls.values()].map((g) => (
                  <Line
                    key={g.wall.id}
                    x1={g.a.x}
                    y1={g.a.y}
                    x2={g.b.x}
                    y2={g.b.y}
                    stroke={WALL}
                    strokeWidth={g.wall.thickness_mm}
                    strokeLinecap="square"
                  />
                ))}
                {an.openings.map((o) => {
                  const w = o.wall;
                  if (!w || !o.fits) return null;
                  const half = o.opening.width_mm / 2;
                  const a = pointAt(w, o.opening.offset_mm - half);
                  const b = pointAt(w, o.opening.offset_mm + half);
                  const gap = (
                    <Line
                      key={`${o.opening.id}-gap`}
                      x1={a.x}
                      y1={a.y}
                      x2={b.x}
                      y2={b.y}
                      stroke={o.opening.kind === 'window' ? WINDOW : color.bgPage}
                      strokeWidth={w.wall.thickness_mm + 2}
                    />
                  );
                  if (
                    o.opening.kind !== 'door' ||
                    o.opening.swing === 'none' ||
                    o.opening.swing === 'sliding'
                  )
                    return <G key={o.opening.id}>{gap}</G>;
                  // The leaf hinges at one jamb and swings into the side the plan names.
                  const hinge = o.opening.swing === 'left' ? a : b;
                  const free = o.opening.swing === 'left' ? b : a;
                  const n = { x: -w.dir.y * o.opening.side, y: w.dir.x * o.opening.side };
                  const leaf = {
                    x: hinge.x + n.x * o.opening.width_mm,
                    y: hinge.y + n.y * o.opening.width_mm,
                  };
                  return (
                    <G key={o.opening.id}>
                      {gap}
                      <Line
                        x1={hinge.x}
                        y1={hinge.y}
                        x2={leaf.x}
                        y2={leaf.y}
                        stroke={WALL}
                        strokeWidth={mmPerPx * 1.5}
                      />
                      <Path
                        d={`M ${leaf.x} ${leaf.y} A ${o.opening.width_mm} ${o.opening.width_mm} 0 0 ${o.opening.side === (o.opening.swing === 'left' ? 1 : -1) ? 1 : 0} ${free.x} ${free.y}`}
                        stroke={WALL}
                        strokeWidth={mmPerPx}
                        fill="none"
                      />
                    </G>
                  );
                })}
                {an.rooms.map((g) => {
                  if (!g.polygon) return null;
                  const row = rows.find((r) => r.id === g.room.id);
                  const xs = g.polygon.map((p) => p.x);
                  const ys = g.polygon.map((p) => p.y);
                  const rw = Math.max(...xs) - Math.min(...xs);
                  const cx = (Math.max(...xs) + Math.min(...xs)) / 2;
                  const cy = (Math.max(...ys) + Math.min(...ys)) / 2;
                  // A label is drawn only where it fits; the room list always has it.
                  if (rw < font * 6) return null;
                  return (
                    <G key={`${g.room.id}-label`}>
                      <SvgText
                        x={cx}
                        y={cy}
                        fontSize={font}
                        fill={color.textPrimary}
                        textAnchor="middle"
                      >
                        {g.room.name}
                      </SvgText>
                      {row?.area ? (
                        <SvgText
                          x={cx}
                          y={cy + font * 1.3}
                          fontSize={font * 0.85}
                          fill={color.textSecondary}
                          textAnchor="middle"
                        >
                          {row.estimated ? `${row.area} est.` : row.area}
                        </SvgText>
                      ) : null}
                    </G>
                  );
                })}
              </Svg>
            </View>
          ) : null}
        </View>
      </GestureDetector>
      <Button
        label={PLAN_APP.fit}
        variant="secondary"
        size="md"
        fullWidth={false}
        onPress={() => setView(FIT)}
        accessibilityLabel="Fit the whole plan on screen"
      />
    </View>
  );
}

const styles = StyleSheet.create({
  frame: { gap: space[8], alignItems: 'flex-start' },
  box: {
    width: '100%',
    overflow: 'hidden',
    backgroundColor: color.bgPage,
    borderColor: color.borderSubtle,
    borderWidth: 1,
    borderRadius: radius.tile,
  },
});
