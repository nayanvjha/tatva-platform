import type { BoardItem, Swatch } from '@tatva/contracts';
import {
  defaultBox,
  isOutsidePage,
  outsideCount,
  pageSize,
  scaleAroundCentre,
  type AlignEdge,
  type Placement,
} from '@tatva/core';
import { router } from 'expo-router';
import * as Crypto from 'expo-crypto';
import {
  AlignCenterHorizontal,
  Copy,
  Crop,
  Layers,
  Ellipsis,
  Palette,
  Pencil,
  Plus,
  StickyNote,
  Trash2,
  Type,
} from 'lucide-react-native';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { AccessibilityInfo, BackHandler, PixelRatio, StyleSheet, View } from 'react-native';
import { color, space } from '@/theme';
import { boardsApi, forgetBoard } from '@/lib/boards';
import { newPlacementId } from '@/lib/editor/reducer';
import { useCanvasEditor } from '@/lib/editor/use-canvas-editor';
import { track } from '@/lib/analytics';
import { useSignedOutReturn } from '../boards/BoardNotices';
import { BOARDS } from '../boards/copy';
import { Button } from '../Button';
import { FilterChip } from '../Display';
import { Dialog, useToast } from '../Overlays';
import { Banner, ErrorState, Skeleton } from '../States';
import { Text } from '../Text';
import {
  AddTray,
  ColourForm,
  NoteForm,
  TextForm,
  type LabelDraft,
  type TrayTab,
} from './AddSheets';
import { CanvasToolbar, type Tool } from './CanvasToolbar';
import { CanvasViewport, type Zoom } from './CanvasViewport';
import { EDITOR } from './copy';
import {
  AlignSheet,
  ArrangeSheet,
  HowSheet,
  MoreSheet,
  OverflowSheet,
  PageSheet,
} from './EditorSheets';
import { EditorTopBar } from './EditorTopBar';
import { faceInfo, isImageKind } from './faces';
import { ListView, RowSheets, type RowSheet } from './ListView';

type Sheet = 'tray' | 'arrange' | 'align' | 'more' | 'overflow' | 'page' | 'how' | null;
const CROP_ASPECTS = ['free', '1:1', '4:5', '3:2', '16:9'] as const;

/** One canvas guide per board per app session (the first-time line, prompt 62.1 EMPTY STATE). */
const guided = new Set<string>();

/**
 * B-04 Board canvas editor (prompt 62.1; frames in `.a4-frame-audit.txt`, phases 11.3 and 11.4).
 * Owner only. A full-screen modal over B-02: "Done" and system back return there with no discard
 * question, because every change is saved (or kept on this phone).
 */
export function BoardEditorScreen({ boardId }: { boardId: string }) {
  const toast = useToast();
  const signedOutReturn = useSignedOutReturn();
  const [sheet, setSheet] = useState<Sheet>(null);
  const [tab, setTab] = useState<TrayTab>('items');
  // First open: the event, and on an empty page the tray on Board items (frame "First time").
  const e = useCanvasEditor(boardId, (v, placements) => {
    track('board_canvas_opened', { board_id: boardId, placement_count: placements });
    if (placements === 0 && !v.read_only) {
      setTab('items');
      setSheet('tray');
    }
  });
  const { editor, dispatch, view, items } = e;
  const doc = editor.doc;
  const [alignTo, setAlignTo] = useState<'page' | 'each'>('each');
  const [listView, setListView] = useState(false);
  const [rowId, setRowId] = useState<string | null>(null);
  const [rowSheet, setRowSheet] = useState<RowSheet>(null);
  const [announce, setAnnounce] = useState<string | null>(null);
  const [snap, setSnap] = useState(true);
  const [zoom, setZoomState] = useState<Zoom | null>(e.zoom);
  const [cropping, setCropping] = useState<string | null>(null);
  const [cropAspect, setCropAspect] = useState<(typeof CROP_ASPECTS)[number]>('free');
  const [failed, setFailed] = useState<Set<string>>(new Set());
  const [editingId, setEditingId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [dismissed, setDismissed] = useState<Set<string>>(new Set());
  const [screenReader, setScreenReader] = useState(false);

  const readOnly = Boolean(view?.read_only);
  const limits = view?.limits ?? { placements: 60, large_at: 30, undo_steps: 50 };
  const selected = doc.placements.filter((p) => editor.selected.includes(p.id));
  const one = selected.length === 1 ? selected[0]! : null;
  const oneInfo = one ? faceInfo(one, items) : null;
  const placedItems = useMemo(
    () => new Set(doc.placements.flatMap((p) => (p.kind === 'item' ? [p.item_id] : []))),
    [doc.placements],
  );
  const boardItems = view?.items ?? [];
  const firstTime = e.load === 'ready' && doc.placements.length === 0 && !guided.has(boardId);
  const offline = !e.online || e.save.status === 'offline';

  useEffect(() => {
    void AccessibilityInfo.isScreenReaderEnabled().then(setScreenReader);
  }, []);

  useEffect(() => {
    if (doc.placements.length > 0) guided.add(boardId);
  }, [doc.placements.length, boardId]);

  // A 401 while saving: the layout stays on the phone (frame "Session expired").
  const [signInDismissed, setSignInDismissed] = useState(false);
  const signInAsk = e.signedOut && !signInDismissed;

  const close = useCallback(() => router.back(), []);

  // System back closes the open sheet or mode first, then leaves (prompt 62.1 EXIT POINTS).
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (rowSheet) return (setRowSheet(null), true);
      if (sheet) return (setSheet(null), true);
      if (cropping) return (setCropping(null), true);
      if (editor.multi) return (dispatch({ type: 'setMulti', on: false }), true);
      return false;
    });
    return () => sub.remove();
  }, [rowSheet, sheet, cropping, editor.multi, dispatch]);

  const setZoom = (z: Zoom) => {
    setZoomState(z);
    e.setZoom(z);
  };

  const say = (text: string) => {
    setAnnounce(text);
    AccessibilityInfo.announceForAccessibility(text);
  };

  const nameOf = (p: Placement) => faceInfo(p, items).name;

  // -------------------------------------------------------------------------------------------
  // Placing

  const visibleCentre = () => {
    const page = pageSize(doc.orientation);
    return { x: page.w / 2, y: page.h / 2 };
  };

  const atLimit = () => {
    if (doc.placements.length >= limits.placements) {
      toast(EDITOR.limitToast(limits.placements));
      return true;
    }
    return false;
  };

  const placeItem = (item: BoardItem) => {
    if (atLimit()) return;
    const info = faceInfo(
      {
        id: 'x',
        kind: 'item',
        item_id: item.id,
        x: 0,
        y: 0,
        w: 1,
        h: 1,
        crop: null,
        keep_proportions: true,
        caption: true,
      },
      new Map([[item.id, item]]),
    );
    const aspect =
      item.kind === 'colour_swatch' || item.kind === 'note'
        ? item.kind === 'note'
          ? 1.2
          : 1
        : info.aspect;
    const box = defaultBox(aspect, doc.orientation, visibleCentre());
    dispatch({
      type: 'place',
      placement: {
        id: newPlacementId(),
        kind: 'item',
        item_id: item.id,
        ...box,
        crop: null,
        keep_proportions: isImageKind(item.kind),
        caption: true,
      },
    });
    guided.add(boardId);
    setSheet(null);
    say(
      `Added. ${info.name}, ${info.kindWord.toLowerCase()}, is on the page, layer ${doc.placements.length + 1} of ${doc.placements.length + 1}.`,
    );
  };

  const createItem = async (
    body: { kind: 'note'; note_text: string } | { kind: 'colour_swatch'; swatch: Swatch },
  ) => {
    if (atLimit()) return;
    setBusy(true);
    try {
      const res = await boardsApi.addItem(boardId, body, Crypto.randomUUID(), 'B-04');
      forgetBoard(boardId);
      e.setView((v) => (v ? { ...v, items: [...v.items, res.item] } : v));
      placeItem(res.item);
    } catch {
      toast(EDITOR.needsConnection);
    } finally {
      setBusy(false);
    }
  };

  const editNote = async (text: string) => {
    const p = one;
    if (!p || p.kind !== 'item') return;
    setBusy(true);
    try {
      const updated = await boardsApi.updateItem(boardId, p.item_id, { note_text: text });
      e.setView((v) =>
        v ? { ...v, items: v.items.map((i) => (i.id === updated.id ? updated : i)) } : v,
      );
      setSheet(null);
      setEditingId(null);
    } catch {
      toast(EDITOR.needsConnection);
    } finally {
      setBusy(false);
    }
  };

  const placeLabel = (d: LabelDraft) => {
    const lines = Math.max(1, Math.ceil(d.text.length / 28));
    const h = Math.round(
      ({ title: 32, heading: 21, body: 15, caption: 13, eyebrow: 12 } as const)[d.size] *
        1.3 *
        lines,
    );
    if (editingId) {
      dispatch({ type: 'editLabel', id: editingId, fields: d, h });
      setEditingId(null);
      setSheet(null);
      return;
    }
    if (atLimit()) return;
    const page = pageSize(doc.orientation);
    const w = Math.min(page.w * 0.6, Math.max(120, d.text.length * 14));
    dispatch({
      type: 'place',
      placement: {
        id: newPlacementId(),
        kind: 'label',
        ...d,
        x: (page.w - w) / 2,
        y: page.h / 2 - h / 2,
        w,
        h,
        caption: false,
      },
    });
    setSheet(null);
  };

  // -------------------------------------------------------------------------------------------
  // Selection tools

  const remove = (ids = editor.selected) => {
    if (ids.length === 0) return;
    dispatch({ type: 'remove', ids });
    setRowSheet(null);
    toast(EDITOR.removedToast, { label: EDITOR.undo, onPress: () => dispatch({ type: 'undo' }) });
    say(EDITOR.removedToast);
  };

  const duplicate = () => {
    if (doc.placements.length + editor.selected.length > limits.placements) {
      toast(EDITOR.limitToast(limits.placements));
      return;
    }
    dispatch({ type: 'duplicate', newIds: editor.selected.map(() => newPlacementId()) });
  };

  const setCover = async () => {
    if (!one || one.kind !== 'item') return;
    setSheet(null);
    try {
      await boardsApi.update(boardId, { cover_item_id: one.item_id });
      forgetBoard(boardId);
      toast(EDITOR.coverUpdated);
    } catch {
      toast(EDITOR.needsConnection);
    }
  };

  const openSource = (p: Placement | null) => {
    const item = p ? faceInfo(p, items).item : null;
    if (!item?.idea) return null;
    return () => router.push(`/ideas/${item.idea!.portfolio_image_id}`);
  };

  const editSelected = () => {
    if (!one) return;
    if (one.kind === 'label') {
      setEditingId(one.id);
      setTab('text');
      setSheet('tray');
      return;
    }
    if (oneInfo?.kind === 'note') {
      setEditingId(one.id);
      setTab('note');
      setSheet('tray');
    }
  };

  const onTapPlacement = (id: string) => {
    if (readOnly) return;
    if (!editor.multi && editor.selected.length === 1 && editor.selected[0] === id) {
      const p = doc.placements.find((q) => q.id === id);
      if (p && (p.kind === 'label' || faceInfo(p, items).kind === 'note')) {
        editSelected();
        return;
      }
    }
    dispatch({ type: 'select', id });
  };

  /** Screen reader custom actions on a placement (frame "Screen reader, custom actions"). */
  const onAction = (id: string, action: string) => {
    const p = doc.placements.find((q) => q.id === id);
    if (!p) return;
    const step = 8;
    switch (action) {
      case 'activate':
        return onTapPlacement(id);
      case 'moveLeft':
        return dispatch({ type: 'move', ids: [id], dx: -step, dy: 0 });
      case 'moveRight':
        return dispatch({ type: 'move', ids: [id], dx: step, dy: 0 });
      case 'moveUp':
        return dispatch({ type: 'move', ids: [id], dx: 0, dy: -step });
      case 'moveDown':
        return dispatch({ type: 'move', ids: [id], dx: 0, dy: step });
      case 'larger':
        return dispatch({ type: 'setBox', id, box: scaleAroundCentre(p, 1.1) });
      case 'smaller':
        return dispatch({ type: 'setBox', id, box: scaleAroundCentre(p, 0.9) });
      case 'bringForward':
      case 'sendBackward':
        dispatch({ type: 'selectOnly', id });
        return dispatch({
          type: 'arrange',
          action: action === 'bringForward' ? 'forward' : 'backward',
        });
      case 'remove':
        return remove([id]);
      case 'more':
        dispatch({ type: 'selectOnly', id });
        return setSheet('more');
    }
  };

  // -------------------------------------------------------------------------------------------
  // List view rows

  const row = rowId ? (doc.placements.find((p) => p.id === rowId) ?? null) : null;
  const layerOf = (id: string) => doc.placements.findIndex((p) => p.id === id) + 1;
  const rowDo = {
    move: (dx: number, dy: number) => {
      if (!row) return;
      dispatch({ type: 'move', ids: [row.id], dx, dy });
      say(
        `Moved. ${nameOf(row)} is now ${Math.round(row.x + dx)} from the left and ${Math.round(row.y + dy)} from the top.`,
      );
    },
    setBox: (box: { x: number; y: number; w: number; h: number }) => {
      if (!row) return;
      dispatch({ type: 'setBox', id: row.id, box });
      say(
        `Moved. ${nameOf(row)} is now ${Math.round(box.x)} from the left and ${Math.round(box.y)} from the top.`,
      );
    },
    scale: (factor: number) => {
      if (!row) return;
      const b = scaleAroundCentre(row, factor);
      dispatch({ type: 'setBox', id: row.id, box: b });
      say(`Resized. ${nameOf(row)} is ${Math.round(b.w)} by ${Math.round(b.h)}.`);
    },
    arrange: (a: 'forward' | 'backward' | 'front' | 'back') => {
      if (!row) return;
      dispatch({ type: 'selectOnly', id: row.id });
      dispatch({ type: 'arrange', action: a });
      const n = doc.placements.length;
      const at =
        a === 'front'
          ? n
          : a === 'back'
            ? 1
            : Math.min(n, Math.max(1, layerOf(row.id) + (a === 'forward' ? 1 : -1)));
      say(`${nameOf(row)} is now layer ${at} of ${n}${at === n ? ', the top' : ''}.`);
    },
    align: (edge: AlignEdge) => {
      if (!row) return;
      dispatch({ type: 'selectOnly', id: row.id });
      dispatch({ type: 'align', edge, to: 'page' });
      say(
        edge === 'centre'
          ? `Aligned. ${nameOf(row)} is centred on the page.`
          : `Aligned. ${nameOf(row)} is aligned ${edge} on the page.`,
      );
    },
  };

  // -------------------------------------------------------------------------------------------
  // Toolbar

  const anyGone = selected.some((p) => faceInfo(p, items).gone);
  const tools: Tool[] = (() => {
    if (selected.length === 0) {
      return [
        {
          key: 'add',
          label: EDITOR.add,
          icon: Plus,
          onPress: () => (setTab('items'), setSheet('tray')),
          active: sheet === 'tray' && tab === 'items',
        },
        {
          key: 'note',
          label: EDITOR.note,
          icon: StickyNote,
          onPress: () => (setEditingId(null), setTab('note'), setSheet('tray')),
          active: sheet === 'tray' && tab === 'note',
        },
        {
          key: 'colour',
          label: EDITOR.colour,
          icon: Palette,
          onPress: () => (setTab('colour'), setSheet('tray')),
          active: sheet === 'tray' && tab === 'colour',
        },
        {
          key: 'text',
          label: EDITOR.text,
          icon: Type,
          onPress: () => (setEditingId(null), setTab('text'), setSheet('tray')),
          active: sheet === 'tray' && tab === 'text',
        },
      ];
    }
    if (selected.length > 1 || editor.multi) {
      return [
        {
          key: 'align',
          label: EDITOR.align,
          icon: AlignCenterHorizontal,
          onPress: () => setSheet('align'),
          active: sheet === 'align',
        },
        {
          key: 'arrange',
          label: EDITOR.arrange,
          icon: Layers,
          onPress: () => setSheet('arrange'),
          active: sheet === 'arrange',
        },
        {
          key: 'duplicate',
          label: EDITOR.duplicate,
          icon: Copy,
          onPress: duplicate,
          disabled: anyGone,
        },
        { key: 'remove', label: EDITOR.remove, icon: Trash2, onPress: () => remove() },
      ];
    }
    const image = oneInfo ? isImageKind(oneInfo.kind) && one?.kind === 'item' : false;
    const imageFailed = one?.kind === 'item' && failed.has(one.item_id);
    const first: Tool = image
      ? {
          key: 'crop',
          label: EDITOR.crop,
          icon: Crop,
          onPress: () => setCropping(one!.id),
          disabled: anyGone || imageFailed,
        }
      : {
          key: 'edit',
          label: EDITOR.edit,
          icon: Pencil,
          onPress: editSelected,
          disabled: oneInfo?.kind === 'colour_swatch',
        };
    return [
      first,
      {
        key: 'arrange',
        label: EDITOR.arrange,
        icon: Layers,
        onPress: () => setSheet('arrange'),
        disabled: anyGone,
        active: sheet === 'arrange',
      },
      {
        key: 'align',
        label: EDITOR.align,
        icon: AlignCenterHorizontal,
        onPress: () => setSheet('align'),
        disabled: anyGone,
        active: sheet === 'align',
      },
      {
        key: 'duplicate',
        label: EDITOR.duplicate,
        icon: Copy,
        onPress: duplicate,
        disabled: anyGone,
      },
      { key: 'remove', label: EDITOR.remove, icon: Trash2, onPress: () => remove() },
      {
        key: 'more',
        label: EDITOR.more,
        icon: Ellipsis,
        onPress: () => setSheet('more'),
        active: sheet === 'more',
      },
    ];
  })();

  // -------------------------------------------------------------------------------------------
  // Banners

  const outside = outsideCount(doc);
  const largeText = PixelRatio.getFontScale() >= 2;
  const banners: { key: string; node: React.ReactNode }[] = [];
  if (readOnly)
    banners.push({ key: 'suspended', node: <Banner tone="neutral" title={EDITOR.suspended} /> });
  if (offline && !readOnly)
    banners.push({
      key: 'offline',
      node: <Banner tone="neutral" title={EDITOR.offlineTitle} message={EDITOR.offlineBody} />,
    });
  if (e.failureBanner)
    banners.push({
      key: 'failed',
      node: (
        <Banner
          tone="warning"
          title={EDITOR.notSaved}
          action={
            <Button
              label={EDITOR.tryNow}
              variant="secondary"
              size="sm"
              fullWidth={false}
              onPress={e.retryNow}
            />
          }
        />
      ),
    });
  if (e.dropped > 0)
    banners.push({
      key: 'dropped',
      node: (
        <Banner tone="info" title={EDITOR.removedElsewhere(e.dropped)} onDismiss={e.clearDropped} />
      ),
    });
  if (outside > 0 && !dismissed.has(`out-${outside}`))
    banners.push({
      key: 'outside',
      node: (
        <Banner
          tone="info"
          title={EDITOR.outsideBanner(outside)}
          onDismiss={() => setDismissed((s) => new Set(s).add(`out-${outside}`))}
        />
      ),
    });
  if (doc.placements.length > limits.large_at && !dismissed.has('large'))
    banners.push({
      key: 'large',
      node: (
        <Banner
          tone="info"
          title={EDITOR.largeBoard}
          onDismiss={() => setDismissed((s) => new Set(s).add('large'))}
        />
      ),
    });
  if (largeText && !listView && !dismissed.has('text'))
    banners.push({
      key: 'text',
      node: (
        <Banner
          tone="info"
          title={EDITOR.largeText}
          onDismiss={() => setDismissed((s) => new Set(s).add('text'))}
          action={
            <Button
              label={EDITOR.listView}
              variant="secondary"
              size="sm"
              fullWidth={false}
              onPress={() => setListView(true)}
            />
          }
        />
      ),
    });

  // -------------------------------------------------------------------------------------------
  // Render

  if (e.load === 'loading' || (e.load === 'ready' && !view)) {
    return (
      <View style={styles.root}>
        <EditorTopBar
          name=""
          status={null}
          canUndo={false}
          canRedo={false}
          onDone={close}
          onUndo={() => undefined}
          onRedo={() => undefined}
          onMore={() => undefined}
        />
        <View style={styles.loading} testID="canvas-loading">
          <Skeleton block={180} />
        </View>
      </View>
    );
  }
  if (e.load === 'error' || !view) {
    return (
      <View style={styles.root}>
        <EditorTopBar
          name=""
          status={null}
          canUndo={false}
          canRedo={false}
          onDone={close}
          onUndo={() => undefined}
          onRedo={() => undefined}
          onMore={() => undefined}
        />
        <ErrorState
          title={EDITOR.openFailedTitle}
          message={EDITOR.openFailedBody}
          onRetry={() => void e.reopen()}
          action={<Button label={EDITOR.backToBoard} variant="tertiary" onPress={close} />}
        />
      </View>
    );
  }

  const showList = listView || (screenReader && listView);
  const cropOne = cropping ? doc.placements.find((p) => p.id === cropping) : null;

  return (
    <View style={styles.root} testID="board-editor">
      <EditorTopBar
        name={view.board_name}
        status={e.status}
        readOnly={readOnly}
        canUndo={editor.past.length > 0}
        canRedo={editor.future.length > 0}
        onDone={close}
        onUndo={() => {
          dispatch({ type: 'undo' });
          if (editor.past.length > 0) say('Undone.');
        }}
        onRedo={() => dispatch({ type: 'redo' })}
        onMore={() => setSheet('overflow')}
      />
      {banners.length > 0 ? (
        <View style={styles.banners}>
          {banners.map((b) => (
            <View key={b.key}>{b.node}</View>
          ))}
        </View>
      ) : null}
      {editor.multi ? (
        <View style={styles.multiBar} testID="multi-bar">
          <FilterChip
            label={EDITOR.selectedCount(editor.selected.length)}
            selected
            onPress={() => undefined}
          />
          <Button
            label={EDITOR.done}
            variant="tertiary"
            size="sm"
            fullWidth={false}
            onPress={() => dispatch({ type: 'setMulti', on: false })}
          />
        </View>
      ) : null}
      {showList ? (
        <ListView
          doc={doc}
          items={items}
          onAdd={() => (setTab('items'), setSheet('tray'))}
          onRow={(p) => {
            setRowId(p.id);
            setAnnounce(null);
            setRowSheet('actions');
          }}
          onPage={() => setSheet('page')}
        />
      ) : (
        <CanvasViewport
          doc={doc}
          items={items}
          selected={editor.selected}
          multi={editor.multi}
          snap={snap}
          readOnly={readOnly}
          zoom={zoom}
          onZoom={setZoom}
          flash={editor.flash}
          cropping={cropping}
          failed={failed}
          onImageError={(id) => setFailed((s) => new Set(s).add(id))}
          onTapPlacement={onTapPlacement}
          onTapEmpty={() => {
            if (cropping) return;
            dispatch({ type: 'deselect' });
          }}
          onMove={(ids, dx, dy) => dispatch({ type: 'move', ids, dx, dy })}
          onSetBox={(id, box) => dispatch({ type: 'setBox', id, box })}
          onCrop={(id, crop, aspect) => dispatch({ type: 'crop', id, crop, imageAspect: aspect })}
          onAction={readOnly ? undefined : onAction}
          onOpenListView={() => setListView(true)}
          guideLine={firstTime ? EDITOR.firstGuide : null}
        />
      )}
      {readOnly ? null : cropOne && cropOne.kind === 'item' ? (
        <View style={styles.cropBar} testID="crop-bar">
          <View style={styles.chips}>
            {CROP_ASPECTS.map((a) => (
              <FilterChip
                key={a}
                single
                label={a === 'free' ? EDITOR.cropFree : a}
                selected={cropAspect === a}
                onPress={() => {
                  setCropAspect(a);
                  const ratio = { free: null, '1:1': 1, '4:5': 0.8, '3:2': 1.5, '16:9': 16 / 9 }[a];
                  if (ratio === null) return;
                  const aspect = faceInfo(cropOne, items).aspect;
                  const target = ratio;
                  const keep = aspect > target ? target / aspect : aspect / target;
                  const side = (1 - keep) / 2;
                  dispatch({
                    type: 'crop',
                    id: cropOne.id,
                    crop:
                      aspect > target
                        ? { t: 0, b: 0, l: side, r: side }
                        : { t: side, b: side, l: 0, r: 0 },
                    imageAspect: aspect,
                  });
                }}
              />
            ))}
          </View>
          <View style={styles.cropActions}>
            <Button
              label={EDITOR.reset}
              variant="secondary"
              size="md"
              fullWidth={false}
              onPress={() => {
                setCropAspect('free');
                dispatch({
                  type: 'crop',
                  id: cropOne.id,
                  crop: null,
                  imageAspect: faceInfo(cropOne, items).aspect,
                });
              }}
            />
            <Button
              label={EDITOR.done}
              size="md"
              fullWidth={false}
              onPress={() => setCropping(null)}
            />
          </View>
        </View>
      ) : (
        <CanvasToolbar tools={tools} />
      )}

      <AddTray
        visible={sheet === 'tray'}
        tab={tab}
        onTab={setTab}
        items={boardItems}
        placed={placedItems}
        onPlace={placeItem}
        onAddNote={() => setTab('note')}
        onBrowseIdeas={() => router.push('/(tabs)/canvas')}
        onClose={() => {
          setSheet(null);
          setEditingId(null);
        }}
        noteSheet={
          <NoteForm
            key={`note-${editingId ?? 'new'}`}
            initial={
              editingId && one && oneInfo?.kind === 'note' ? (oneInfo.item?.note_text ?? '') : ''
            }
            limit={500}
            offline={offline}
            busy={busy}
            editing={Boolean(editingId)}
            onSubmit={(text) =>
              editingId ? void editNote(text) : void createItem({ kind: 'note', note_text: text })
            }
          />
        }
        colourSheet={
          <ColourForm
            palette={[]}
            offline={offline}
            busy={busy}
            onSubmit={(swatch) => void createItem({ kind: 'colour_swatch', swatch })}
          />
        }
        textSheet={
          <TextForm
            key={`text-${editingId ?? 'new'}`}
            initial={
              editingId && one?.kind === 'label'
                ? {
                    text: one.text,
                    font: one.font,
                    size: one.size,
                    colour: one.colour,
                    align: one.align,
                  }
                : undefined
            }
            dark={doc.background === 'charcoal'}
            editing={Boolean(editingId)}
            onSubmit={placeLabel}
          />
        }
      />
      <ArrangeSheet
        visible={sheet === 'arrange'}
        layer={one ? layerOf(one.id) : doc.placements.length}
        of={doc.placements.length}
        onArrange={(a) => dispatch({ type: 'arrange', action: a })}
        onClose={() => setSheet(null)}
      />
      <AlignSheet
        visible={sheet === 'align'}
        count={selected.length}
        to={selected.length > 1 ? alignTo : 'page'}
        onTo={setAlignTo}
        onAlign={(edge) =>
          dispatch({ type: 'align', edge, to: selected.length > 1 ? alignTo : 'page' })
        }
        onDistribute={(axis) => dispatch({ type: 'distribute', axis })}
        onClose={() => setSheet(null)}
      />
      {one && oneInfo ? (
        <MoreSheet
          visible={sheet === 'more'}
          title={oneInfo.gone ? EDITOR.noLongerAvailable : oneInfo.name}
          kind={oneInfo.kind}
          gone={oneInfo.gone}
          failed={one.kind === 'item' && failed.has(one.item_id)}
          sourceLine={oneInfo.item?.idea ? oneInfo.item.idea.professional.display_name : null}
          keepProportions={one.kind === 'item' ? one.keep_proportions : false}
          caption={one.caption}
          onMove={() => {
            setSheet(null);
            setRowId(one.id);
            setRowSheet('move');
          }}
          onEdit={() => editSelected()}
          onOpenSource={() => openSource(one)?.()}
          onCover={() => void setCover()}
          onResetSize={() => dispatch({ type: 'resetSize', id: one.id, aspect: oneInfo.aspect })}
          onKeepProportions={(on) => dispatch({ type: 'setKeepProportions', id: one.id, on })}
          onCaption={(on) => dispatch({ type: 'setCaption', id: one.id, on })}
          onRetryImage={() => {
            setFailed((s) => {
              const n = new Set(s);
              if (one.kind === 'item') n.delete(one.item_id);
              return n;
            });
            setSheet(null);
          }}
          onRemove={() => {
            setSheet(null);
            remove([one.id]);
          }}
          onClose={() => setSheet(null)}
        />
      ) : null}
      <OverflowSheet
        visible={sheet === 'overflow'}
        listView={listView}
        snap={snap}
        canPresent={doc.placements.some((p) => !isOutsidePage(p, doc.orientation))}
        canShare={!offline && boardItems.length > 0 && !readOnly}
        shareReason={offline ? EDITOR.needsConnection : undefined}
        onPresent={() => {
          setSheet(null);
          router.push(`/boards/${boardId}/present`);
        }}
        onShare={() => {
          setSheet(null);
          router.push(`/boards/${boardId}/share`);
        }}
        onListView={() => {
          setSheet(null);
          setListView((v) => !v);
        }}
        onPage={() => setSheet('page')}
        onSnap={setSnap}
        onSelectSeveral={() => {
          setSheet(null);
          dispatch({ type: 'setMulti', on: true });
        }}
        onHow={() => setSheet('how')}
        onClose={() => setSheet(null)}
      />
      <PageSheet
        visible={sheet === 'page'}
        background={doc.background}
        orientation={doc.orientation}
        onBackground={(b) => dispatch({ type: 'setBackground', background: b })}
        onOrientation={(o) => dispatch({ type: 'setOrientation', orientation: o })}
        onClose={() => setSheet(null)}
      />
      <HowSheet visible={sheet === 'how'} onClose={() => setSheet(null)} />
      <RowSheets
        sheet={rowSheet}
        placement={row}
        doc={doc}
        items={items}
        announce={announce}
        onSheet={setRowSheet}
        onMove={rowDo.move}
        onSetBox={rowDo.setBox}
        onScale={rowDo.scale}
        onKeepProportions={(on) => row && dispatch({ type: 'setKeepProportions', id: row.id, on })}
        onCrop={(crop) =>
          row &&
          dispatch({ type: 'crop', id: row.id, crop, imageAspect: faceInfo(row, items).aspect })
        }
        onArrange={rowDo.arrange}
        onAlign={rowDo.align}
        onDuplicate={() => {
          if (!row) return;
          dispatch({ type: 'selectOnly', id: row.id });
          dispatch({ type: 'duplicate', newIds: [newPlacementId()] });
          setRowSheet(null);
        }}
        onEdit={() => {
          if (!row) return;
          dispatch({ type: 'selectOnly', id: row.id });
          setRowSheet(null);
          setEditingId(row.id);
          setTab(row.kind === 'label' ? 'text' : 'note');
          setSheet('tray');
        }}
        onOpenSource={openSource(row)}
        onRemove={() => row && remove([row.id])}
      />
      <Dialog
        visible={Boolean(e.conflict)}
        title={EDITOR.conflictTitle}
        body={EDITOR.conflictBody(conflictTime(e.conflict?.server.canvas.updated_at ?? null))}
        confirmLabel={EDITOR.keepPhone}
        onConfirm={() => void e.keepPhone()}
        secondary={{ label: EDITOR.useOther, onPress: e.takeOther }}
        cancelLabel={EDITOR.keepBoth}
        onCancel={() => {
          void e.keepBoth(Crypto.randomUUID()).then((copy) => {
            if (copy) toast(`${copy.name}`);
          });
        }}
        onRequestClose={() => undefined}
      >
        <Text variant="caption" tone="tertiary">
          {EDITOR.keepBothCaption(view.board_name)}
        </Text>
      </Dialog>
      <Dialog
        visible={signInAsk}
        title={EDITOR.signInAgainTitle}
        body={EDITOR.signInAgainBody}
        confirmLabel={EDITOR.signIn}
        cancelLabel={EDITOR.backToBoard}
        onConfirm={() => {
          setSignInDismissed(true);
          // D-A3-23: after sign-in a board task returns to B-02; the kept canvas is saved from there.
          signedOutReturn(BOARDS.signedOutBoard(view.board_name), `/boards/${boardId}`);
        }}
        onCancel={() => {
          setSignInDismissed(true);
          close();
        }}
      />
    </View>
  );
}

/** "6:40 pm" in India time from an instant. */
export function conflictTime(iso: string | null): string {
  if (!iso) return 'an earlier time';
  const d = new Date(iso);
  const parts = new Intl.DateTimeFormat('en-IN', {
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
    timeZone: 'Asia/Kolkata',
  }).formatToParts(d);
  const hour = parts.find((p) => p.type === 'hour')?.value ?? '';
  const minute = parts.find((p) => p.type === 'minute')?.value ?? '';
  const period = (parts.find((p) => p.type === 'dayPeriod')?.value ?? '')
    .toLowerCase()
    .replace(/\./g, '');
  return `${hour}:${minute} ${period}`.trim();
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: color.bgPage },
  loading: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  banners: { gap: space[8], padding: space[8] },
  multiBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: space[16],
    paddingVertical: space[4],
    backgroundColor: color.surfaceRaised,
  },
  cropBar: { gap: space[8], padding: space[12], backgroundColor: color.surfaceRaised },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: space[8] },
  cropActions: { flexDirection: 'row', justifyContent: 'flex-end', gap: space[8] },
});
