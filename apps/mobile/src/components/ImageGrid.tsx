import type { ImageCrop, ImageStage } from '@tatva/contracts';
import {
  CircleAlert,
  CircleX,
  Clock,
  Ellipsis,
  FileText,
  Image as ImageIcon,
  ImageOff,
  Pause,
  Plus,
  RotateCw,
  Trash2,
  X,
  type LucideIcon,
} from 'lucide-react-native';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import {
  ActivityIndicator,
  Image,
  Pressable,
  StyleSheet,
  useWindowDimensions,
  View,
  type DimensionValue,
} from 'react-native';
import { breakpoint, color, elevation, FONT, radius, size, space } from '@/theme';
import { ImageViewer, type ViewerImage } from './ImageViewer';
import { Text } from './Text';
import { IndeterminateBar, UPLOAD_LIMIT_MB } from './UploadRow';

/**
 * The in-tile states of a portfolio photo (media-upload "UploadRow / In-tile form, 11 states").
 * `checking` also draws a photo waiting for staff review (addendum B1).
 */
export type TilePhase =
  | 'queued'
  | 'preparing'
  | 'uploading'
  | 'checking'
  | 'ready'
  | 'failed'
  | 'stopped'
  | 'too_large'
  | 'wrong_type'
  | 'held'
  | 'removed';

export interface GridPhoto {
  /** Stable key: the local upload id or the portfolio image id. */
  key: string;
  phase: TilePhase;
  /** Local preview or the owner link; null draws the no-thumbnail form. */
  uri?: string | null;
  /** Owner screens apply the crop at display time (addendum A3). */
  crop?: ImageCrop | null;
  /** 0 to 1 while uploading. */
  progress?: number;
  cover?: boolean;
  caption?: string | null;
  /** "Slow connection. Still uploading." after 30 seconds of a slow transfer. */
  slow?: boolean;
}

/**
 * One map from the server stage to the tile (addendum B1). `blocked` never reaches a tile: the
 * screen removes it and shows the Toast "This file could not be accepted. Choose a different
 * photo."
 */
export const TILE_FOR_STAGE: Record<ImageStage, TilePhase | null> = {
  checking: 'checking',
  waiting_for_review: 'checking',
  held: 'held',
  removed: 'removed',
  blocked: null,
  ready: 'ready',
};

/** 2 columns under 768, 3 from 768, 4 from 1024 (pro-portfolio Responsive, F7). */
export function gridColumns(windowWidth: number): 2 | 3 | 4 {
  if (windowWidth >= breakpoint.lg) return 4;
  if (windowWidth >= breakpoint.md) return 3;
  return 2;
}

const ASPECT: Record<ImageCrop['aspect'], number> = { '4:3': 4 / 3, '1:1': 1 };
const pct = (n: number) => `${n * 100 || 0}%` as DimensionValue;

/**
 * A photo filling its frame, cropped at display time from the normalised crop rectangle when
 * there is one (owner screens; the rendered crop copies are for public links in P8). The crop
 * box keeps its own aspect and covers the frame; the photo is placed so the rectangle fills it.
 */
export function CroppedImage({
  uri,
  crop,
  frameAspect = 1,
  dim = false,
  onError,
}: {
  uri: string;
  crop?: ImageCrop | null;
  frameAspect?: number;
  dim?: boolean;
  onError?: () => void;
}) {
  const fade = dim ? styles.dim : null;
  if (!crop) {
    return (
      <Image
        source={{ uri }}
        resizeMode="cover"
        style={[StyleSheet.absoluteFill, fade]}
        onError={onError}
        accessibilityIgnoresInvertColors
      />
    );
  }
  const aspect = ASPECT[crop.aspect];
  const box = aspect >= frameAspect ? { height: pct(1) } : { width: pct(1) };
  return (
    <View style={[StyleSheet.absoluteFill, styles.center]} pointerEvents="none">
      <View style={[box, { aspectRatio: aspect }, styles.clip]}>
        <Image
          testID="cropped-image"
          source={{ uri }}
          resizeMode="stretch"
          onError={onError}
          accessibilityIgnoresInvertColors
          style={[
            styles.abs,
            {
              width: pct(1 / crop.w),
              height: pct(1 / crop.h),
              left: pct(-crop.x / crop.w),
              top: pct(-crop.y / crop.h),
            },
            fade,
          ]}
        />
      </View>
    </View>
  );
}

type Tone = 'neutral' | 'warning' | 'danger';
const TONE_INK: Record<Tone, string> = {
  neutral: color.textPrimary,
  warning: color.warningText,
  danger: color.dangerText,
};

/** Strip words, icon and the name's words per state (media-upload 23.3 in-tile form). */
const TILE: Record<
  Exclude<TilePhase, 'ready'>,
  { line: string; spoken: string; icon: LucideIcon | 'spin' | null; tone: Tone }
> = {
  queued: { line: 'Queued', spoken: 'queued', icon: Clock, tone: 'neutral' },
  preparing: { line: 'Preparing', spoken: 'preparing', icon: null, tone: 'neutral' },
  uploading: { line: 'Uploading', spoken: 'uploading', icon: null, tone: 'neutral' },
  checking: { line: 'Checking photo', spoken: 'checking photo', icon: 'spin', tone: 'neutral' },
  failed: { line: 'Upload failed', spoken: 'upload failed', icon: CircleAlert, tone: 'danger' },
  stopped: { line: 'Upload stopped', spoken: 'upload stopped', icon: Pause, tone: 'neutral' },
  too_large: {
    line: `This file is larger than ${UPLOAD_LIMIT_MB} MB.`,
    spoken: `too large. This file is larger than ${UPLOAD_LIMIT_MB} MB.`,
    icon: CircleAlert,
    tone: 'danger',
  },
  wrong_type: {
    line: "This file type can't be used. Choose a JPEG, PNG, HEIC or WebP photo.",
    spoken: "wrong type. This file type can't be used. Choose a JPEG, PNG, HEIC or WebP photo.",
    icon: CircleAlert,
    tone: 'danger',
  },
  held: { line: 'Held for review', spoken: 'held for review', icon: Clock, tone: 'warning' },
  removed: { line: 'Removed by Tatva', spoken: 'removed by Tatva', icon: CircleX, tone: 'danger' },
};

export const SLOW_CAPTION = 'Slow connection. Still uploading.';

type TileAction = 'cancel' | 'retry' | 'remove';
const ACTIONS: Record<Exclude<TilePhase, 'ready' | 'checking' | 'held'>, TileAction[]> = {
  queued: ['cancel'],
  preparing: ['cancel'],
  uploading: ['cancel'],
  failed: ['retry', 'remove'],
  stopped: ['retry', 'remove'],
  too_large: ['remove'],
  wrong_type: ['remove'],
  removed: ['remove'],
};
const ACTION_ICON: Record<TileAction, LucideIcon> = { cancel: X, retry: RotateCw, remove: Trash2 };
const actionName = (a: TileAction, n: number) =>
  a === 'cancel'
    ? `Cancel, photo ${n}`
    : a === 'retry'
      ? `Try again, photo ${n}`
      : `Remove photo ${n}`;

/** Photos that were never sent or are gone have no thumbnail (pro-portfolio x-panel, A11Y-09). */
const NO_IMAGE: Partial<Record<TilePhase, LucideIcon>> = {
  too_large: ImageIcon,
  wrong_type: FileText,
  removed: ImageOff,
};

/** A 44 hit area at the tile corner with a white circle drawn inside (A11Y-10, A11Y-11). */
function CornerButton({
  icon: Icon,
  label,
  onPress,
  small = false,
}: {
  icon: LucideIcon;
  label: string;
  onPress: () => void;
  small?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      style={styles.corner}
    >
      {({ pressed }) => (
        <View style={[small ? styles.circleSm : styles.circle, pressed && styles.circlePressed]}>
          <Icon
            size={size.iconSm}
            strokeWidth={size.iconStroke}
            absoluteStrokeWidth
            color={color.textPrimary}
          />
        </View>
      )}
    </Pressable>
  );
}

/**
 * UploadTile: the in-tile form of UploadRow. The status always sits on a raised white strip at
 * the tile foot, never on the photo (A11Y-06); a tile with no image is the subtle ground with an
 * ink-2 icon. Cancel, Try again and Remove are 44 targets at the top right, 8 apart. A ready
 * photo has no strip: the Cover tag and, when editing, the 44 "More options" corner button; the
 * photo itself is not a target (A11Y-10). The tile is named "Photo 2 of 5, uploading, 68
 * percent", or "{project title}, photo 2 of 5" once ready (A11Y-24), and changes are announced.
 */
export function UploadTile({
  photo,
  position,
  total,
  title,
  onCancel,
  onRetry,
  onRemove,
  onMore,
  morePhases = ['ready'],
}: {
  photo: GridPhoto;
  /** 1-based place in the grid. */
  position: number;
  total: number;
  /** Project title, for the ready photo's name. */
  title: string;
  onCancel?: (key: string) => void;
  onRetry?: (key: string) => void;
  onRemove?: (key: string) => void;
  /** Opens the photo actions for a ready photo (edit mode). */
  onMore?: (key: string) => void;
  /**
   * Phases whose tile carries "More options" (default ready only). P-14 Arrange adds checking and
   * held so a photo waiting for staff review can be captioned, moved and removed (addendum B1).
   */
  morePhases?: TilePhase[];
}) {
  const [failed, setFailed] = useState(false);
  const { phase } = photo;
  const percent = Math.round((photo.progress ?? 0) * 100);
  const NoImage = NO_IMAGE[phase];
  const showImage = !NoImage && !!photo.uri && !failed;

  let name: string;
  let strip: ReactNode = null;
  let actions: TileAction[] = [];
  if (phase === 'ready') {
    name = `${photo.caption || `${title}, photo ${position} of ${total}`}${photo.cover ? ', cover' : ''}`;
  } else {
    const t = TILE[phase];
    const spoken = phase === 'uploading' ? `uploading, ${percent} percent` : t.spoken;
    const slow = phase === 'uploading' && photo.slow;
    name = `Photo ${position} of ${total}, ${spoken}${slow ? `. ${SLOW_CAPTION}` : ''}`;
    actions = phase === 'checking' || phase === 'held' ? [] : ACTIONS[phase];
    const ink = TONE_INK[t.tone];
    const Icon = t.icon && t.icon !== 'spin' ? t.icon : null;
    strip = (
      <View style={styles.strip}>
        <View style={styles.line}>
          {t.icon === 'spin' ? (
            <ActivityIndicator size="small" color={color.textSecondary} style={styles.spin} />
          ) : Icon ? (
            <View style={styles.lineIcon}>
              <Icon
                size={size.iconSm}
                strokeWidth={size.iconStroke}
                absoluteStrokeWidth
                color={ink}
              />
            </View>
          ) : null}
          <Text variant="caption" style={styles.lineText}>
            {phase === 'uploading' ? `${t.line} ${percent}%` : t.line}
          </Text>
        </View>
        {slow ? (
          <Text variant="caption" tone="secondary">
            {SLOW_CAPTION}
          </Text>
        ) : null}
        {phase === 'uploading' ? (
          <View style={styles.track}>
            <View testID="tile-progress" style={[styles.fill, { width: pct(percent / 100) }]} />
          </View>
        ) : phase === 'preparing' || phase === 'checking' ? (
          <IndeterminateBar label={`${t.line}, photo ${position}`} />
        ) : null}
      </View>
    );
  }
  const handlers: Record<TileAction, ((key: string) => void) | undefined> = {
    cancel: onCancel,
    retry: onRetry,
    remove: onRemove,
  };
  const ground = !showImage ? styles.noImage : null;
  const GroundIcon = NoImage ?? ImageIcon;
  return (
    <View style={[styles.tile, ground]}>
      <View
        accessible
        accessibilityLabel={name}
        accessibilityRole={phase === 'ready' ? 'image' : undefined}
        accessibilityLiveRegion="polite"
        style={StyleSheet.absoluteFill}
      >
        {showImage ? (
          <CroppedImage
            uri={photo.uri!}
            crop={photo.crop}
            dim={phase === 'held'}
            onError={() => setFailed(true)}
          />
        ) : (
          <View style={styles.groundIcon}>
            <GroundIcon
              size={size.iconLg}
              strokeWidth={size.iconStroke}
              absoluteStrokeWidth
              color={color.textSecondary}
            />
          </View>
        )}
        {phase === 'ready' && photo.cover ? (
          <View style={styles.coverTag}>
            <Text variant="caption">Cover</Text>
          </View>
        ) : null}
        {strip}
      </View>
      {actions.length ? (
        <View style={styles.actions}>
          {actions.map((a) => {
            const handler = handlers[a];
            return handler ? (
              <CornerButton
                key={a}
                icon={ACTION_ICON[a]}
                label={actionName(a, position)}
                onPress={() => handler(photo.key)}
              />
            ) : null;
          })}
        </View>
      ) : null}
      {morePhases.includes(phase) && onMore && actions.length === 0 ? (
        <View style={styles.actions}>
          <CornerButton
            small
            icon={Ellipsis}
            label={`More options for photo ${position}`}
            onPress={() => onMore(photo.key)}
          />
        </View>
      ) : null}
    </View>
  );
}

function AddTile({ onPress, disabled }: { onPress: () => void; disabled: boolean }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Add photos"
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.tile,
        styles.add,
        disabled && styles.addOff,
        pressed && styles.addPressed,
      ]}
    >
      <Plus
        size={size.iconLg}
        strokeWidth={size.iconStroke}
        absoluteStrokeWidth
        color={disabled ? color.textDisabled : color.textPrimary}
      />
      <Text variant="caption" style={[styles.addText, disabled && styles.addTextOff]}>
        Add photos
      </Text>
    </Pressable>
  );
}

/** Dashed "Photo 1" to "Photo 3" target tiles on P-05 (pro-portfolio x-ph). */
function PlaceholderTile({ n }: { n: number }) {
  return (
    <View
      style={[styles.tile, styles.placeholder]}
      accessible
      accessibilityLabel={`Photo ${n}, empty`}
    >
      <Text variant="caption" tone="tertiary">
        Photo {n}
      </Text>
    </View>
  );
}

function SkeletonTiles({ count, cols }: { count: number; cols: number }) {
  const [shown, setShown] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setShown(true), 300);
    return () => clearTimeout(t);
  }, []);
  const cells = Array.from({ length: count }, (_, i) => (
    <View key={i} style={styles.cell}>
      <View style={[styles.tile, !shown && styles.boneHidden]} />
    </View>
  ));
  return (
    <View accessibilityLabel="Loading photos" accessibilityState={{ busy: true }} accessible>
      <Rows cols={cols}>{cells}</Rows>
    </View>
  );
}

/** Lays cells out in rows of `cols`, padding the last row so every tile keeps its width. */
function Rows({ cols, children }: { cols: number; children: ReactNode[] }) {
  const rows: ReactNode[][] = [];
  children.forEach((c, i) => {
    if (i % cols === 0) rows.push([]);
    rows[rows.length - 1]!.push(c);
  });
  return (
    <View style={styles.rows}>
      {rows.map((row, r) => (
        <View key={r} testID="grid-row" style={styles.row}>
          {row}
          {Array.from({ length: cols - row.length }, (_, k) => (
            <View key={`pad-${k}`} style={styles.cell} />
          ))}
        </View>
      ))}
    </View>
  );
}

/**
 * ImageGrid (kit ImageGrid, pro-portfolio x-grid2 and Responsive): square tiles, radius 12,
 * 8 apart; 2 columns under 768, 3 from 768, 4 from 1024.
 *
 * Edit mode: the Add tile first (disabled with its reason on the line above the grid), the photos
 * as UploadTiles in their order (tiles never move as they finish), then dashed placeholders up
 * to `placeholders` (P-05 "Photo 1" to "Photo 3").
 *
 * View mode: each photo is a button named by its caption or "{title}, photo n of m" that opens
 * the ImageViewer; closing the viewer returns focus to the tile.
 */
export function ImageGrid({
  title,
  photos,
  mode = 'edit',
  add,
  placeholders = 0,
  loading = false,
  columns,
  onCancel,
  onRetry,
  onRemove,
  onMore,
  morePhases,
}: {
  title: string;
  photos: GridPhoto[];
  mode?: 'edit' | 'view';
  add?: { onPress: () => void; disabled?: boolean; reason?: string | null } | null;
  placeholders?: number;
  loading?: boolean;
  /** Fixed column count; by default it follows the window width. */
  columns?: 2 | 3 | 4;
  onCancel?: (key: string) => void;
  onRetry?: (key: string) => void;
  onRemove?: (key: string) => void;
  onMore?: (key: string) => void;
  /** Phases whose tile carries "More options" (UploadTile `morePhases`). */
  morePhases?: TilePhase[];
}) {
  const { width } = useWindowDimensions();
  const cols = columns ?? gridColumns(width);
  const [open, setOpen] = useState<number | null>(null);
  const tileRefs = useRef<(View | null)[]>([]);
  const focusBack = useRef<View | null>(null);

  if (loading) return <SkeletonTiles count={cols * 2} cols={cols} />;

  const total = photos.length;
  if (mode === 'view') {
    const images: ViewerImage[] = photos.flatMap((p, i) =>
      p.uri
        ? [
            {
              key: p.key,
              uri: p.uri,
              caption: p.caption,
              alt: p.caption || `${title}, photo ${i + 1} of ${total}`,
            },
          ]
        : [],
    );
    const cells = photos.map((p, i) => {
      const label = p.caption || `${title}, photo ${i + 1} of ${total}`;
      return (
        <View key={p.key} style={styles.cell}>
          <Pressable
            ref={(r) => {
              tileRefs.current[i] = r;
            }}
            accessibilityRole="button"
            accessibilityLabel={label}
            accessibilityHint="Opens the photo"
            disabled={!p.uri}
            onPress={() => {
              focusBack.current = tileRefs.current[i] ?? null;
              // The viewer holds only photos with a link, so count those before this tile.
              setOpen(photos.slice(0, i).filter((q) => q.uri).length);
            }}
            style={({ pressed }) => [styles.tile, pressed && styles.pressed]}
          >
            {p.uri ? <CroppedImage uri={p.uri} crop={p.crop} /> : null}
          </Pressable>
        </View>
      );
    });
    return (
      <>
        <Rows cols={cols}>{cells}</Rows>
        <ImageViewer
          visible={open !== null}
          images={images}
          index={open ?? 0}
          onClose={() => setOpen(null)}
          returnFocusTo={focusBack}
        />
      </>
    );
  }

  const cells: ReactNode[] = [];
  if (add)
    cells.push(
      <View key="add" style={styles.cell}>
        <AddTile onPress={add.onPress} disabled={!!add.disabled} />
      </View>,
    );
  photos.forEach((p, i) =>
    cells.push(
      <View key={p.key} style={styles.cell}>
        <UploadTile
          photo={p}
          position={i + 1}
          total={total}
          title={title}
          onCancel={onCancel}
          onRetry={onRetry}
          onRemove={onRemove}
          onMore={onMore}
          morePhases={morePhases}
        />
      </View>,
    ),
  );
  for (let n = total + 1; n <= placeholders; n += 1)
    cells.push(
      <View key={`ph-${n}`} style={styles.cell}>
        <PlaceholderTile n={n} />
      </View>,
    );
  const reason = add?.disabled ? add.reason : null;
  return (
    <View style={styles.grid}>
      {reason ? (
        <Text variant="caption" tone="secondary">
          {reason}
        </Text>
      ) : null}
      <Rows cols={cols}>{cells}</Rows>
    </View>
  );
}

const styles = StyleSheet.create({
  grid: { gap: space[8] },
  rows: { gap: space[8] },
  row: { flexDirection: 'row', gap: space[8] },
  cell: { flex: 1, minWidth: 0 },
  tile: {
    width: '100%',
    aspectRatio: 1,
    borderRadius: radius.tile,
    overflow: 'hidden',
    backgroundColor: color.bgSunken,
    position: 'relative',
  },
  pressed: { opacity: 0.85 },
  boneHidden: { backgroundColor: 'transparent' },
  noImage: {
    backgroundColor: color.bgSubtle,
    borderWidth: size.hairline,
    borderColor: color.borderSubtle,
  },
  groundIcon: { alignItems: 'center', paddingTop: '22%' },
  center: { alignItems: 'center', justifyContent: 'center' },
  clip: { overflow: 'hidden' },
  abs: { position: 'absolute' },
  dim: { opacity: 0.45 },
  coverTag: {
    position: 'absolute',
    left: space[8],
    bottom: space[8],
    minHeight: size.tag,
    paddingHorizontal: size.tagPadX,
    justifyContent: 'center',
    borderRadius: radius.ctl,
    backgroundColor: color.surfaceRaised,
  },
  strip: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    gap: space[8],
    paddingTop: space[8],
    paddingHorizontal: space[12],
    paddingBottom: space[12],
    backgroundColor: color.surfaceRaised,
    borderTopWidth: size.hairline,
    borderTopColor: color.borderSubtle,
  },
  line: { flexDirection: 'row', alignItems: 'flex-start', gap: space[8] },
  lineIcon: { paddingTop: space[2] },
  lineText: { flex: 1, color: color.textPrimary },
  spin: { transform: [{ scale: 0.7 }] },
  track: {
    height: space[4],
    borderRadius: radius.ctl,
    backgroundColor: color.borderSubtle,
    overflow: 'hidden',
  },
  fill: { height: space[4], backgroundColor: color.actionPrimary },
  actions: {
    position: 'absolute',
    top: 0,
    right: 0,
    flexDirection: 'row',
    gap: space[8],
  },
  corner: {
    width: size.target,
    height: size.target,
    alignItems: 'center',
    justifyContent: 'center',
  },
  circle: {
    width: space[32],
    height: space[32],
    borderRadius: radius.ctl,
    backgroundColor: color.surfaceRaised,
    alignItems: 'center',
    justifyContent: 'center',
    ...elevation.soft,
  },
  circleSm: {
    width: space[24] + space[4],
    height: space[24] + space[4],
    borderRadius: radius.ctl,
    backgroundColor: color.surfaceRaised,
    alignItems: 'center',
    justifyContent: 'center',
    ...elevation.soft,
  },
  circlePressed: { backgroundColor: color.bgSubtle },
  add: {
    alignItems: 'center',
    justifyContent: 'center',
    gap: space[4],
    backgroundColor: 'transparent',
    borderWidth: size.hairline,
    borderStyle: 'dashed',
    borderColor: color.borderStrong,
  },
  addOff: { backgroundColor: color.bgSubtle, borderColor: color.borderControl },
  addPressed: { backgroundColor: color.bgSubtle },
  addText: { fontFamily: FONT.textMedium, color: color.textPrimary },
  addTextOff: { color: color.textDisabled },
  placeholder: {
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: color.bgSubtle,
    borderWidth: size.hairline,
    borderStyle: 'dashed',
    borderColor: color.borderStrong,
  },
});
