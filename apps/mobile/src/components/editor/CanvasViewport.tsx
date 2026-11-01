import type { BoardItem } from '@tatva/contracts';
import {
  clampZoom,
  fitScale,
  pageSize,
  zoomPercent,
  type Box,
  type CanvasDoc,
  type CropInsets,
  type Guide,
  type Placement,
} from '@tatva/core';
import * as Haptics from 'expo-haptics';
import { useMemo, useState } from 'react';
import { Pressable, StyleSheet, View, type LayoutChangeEvent } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import { canvasColor, color, radius, size, space } from '@/theme';
import {
  cropFromSide,
  dragWithSnap,
  handlesFor,
  HANDLE_TARGET,
  newGuides,
  resizeFromCorner,
  resizeFromSide,
  startsAtEdge,
  TAP_SLOP,
  zoomAround,
  type Handle,
} from '@/lib/editor/gestures';
import { Text } from '../Text';
import { BoardCanvas, type BoardCanvasProps } from './BoardCanvas';
import { EDITOR } from './copy';
import { faceInfo, isImageKind } from './faces';

export interface Zoom {
  fit: boolean;
  scale: number;
  x: number;
  y: number;
}

/** What the finger is doing right now; drawn as a preview, committed to the reducer on release. */
type Drag =
  | { kind: 'move'; ids: string[]; dx: number; dy: number; guides: Guide[]; spacing: number | null }
  | {
      kind: 'handle';
      id: string;
      handle: Handle;
      box: Box;
      crop: CropInsets | null;
      readout: string;
    }
  | { kind: 'pinch-item'; id: string; box: Box; readout: string }
  | { kind: 'pan'; start: { x: number; y: number } }
  | { kind: 'zoom'; start: Zoom }
  | null;

export interface ViewportProps extends Pick<
  BoardCanvasProps,
  'failed' | 'onImageError' | 'onAction' | 'onOpenListView' | 'flash' | 'cropping'
> {
  doc: CanvasDoc;
  items: ReadonlyMap<string, BoardItem>;
  selected: readonly string[];
  multi: boolean;
  snap: boolean;
  readOnly: boolean;
  zoom: Zoom | null;
  onZoom: (z: Zoom) => void;
  onTapPlacement: (id: string) => void;
  onTapEmpty: () => void;
  onMove: (ids: string[], dx: number, dy: number) => void;
  onSetBox: (id: string, box: Box) => void;
  onCrop: (id: string, crop: CropInsets | null, imageAspect: number) => void;
  /** First time: the one-line guide over the empty page. */
  guideLine?: string | null;
}

/** The topmost placement under a page point (layer order is the array order, D-A4-23). */
export function hitPlacement(doc: CanvasDoc, px: number, py: number): Placement | null {
  for (let i = doc.placements.length - 1; i >= 0; i--) {
    const p = doc.placements[i]!;
    if (px >= p.x && px <= p.x + p.w && py >= p.y && py <= p.y + p.h) return p;
  }
  return null;
}

/** The handle of a box under a screen point, within its 44 by 44 target. */
export function hitHandle(box: Box, zoom: Zoom, sx: number, sy: number): Handle | null {
  const x = zoom.x + box.x * zoom.scale;
  const y = zoom.y + box.y * zoom.scale;
  const w = box.w * zoom.scale;
  const h = box.h * zoom.scale;
  const at: Record<Handle, [number, number]> = {
    nw: [x, y],
    n: [x + w / 2, y],
    ne: [x + w, y],
    e: [x + w, y + h / 2],
    se: [x + w, y + h],
    s: [x + w / 2, y + h],
    sw: [x, y + h],
    w: [x, y + h / 2],
  };
  const half = HANDLE_TARGET / 2;
  for (const k of handlesFor(w, h)) {
    const [hx, hy] = at[k];
    if (Math.abs(sx - hx) <= half && Math.abs(sy - hy) <= half) return k;
  }
  return null;
}

export function fitZoom(viewW: number, viewH: number, doc: CanvasDoc): Zoom {
  const scale = fitScale(viewW, viewH, doc.orientation);
  const page = pageSize(doc.orientation);
  return { fit: true, scale, x: (viewW - page.w * scale) / 2, y: (viewH - page.h * scale) / 2 };
}

/** 100 percent (one page unit per point), centred on the page centre. */
export function fullZoom(viewW: number, viewH: number, doc: CanvasDoc): Zoom {
  const page = pageSize(doc.orientation);
  return { fit: false, scale: 1, x: viewW / 2 - page.w / 2, y: viewH / 2 - page.h / 2 };
}

/** Applies the current drag to the document for drawing. */
function preview(doc: CanvasDoc, drag: Drag): CanvasDoc {
  if (!drag) return doc;
  if (drag.kind === 'move') {
    const ids = new Set(drag.ids);
    return {
      ...doc,
      placements: doc.placements.map((p) =>
        ids.has(p.id) ? { ...p, x: p.x + drag.dx, y: p.y + drag.dy } : p,
      ),
    };
  }
  if (drag.kind === 'handle' || drag.kind === 'pinch-item') {
    return {
      ...doc,
      placements: doc.placements.map((p) => {
        if (p.id !== drag.id) return p;
        const crop =
          drag.kind === 'handle' && p.kind === 'item' && drag.crop ? { crop: drag.crop } : {};
        return { ...p, ...drag.box, ...crop };
      }),
    };
  }
  return doc;
}

/**
 * The B-04 canvas area (prompt 62.1 LAYOUT 2, prompt 62.3): the pasteboard, the page at the
 * current zoom, the zoom readout ("Fit page" or "64%", a tap toggles Fit page and 100%), and the
 * gesture layer. The gesture rules are the pure functions in `lib/editor/gestures`; this layer only
 * reads the finger and turns screen points into page units.
 */
export function CanvasViewport(props: ViewportProps) {
  const { doc, items, selected, multi, snap, readOnly, zoom, onZoom } = props;
  const [view, setView] = useState({ w: 0, h: 0 });
  const [drag, setDrag] = useState<Drag>(null);
  const z = useMemo(() => {
    if (zoom && !zoom.fit) return zoom;
    return view.w > 0 ? fitZoom(view.w, view.h, doc) : { fit: true, scale: 0.4, x: 0, y: 0 };
  }, [zoom, view, doc]);
  const toPage = (sx: number, sy: number) => ({ x: (sx - z.x) / z.scale, y: (sy - z.y) / z.scale });
  const single =
    selected.length === 1 ? doc.placements.find((p) => p.id === selected[0]) : undefined;

  const onLayout = (e: LayoutChangeEvent) => {
    const { width, height } = e.nativeEvent.layout;
    setView({ w: width, h: height });
  };

  const others = (ids: string[]) => doc.placements.filter((p) => !ids.includes(p.id));

  /**
   * What one finger started (prompt 62.3 rule 2), decided from where it went down. The gesture
   * callbacks recompute it from the event, so no state is read between frames.
   */
  const oneFingerAt = (sx: number, sy: number): Drag => {
    if (startsAtEdge(sx, sy, view.w, view.h)) return null;
    if (readOnly) return { kind: 'pan', start: { x: z.x, y: z.y } };
    if (single && !multi) {
      const h = hitHandle(single, z, sx, sy);
      if (h) {
        return {
          kind: 'handle',
          id: single.id,
          handle: h,
          box: single,
          crop: single.kind === 'item' ? single.crop : null,
          readout: '',
        };
      }
    }
    const pt = toPage(sx, sy);
    const hit = hitPlacement(doc, pt.x, pt.y);
    if (hit) {
      const ids = multi && selected.includes(hit.id) ? [...selected] : [hit.id];
      return { kind: 'move', ids, dx: 0, dy: 0, guides: [], spacing: null };
    }
    return { kind: 'pan', start: { x: z.x, y: z.y } };
  };

  /** The preview for a one-finger drag after travelling (tx, ty) points. */
  const advance = (start: Drag, tx: number, ty: number): Drag => {
    if (!start) return null;
    if (start.kind === 'move') {
      const lead = doc.placements.find((p) => start.ids.includes(p.id));
      if (!lead) return start;
      const r = dragWithSnap(
        lead,
        tx / z.scale,
        ty / z.scale,
        doc.orientation,
        others(start.ids),
        z.scale,
        snap,
      );
      return { ...start, dx: r.dx, dy: r.dy, guides: r.guides, spacing: r.spacing };
    }
    if (start.kind === 'handle') {
      const at = doc.placements.find((p) => p.id === start.id);
      if (!at) return start;
      const dx = tx / z.scale;
      const dy = ty / z.scale;
      if (start.handle.length === 2) {
        const box = resizeFromCorner(at, start.handle, dx, dy);
        return { ...start, box, readout: `${Math.round(box.w)} × ${Math.round(box.h)}` };
      }
      if (at.kind === 'item' && isImageKind(faceInfo(at, items).kind)) {
        const c = cropFromSide(at, at.crop, start.handle, dx, dy);
        return {
          ...start,
          box: c.box,
          crop: c.crop,
          readout: `${Math.round(c.box.w)} × ${Math.round(c.box.h)}`,
        };
      }
      const box = resizeFromSide(at, start.handle, dx, dy);
      const wide = start.handle === 'e' || start.handle === 'w';
      return {
        ...start,
        box,
        readout: wide ? `${Math.round(box.w)} wide` : `${Math.round(box.h)} high`,
      };
    }
    return start;
  };

  const pan = Gesture.Pan()
    .runOnJS(true)
    .minDistance(TAP_SLOP)
    .maxPointers(1)
    .onStart((e) => {
      const start = oneFingerAt(e.x - e.translationX, e.y - e.translationY);
      if (start?.kind === 'move' && !multi && !selected.includes(start.ids[0]!))
        props.onTapPlacement(start.ids[0]!);
      setDrag(start);
    })
    .onUpdate((e) => {
      const start = drag ?? oneFingerAt(e.x - e.translationX, e.y - e.translationY);
      if (!start) return;
      if (start.kind === 'pan') {
        onZoom({
          ...z,
          fit: false,
          x: start.start.x + e.translationX,
          y: start.start.y + e.translationY,
        });
        return setDrag(start);
      }
      const next = advance(start, e.translationX, e.translationY);
      if (
        next?.kind === 'move' &&
        drag?.kind === 'move' &&
        newGuides(drag.guides, next.guides).length > 0
      ) {
        void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
      }
      setDrag(next);
    })
    .onEnd((e) => {
      const start = oneFingerAt(e.x - e.translationX, e.y - e.translationY);
      const d = advance(drag && drag.kind !== 'pan' ? drag : start, e.translationX, e.translationY);
      if (d?.kind === 'move' && (d.dx !== 0 || d.dy !== 0)) props.onMove(d.ids, d.dx, d.dy);
      if (d?.kind === 'handle') {
        const at = doc.placements.find((p) => p.id === d.id);
        if (at?.kind === 'item' && d.crop && d.handle.length === 1 && d.crop !== at.crop) {
          props.onCrop(d.id, d.crop, faceInfo(at, items).aspect);
        } else props.onSetBox(d.id, d.box);
      }
    })
    .onFinalize(() => setDrag(null));

  const pinch = Gesture.Pinch()
    .runOnJS(true)
    .onStart((e) => {
      const pt = toPage(e.focalX, e.focalY);
      const hit = hitPlacement(doc, pt.x, pt.y);
      if (!readOnly && single && hit?.id === single.id) {
        return setDrag({ kind: 'pinch-item', id: single.id, box: single, readout: '' });
      }
      setDrag({ kind: 'zoom', start: z });
    })
    .onUpdate((e) => {
      if (drag?.kind === 'zoom') {
        const next = clampZoom(drag.start.scale * e.scale);
        const off = zoomAround(drag.start.scale, drag.start, { x: e.focalX, y: e.focalY }, next);
        return onZoom({ fit: false, scale: next, x: off.x, y: off.y });
      }
      if (drag?.kind === 'pinch-item') {
        const at = doc.placements.find((p) => p.id === drag.id);
        if (!at) return;
        const w = Math.max(8, at.w * e.scale);
        const h = w * (at.h / Math.max(at.w, 1));
        const box = { x: at.x + (at.w - w) / 2, y: at.y + (at.h - h) / 2, w, h };
        setDrag({ ...drag, box, readout: `${Math.round(w)} × ${Math.round(h)}` });
      }
    })
    .onEnd((e) => {
      if (drag?.kind !== 'pinch-item') return;
      const at = doc.placements.find((p) => p.id === drag.id);
      if (!at) return;
      const w = Math.max(8, at.w * e.scale);
      const h = w * (at.h / Math.max(at.w, 1));
      props.onSetBox(drag.id, { x: at.x + (at.w - w) / 2, y: at.y + (at.h - h) / 2, w, h });
    })
    .onFinalize(() => setDrag(null));

  const tap = Gesture.Tap()
    .runOnJS(true)
    .maxDistance(TAP_SLOP)
    .onEnd((e) => {
      const pt = toPage(e.x, e.y);
      const hit = hitPlacement(doc, pt.x, pt.y);
      if (hit) props.onTapPlacement(hit.id);
      else props.onTapEmpty();
    });

  const doubleTap = Gesture.Tap()
    .runOnJS(true)
    .numberOfTaps(2)
    .onEnd((e) => {
      const pt = toPage(e.x, e.y);
      if (hitPlacement(doc, pt.x, pt.y)) return;
      toggleZoom();
    });

  const toggleZoom = () => {
    if (view.w === 0) return;
    onZoom(z.fit ? fullZoom(view.w, view.h, doc) : fitZoom(view.w, view.h, doc));
  };

  const gesture = Gesture.Simultaneous(pan, pinch, Gesture.Exclusive(doubleTap, tap));
  const drawn = preview(doc, drag);
  const guides = drag?.kind === 'move' ? drag.guides : [];
  const readout = drag?.kind === 'handle' || drag?.kind === 'pinch-item' ? drag.readout : null;

  return (
    <GestureDetector gesture={gesture}>
      <View style={styles.area} onLayout={onLayout} testID="canvas-area">
        <View style={[styles.pageHost, { left: z.x, top: z.y }]}>
          <BoardCanvas
            doc={drawn}
            items={items}
            scale={z.scale}
            mode={readOnly ? 'present' : 'edit'}
            selected={readOnly ? [] : selected}
            multi={multi}
            guides={guides}
            spacing={drag?.kind === 'move' ? drag.spacing : null}
            readout={readout || null}
            flash={props.flash}
            cropping={props.cropping}
            failed={props.failed}
            onImageError={props.onImageError}
            onAction={props.onAction}
            onOpenListView={props.onOpenListView}
          />
        </View>
        {props.guideLine ? (
          <View style={styles.guideLine} pointerEvents="none">
            <Text variant="caption" tone="tertiary" style={styles.centre}>
              {props.guideLine}
            </Text>
          </View>
        ) : null}
        <Pressable
          testID="zoom-readout"
          accessibilityRole="button"
          accessibilityLabel={z.fit ? EDITOR.fitPage : `${zoomPercent(z.scale)}%`}
          onPress={toggleZoom}
          style={styles.zoom}
        >
          <Text variant="caption" style={styles.tabular}>
            {z.fit ? EDITOR.fitPage : `${zoomPercent(z.scale)}%`}
          </Text>
        </Pressable>
      </View>
    </GestureDetector>
  );
}

const styles = StyleSheet.create({
  area: { flex: 1, overflow: 'hidden', backgroundColor: canvasColor.pasteboard },
  pageHost: { position: 'absolute' },
  guideLine: {
    position: 'absolute',
    left: space[32],
    right: space[32],
    top: '40%',
    alignItems: 'center',
  },
  centre: { textAlign: 'center' },
  zoom: {
    position: 'absolute',
    right: space[12],
    top: space[12],
    minHeight: space[32],
    minWidth: size.target,
    paddingHorizontal: space[12],
    justifyContent: 'center',
    alignItems: 'center',
    borderRadius: radius.ctl,
    backgroundColor: color.surfaceRaised,
    borderWidth: size.hairline,
    borderColor: color.borderSubtle,
  },
  tabular: { fontVariant: ['tabular-nums'] },
});
