import type { BoardItem } from '@tatva/contracts';
import {
  isOutsidePage,
  presentedPlacements,
  type CanvasDoc,
  type Guide,
  type ItemPlacement,
  type LabelPlacement,
  type Placement,
} from '@tatva/core';
import { Icon } from '@tatva/icons/native';
import type { ReactNode } from 'react';
import {
  Image,
  Pressable,
  StyleSheet,
  View,
  type AccessibilityActionEvent,
  type AccessibilityActionInfo,
} from 'react-native';
import {
  CANVAS_LEADING,
  CANVAS_NOTE_TYPE,
  CANVAS_TYPE,
  canvasColor,
  color,
  FONT,
  radius,
  size,
  space,
} from '@/theme';
import { AITag } from '../ai/AITag';
import { AiPictureView } from '../boards/AiPicture';
import { Text } from '../Text';
import { EDITOR } from './copy';
import { accessibleName, faceInfo, pageName, pagePoints, type FaceInfo } from './faces';
import { handlesFor, type Handle } from '@/lib/editor/gestures';

/** Under this many points wide the AI tag collapses to the wand mark (prompt 62.1 edge cases). */
const AI_TAG_FULL_MIN = 96;
/** Swatch caption height in page units, drawn under the square. */
const SWATCH_CAPTION = 30;

export type CanvasMode = 'edit' | 'present' | 'thumb';

export interface BoardCanvasProps {
  doc: CanvasDoc;
  items: ReadonlyMap<string, BoardItem>;
  /** Points per page unit. */
  scale: number;
  mode: CanvasMode;
  selected?: readonly string[];
  /** Several selected: draw the group box. */
  multi?: boolean;
  guides?: readonly Guide[];
  /** Equal-spacing marks are drawn when set (the gap in page units). */
  spacing?: number | null;
  /** "178 × 128" or "272 wide", only while resizing. */
  readout?: string | null;
  /** The placement an undo changed: its frame flashes once. */
  flash?: string | null;
  /** Placement being cropped: the full image shows dimmed outside the frame. */
  cropping?: string | null;
  /** Images that failed to load, by item id. */
  failed?: ReadonlySet<string>;
  onImageError?: (itemId: string) => void;
  /** Screen reader custom actions on each placement (B-04 edit mode). */
  onAction?: (placementId: string, action: string) => void;
  onOpenListView?: () => void;
  /** B-07: a tap on a placement (the source chip, prompt 62.2). */
  onPlacementPress?: (placementId: string) => void;
  /** Extra layer drawn over the page (the gesture layer's live preview). */
  children?: ReactNode;
}

const ACTIONS: AccessibilityActionInfo[] = [
  { name: 'activate' },
  { name: 'moveLeft', label: 'Move left' },
  { name: 'moveRight', label: 'Move right' },
  { name: 'moveUp', label: 'Move up' },
  { name: 'moveDown', label: 'Move down' },
  { name: 'larger', label: 'Larger' },
  { name: 'smaller', label: 'Smaller' },
  { name: 'bringForward', label: 'Bring forward' },
  { name: 'sendBackward', label: 'Send backward' },
  { name: 'remove', label: 'Remove from the page' },
  { name: 'more', label: 'More actions' },
];

/**
 * BoardCanvas (component 69, prompt 62.1): the page on its ground with every placement drawn at
 * its box. Edit mode shows the pasteboard (items outside the page dimmed with "Outside the page"),
 * the selection frame and handles, guides and the readout; present and thumb modes draw only what
 * is on the page, clipped at its edge. Gestures are not handled here (the B-04 gesture layer
 * passes positions in), so every state renders in jest.
 */
export function BoardCanvas({
  doc,
  items,
  scale,
  mode,
  selected = [],
  multi = false,
  guides = [],
  spacing = null,
  readout = null,
  flash = null,
  cropping = null,
  failed,
  onImageError,
  onAction,
  onOpenListView,
  onPlacementPress,
  children,
}: BoardCanvasProps) {
  const page = pagePoints(doc, scale);
  const dark = doc.background === 'charcoal';
  const edit = mode === 'edit';
  const list = edit ? doc.placements : presentedPlacements(doc);
  const sel = new Set(selected);
  const picked = doc.placements.filter((p) => sel.has(p.id));

  return (
    <View
      testID={mode === 'thumb' ? 'canvas-thumb' : 'board-canvas'}
      accessible={mode !== 'edit'}
      accessibilityLabel={mode === 'thumb' ? undefined : pageName(doc)}
      accessibilityActions={
        edit && onOpenListView ? [{ name: 'activate', label: EDITOR.openListView }] : undefined
      }
      onAccessibilityAction={edit && onOpenListView ? () => onOpenListView() : undefined}
      style={[
        styles.page,
        { width: page.w, height: page.h, backgroundColor: canvasColor.page[doc.background] },
        mode !== 'thumb' && styles.pageShadow,
        !edit && styles.clip,
      ]}
    >
      {list.map((p) => {
        const info = faceInfo(p, items);
        const outside = edit && isOutsidePage(p, doc.orientation);
        return (
          <View
            key={p.id}
            testID={`placement-${p.id}`}
            accessible={edit}
            accessibilityLabel={edit ? accessibleName(p, doc, items) : undefined}
            accessibilityState={edit ? { selected: sel.has(p.id) } : undefined}
            accessibilityActions={edit && onAction ? ACTIONS : undefined}
            onAccessibilityAction={
              edit && onAction
                ? (e: AccessibilityActionEvent) => onAction(p.id, e.nativeEvent.actionName)
                : undefined
            }
            style={[
              styles.placement,
              { left: p.x * scale, top: p.y * scale, width: p.w * scale, height: p.h * scale },
              outside && styles.outside,
            ]}
          >
            <Face
              placement={p}
              info={info}
              scale={scale}
              dark={dark}
              failed={p.kind === 'item' && Boolean(failed?.has(p.item_id))}
              cropping={cropping === p.id}
              onImageError={onImageError}
            />
            {onPlacementPress && !edit ? (
              <Pressable
                testID={`present-${p.id}`}
                accessibilityRole="button"
                accessibilityLabel={info.name || info.kindWord}
                onPress={() => onPlacementPress(p.id)}
                style={StyleSheet.absoluteFill}
              />
            ) : null}
            {outside ? (
              <View style={styles.outsideChip} pointerEvents="none">
                <Text variant="caption" tone="secondary">
                  {EDITOR.outsidePage}
                </Text>
              </View>
            ) : null}
          </View>
        );
      })}
      {edit
        ? guides.map((g, i) => (
            <View
              key={`g-${g.axis}-${i}`}
              testID={`guide-${g.axis}`}
              pointerEvents="none"
              style={
                g.axis === 'x'
                  ? [styles.guideV, { left: g.at * scale, height: page.h }]
                  : [styles.guideH, { top: g.at * scale, width: page.w }]
              }
            />
          ))
        : null}
      {edit && spacing !== null ? (
        <View testID="equal-spacing" pointerEvents="none" style={styles.spacingMark} />
      ) : null}
      {edit && multi && picked.length > 1 ? <GroupBox placements={picked} scale={scale} /> : null}
      {edit
        ? picked.map((p) => (
            <SelectionFrame
              key={`s-${p.id}`}
              placement={p}
              scale={scale}
              dark={dark}
              flash={flash === p.id}
              handles={picked.length === 1 && !multi}
              imageSides={p.kind === 'item'}
            />
          ))
        : null}
      {edit && flash && !sel.has(flash) ? (
        <FlashFrame placement={doc.placements.find((p) => p.id === flash)} scale={scale} />
      ) : null}
      {edit && readout && picked[0] ? (
        <View
          testID="dimension-readout"
          pointerEvents="none"
          style={[
            styles.readout,
            { left: picked[0].x * scale, top: Math.max(0, picked[0].y * scale - space[32]) },
          ]}
        >
          <Text variant="caption" style={styles.tabular}>
            {readout}
          </Text>
        </View>
      ) : null}
      {children}
    </View>
  );
}

function Face({
  placement,
  info,
  scale,
  dark,
  failed,
  cropping,
  onImageError,
}: {
  placement: Placement;
  info: FaceInfo;
  scale: number;
  dark: boolean;
  failed: boolean;
  cropping: boolean;
  onImageError?: (itemId: string) => void;
}) {
  if (placement.kind === 'label') return <LabelFace label={placement} scale={scale} dark={dark} />;
  const w = placement.w * scale;
  const h = placement.h * scale;
  const item = info.item;
  if (item?.kind === 'note') {
    return <NoteFace text={item.note_text ?? ''} w={w} h={h} scale={scale} />;
  }
  if ((item?.kind === 'colour_swatch' || item?.kind === 'material_swatch') && item.swatch) {
    return (
      <SwatchFace
        hex={item.swatch.hex}
        name={item.swatch.name}
        caption={placement.caption}
        w={w}
        h={h}
        scale={scale}
        dark={dark}
      />
    );
  }
  // T2-3b: the concept picture: the owner's private picture at its crop, else the private tile.
  if (item?.kind === 'ai_design' && !info.gone && placement.kind === 'item') {
    const c = placement.crop ?? { t: 0, r: 0, b: 0, l: 0 };
    const fullW = w / Math.max(1 - c.l - c.r, 0.1);
    const fullH = h / Math.max(1 - c.t - c.b, 0.1);
    return (
      <View testID="face-ai" style={{ width: w, height: h }}>
        <AiPictureView
          item={item}
          compact={w <= AI_TAG_FULL_MIN}
          style={{ width: w, height: h }}
          imageStyle={{
            position: 'absolute',
            left: -c.l * fullW,
            top: -c.t * fullH,
            width: fullW,
            height: fullH,
          }}
        />
        <AiCorner w={w} />
      </View>
    );
  }
  if (info.gone || failed || !info.image) {
    return (
      <View
        testID={info.gone ? 'face-gone' : 'face-failed'}
        style={[styles.placeholder, { width: w, height: h }]}
      >
        <Icon name="image-missing" size={size.iconMd} color={color.textTertiary} />
        {w > AI_TAG_FULL_MIN ? (
          <Text variant="caption" tone="tertiary" numberOfLines={2} style={styles.centre}>
            {info.gone ? EDITOR.noLongerAvailable : EDITOR.imageDidNotLoad}
          </Text>
        ) : null}
        {info.isAi ? <AiCorner w={w} /> : null}
      </View>
    );
  }
  return (
    <ImageFace
      placement={placement}
      uri={info.image.url}
      alt={info.image.alt}
      w={w}
      h={h}
      isAi={info.isAi}
      cropping={cropping}
      onError={() => onImageError?.(placement.item_id)}
    />
  );
}

function ImageFace({
  placement,
  uri,
  alt,
  w,
  h,
  isAi,
  cropping,
  onError,
}: {
  placement: ItemPlacement;
  uri: string;
  alt: string;
  w: number;
  h: number;
  isAi: boolean;
  cropping: boolean;
  onError: () => void;
}) {
  const c = placement.crop ?? { t: 0, r: 0, b: 0, l: 0 };
  const fullW = w / Math.max(1 - c.l - c.r, 0.1);
  const fullH = h / Math.max(1 - c.t - c.b, 0.1);
  const left = -c.l * fullW;
  const top = -c.t * fullH;
  return (
    <View
      testID="face-image"
      style={[styles.imageBox, { width: w, height: h }, cropping && styles.visible]}
    >
      {cropping ? (
        <Image
          source={{ uri }}
          accessibilityIgnoresInvertColors
          style={[styles.cropGhost, { left, top, width: fullW, height: fullH }]}
        />
      ) : null}
      <View style={[styles.imageClip, { width: w, height: h }]}>
        <Image
          source={{ uri }}
          accessibilityLabel={alt}
          accessibilityIgnoresInvertColors
          onError={onError}
          style={{ position: 'absolute', left, top, width: fullW, height: fullH }}
        />
      </View>
      {isAi ? <AiCorner w={w} /> : null}
    </View>
  );
}

/** The AITag pinned to the visible bottom-start corner, outside the pixels (D-A4-22). */
function AiCorner({ w }: { w: number }) {
  return (
    <View testID="ai-tag-corner" pointerEvents="none" style={styles.aiCorner}>
      <AITag variant={w < AI_TAG_FULL_MIN ? 'icon' : 'scrim'} />
    </View>
  );
}

function NoteFace({ text, w, h, scale }: { text: string; w: number; h: number; scale: number }) {
  const fontSize = CANVAS_NOTE_TYPE * scale;
  const lineHeight = fontSize * CANVAS_LEADING;
  const pad = Math.max(2, 12 * scale);
  // Roughly how many characters fit: average Plex glyph about half the size wide.
  const perLine = Math.max(1, Math.floor((w - pad * 2) / (fontSize * 0.5)));
  const lines = Math.max(1, Math.floor((h - pad * 2) / lineHeight));
  const clipped = Math.ceil(text.length / perLine) > lines;
  return (
    <View testID="face-note" style={[styles.note, { width: w, height: h, padding: pad }]}>
      <Text
        numberOfLines={clipped ? Math.max(1, lines - 1) : lines}
        style={{ fontFamily: FONT.text, fontSize, lineHeight, color: color.textPrimary }}
      >
        {text}
      </Text>
      {clipped ? (
        <Text testID="note-fold" variant="caption" tone="tertiary" numberOfLines={1}>
          {EDITOR.moreInNote}
        </Text>
      ) : null}
    </View>
  );
}

function SwatchFace({
  hex,
  name,
  caption,
  w,
  h,
  scale,
  dark,
}: {
  hex: string;
  name: string;
  caption: boolean;
  w: number;
  h: number;
  scale: number;
  dark: boolean;
}) {
  return (
    <View testID="face-swatch" style={{ width: w, height: h }}>
      <View
        accessibilityLabel={`${name}, ${hex.toUpperCase()}`}
        style={[styles.swatch, { width: w, height: h, backgroundColor: hex }]}
      />
      {caption ? (
        <View
          style={[styles.swatchCaption, { top: h, width: Math.max(w, SWATCH_CAPTION * 4 * scale) }]}
        >
          <Text variant="caption" numberOfLines={1} style={dark ? styles.onDark : undefined}>
            {name}
          </Text>
          <Text
            variant="caption"
            numberOfLines={1}
            style={[styles.tabular, dark ? styles.onDarkSecondary : styles.secondary]}
          >
            {hex.toUpperCase()}
          </Text>
        </View>
      ) : null}
    </View>
  );
}

function LabelFace({
  label,
  scale,
  dark,
}: {
  label: LabelPlacement;
  scale: number;
  dark: boolean;
}) {
  const fontSize = CANVAS_TYPE[label.size] * scale;
  const ink =
    dark && label.colour === 'ink' ? canvasColor.ink.ivory : canvasColor.ink[label.colour];
  return (
    <Text
      testID="face-label"
      style={{
        width: label.w * scale,
        fontFamily:
          label.font === 'spectral'
            ? FONT.display
            : label.size === 'eyebrow'
              ? FONT.textMedium
              : FONT.text,
        fontSize,
        lineHeight: fontSize * CANVAS_LEADING,
        color: ink,
        textAlign: label.align === 'centre' ? 'center' : label.align,
        textTransform: label.size === 'eyebrow' ? 'uppercase' : 'none',
      }}
    >
      {label.text}
    </Text>
  );
}

function SelectionFrame({
  placement,
  scale,
  dark,
  flash,
  handles,
  imageSides,
}: {
  placement: Placement;
  scale: number;
  dark: boolean;
  flash: boolean;
  handles: boolean;
  imageSides: boolean;
}) {
  const w = placement.w * scale;
  const h = placement.h * scale;
  const shown: Handle[] = handles ? handlesFor(w, h) : [];
  return (
    <View
      testID={`selection-${placement.id}`}
      pointerEvents="none"
      style={[
        styles.frame,
        {
          left: placement.x * scale - FRAME,
          top: placement.y * scale - FRAME,
          width: w + FRAME * 2,
          height: h + FRAME * 2,
          borderColor: dark ? canvasColor.selectionOnDark : canvasColor.selection,
        },
        flash && styles.flash,
      ]}
    >
      {dark ? <View style={styles.innerHairline} /> : null}
      {shown.map((k) => (
        <View
          key={k}
          testID={`handle-${k}`}
          style={[
            handleStyle(k, w + FRAME * 2, h + FRAME * 2),
            k.length === 1 ? styles.pill : null,
          ]}
        />
      ))}
    </View>
  );
}

function FlashFrame({ placement, scale }: { placement?: Placement; scale: number }) {
  if (!placement) return null;
  return (
    <View
      testID={`flash-${placement.id}`}
      pointerEvents="none"
      style={[
        styles.frame,
        styles.flash,
        {
          left: placement.x * scale - FRAME,
          top: placement.y * scale - FRAME,
          width: placement.w * scale + FRAME * 2,
          height: placement.h * scale + FRAME * 2,
          borderColor: canvasColor.selection,
        },
      ]}
    />
  );
}

function GroupBox({ placements, scale }: { placements: Placement[]; scale: number }) {
  const x = Math.min(...placements.map((p) => p.x));
  const y = Math.min(...placements.map((p) => p.y));
  const r = Math.max(...placements.map((p) => p.x + p.w));
  const b = Math.max(...placements.map((p) => p.y + p.h));
  return (
    <View
      testID="group-box"
      pointerEvents="none"
      style={[
        styles.group,
        {
          left: x * scale - FRAME * 2,
          top: y * scale - FRAME * 2,
          width: (r - x) * scale + FRAME * 4,
          height: (b - y) * scale + FRAME * 4,
        },
      ]}
    />
  );
}

const FRAME = 2;
const HANDLE = 12;
const PILL_W = 6;
const PILL_H = 16;

function handleStyle(k: Handle, w: number, h: number) {
  const half = HANDLE / 2;
  const at = (x: number, y: number) => ({ left: x - half, top: y - half });
  switch (k) {
    case 'nw':
      return [styles.handle, at(0, 0)];
    case 'ne':
      return [styles.handle, at(w, 0)];
    case 'se':
      return [styles.handle, at(w, h)];
    case 'sw':
      return [styles.handle, at(0, h)];
    case 'n':
      return [styles.handle, at(w / 2, 0)];
    case 's':
      return [styles.handle, at(w / 2, h)];
    case 'e':
      return [styles.handle, at(w, h / 2)];
    case 'w':
      return [styles.handle, at(0, h / 2)];
  }
}

const styles = StyleSheet.create({
  page: { position: 'relative' },
  pageShadow: {
    shadowColor: color.textPrimary,
    shadowOpacity: 0.12,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 4 },
    elevation: 4,
  },
  clip: { overflow: 'hidden' },
  placement: { position: 'absolute' },
  outside: { opacity: 0.6 },
  outsideChip: {
    position: 'absolute',
    left: 0,
    top: '100%',
    marginTop: space[4],
    paddingHorizontal: space[4],
    borderRadius: radius.ctl,
    backgroundColor: color.surfaceRaised,
  },
  imageBox: { overflow: 'hidden' },
  visible: { overflow: 'visible' },
  imageClip: { overflow: 'hidden', position: 'absolute', left: 0, top: 0 },
  cropGhost: { position: 'absolute', opacity: 0.45 },
  placeholder: {
    alignItems: 'center',
    justifyContent: 'center',
    gap: space[4],
    padding: space[4],
    backgroundColor: color.bgSunken,
  },
  centre: { textAlign: 'center' },
  aiCorner: { position: 'absolute', left: space[4], bottom: space[4] },
  note: {
    backgroundColor: canvasColor.noteCard,
    borderWidth: size.hairline,
    borderColor: color.borderSubtle,
    borderRadius: radius.xs,
    overflow: 'hidden',
  },
  swatch: { borderRadius: radius.xs },
  swatchCaption: { position: 'absolute', left: 0, paddingTop: space[4] },
  secondary: { color: color.textSecondary },
  onDark: { color: canvasColor.onDark },
  onDarkSecondary: { color: canvasColor.onDarkSecondary },
  tabular: { fontVariant: ['tabular-nums'] },
  frame: { position: 'absolute', borderWidth: FRAME },
  innerHairline: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: 0,
    bottom: 0,
    borderWidth: size.hairline,
    borderColor: canvasColor.selection,
  },
  flash: { opacity: 0.6 },
  handle: {
    position: 'absolute',
    width: HANDLE,
    height: HANDLE,
    borderRadius: HANDLE / 2,
    backgroundColor: canvasColor.handleFill,
    borderWidth: 1.5,
    borderColor: canvasColor.selection,
  },
  pill: { width: PILL_W, height: PILL_H, borderRadius: PILL_W / 2 },
  group: {
    position: 'absolute',
    borderWidth: size.hairline,
    borderStyle: 'dashed',
    borderColor: canvasColor.selection,
  },
  guideV: {
    position: 'absolute',
    top: 0,
    width: size.hairline,
    backgroundColor: canvasColor.selection,
  },
  guideH: {
    position: 'absolute',
    left: 0,
    height: size.hairline,
    backgroundColor: canvasColor.selection,
  },
  spacingMark: { position: 'absolute', width: 0, height: 0 },
  readout: {
    position: 'absolute',
    paddingHorizontal: space[8],
    borderRadius: radius.ctl,
    backgroundColor: color.surfaceRaised,
    borderWidth: size.hairline,
    borderColor: color.borderSubtle,
  },
});
