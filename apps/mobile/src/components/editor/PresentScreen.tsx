import type { BoardCanvasView, BoardExport, BoardItem, SharedBoardCanvas } from '@tatva/contracts';
import { fitScale, pageSize, presentedPlacements, type CanvasDoc } from '@tatva/core';
import { File, Paths } from 'expo-file-system';
import { router } from 'expo-router';
import * as Sharing from 'expo-sharing';
import { Icon } from '@tatva/icons/native';
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AccessibilityInfo,
  BackHandler,
  FlatList,
  Image,
  Pressable,
  StatusBar,
  StyleSheet,
  useWindowDimensions,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { track } from '@/lib/analytics';
import { canvasApi } from '@/lib/editor/canvas-api';
import { readKept } from '@/lib/editor/canvas-store';
import { canvasColor, color, radius, size, space } from '@/theme';
import { AITag } from '../ai/AITag';
import { AiPictureView } from '../boards/AiPicture';
import { Button } from '../Button';
import { Switch } from '../Choice';
import { FilterChip, ListRow } from '../Display';
import { EmptyState } from '../EmptyState';
import { IconButton } from '../IconButton';
import { BottomSheet, Dialog, useToast } from '../Overlays';
import { Banner, ErrorState, useOffline } from '../States';
import { Text } from '../Text';
import { BoardCanvas } from './BoardCanvas';
import { PRESENT } from './present-copy';
import { faceInfo } from './faces';

/** Chrome hides after this long without a tap, never with a screen reader (prompt 62.2). */
export const CHROME_HIDE_MS = 4000;
/** Export progress is read this often while the PDF is being made. */
export const POLL_MS = 1000;
/** Sources rows per Sources page in B-07 (the PDF paginates by height). */
const ROWS_PER_PAGE = 6;

type Page = { kind: 'board' } | { kind: 'sources'; index: number };

/** Hint shown once per app session (frame "First time hint"). */
let hinted = false;
/** Tests start a fresh app session. */
export function resetPresentHint(): void {
  hinted = false;
}

/**
 * B-07 Present board (prompt 62.2; frames in `.a4-frame-audit.txt`, phase 11.5). The owner sees
 * Close, the counter, Share and "Export PDF"; a person the board was shared with sees Close and the
 * page switch only (D-A4-15). The page sits on its own ground to the screen edges; Board and
 * Sources switch by the two labels (and swipe, by the list's paging). Present works offline from the
 * phone's copy; export needs a connection and is made on the server (J-25), then handed to the
 * system share sheet and deleted (D-A4-13).
 */
export function PresentScreen({
  boardId,
  conversationId,
}: {
  boardId: string;
  /** Set for a recipient (B-06 "View arrangement"). */
  conversationId?: string;
}) {
  const recipient = Boolean(conversationId);
  const toast = useToast();
  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  const offline = useOffline();
  const [data, setData] = useState<BoardCanvasView | SharedBoardCanvas | null>(null);
  const [failedLoad, setFailedLoad] = useState(false);
  const [chrome, setChrome] = useState(true);
  const [reader, setReader] = useState(false);
  const [page, setPage] = useState<Page>({ kind: 'board' });
  const [chip, setChip] = useState<{ label: string; open: (() => void) | null } | null>(null);
  const [failed, setFailed] = useState<Set<string>>(new Set());
  const [loaded, setLoaded] = useState<Set<string>>(new Set());
  const [hint] = useState(() => {
    const show = !hinted;
    hinted = true;
    return show;
  });

  const load = useCallback(async () => {
    try {
      const view = recipient
        ? await canvasApi.shared(conversationId!, boardId)
        : await canvasApi.get(boardId);
      setData(view);
      track('board_presented', { board_id: boardId, as_owner: !recipient });
    } catch {
      const kept = recipient ? null : await readKept(boardId);
      if (kept) setData({ ...kept.view, canvas: { ...kept.view.canvas, ...kept.doc } });
      else setFailedLoad(true);
    }
  }, [boardId, conversationId, recipient]);

  useEffect(() => {
    void Promise.resolve().then(load);
    void AccessibilityInfo.isScreenReaderEnabled().then(setReader);
  }, [load]);

  // Chrome hides after 4000 ms, never while a screen reader is on.
  useEffect(() => {
    if (!chrome || reader) return;
    const t = setTimeout(() => setChrome(false), CHROME_HIDE_MS);
    return () => clearTimeout(t);
  }, [chrome, reader, page]);

  const doc = useMemo<CanvasDoc | null>(
    () =>
      data
        ? {
            orientation: data.canvas.orientation,
            background: data.canvas.background,
            placements: data.canvas.placements,
          }
        : null,
    [data],
  );
  const items = useMemo(
    () => new Map<string, BoardItem>((data?.items ?? []).map((i) => [i.id, i])),
    [data?.items],
  );
  const onPage = doc ? presentedPlacements(doc) : [];
  const sources = useMemo(() => {
    if (!doc) return [];
    const seen = new Set<string>();
    const out: { id: string; item: BoardItem }[] = [];
    for (const p of doc.placements) {
      if (p.kind !== 'item' || seen.has(p.item_id)) continue;
      const item = items.get(p.item_id);
      if (!item) continue;
      seen.add(p.item_id);
      out.push({ id: p.item_id, item });
    }
    return out;
  }, [doc, items]);
  const sourcePages = Math.max(1, Math.ceil(sources.length / ROWS_PER_PAGE));
  const total = 1 + sourcePages;
  const counter =
    page.kind === 'board'
      ? `${PRESENT.board} · 1 of ${total}`
      : sourcePages > 1
        ? `${PRESENT.sources} · ${page.index + 1} of ${sourcePages}`
        : `${PRESENT.sources} · 2 of ${total}`;
  const dark = doc?.background === 'charcoal';
  const ground = doc ? canvasColor.page[doc.background] : color.bgPage;
  const fg = dark ? canvasColor.onDark : color.textPrimary;
  const imageIds = onPage.flatMap((p) =>
    p.kind === 'item' && faceInfo(p, items).image ? [p.item_id] : [],
  );
  const imagesLoading = imageIds.some((id) => !loaded.has(id) && !failed.has(id));
  const canExport =
    !recipient &&
    'export_enabled' in (data ?? {}) &&
    (data as BoardCanvasView).export_enabled &&
    !(data as BoardCanvasView).read_only;

  const [sheet, setSheet] = useState(false);
  const [stopAsk, setStopAsk] = useState(false);

  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (sheet) {
        setStopAsk(true);
        return true;
      }
      return false;
    });
    return () => sub.remove();
  }, [sheet]);

  if (failedLoad) {
    return (
      <View style={[styles.root, { paddingTop: insets.top }]}>
        <ErrorState
          title={PRESENT.openFailed}
          message={PRESENT.openFailedBody}
          onRetry={() => void load()}
        />
      </View>
    );
  }
  if (!doc || !data)
    return <View style={[styles.root, { backgroundColor: ground }]} testID="present-loading" />;

  const usableW = width - space[16] * 2;
  const usableH = height - insets.top - insets.bottom - space[16] * 2;
  const scale = fitScale(usableW + space[32], usableH + space[32], doc.orientation);
  const pagePts = pageSize(doc.orientation);

  const topBar =
    chrome || reader ? (
      <View
        style={[
          styles.bar,
          {
            paddingTop: insets.top,
            backgroundColor: ground,
            borderBottomColor: dark ? canvasColor.onDarkHairline : color.borderSubtle,
          },
        ]}
      >
        <IconButton icon="close" label={PRESENT.close} onPress={() => router.back()} />
        <Text variant="caption" style={[styles.counter, { color: fg }]}>
          {counter}
        </Text>
        {recipient ? (
          <View style={styles.spacer} />
        ) : (
          <IconButton
            icon="share"
            label={PRESENT.share}
            onPress={() => router.push(`/boards/${boardId}/share`)}
            disabled={offline}
          />
        )}
      </View>
    ) : null;

  const bottomBar =
    chrome || reader ? (
      <View
        style={[
          styles.bottom,
          {
            paddingBottom: insets.bottom + space[8],
            backgroundColor: ground,
            borderTopColor: dark ? canvasColor.onDarkHairline : color.borderSubtle,
          },
        ]}
      >
        {canExport ? (
          <View style={styles.exportWrap}>
            <Button
              label={PRESENT.exportPdf}
              variant="secondary"
              size="md"
              fullWidth={false}
              disabled={imagesLoading || onPage.length === 0}
              onPress={() => setSheet(true)}
            />
            {imagesLoading ? (
              <Text variant="caption" style={{ color: fg }}>
                {PRESENT.loadingImages}
              </Text>
            ) : null}
          </View>
        ) : null}
        <View style={styles.switch}>
          <FilterChip
            single
            label={PRESENT.board}
            selected={page.kind === 'board'}
            onPress={() => setPage({ kind: 'board' })}
          />
          <FilterChip
            single
            label={PRESENT.sources}
            selected={page.kind === 'sources'}
            onPress={() => setPage({ kind: 'sources', index: 0 })}
          />
        </View>
      </View>
    ) : null;

  return (
    <View style={[styles.root, { backgroundColor: ground }]} testID="present">
      <StatusBar hidden={!chrome && !reader} />
      {topBar}
      <Pressable
        style={styles.stage}
        accessibilityLabel={PRESENT.toggleControls}
        onPress={() => {
          setChip(null);
          setChrome((c) => !c);
        }}
      >
        {onPage.length === 0 ? (
          <EmptyState
            icon="dashboard"
            title={PRESENT.nothingArranged}
            body=""
            action={
              recipient ? undefined : (
                <Button
                  label={PRESENT.arrange}
                  onPress={() => router.replace(`/boards/${boardId}/canvas`)}
                />
              )
            }
          />
        ) : page.kind === 'board' ? (
          <View
            accessible
            accessibilityLabel={`Board page, ${doc.orientation}, ${onPage.length} ${onPage.length === 1 ? 'item' : 'items'}`}
            style={{ width: pagePts.w * scale, height: pagePts.h * scale }}
          >
            <BoardCanvas
              doc={doc}
              items={items}
              scale={scale}
              mode="present"
              failed={failed}
              onImageError={(id) => setFailed((s) => new Set(s).add(id))}
              onPlacementPress={(pid) => {
                if (!chrome && !reader) return setChrome(true);
                const p = doc.placements.find((q) => q.id === pid);
                const item = p?.kind === 'item' ? items.get(p.item_id) : undefined;
                if (!item?.idea || item.state !== 'ok') return setChip(null);
                const idea = item.idea;
                setChip({
                  label: `${idea.professional.display_name} · ${PRESENT.openSource}`,
                  open: () => router.push(`/ideas/${idea.portfolio_image_id}`),
                });
              }}
            />
            {/* Image load tracking for "Loading images" (export waits for every image). */}
            {imageIds.map((id) => {
              const img = items.get(id)?.idea?.image;
              return img ? (
                <Image
                  key={id}
                  source={{ uri: img.url }}
                  style={styles.probe}
                  onLoad={() => setLoaded((s) => new Set(s).add(id))}
                  onError={() => setFailed((s) => new Set(s).add(id))}
                  accessible={false}
                />
              ) : null;
            })}
            {chip ? (
              <Pressable
                style={styles.chip}
                testID="source-chip"
                accessibilityRole="button"
                accessibilityLabel={chip.label}
                onPress={() => chip.open?.()}
              >
                <Text variant="caption">{chip.label}</Text>
              </Pressable>
            ) : null}
          </View>
        ) : (
          <SourcesPage
            board={data.board_name}
            rows={sources.slice(page.index * ROWS_PER_PAGE, (page.index + 1) * ROWS_PER_PAGE)}
            dark={dark}
            onNext={
              page.index + 1 < sourcePages
                ? () => setPage({ kind: 'sources', index: page.index + 1 })
                : undefined
            }
          />
        )}
      </Pressable>
      {hint ? (
        <View style={styles.hint} pointerEvents="none">
          <Text variant="caption" style={{ color: fg }}>
            {PRESENT.firstHint}
          </Text>
        </View>
      ) : null}
      {bottomBar}
      {canExport ? (
        <ExportSheet
          visible={sheet}
          boardId={boardId}
          boardName={data.board_name}
          offline={offline}
          failedCount={failed.size}
          onRetryImages={() => setFailed(new Set())}
          stopAsk={stopAsk}
          onStopAsk={setStopAsk}
          onClose={() => setSheet(false)}
          onShared={() => toast(PRESENT.pdfShared)}
        />
      ) : null}
    </View>
  );
}

function SourcesPage({
  board,
  rows,
  dark,
  onNext,
}: {
  board: string;
  rows: { id: string; item: BoardItem }[];
  dark: boolean;
  onNext?: () => void;
}) {
  const fg = dark ? canvasColor.onDark : color.textPrimary;
  const fg2 = dark ? canvasColor.onDarkSecondary : color.textSecondary;
  return (
    <FlatList
      style={styles.sources}
      data={rows}
      keyExtractor={(r) => r.id}
      ListHeaderComponent={
        <View style={styles.sourcesHead}>
          <Text variant="eyebrow" style={{ color: fg2 }}>
            {board}
          </Text>
          <Text variant="title2" accessibilityRole="header" style={{ color: fg }}>
            {PRESENT.sources}
          </Text>
        </View>
      }
      renderItem={({ item: { item } }) => (
        <View style={styles.sourceRow}>
          {item.kind === 'ai_design' ? (
            <AiPictureView item={item} compact style={styles.sourceThumb} />
          ) : item.idea ? (
            <Image
              source={{ uri: item.idea.image.url }}
              style={styles.sourceThumb}
              accessibilityIgnoresInvertColors
            />
          ) : (
            <View
              style={[
                styles.sourceThumb,
                item.swatch ? { backgroundColor: item.swatch.hex } : null,
              ]}
            />
          )}
          <View style={styles.flex}>
            <Text variant="body" style={{ color: fg }}>
              {sourceTitle(item)}
            </Text>
            <Text variant="small" style={{ color: fg2 }}>
              {sourceLineOf(item)}
            </Text>
            {item.kind === 'ai_design' ? <AITag /> : null}
          </View>
        </View>
      )}
      ListFooterComponent={
        onNext ? <Button label={PRESENT.more} variant="tertiary" onPress={onNext} /> : null
      }
    />
  );
}

export function sourceTitle(item: BoardItem): string {
  if (item.kind === 'note') return PRESENT.note;
  if (item.swatch) return `${item.swatch.name}, ${item.swatch.hex.toUpperCase()}`;
  return item.snapshot.title ?? item.idea?.image.alt ?? '';
}

export function sourceLineOf(item: BoardItem): string {
  // T2-3b: an AI picture never carries `idea` (it is private); it is unavailable only when deleted.
  if (item.state !== 'ok' || (item.kind === 'idea' && !item.idea)) return PRESENT.unavailable;
  switch (item.kind) {
    case 'idea':
      return `Work by ${item.idea!.professional.display_name}. See the live profile: tatva.in/professionals/${item.idea!.professional.slug}`;
    case 'ai_design':
      return PRESENT.aiLine;
    case 'note':
      return item.note_text ?? '';
    default:
      return PRESENT.colourLine;
  }
}

type ExportState =
  | { kind: 'options' }
  | { kind: 'preparing'; exp: BoardExport }
  | { kind: 'ready'; exp: BoardExport }
  | { kind: 'failed' };

function ExportSheet({
  visible,
  boardId,
  boardName,
  offline,
  failedCount,
  onRetryImages,
  stopAsk,
  onStopAsk,
  onClose,
  onShared,
}: {
  visible: boolean;
  boardId: string;
  boardName: string;
  offline: boolean;
  failedCount: number;
  onRetryImages: () => void;
  stopAsk: boolean;
  onStopAsk: (v: boolean) => void;
  onClose: () => void;
  onShared: () => void;
}) {
  const [sources, setSources] = useState(true);
  const [notes, setNotes] = useState(true);
  const [state, setState] = useState<ExportState>({ kind: 'options' });
  const [sharing, setSharing] = useState(false);
  const fileName = `${boardName.replace(/[\\/:*?"<>|]/g, ' ').trim()}, Tatva board.pdf`;

  // Progress polling while the PDF is made.
  useEffect(() => {
    if (state.kind !== 'preparing') return;
    const t = setTimeout(() => {
      canvasApi.getExport(boardId, state.exp.id).then(
        (exp) => {
          if (exp.status === 'ready') setState({ kind: 'ready', exp });
          else if (exp.status === 'failed' || exp.status === 'cancelled')
            setState({ kind: 'failed' });
          else setState({ kind: 'preparing', exp });
        },
        () => setState({ kind: 'failed' }),
      );
    }, POLL_MS);
    return () => clearTimeout(t);
  }, [state, boardId]);

  const start = () => {
    canvasApi.createExport(boardId, { include_sources: sources, include_notes: notes }).then(
      (exp) =>
        setState(exp.status === 'ready' ? { kind: 'ready', exp } : { kind: 'preparing', exp }),
      () => setState({ kind: 'failed' }),
    );
  };

  const cancel = () => {
    if (state.kind === 'preparing')
      void canvasApi.deleteExport(boardId, state.exp.id).catch(() => undefined);
    setState({ kind: 'options' });
    onStopAsk(false);
    onClose();
  };

  const share = async () => {
    if (state.kind !== 'ready' || !state.exp.url) return;
    setSharing(true);
    const file = new File(Paths.cache, state.exp.file_name);
    try {
      if (file.exists) file.delete();
      await File.downloadFileAsync(state.exp.url, file);
      await Sharing.shareAsync(file.uri, {
        mimeType: 'application/pdf',
        UTI: 'com.adobe.pdf',
        dialogTitle: state.exp.file_name,
      });
      onShared();
    } catch {
      // Dismissing the share sheet is not an error; no Toast unless it finished (prompt 62.2).
    } finally {
      try {
        if (file.exists) file.delete();
      } catch {
        // Nothing to forget.
      }
      void canvasApi.deleteExport(boardId, state.exp.id).catch(() => undefined);
      setSharing(false);
      setState({ kind: 'options' });
      onClose();
    }
  };

  const meta = (e: BoardExport) =>
    [
      e.file_name,
      e.page_count ? `${e.page_count} ${e.page_count === 1 ? 'page' : 'pages'}` : null,
      e.byte_size ? `${(e.byte_size / 1_000_000).toFixed(1)} MB` : null,
    ]
      .filter(Boolean)
      .join(' · ');

  return (
    <>
      <BottomSheet
        visible={visible}
        onClose={() => (state.kind === 'preparing' ? onStopAsk(true) : onClose())}
        title={PRESENT.exportPdf}
      >
        {state.kind === 'options' ? (
          <View style={styles.sheet}>
            {failedCount > 0 ? (
              <Banner
                tone="warning"
                title={
                  failedCount === 1 ? PRESENT.oneImageFailed : PRESENT.imagesFailed(failedCount)
                }
                action={
                  <Button
                    label={PRESENT.tryAgain}
                    variant="secondary"
                    size="sm"
                    fullWidth={false}
                    onPress={onRetryImages}
                  />
                }
              />
            ) : null}
            <Switch label={PRESENT.includeSources} value={sources} onChange={setSources} />
            <Text variant="caption" tone="tertiary">
              {PRESENT.sourcesCaption}
            </Text>
            <Switch label={PRESENT.includeNotes} value={notes} onChange={setNotes} />
            <ListRow icon="document" title={fileName} />
            <Text variant="small" tone="secondary">
              {PRESENT.aiFixed}
            </Text>
            <Button
              label={PRESENT.exportPdf}
              onPress={start}
              disabled={offline}
              reason={offline ? PRESENT.needsConnection : undefined}
            />
          </View>
        ) : state.kind === 'preparing' ? (
          <View style={styles.sheet} accessibilityLiveRegion="polite">
            <Text variant="label">{PRESENT.preparing}</Text>
            <Text variant="small" tone="secondary" style={styles.tabular}>
              {PRESENT.adding(state.exp.progress_done, state.exp.progress_total)}
            </Text>
            <View
              style={styles.track}
              accessibilityRole="progressbar"
              accessibilityValue={{
                min: 0,
                max: state.exp.progress_total,
                now: state.exp.progress_done,
              }}
            >
              <View
                style={[
                  styles.fill,
                  {
                    width: `${state.exp.progress_total ? (state.exp.progress_done / state.exp.progress_total) * 100 : 0}%`,
                  },
                ]}
              />
            </View>
            <Button label={PRESENT.cancel} variant="tertiary" onPress={() => onStopAsk(true)} />
          </View>
        ) : state.kind === 'ready' ? (
          <View style={styles.sheet}>
            <Icon name="document" size={size.iconLg} color={color.textPrimary} />
            <Text variant="title3">{PRESENT.ready}</Text>
            <Text variant="small" tone="secondary">
              {meta(state.exp)}
            </Text>
            <Button label={PRESENT.sharePdf} onPress={() => void share()} loading={sharing} />
            <Button
              label={PRESENT.done}
              variant="tertiary"
              onPress={() => {
                void canvasApi.deleteExport(boardId, state.exp.id).catch(() => undefined);
                setState({ kind: 'options' });
                onClose();
              }}
            />
          </View>
        ) : (
          <View style={styles.sheet}>
            <Icon name="status-attention" size={size.iconLg} color={color.dangerText} />
            <Text variant="body">{PRESENT.exportFailed}</Text>
            <Button label={PRESENT.tryAgain} onPress={start} />
            <Button label={PRESENT.cancel} variant="tertiary" onPress={cancel} />
          </View>
        )}
      </BottomSheet>
      <Dialog
        visible={stopAsk}
        title={PRESENT.stopTitle}
        body={PRESENT.stopBody}
        confirmLabel={PRESENT.stop}
        cancelLabel={PRESENT.keepPreparing}
        onConfirm={cancel}
        onCancel={() => onStopAsk(false)}
      />
    </>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  flex: { flex: 1 },
  bar: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: space[4],
    borderBottomWidth: size.hairline,
  },
  counter: { flex: 1, textAlign: 'center', fontVariant: ['tabular-nums'] },
  spacer: { width: size.target },
  stage: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  bottom: {
    gap: space[8],
    paddingTop: space[8],
    paddingHorizontal: space[16],
    borderTopWidth: size.hairline,
  },
  exportWrap: { alignItems: 'center', gap: space[4] },
  switch: { flexDirection: 'row', justifyContent: 'center', gap: space[8] },
  probe: { position: 'absolute', width: 1, height: 1, opacity: 0 },
  chip: {
    position: 'absolute',
    top: space[8],
    left: space[8],
    paddingHorizontal: space[8],
    borderRadius: radius.ctl,
    backgroundColor: color.surfaceRaised,
  },
  hint: {
    position: 'absolute',
    bottom: space[80] + space[40],
    left: space[24],
    right: space[24],
    alignItems: 'center',
  },
  sources: { alignSelf: 'stretch' },
  sourcesHead: { gap: space[4], padding: space[16] },
  sourceRow: {
    flexDirection: 'row',
    gap: space[12],
    paddingHorizontal: space[16],
    paddingVertical: space[12],
  },
  sourceThumb: {
    width: space[48],
    height: space[48],
    borderRadius: radius.xs,
    backgroundColor: color.bgSunken,
  },
  sheet: { gap: space[12], paddingTop: space[8] },
  tabular: { fontVariant: ['tabular-nums'] },
  track: {
    height: 2,
    backgroundColor: color.bgSunken,
    borderRadius: radius.ctl,
    overflow: 'hidden',
  },
  fill: { height: 2, backgroundColor: canvasColor.selection },
});
