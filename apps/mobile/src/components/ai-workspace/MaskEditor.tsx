/*
 * 02-SCREEN-SPECS.md section 4.5 "Region edit mode" on the phone (ARD 09, prompt 09 "Frontend app"):
 * the selected version with a mask layer over it and the mask toolbar above it. Tools: brush,
 * eraser, box and (when objects were found) tap to select; undo and clear; three brush sizes for a
 * finger. No lasso on the phone (the edit bar says the web has one).
 *
 * Gestures follow `DesignCanvas.tsx` and `editor/CanvasViewport.tsx`: react-native-gesture-handler
 * with `.runOnJS(true)`, no Reanimated. One finger paints (`Gesture.Pan()`, at most one pointer); two
 * fingers move and pinch the picture. Painting never sets state for every point: points go into a
 * buffer and the drawn stroke is refreshed at most once per animation frame (the low-end Android
 * phone). Strokes are drawn with react-native-svg paths in an SVG `Mask`, so erasing really removes
 * paint, and every point is kept in normalised 0 to 1 coordinates of the displayed picture.
 *
 * The selection itself belongs to the screen (`useMaskHistory`), so it survives the sheet snapping
 * and the phone going offline.
 */

import type { WorkspaceSegment } from '@tatva/contracts';
import {
  Brush,
  Eraser,
  MousePointerClick,
  SquareDashed,
  Undo2,
  X,
  type LucideIcon,
} from 'lucide-react-native';
import { useCallback, useEffect, useLayoutEffect, useMemo, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Svg, { Defs, Mask, Path, Rect } from 'react-native-svg';
import { PrivateImage } from '@/components/ai/PrivateImage';
import { radius, size, space } from '@/theme';
import { workspaceAccent, workspaceColor as c, workspaceMask } from '@/theme/workspace';
import {
  BRUSH_SIZES,
  boxFrom,
  canAdd,
  finishStroke,
  hitGridPath,
  keepPoint,
  segmentAt,
  unitPoint,
  type BrushSize,
  type MaskOp,
  type Point,
} from './edit-model';
import { t } from './workspace-copy';
import { WsText } from './ws-kit';

export type MaskTool = 'brush' | 'eraser' | 'box' | 'tap';

// ---- the selection's history (owned by the screen) -----------------------------------------------

export interface MaskHistory {
  ops: MaskOp[];
  /** Add one step (a stroke, a box); ignored when it would make more than 20 parts. */
  add: (op: MaskOp) => void;
  /** Replace the steps (tap to select toggles an object) as one undoable step. */
  set: (ops: MaskOp[]) => void;
  undo: () => void;
  clear: () => void;
  canUndo: boolean;
}

/** The selection as undoable snapshots; "Clear selection" is a step too, so Undo brings it back. */
export function useMaskHistory(): MaskHistory {
  const [stack, setStack] = useState<MaskOp[][]>([[]]);
  const ops = stack[stack.length - 1]!;
  const add = useCallback(
    (op: MaskOp) =>
      setStack((s) => {
        const top = s[s.length - 1]!;
        return canAdd(top, op) ? [...s, [...top, op]] : s;
      }),
    [],
  );
  const set = useCallback((next: MaskOp[]) => setStack((s) => [...s, next]), []);
  const undo = useCallback(() => setStack((s) => (s.length > 1 ? s.slice(0, -1) : s)), []);
  const clear = useCallback(() => setStack((s) => (s[s.length - 1]!.length ? [...s, []] : s)), []);
  return { ops, add, set, undo, clear, canUndo: stack.length > 1 };
}

// ---- geometry ------------------------------------------------------------------------------------

type Frame = { x: number; y: number; w: number; h: number };
type Zoom = { scale: number; x: number; y: number };

const ZOOM_MAX = 4;
const clampZoom = (z: number) => Math.max(1, Math.min(ZOOM_MAX, z));

/** Where a picture of this aspect sits inside the stage when fitted ("contain"). */
export function fittedRect(box: { w: number; h: number }, aspect: number | null): Frame {
  if (!aspect || box.w <= 0 || box.h <= 0) return { x: 0, y: 0, w: box.w, h: box.h };
  if (box.w / box.h > aspect) {
    const w = box.h * aspect;
    return { x: (box.w - w) / 2, y: 0, w, h: box.h };
  }
  const h = box.w / aspect;
  return { x: 0, y: (box.h - h) / 2, w: box.w, h };
}

/**
 * A touch in stage coordinates as a normalised point of the picture: the zoom (translate, then
 * scale about the stage centre) is undone first, then the fitted picture's frame.
 */
export function stageToUnit(
  sx: number,
  sy: number,
  box: { w: number; h: number },
  zoom: Zoom,
  rect: Frame,
): Point {
  const cx = box.w / 2;
  const cy = box.h / 2;
  const px = cx + (sx - cx - zoom.x) / zoom.scale;
  const py = cy + (sy - cy - zoom.y) / zoom.scale;
  return unitPoint(
    rect.w > 0 ? (px - rect.x) / rect.w : 0,
    rect.h > 0 ? (py - rect.y) / rect.h : 0,
  );
}

const fmt = (v: number) => Math.round(v * 10) / 10;

/** A stroke as an SVG path in the picture's frame. */
function strokePath(points: readonly Point[], rect: Frame): string {
  if (points.length === 0) return '';
  const [first, ...rest] = points;
  const pts = rest.length ? rest : [first!];
  return `M${fmt(first![0] * rect.w)} ${fmt(first![1] * rect.h)}${pts
    .map((p) => `L${fmt(p[0] * rect.w)} ${fmt(p[1] * rect.h)}`)
    .join('')}`;
}

// ---- touch input ---------------------------------------------------------------------------------

type InputProps = {
  tool: MaskTool;
  brush: BrushSize;
  segments: readonly WorkspaceSegment[];
  onToggleSegment: (label: string) => void;
  add: (op: MaskOp) => void;
};

/**
 * The touch side of the editor, outside React state: the stroke or box being drawn, buffered, and
 * shown through `onLive` at most once per animation frame (never a state update per point).
 */
export class MaskInput {
  private stroke: { mode: 'paint' | 'erase'; points: Point[] } | null = null;
  private boxDrag: { from: Point; to: Point } | null = null;
  private frame: number | null = null;
  private geometry: { box: { w: number; h: number }; zoom: Zoom; rect: Frame } = {
    box: { w: 0, h: 0 },
    zoom: { scale: 1, x: 0, y: 0 },
    rect: { x: 0, y: 0, w: 0, h: 0 },
  };
  private props: InputProps | null = null;

  constructor(private readonly onLive: (live: Live) => void) {}

  sync(geometry: MaskInput['geometry'], props: InputProps) {
    this.geometry = geometry;
    this.props = props;
  }

  private unit(x: number, y: number): Point {
    const g = this.geometry;
    return stageToUnit(x, y, g.box, g.zoom, g.rect);
  }

  private flush = () => {
    this.frame = null;
    if (this.stroke)
      this.onLive({ kind: 'stroke', mode: this.stroke.mode, points: this.stroke.points.slice() });
    else if (this.boxDrag) this.onLive({ kind: 'box', ...this.boxDrag });
  };

  private requestFlush() {
    if (this.frame === null) this.frame = requestAnimationFrame(this.flush);
  }

  private cancelFrame() {
    if (this.frame !== null) cancelAnimationFrame(this.frame);
    this.frame = null;
  }

  /** A stroke ends without being kept (a second finger, a cancelled gesture). */
  drop() {
    const had = this.stroke !== null || this.boxDrag !== null;
    this.cancelFrame();
    this.stroke = null;
    this.boxDrag = null;
    if (had) this.onLive(null);
  }

  begin(x: number, y: number) {
    const tool = this.props?.tool ?? 'brush';
    if (tool === 'tap') return;
    const p = this.unit(x, y);
    if (tool === 'box') this.boxDrag = { from: p, to: p };
    else this.stroke = { mode: tool === 'eraser' ? 'erase' : 'paint', points: [p] };
    this.requestFlush();
  }

  move(x: number, y: number) {
    const p = this.unit(x, y);
    if (this.boxDrag) {
      this.boxDrag.to = p;
      this.requestFlush();
      return;
    }
    const s = this.stroke;
    if (!s || !keepPoint(s.points[s.points.length - 1], p)) return;
    s.points.push(p);
    this.requestFlush();
  }

  end() {
    const s = this.stroke;
    const b = this.boxDrag;
    this.drop();
    const props = this.props;
    if (!props) return;
    if (s) {
      props.add({
        type: 'stroke',
        mode: s.mode,
        width: BRUSH_SIZES[props.brush],
        points: finishStroke(s.points),
      });
    } else if (b) {
      const op = boxFrom(b.from, b.to);
      if (op.w > 0 && op.h > 0) props.add(op);
    }
  }

  /** Tap to select: the object under the finger is toggled. */
  tap(x: number, y: number) {
    const props = this.props;
    if (!props || props.tool !== 'tap') return;
    const [ux, uy] = this.unit(x, y);
    const hit = segmentAt(props.segments, ux, uy);
    if (hit) props.onToggleSegment(hit.label);
  }

  dispose() {
    this.cancelFrame();
  }
}

// ---- the editor ----------------------------------------------------------------------------------

type Live =
  | { kind: 'stroke'; mode: 'paint' | 'erase'; points: Point[] }
  | { kind: 'box'; from: Point; to: Point }
  | null;

const TOOLS: readonly { tool: MaskTool; icon: LucideIcon; key: Parameters<typeof t>[0] }[] = [
  { tool: 'brush', icon: Brush, key: 'ws.edit.brush' },
  { tool: 'eraser', icon: Eraser, key: 'ws.edit.eraser' },
  { tool: 'box', icon: SquareDashed, key: 'ws.edit.box' },
  { tool: 'tap', icon: MousePointerClick, key: 'ws.edit.tap' },
];

const SIZES: readonly { size: BrushSize; key: Parameters<typeof t>[0] }[] = [
  { size: 'small', key: 'ws.edit.size_small' },
  { size: 'medium', key: 'ws.edit.size_medium' },
  { size: 'large', key: 'ws.edit.size_large' },
];

export function MaskEditor({
  fileId,
  label,
  history,
  tool,
  onTool,
  brush,
  onBrush,
  segments,
  segmentRunId,
  onToggleSegment,
}: {
  fileId: string;
  label: string;
  history: MaskHistory;
  tool: MaskTool;
  onTool: (t: MaskTool) => void;
  brush: BrushSize;
  onBrush: (s: BrushSize) => void;
  /** The objects found in this version (tap to select); empty when none are ready. */
  segments: readonly WorkspaceSegment[];
  segmentRunId: string | null;
  onToggleSegment: (label: string) => void;
}) {
  const [box, setBox] = useState({ w: 0, h: 0 });
  const [aspect, setAspect] = useState<number | null>(null);
  const [zoom, setZoom] = useState<Zoom>({ scale: 1, x: 0, y: 0 });
  const [zoomBase, setZoomBase] = useState<Zoom>({ scale: 1, x: 0, y: 0 });
  const [live, setLive] = useState<Live>(null);
  const rect = useMemo(() => fittedRect(box, aspect), [box, aspect]);

  // The stroke being drawn lives in one input object (not React state); the screen sees it once
  // per animation frame. The gesture callbacks call it, and it always has the latest props.
  const [input] = useState(() => new MaskInput(setLive));
  useLayoutEffect(() => {
    input.sync({ box, zoom, rect }, { tool, brush, segments, onToggleSegment, add: history.add });
  });
  useEffect(() => () => input.dispose(), [input]);

  const boundZoom = (scale: number, x: number, y: number): Zoom => {
    const mx = ((scale - 1) * box.w) / 2;
    const my = ((scale - 1) * box.h) / 2;
    return { scale, x: Math.max(-mx, Math.min(mx, x)), y: Math.max(-my, Math.min(my, y)) };
  };

  const paint = Gesture.Pan()
    .runOnJS(true)
    .withTestId('ws-mask-paint')
    .maxPointers(1)
    .minDistance(0)
    .onStart((e) => input.begin(e.x, e.y))
    .onUpdate((e) => input.move(e.x, e.y))
    .onEnd((_e, success) => (success ? input.end() : input.drop()))
    .onFinalize((_e, success) => {
      if (!success) input.drop();
    });
  // Two fingers move and pinch the picture; a second finger ends any stroke without keeping it.
  const pan = Gesture.Pan()
    .runOnJS(true)
    .withTestId('ws-mask-move')
    .minPointers(2)
    .maxPointers(2)
    .onStart(() => {
      input.drop();
      setZoomBase(zoom);
    })
    .onUpdate((e) => {
      if (zoom.scale <= 1) return;
      setZoom(boundZoom(zoom.scale, zoomBase.x + e.translationX, zoomBase.y + e.translationY));
    });
  const pinch = Gesture.Pinch()
    .runOnJS(true)
    .withTestId('ws-mask-pinch')
    .onStart(() => {
      input.drop();
      setZoomBase(zoom);
    })
    .onUpdate((e) =>
      setZoom(boundZoom(clampZoom(zoomBase.scale * e.scale), zoomBase.x, zoomBase.y)),
    );
  const tap = Gesture.Tap()
    .runOnJS(true)
    .withTestId('ws-mask-tap')
    .onEnd((e, success) => {
      if (success) input.tap(e.x, e.y);
    });
  const gesture = Gesture.Simultaneous(paint, pan, pinch, tap);

  const ops = history.ops;
  const byLabel = useMemo(() => new Map(segments.map((s) => [s.label, s])), [segments]);
  const short = Math.min(rect.w, rect.h);
  const tapReady = segments.length > 0 && segmentRunId !== null;
  const shownTools = TOOLS.filter((x) => x.tool !== 'tap' || tapReady);

  return (
    <View style={s.root} testID="ws-mask-editor">
      <View
        style={s.toolbar}
        accessibilityRole="toolbar"
        accessibilityLabel={t('ws.edit.title')}
        testID="ws-mask-toolbar"
      >
        {shownTools.map(({ tool: id, icon: Icon, key }) => {
          const on = id === tool;
          return (
            <Pressable
              key={id}
              testID={`ws-mask-tool-${id}`}
              accessibilityRole="button"
              accessibilityLabel={t(key)}
              accessibilityState={{ selected: on }}
              onPress={() => onTool(id)}
              style={[s.tool, on && s.toolOn]}
            >
              <Icon size={size.iconMd} color={c.textOnInverse} strokeWidth={size.iconStroke} />
            </Pressable>
          );
        })}
        <View style={s.spacer} />
        <Pressable
          testID="ws-mask-undo"
          accessibilityRole="button"
          accessibilityLabel={t('ws.edit.undo')}
          accessibilityState={{ disabled: !history.canUndo }}
          disabled={!history.canUndo}
          onPress={history.undo}
          style={[s.tool, !history.canUndo && s.toolOff]}
        >
          <Undo2 size={size.iconMd} color={c.textOnInverse} strokeWidth={size.iconStroke} />
        </Pressable>
        <Pressable
          testID="ws-mask-clear"
          accessibilityRole="button"
          accessibilityLabel={t('ws.edit.clear')}
          accessibilityState={{ disabled: ops.length === 0 }}
          disabled={ops.length === 0}
          onPress={history.clear}
          style={[s.tool, ops.length === 0 && s.toolOff]}
        >
          <X size={size.iconMd} color={c.textOnInverse} strokeWidth={size.iconStroke} />
        </Pressable>
      </View>
      {tool === 'brush' || tool === 'eraser' ? (
        <View
          style={s.sizes}
          accessibilityRole="radiogroup"
          accessibilityLabel={t('ws.edit.size')}
          testID="ws-mask-sizes"
        >
          {SIZES.map(({ size: id, key }) => {
            const on = id === brush;
            return (
              <Pressable
                key={id}
                testID={`ws-mask-size-${id}`}
                accessibilityRole="radio"
                accessibilityLabel={t(key)}
                accessibilityState={{ checked: on }}
                onPress={() => onBrush(id)}
                style={[s.size, on && s.toolOn]}
              >
                <WsText variant="caption" tone="onInverse">
                  {t(key)}
                </WsText>
              </Pressable>
            );
          })}
        </View>
      ) : null}
      <GestureDetector gesture={gesture}>
        <View
          style={s.stage}
          testID="ws-mask-stage"
          onLayout={(e) =>
            setBox({ w: e.nativeEvent.layout.width, h: e.nativeEvent.layout.height })
          }
          accessible
          accessibilityRole="image"
          accessibilityLabel={label}
          accessibilityHint={tool === 'tap' ? t('ws.edit.tap_help') : t('ws.edit.help')}
        >
          <View
            style={[
              StyleSheet.absoluteFill,
              {
                transform: [{ translateX: zoom.x }, { translateY: zoom.y }, { scale: zoom.scale }],
              },
            ]}
            testID="ws-mask-zoom"
          >
            <PrivateImage
              fileId={fileId}
              label={label}
              style={s.image}
              resizeMode="contain"
              onSize={(w, h) => setAspect(w / h)}
              states={{ failed: t('ws.canvas.image_failed'), retry: t('ws.canvas.image_retry') }}
            />
            {rect.w > 0 && rect.h > 0 ? (
              <Svg
                width={rect.w}
                height={rect.h}
                style={[s.layer, { left: rect.x, top: rect.y }]}
                pointerEvents="none"
                testID="ws-mask-layer"
              >
                <Defs>
                  <Mask
                    id="ws-mask"
                    x={0}
                    y={0}
                    width={rect.w}
                    height={rect.h}
                    maskUnits="userSpaceOnUse"
                  >
                    <Rect x={0} y={0} width={rect.w} height={rect.h} fill={workspaceMask.hide} />
                    {ops.map((op, i) =>
                      op.type === 'stroke' ? (
                        <Path
                          key={i}
                          testID={`ws-mask-op-${i}`}
                          d={strokePath(op.points, rect)}
                          stroke={op.mode === 'paint' ? workspaceMask.show : workspaceMask.hide}
                          strokeWidth={Math.max(1, op.width * short)}
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          fill="none"
                        />
                      ) : op.type === 'box' ? (
                        <Rect
                          key={i}
                          testID={`ws-mask-op-${i}`}
                          x={op.x * rect.w}
                          y={op.y * rect.h}
                          width={op.w * rect.w}
                          height={op.h * rect.h}
                          fill={workspaceMask.show}
                        />
                      ) : byLabel.get(op.label) ? (
                        <Path
                          key={i}
                          testID={`ws-mask-op-${i}`}
                          d={hitGridPath(byLabel.get(op.label)!.hit_grid, rect.w, rect.h)}
                          fill={workspaceMask.show}
                        />
                      ) : null,
                    )}
                    {live?.kind === 'stroke' ? (
                      <Path
                        testID="ws-mask-live"
                        d={strokePath(live.points, rect)}
                        stroke={live.mode === 'paint' ? workspaceMask.show : workspaceMask.hide}
                        strokeWidth={Math.max(1, BRUSH_SIZES[brush] * short)}
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        fill="none"
                      />
                    ) : null}
                  </Mask>
                </Defs>
                <Rect
                  x={0}
                  y={0}
                  width={rect.w}
                  height={rect.h}
                  fill={c.scrim}
                  mask="url(#ws-mask)"
                />
                {live?.kind === 'box' ? (
                  <Rect
                    testID="ws-mask-live-box"
                    x={Math.min(live.from[0], live.to[0]) * rect.w}
                    y={Math.min(live.from[1], live.to[1]) * rect.h}
                    width={Math.abs(live.to[0] - live.from[0]) * rect.w}
                    height={Math.abs(live.to[1] - live.from[1]) * rect.h}
                    stroke={workspaceAccent.gold}
                    strokeWidth={2}
                    fill="none"
                  />
                ) : null}
              </Svg>
            ) : null}
          </View>
        </View>
      </GestureDetector>
      <View style={s.help}>
        <WsText variant="caption" tone="onInverse" testID="ws-mask-help">
          {tool === 'tap' ? t('ws.edit.tap_help') : t('ws.edit.help')}
        </WsText>
      </View>
    </View>
  );
}

const s = StyleSheet.create({
  root: { flex: 1, backgroundColor: c.surfaceInverse },
  toolbar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space[4],
    paddingHorizontal: space[8],
    paddingVertical: space[4],
  },
  tool: {
    width: size.target,
    height: size.target,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.xs,
    borderWidth: 2,
    borderColor: c.surfaceInverse,
  },
  toolOn: { borderColor: workspaceAccent.gold },
  toolOff: { opacity: 0.4 },
  spacer: { flex: 1 },
  sizes: { flexDirection: 'row', gap: space[4], paddingHorizontal: space[8] },
  size: {
    minWidth: size.target,
    minHeight: size.target,
    paddingHorizontal: space[8],
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.xs,
    borderWidth: 2,
    borderColor: c.surfaceInverse,
  },
  stage: { flex: 1, overflow: 'hidden', backgroundColor: c.bgSunken },
  image: { width: '100%', height: '100%', backgroundColor: c.bgSunken },
  layer: { position: 'absolute' },
  help: { paddingHorizontal: space[12], paddingVertical: space[4] },
});
