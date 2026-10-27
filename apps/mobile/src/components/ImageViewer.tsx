import {
  Bookmark,
  BookmarkCheck,
  ChevronLeft,
  ChevronRight,
  Flag,
  X,
  type LucideIcon,
} from 'lucide-react-native';
import { useEffect, useRef, useState, type RefObject } from 'react';
import {
  AccessibilityInfo,
  Image,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  useWindowDimensions,
  View,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { color, elevation, motion, radius, size, space } from '@/theme';
import { PairToggle, type PairSide } from './discovery/PairToggle';
import { Text } from './Text';

export interface ViewerSide {
  uri: string;
  alt: string;
  caption?: string | null;
}

export interface ViewerImage {
  key: string;
  uri: string;
  caption?: string | null;
  /** "{project title}, photo n of m" when there is no caption (A11Y-24). */
  alt: string;
  /** A before and after pair is one position; its sides are reached by the toggle (H-34). */
  pair?: { before: ViewerSide; after: ViewerSide };
}

export const VIEWER_FAILED = 'This photo could not be loaded';
export const VIEWER_OFFLINE = "You're offline"; // PROPOSED
export const VIEWER_OFFLINE_LINE = 'Connect to load this photo.';
/** C-6, D-P10-18. */
export const REPORT_PHOTO = 'Report this photo';
export const SAVE_PHOTO = 'Save to a board';
export const SAVED_PHOTO = 'Saved. Change board';

/** Pinch zoom on iOS through ScrollView zoom; no native module (D-P6-18). */
const MAX_ZOOM = 3;

function RoundButton({
  icon: Icon,
  label,
  onPress,
}: {
  icon: LucideIcon;
  label: string;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      style={({ pressed }) => [styles.round, pressed && styles.roundPressed]}
    >
      <Icon
        size={size.iconMd}
        strokeWidth={size.iconStroke}
        absoluteStrokeWidth
        color={color.textPrimary}
      />
    </Pressable>
  );
}

/**
 * ImageViewer (kit ImageViewer, minimal for P6): full screen on the dark viewer ground, the photo
 * contained and never cropped, a counter ("3 of 12", none for a single photo), the caption never
 * truncated. Swipe moves between photos and 44 "Previous photo" and "Next photo" buttons do the
 * same (A11Y-16); they are hidden at the ends. A photo that fails says "This photo could not be
 * loaded" with "Try again". Close, Android back and the system dismiss call `onClose`, then focus
 * returns to `returnFocusTo` (the tile that opened it). "Report this photo" when the host passes
 * `onReport` (P10), never for the owner.
 * Opens and closes with a fade, instantly under reduced motion.
 */
export function ImageViewer({
  visible,
  images,
  index,
  onClose,
  onIndexChange,
  returnFocusTo,
  offline = false,
  onReport,
  onSave,
  isSaved,
}: {
  visible: boolean;
  images: ViewerImage[];
  /** The photo to open at. */
  index: number;
  onClose: () => void;
  onIndexChange?: (index: number) => void;
  returnFocusTo?: RefObject<View | null>;
  /** A photo that fails while offline says so instead of offering a retry. */
  offline?: boolean;
  /**
   * "Report this photo" (A-22 entry, P10, D-P10-56): a labelled button in the viewer's bar, never
   * for the owner. The host closes the viewer and opens the sheet.
   */
  onReport?: (index: number) => void;
  /** "Save to a board" (MB-3, C-04): one Save button per photo while boards are on. */
  onSave?: (index: number) => void;
  isSaved?: (index: number) => boolean;
}) {
  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const [current, setCurrent] = useState(index);
  const [failed, setFailed] = useState<Record<string, number>>({});
  const [attempt, setAttempt] = useState<Record<string, number>>({});
  const [reduce, setReduce] = useState(false);
  const [sides, setSides] = useState<Record<string, PairSide>>({});
  const scroller = useRef<ScrollView>(null);
  const wasVisible = useRef(visible);

  useEffect(() => {
    AccessibilityInfo.isReduceMotionEnabled()
      .then(setReduce)
      .catch(() => undefined);
  }, []);

  // Opening (or reopening at another photo) starts at `index`: state adjusted during render.
  const [opened, setOpened] = useState({ visible, index });
  if (opened.visible !== visible || opened.index !== index) {
    setOpened({ visible, index });
    if (visible) setCurrent(index);
  }

  useEffect(() => {
    // Back on the tile after the viewer has gone (focus order, A11Y).
    if (wasVisible.current && !visible && returnFocusTo?.current) {
      const target = returnFocusTo.current;
      const t = setTimeout(
        () => AccessibilityInfo.sendAccessibilityEvent(target, 'focus'),
        motion.colour,
      );
      wasVisible.current = visible;
      return () => clearTimeout(t);
    }
    wasVisible.current = visible;
    return undefined;
  }, [visible, returnFocusTo]);

  const count = images.length;
  const go = (next: number) => {
    const i = Math.max(0, Math.min(count - 1, next));
    setCurrent(i);
    onIndexChange?.(i);
    scroller.current?.scrollTo({ x: i * width, animated: !reduce });
  };
  const onScrollEnd = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
    const i = Math.round(e.nativeEvent.contentOffset.x / width);
    if (i !== current && i >= 0 && i < count) {
      setCurrent(i);
      onIndexChange?.(i);
    }
  };
  const item = images[current];
  const side = item?.pair ? item.pair[sides[item.key] ?? 'after'] : null;
  const image = side ? { ...item, ...side } : item;
  const stageHeight = height - insets.top - insets.bottom - size.target * 3;

  return (
    <Modal
      visible={visible}
      animationType={reduce ? 'none' : 'fade'}
      onRequestClose={onClose}
      statusBarTranslucent
      supportedOrientations={['portrait', 'landscape']}
    >
      <View
        style={[styles.root, { paddingTop: insets.top, paddingBottom: insets.bottom }]}
        accessibilityViewIsModal
      >
        <View style={styles.top}>
          <RoundButton icon={X} label="Close" onPress={onClose} />
          {count > 1 ? (
            <Text
              variant="caption"
              style={styles.count}
              accessibilityLiveRegion="polite"
              accessibilityLabel={`Photo ${current + 1} of ${count}`}
            >
              {current + 1} of {count}
            </Text>
          ) : null}
          <View style={styles.spacer} />
          {onSave ? (
            <RoundButton
              icon={isSaved?.(current) ? BookmarkCheck : Bookmark}
              label={isSaved?.(current) ? SAVED_PHOTO : SAVE_PHOTO}
              onPress={() => onSave(current)}
            />
          ) : null}
          {onReport ? (
            <RoundButton icon={Flag} label={REPORT_PHOTO} onPress={() => onReport(current)} />
          ) : null}
        </View>
        <View style={styles.stage}>
          <ScrollView
            ref={scroller}
            horizontal
            pagingEnabled
            showsHorizontalScrollIndicator={false}
            contentOffset={{ x: index * width, y: 0 }}
            onMomentumScrollEnd={onScrollEnd}
            scrollEnabled={count > 1}
          >
            {images.map((item) => {
              const side = item.pair ? item.pair[sides[item.key] ?? 'after'] : null;
              const img = side
                ? { ...item, ...side, key: `${item.key}-${sides[item.key] ?? 'after'}` }
                : item;
              const isFailed = failed[img.key] !== undefined;
              return (
                <ScrollView
                  key={item.key}
                  style={{ width }}
                  contentContainerStyle={[styles.page, { width, height: stageHeight }]}
                  maximumZoomScale={MAX_ZOOM}
                  minimumZoomScale={1}
                  centerContent
                  showsHorizontalScrollIndicator={false}
                  showsVerticalScrollIndicator={false}
                >
                  {isFailed && offline ? (
                    <View style={styles.failed} accessibilityRole="alert">
                      <Text variant="body" style={styles.viewerText}>
                        {VIEWER_OFFLINE}
                      </Text>
                      <Text variant="small" style={styles.viewerText}>
                        {VIEWER_OFFLINE_LINE}
                      </Text>
                    </View>
                  ) : isFailed ? (
                    <View style={styles.failed} accessibilityRole="alert">
                      <Text variant="body" style={styles.viewerText}>
                        {VIEWER_FAILED}
                      </Text>
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel="Try again"
                        onPress={() => {
                          setFailed(({ [img.key]: _, ...rest }) => rest);
                          setAttempt((a) => ({ ...a, [img.key]: (a[img.key] ?? 0) + 1 }));
                        }}
                        style={({ pressed }) => [styles.ghost, pressed && styles.ghostPressed]}
                      >
                        <Text variant="label" style={styles.viewerText}>
                          Try again
                        </Text>
                      </Pressable>
                    </View>
                  ) : (
                    <Image
                      key={`${img.key}-${attempt[img.key] ?? 0}`}
                      source={{ uri: img.uri }}
                      resizeMode="contain"
                      accessibilityLabel={img.alt}
                      accessibilityIgnoresInvertColors
                      onError={() => setFailed((f) => ({ ...f, [img.key]: 1 }))}
                      style={{ width, height: stageHeight }}
                    />
                  )}
                </ScrollView>
              );
            })}
          </ScrollView>
          {count > 1 && current > 0 ? (
            <View style={[styles.nav, styles.prev]}>
              <RoundButton
                icon={ChevronLeft}
                label="Previous photo"
                onPress={() => go(current - 1)}
              />
            </View>
          ) : null}
          {count > 1 && current < count - 1 ? (
            <View style={[styles.nav, styles.next]}>
              <RoundButton icon={ChevronRight} label="Next photo" onPress={() => go(current + 1)} />
            </View>
          ) : null}
        </View>
        <View style={styles.captionArea}>
          {item?.pair ? (
            <PairToggle
              tone="viewer"
              value={sides[item.key] ?? 'after'}
              onChange={(v) => setSides((s) => ({ ...s, [item.key]: v }))}
            />
          ) : null}
          {image?.caption ? (
            <Text variant="small" style={styles.viewerText}>
              {image.caption}
            </Text>
          ) : null}
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: color.viewerBg },
  top: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: space[12],
  },
  spacer: { width: size.target },
  count: { color: color.viewerTextSecondary, fontVariant: ['tabular-nums'] },
  round: {
    width: size.target,
    height: size.target,
    borderRadius: radius.ctl,
    backgroundColor: color.surfaceRaised,
    alignItems: 'center',
    justifyContent: 'center',
    ...elevation.soft,
  },
  roundPressed: { backgroundColor: color.bgSubtle },
  stage: { flex: 1, minHeight: 0, justifyContent: 'center' },
  page: { alignItems: 'center', justifyContent: 'center' },
  nav: { position: 'absolute', top: '50%', marginTop: -size.target / 2 },
  prev: { left: space[8] },
  next: { right: space[8] },
  failed: { alignItems: 'center', gap: space[12], padding: space[24] },
  viewerText: { color: color.viewerText, textAlign: 'left' },
  ghost: {
    minHeight: size.target,
    paddingHorizontal: space[20],
    borderRadius: radius.ctl,
    borderWidth: size.hairline,
    borderColor: color.viewerTextSecondary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  ghostPressed: { opacity: 0.8 },
  captionArea: { padding: space[16], minHeight: space[56], gap: space[12] },
});
