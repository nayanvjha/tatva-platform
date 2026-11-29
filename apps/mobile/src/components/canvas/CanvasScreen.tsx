/* eslint-disable react-hooks/refs -- the gesture handlers below read refs when a gesture fires, not during render */
import { scene } from '@tatva/core';
import { Icon } from '@tatva/icons/native';
import type { IconName } from '@tatva/icons';
import { router } from 'expo-router';
import * as Crypto from 'expo-crypto';
import { useMemo, useRef, useState } from 'react';
import { AccessibilityInfo, Pressable, StyleSheet, useWindowDimensions, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import { alignOps, distributeOps, SAVE_WORDS } from '@/lib/canvas/doc';
import { PAPER } from '@/lib/canvas/palette';
import { useCanvasDoc } from '@/lib/canvas/use-canvas-doc';
import {
  clampZoom,
  fitRect,
  hitTest,
  snapAngle,
  toCanvas,
  visibleRect,
  zoomAt,
  type View as Vp,
} from '@/lib/canvas/viewport';
import { useIsOffline } from '@/lib/connection';
import { EDGE_GUARD, HANDLE_TARGET, TAP_SLOP } from '@/lib/editor/gestures';
import { pickImage, uploadFile } from '@/lib/upload';
import { color, radius, space } from '@/theme';
import { Button } from '../Button';
import { Dialog } from '../Overlays';
import { Banner, ErrorState, Skeleton } from '../States';
import { Text } from '../Text';
import { CommentsSheet, LayersSheet, VersionsSheet } from './CanvasSheets';
import { SceneView } from './SceneView';

/**
 * G-17 (09_CANVAS sections 3, 9, 13, 14, 15): a canvas on the phone. The same scene model and op
 * batches as the web (`@tatva/core` `scene`, `/canvas/documents`). One finger pans the empty canvas or
 * moves the selected item; two fingers zoom (or resize the selected item); tap selects; long press
 * adds to the selection; the corner handle resizes and the round handle rotates (15 degree snap).
 * The gesture rules are the A4 editor's: 4 pt tap slop, 24 pt edge guard, 44 pt handles. Gestures run
 * on the JS thread (`runOnJS(true)`, TD-55): no Reanimated in this step.
 */
type Tool = 'select' | 'frame' | 'text' | 'note';
const TOOLS: { tool: Tool; label: string; icon: IconName }[] = [
  { tool: 'select', label: 'Select', icon: 'select' },
  { tool: 'frame', label: 'Frame', icon: 'frame' },
  { tool: 'text', label: 'Text', icon: 'text' },
  { tool: 'note', label: 'Note', icon: 'sticky' },
];
const SIZE: Record<Exclude<Tool, 'select'>, [number, number]> = {
  frame: [800, 600],
  text: [240, 40],
  note: [200, 200],
};

export function CanvasScreen({ id }: { id: string }) {
  const c = useCanvasDoc(id);
  const offline = useIsOffline();
  const win = useWindowDimensions();
  const [view, setView] = useState<Vp | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [tool, setTool] = useState<Tool>('select');
  const [sheet, setSheet] = useState<'layers' | 'comments' | 'versions' | null>(null);
  const [present, setPresent] = useState<number | null>(null);
  const [notice, setNotice] = useState('');
  const drag = useRef<{
    kind: 'pan' | 'move' | 'resize' | 'rotate';
    v: Vp;
    start: Map<string, scene.SceneElement>;
  } | null>(null);
  const pinch = useRef<{ v: Vp; start: Map<string, scene.SceneElement> } | null>(null);
  const area = { w: win.width, h: Math.max(1, win.height - 160) };

  const sc = c.doc?.scene;
  const v: Vp = useMemo(() => {
    if (view) return view;
    if (!sc) return { x: 0, y: 0, scale: 1 };
    const r = scene.unionRect(
      scene.childrenOf(sc, null).map((e) => ({ x: e.x, y: e.y, w: e.w, h: e.h })),
    );
    return fitRect(r, area.w, area.h);
  }, [view, sc, area.w, area.h]);
  const visible = useMemo(
    () => (sc ? scene.visibleIds(sc, visibleRect(v, area.w, area.h)) : new Set<string>()),
    [sc, v, area.w, area.h],
  );
  const frames = useMemo(
    () =>
      sc
        ? scene
            .childrenOf(sc, null)
            .filter((e) => e.type === 'frame')
            .sort((a, b) => (Math.abs(a.y - b.y) > 40 ? a.y - b.y : a.x - b.x))
        : [],
    [sc],
  );

  if (c.load === 'loading' || !c.doc || !sc)
    return c.load === 'missing' ? (
      <ErrorState
        title="This canvas is not available"
        message="It may have been deleted, or you may no longer have access."
      />
    ) : c.load === 'failed' ? (
      <ErrorState
        title="This canvas did not load"
        message="Check your connection and try again."
        onRetry={() => void c.reload()}
      />
    ) : (
      <View style={styles.fill}>
        <Skeleton block={area.h} />
      </View>
    );

  const edit = c.canEdit && !offline;
  const one = selected.length === 1 ? sc.get(selected[0]!) : undefined;
  const top = () => scene.childrenOf(sc, null).at(-1)?.z ?? 0;

  const create = (at: { x: number; y: number }) => {
    if (tool === 'select') return;
    const [w, h] = SIZE[tool];
    const id2 = Crypto.randomUUID();
    const base = {
      id: id2,
      parent_id: null,
      z: top() + 1,
      x: Math.round(at.x),
      y: Math.round(at.y),
      w,
      h,
      rotation: 0,
      locked: false,
    };
    const el =
      tool === 'frame'
        ? {
            ...base,
            type: 'frame' as const,
            props: { name: `Frame ${frames.length + 1}`, clip: true, fill: 'white' },
          }
        : tool === 'text'
          ? { ...base, type: 'text' as const, props: { text: 'Text', size: 'm', colour: 'ink' } }
          : { ...base, type: 'sticky' as const, props: { text: 'Note', colour: 'sand' } };
    c.apply([{ op: 'create', element: el }]);
    setSelected([id2]);
    setTool('select');
    AccessibilityInfo.announceForAccessibility(`${tool} added`);
  };

  const tap = Gesture.Tap()
    .runOnJS(true)
    .maxDistance(TAP_SLOP)
    .onEnd((e) => {
      if (present !== null) return;
      const p = toCanvas(v, e.x, e.y);
      if (tool !== 'select' && edit) return create(p);
      const hit = hitTest(sc, p);
      setSelected(hit ? [hit] : []);
    });
  const long = Gesture.LongPress()
    .runOnJS(true)
    .onStart((e) => {
      const hit = hitTest(sc, toCanvas(v, e.x, e.y));
      if (hit) setSelected((s) => (s.includes(hit) ? s.filter((x) => x !== hit) : [...s, hit]));
    });
  // The gesture callbacks below run on touch events, not during render; the React compiler rule
  // cannot see that through the gesture-handler builder chain (W0.01; W2.01 owns the canvas).
  /* eslint-disable react-hooks/refs */
  const pan = Gesture.Pan()
    .runOnJS(true)
    .minDistance(TAP_SLOP)
    .maxPointers(1)
    .onStart((e) => {
      const sx = e.x - e.translationX;
      const sy = e.y - e.translationY;
      // The edge guard: a drag that starts at the screen edge is the system's, never the canvas's.
      if (sx < EDGE_GUARD || sx > area.w - EDGE_GUARD) return (drag.current = null);
      if (present !== null) return (drag.current = { kind: 'pan', v, start: sc });
      const hit = hitTest(sc, toCanvas(v, sx, sy));
      const movable = edit && hit && selected.includes(hit) && !sc.get(hit)?.locked;
      drag.current = { kind: movable ? 'move' : 'pan', v, start: sc };
    })
    .onUpdate((e) => {
      const d = drag.current;
      if (!d || present !== null) return;
      if (d.kind === 'pan')
        return setView({ ...d.v, x: d.v.x + e.translationX, y: d.v.y + e.translationY });
    })
    .onEnd((e) => {
      const d = drag.current;
      drag.current = null;
      if (present !== null) {
        if (Math.abs(e.translationX) > 60)
          setPresent((n) =>
            Math.max(0, Math.min(frames.length - 1, (n ?? 0) + (e.translationX < 0 ? 1 : -1))),
          );
        return;
      }
      if (!d || d.kind !== 'move') return;
      const dx = Math.round(e.translationX / v.scale);
      const dy = Math.round(e.translationY / v.scale);
      c.apply(
        selected
          .filter((s) => !sc.get(s)?.locked)
          .map((s) => ({
            op: 'update',
            id: s,
            fields: { x: d.start.get(s)!.x + dx, y: d.start.get(s)!.y + dy },
          })),
      );
    });
  const zoom = Gesture.Pinch()
    .runOnJS(true)
    .onStart(() => (pinch.current = { v, start: sc }))
    .onUpdate((e) => {
      const p = pinch.current;
      if (!p || present !== null) return;
      // Two fingers on a selected item resize it; anywhere else they zoom.
      if (edit && one && !one.locked) return;
      setView(zoomAt(p.v, e.scale, e.focalX, e.focalY));
    })
    .onEnd((e) => {
      const p = pinch.current;
      pinch.current = null;
      if (p && edit && one && !one.locked) {
        const s = p.start.get(one.id)!;
        c.apply([
          {
            op: 'update',
            id: one.id,
            fields: {
              w: Math.max(8, Math.round(s.w * e.scale)),
              h: Math.max(8, Math.round(s.h * e.scale)),
            },
          },
        ]);
      }
    });
  /* eslint-enable react-hooks/refs */
  const gestures = Gesture.Race(Gesture.Simultaneous(pan, zoom), Gesture.Exclusive(long, tap));

  // Handles for the one selected item: resize (corner) and rotate (round), each 44 pt.
  const handle = (kind: 'resize' | 'rotate') =>
    Gesture.Pan()
      .runOnJS(true)
      .onEnd((e) => {
        if (!one || !edit || one.locked) return;
        if (kind === 'resize')
          c.apply([
            {
              op: 'update',
              id: one.id,
              fields: {
                w: Math.max(8, Math.round(one.w + e.translationX / v.scale)),
                h: Math.max(8, Math.round(one.h + e.translationY / v.scale)),
              },
            },
          ]);
        else
          c.apply([
            {
              op: 'update',
              id: one.id,
              fields: { rotation: snapAngle(one.rotation + e.translationX / 2) },
            },
          ]);
      });
  const abs = one ? scene.absoluteRect(sc, one.id) : null;

  const addPhoto = async () => {
    const picked = await pickImage('library');
    if (!picked || picked === 'denied') return;
    setNotice('Adding the photo');
    try {
      const up = await uploadFile(picked, 'canvas_asset');
      const centre = toCanvas(v, area.w / 2, area.h / 2);
      const imp = await importPhoto(id, up.fileId, centre);
      setNotice(
        imp
          ? 'Photo added. It shows once it has been checked.'
          : 'The photo could not be added. Try again.',
      );
      if (imp) void c.reload();
    } catch {
      setNotice('The photo could not be added. Try again.');
    }
  };

  const bar = (label: string, icon: IconName, onPress: () => void, disabled = false) => (
    <Pressable
      key={label}
      accessibilityRole="button"
      accessibilityLabel={label}
      disabled={disabled}
      onPress={onPress}
      style={[styles.barBtn, disabled && styles.dim]}
      hitSlop={8}
    >
      <Icon name={icon} size={20} color={color.textPrimary} />
    </Pressable>
  );

  if (present !== null && frames.length) {
    const f = frames[present]!;
    const pv = fitRect({ x: f.x, y: f.y, w: f.w, h: f.h }, win.width, win.height - 80, 16);
    return (
      <GestureDetector gesture={pan}>
        <View
          style={[styles.fill, { backgroundColor: PAPER }]}
          accessibilityLabel={`Present, frame ${present + 1} of ${frames.length}`}
        >
          <View
            style={{
              transform: [{ translateX: pv.x }, { translateY: pv.y }, { scale: pv.scale }],
              transformOrigin: 'top left',
            }}
          >
            <SceneView docId={id} sc={sc} files={c.doc.files} selected={[]} visible={visible} />
          </View>
          <View style={styles.presentBar}>
            <Text variant="body">
              Frame {present + 1} of {frames.length}
            </Text>
            {bar(
              'Previous frame',
              'chevron-left',
              () => setPresent(Math.max(0, present - 1)),
              present === 0,
            )}
            {bar(
              'Next frame',
              'chevron-right',
              () => setPresent(Math.min(frames.length - 1, present + 1)),
              present === frames.length - 1,
            )}
            {bar('Leave', 'close', () => setPresent(null))}
          </View>
        </View>
      </GestureDetector>
    );
  }

  return (
    <View style={styles.fill} testID="canvas-screen">
      <View style={styles.top}>
        {bar('Back', 'chevron-left', () => router.back())}
        <Text variant="body" numberOfLines={1} style={styles.title}>
          {c.meta?.title ?? 'Canvas'}
        </Text>
        {bar('Undo', 'undo', c.undo, !edit || !c.doc.history.past.length)}
        {bar('Redo', 'redo', c.redo, !edit || !c.doc.history.future.length)}
        {bar('Layers', 'layers', () => setSheet('layers'))}
        {bar('Comments', 'comment', () => setSheet('comments'))}
        {bar('Versions', 'history', () => setSheet('versions'))}
        {bar('Present', 'present', () => setPresent(0), !frames.length)}
      </View>
      <Text
        variant="caption"
        tone="secondary"
        style={styles.status}
        accessibilityLiveRegion="polite"
      >
        {SAVE_WORDS[c.doc.status]}
      </Text>
      {offline ? (
        <Banner
          tone="warning"
          title="You are offline"
          message="Your changes save on this phone and sync when you are back. Comments and photos wait."
        />
      ) : null}
      <GestureDetector gesture={gestures}>
        <View style={[styles.canvas, { backgroundColor: PAPER }]} collapsable={false}>
          <View
            style={{
              transform: [{ translateX: v.x }, { translateY: v.y }, { scale: clampZoom(v.scale) }],
              transformOrigin: 'top left',
            }}
          >
            <SceneView
              docId={id}
              sc={sc}
              files={c.doc.files}
              selected={selected}
              visible={visible}
            />
          </View>
          {abs && edit && !one?.locked ? (
            <>
              <GestureDetector gesture={handle('resize')}>
                <View
                  accessibilityLabel="Resize"
                  style={[
                    styles.handle,
                    {
                      left: v.x + (abs.x + abs.w) * v.scale - HANDLE_TARGET / 2,
                      top: v.y + (abs.y + abs.h) * v.scale - HANDLE_TARGET / 2,
                    },
                  ]}
                />
              </GestureDetector>
              <GestureDetector gesture={handle('rotate')}>
                <View
                  accessibilityLabel="Rotate"
                  style={[
                    styles.handle,
                    styles.round,
                    {
                      left: v.x + (abs.x + abs.w / 2) * v.scale - HANDLE_TARGET / 2,
                      top: v.y + abs.y * v.scale - HANDLE_TARGET * 1.2,
                    },
                  ]}
                />
              </GestureDetector>
            </>
          ) : null}
          {scene.childrenOf(sc, null).length === 0 ? (
            <Text variant="body" tone="secondary" style={styles.empty}>
              Nothing here yet. Choose Frame, Text or Note, then tap the canvas.
            </Text>
          ) : null}
        </View>
      </GestureDetector>
      {notice ? (
        <Text variant="caption" style={styles.status} accessibilityLiveRegion="polite">
          {notice}
        </Text>
      ) : null}
      {selected.length && edit ? (
        <View style={styles.selBar} accessibilityLabel="Selection">
          {bar('Duplicate', 'duplicate', () => {
            const ops = scene.pasteOps(
              scene.copyToClipboard(sc, selected),
              () => Crypto.randomUUID(),
              16,
              top(),
            );
            c.apply(ops);
          })}
          {bar('Delete', 'delete', () => {
            c.apply(
              selected.filter((s) => !sc.get(s)?.locked).map((s) => ({ op: 'delete', id: s })),
            );
            setSelected([]);
          })}
          {bar('Bring forward', 'arrow-up', () =>
            c.apply(
              selected
                .map((s) => ({ s, z: scene.zFor(sc, s, 'forward') }))
                .filter((x) => x.z !== null)
                .map((x) => ({ op: 'reorder', id: x.s, z: x.z! })),
            ),
          )}
          {bar('Send backward', 'arrow-down', () =>
            c.apply(
              selected
                .map((s) => ({ s, z: scene.zFor(sc, s, 'backward') }))
                .filter((x) => x.z !== null)
                .map((x) => ({ op: 'reorder', id: x.s, z: x.z! })),
            ),
          )}
          {bar('Lock or unlock', 'locked', () =>
            c.apply(
              selected.map((s) => ({
                op: 'update',
                id: s,
                fields: { locked: !sc.get(s)!.locked },
              })),
            ),
          )}
          {selected.length > 1
            ? bar('Align left', 'align-start-horizontal', () =>
                c.apply(alignOps(c.doc!, selected, 'left')),
              )
            : null}
          {selected.length > 1
            ? bar('Align top', 'align-start-vertical', () =>
                c.apply(alignOps(c.doc!, selected, 'top')),
              )
            : null}
          {selected.length > 2
            ? bar('Distribute across', 'align-centre-horizontal', () =>
                c.apply(distributeOps(c.doc!, selected)),
              )
            : null}
        </View>
      ) : edit ? (
        <View style={styles.tools} accessibilityLabel="Tools">
          {TOOLS.map((t) => (
            <Pressable
              key={t.tool}
              accessibilityRole="button"
              accessibilityLabel={t.label}
              accessibilityState={{ selected: tool === t.tool }}
              onPress={() => setTool(t.tool)}
              style={[styles.barBtn, tool === t.tool && styles.on]}
            >
              <Icon name={t.icon} size={20} color={color.textPrimary} />
            </Pressable>
          ))}
          {bar('Add a photo', 'image-add', () => void addPhoto(), offline)}
        </View>
      ) : null}
      <LayersSheet
        visible={sheet === 'layers'}
        onClose={() => setSheet(null)}
        sc={sc}
        canEdit={edit}
        selected={selected}
        onSelect={(i) => setSelected([i])}
        apply={c.apply}
      />
      <CommentsSheet
        visible={sheet === 'comments'}
        onClose={() => setSheet(null)}
        docId={id}
        canComment={c.canComment && !offline}
        at={toCanvas(v, area.w / 2, area.h / 2)}
      />
      <VersionsSheet
        visible={sheet === 'versions'}
        onClose={() => setSheet(null)}
        docId={id}
        canEdit={edit}
        onRestored={() => void c.reload()}
      />
      <Dialog
        visible={c.doc.status === 'conflict'}
        title="This design changed on another device"
        body="Keep your changes, or use the version saved elsewhere."
        confirmLabel="Keep mine"
        cancelLabel="Use theirs"
        onConfirm={() => void c.keepMine()}
        onCancel={() => void c.useTheirs()}
      />
      {c.doc.status === 'offline' && !offline ? (
        <Banner
          tone="info"
          title="Saved on this phone"
          message="We could not reach Tatva."
          action={
            <Button
              size="sm"
              variant="secondary"
              fullWidth={false}
              label="Retry"
              onPress={c.retry}
            />
          }
        />
      ) : null}
    </View>
  );
}

async function importPhoto(
  docId: string,
  fileId: string,
  at: { x: number; y: number },
): Promise<boolean> {
  try {
    const { api } = await import('@/lib/api');
    const { CanvasOpResult } = await import('@tatva/contracts');
    await api.request(`/canvas/documents/${encodeURIComponent(docId)}/import`, {
      method: 'POST',
      body: { source: 'file', file_id: fileId, x: Math.round(at.x), y: Math.round(at.y) },
      schema: CanvasOpResult,
      screenId: 'B-04',
    });
    return true;
  } catch {
    return false;
  }
}

const styles = StyleSheet.create({
  fill: { flex: 1, backgroundColor: color.bgPage },
  top: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: space[8], gap: space[4] },
  title: { flex: 1 },
  status: { paddingHorizontal: space[16], paddingVertical: space[4] },
  canvas: { flex: 1, overflow: 'hidden' },
  barBtn: {
    minWidth: 44,
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.float,
  },
  on: { backgroundColor: color.surfaceSelected },
  dim: { opacity: 0.4 },
  tools: {
    flexDirection: 'row',
    justifyContent: 'space-around',
    paddingVertical: space[8],
    borderTopWidth: StyleSheet.hairlineWidth,
    borderColor: color.borderSubtle,
  },
  selBar: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    paddingVertical: space[8],
    borderTopWidth: StyleSheet.hairlineWidth,
    borderColor: color.borderSubtle,
  },
  handle: {
    position: 'absolute',
    width: HANDLE_TARGET,
    height: HANDLE_TARGET,
    borderWidth: 2,
    borderColor: color.borderSelected,
    backgroundColor: color.surfaceRaised,
    opacity: 0.85,
  },
  round: { borderRadius: HANDLE_TARGET / 2 },
  empty: {
    position: 'absolute',
    top: '45%',
    alignSelf: 'center',
    textAlign: 'center',
    paddingHorizontal: space[24],
  },
  presentBar: {
    position: 'absolute',
    bottom: space[16],
    alignSelf: 'center',
    flexDirection: 'row',
    alignItems: 'center',
    gap: space[8],
    backgroundColor: color.surfaceRaised,
    borderRadius: radius.float,
    paddingHorizontal: space[12],
  },
});
