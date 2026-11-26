/*
 * 02-SCREEN-SPECS.md section 2 "App sheet" (and 05-DESIGN-SYSTEM.md section 9 "Bottom sheet"): the
 * persistent settings sheet of the phone workspace. Not a modal. Three snap points: peek (120, the
 * section row and the Generate bar), half (50 percent) and full (to 16 below the status bar).
 *
 * Built with react-native-gesture-handler's `Gesture.Pan()` and React Native's own `Animated`
 * (`useNativeDriver: true` on `translateY`), state changes with `.runOnJS(true)` as in
 * `editor/CanvasViewport.tsx`. No Reanimated and no bottom-sheet library: both add a native module,
 * which needs a new store build under the `appVersion` runtime policy (canonical amendment 16).
 *
 * Dragging is never the only way: the grab handle is a button ("Show more settings" or "Show fewer
 * settings") with increment and decrement actions, and it says which snap point the sheet is at.
 * Android back collapses the sheet to peek before it leaves the screen. Reduced motion jumps
 * without a spring. The inner content scrolls only at full; at peek and half a vertical drag on the
 * content moves the sheet.
 */

import { useEffect, useMemo, useState, type ReactNode } from 'react';
import {
  AccessibilityInfo,
  Animated,
  BackHandler,
  Keyboard,
  Platform,
  Pressable,
  StyleSheet,
  View,
  useWindowDimensions,
} from 'react-native';
import { Gesture, GestureDetector, ScrollView } from 'react-native-gesture-handler';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useReducedMotion } from '@/lib/use-reduced-motion';
import { motion, radius, size, space } from '@/theme';
import { workspaceColor as c } from '@/theme/workspace';
import { t } from './workspace-copy';

export type SheetSnap = 'peek' | 'half' | 'full';
const ORDER: readonly SheetSnap[] = ['peek', 'half', 'full'];

/**
 * Peek height before the Generate bar is measured (02-SCREEN-SPECS section 2 proposal, 120). Once
 * measured, peek is the handle plus the Generate bar, so the bar is always whole at peek (04B note in
 * the decision register).
 */
export const SHEET_PEEK = 120;

/** The visible height of each snap point for a window height, top inset and peek height. */
export function snapHeights(
  windowHeight: number,
  topInset: number,
  peek: number = SHEET_PEEK,
): Record<SheetSnap, number> {
  const full = Math.max(peek, windowHeight - topInset - space[16]);
  return { peek, half: Math.max(peek, Math.round(windowHeight / 2)), full };
}

/** The snap point nearest a visible height, nudged one step by a fast flick. */
export function nearestSnap(
  visible: number,
  heights: Record<SheetSnap, number>,
  velocityY = 0,
): SheetSnap {
  let best: SheetSnap = 'peek';
  for (const s of ORDER)
    if (Math.abs(heights[s] - visible) < Math.abs(heights[best] - visible)) best = s;
  const i = ORDER.indexOf(best);
  if (velocityY < -800 && heights[best] <= visible) return ORDER[Math.min(2, i + 1)]!;
  if (velocityY > 800 && heights[best] >= visible) return ORDER[Math.max(0, i - 1)]!;
  return best;
}

export const stepSnap = (s: SheetSnap, by: 1 | -1): SheetSnap =>
  ORDER[Math.max(0, Math.min(2, ORDER.indexOf(s) + by))]!;

const STATE_KEY = {
  peek: 'ws.shell.sheet_peek',
  half: 'ws.shell.sheet_half',
  full: 'ws.shell.sheet_full',
} as const;

export function WorkspaceSheet({
  snap,
  onSnap,
  children,
  footer,
  footerAvoidsKeyboard = false,
  testID = 'ws-sheet',
}: {
  snap: SheetSnap;
  onSnap: (s: SheetSnap) => void;
  children: ReactNode;
  /** Pinned under the content at every snap point (the Generate bar). */
  footer: ReactNode;
  /**
   * RR-5: the footer is a text box (the chat composer). On iOS it rises by the keyboard height while
   * the keyboard shows; Android resizes the window itself (`softwareKeyboardLayoutMode` resize).
   */
  footerAvoidsKeyboard?: boolean;
  testID?: string;
}) {
  const { height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const [footerH, setFooterH] = useState(0);
  const peek = footerH > 0 ? size.target + footerH : SHEET_PEEK;
  const heights = useMemo(() => snapHeights(height, insets.top, peek), [height, insets.top, peek]);
  const full = heights.full;
  const offsetFor = (s: SheetSnap) => full - heights[s];

  const reduceMotion = useReducedMotion();

  const [keyboardShown, setKeyboard] = useState(0);
  const lift = footerAvoidsKeyboard && Platform.OS === 'ios';
  const keyboard = lift ? keyboardShown : 0;
  useEffect(() => {
    if (!lift) return;
    const show = Keyboard.addListener('keyboardWillShow', (e) =>
      setKeyboard(Math.round(e.endCoordinates.height)),
    );
    const hide = Keyboard.addListener('keyboardWillHide', () => setKeyboard(0));
    return () => {
      show.remove();
      hide.remove();
    };
  }, [lift]);

  const [y] = useState(() => new Animated.Value(offsetFor(snap)));
  useEffect(() => {
    const to = offsetFor(snap);
    if (reduceMotion) {
      y.setValue(to);
    } else {
      Animated.timing(y, { toValue: to, duration: motion.sheet, useNativeDriver: true }).start();
    }
    AccessibilityInfo.announceForAccessibility?.(t(STATE_KEY[snap]));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [snap, full, heights.half, heights.peek, reduceMotion]);

  // Android back: collapse before leaving.
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (snap === 'peek') return false;
      onSnap('peek');
      return true;
    });
    return () => sub.remove();
  }, [snap, onSnap]);

  // A drag starts from the sheet's resting place, the current snap point.
  const start = offsetFor(snap);
  // The inner scroll view's own gesture, so a drag on the content can move the sheet with it.
  const scroll = Gesture.Native();
  const drag = (enabled: boolean) =>
    Gesture.Pan()
      .runOnJS(true)
      .enabled(enabled)
      .activeOffsetY([-8, 8])
      .onUpdate((e) => {
        y.setValue(Math.max(0, Math.min(full - heights.peek, start + e.translationY)));
      })
      .onEnd((e) => {
        const visible = full - Math.max(0, start + e.translationY);
        const next = nearestSnap(visible, heights, e.velocityY);
        if (next === snap) {
          // Same point: settle back without a state change.
          if (reduceMotion) y.setValue(offsetFor(snap));
          else
            Animated.timing(y, {
              toValue: offsetFor(snap),
              duration: motion.sheet,
              useNativeDriver: true,
            }).start();
        } else onSnap(next);
      });
  const handleDrag = drag(true);
  const bodyDrag = drag(snap !== 'full').simultaneousWithExternalGesture(scroll);

  const more = snap !== 'full';
  const handleLabel = more ? t('ws.shell.sheet_more') : t('ws.shell.sheet_less');

  return (
    <Animated.View
      testID={testID}
      style={[s.sheet, { height: full, transform: [{ translateY: y }] }]}
      accessibilityLabel={t('ws.shell.settings')}
    >
      <GestureDetector gesture={handleDrag}>
        <View style={s.handleArea}>
          <Pressable
            testID="ws-sheet-handle"
            accessibilityRole="button"
            accessibilityLabel={handleLabel}
            accessibilityHint={t('ws.shell.sheet_handle')}
            accessibilityValue={{ text: t(STATE_KEY[snap]) }}
            accessibilityActions={[
              { name: 'increment', label: t('ws.shell.sheet_more') },
              { name: 'decrement', label: t('ws.shell.sheet_less') },
              { name: 'activate' },
            ]}
            onAccessibilityAction={(e) => {
              const name = e.nativeEvent.actionName;
              if (name === 'increment') onSnap(stepSnap(snap, 1));
              else if (name === 'decrement') onSnap(stepSnap(snap, -1));
              else onSnap(more ? stepSnap(snap, 1) : 'peek');
            }}
            onPress={() => onSnap(more ? stepSnap(snap, 1) : 'peek')}
            style={s.handleHit}
          >
            <View style={s.handle} />
          </Pressable>
        </View>
      </GestureDetector>
      <GestureDetector gesture={bodyDrag}>
        <View style={s.bodyWrap}>
          <GestureDetector gesture={scroll}>
            <ScrollView
              testID="ws-sheet-scroll"
              scrollEnabled={snap === 'full'}
              keyboardShouldPersistTaps="handled"
              automaticallyAdjustKeyboardInsets
              contentContainerStyle={s.body}
            >
              {children}
            </ScrollView>
          </GestureDetector>
        </View>
      </GestureDetector>
      <View
        onLayout={(e) => setFooterH(Math.round(e.nativeEvent.layout.height))}
        style={[
          s.footer,
          {
            paddingBottom: keyboard > 0 ? space[8] : Math.max(space[16], insets.bottom),
            bottom: full - heights[snap] + keyboard,
          },
        ]}
      >
        {footer}
      </View>
    </Animated.View>
  );
}

const s = StyleSheet.create({
  sheet: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: c.bgSubtle,
    borderTopLeftRadius: radius.card,
    borderTopRightRadius: radius.card,
    borderTopWidth: size.hairline,
    borderColor: c.borderSubtle,
    elevation: 8,
  },
  handleArea: { alignItems: 'center' },
  handleHit: {
    minHeight: size.target,
    minWidth: size.target * 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  handle: {
    width: space[40],
    height: space[4],
    borderRadius: radius.ctl,
    backgroundColor: c.borderDefault,
  },
  bodyWrap: { flex: 1 },
  body: { paddingHorizontal: space[16], paddingBottom: space[80] + space[64] },
  footer: {
    position: 'absolute',
    left: 0,
    right: 0,
    paddingTop: space[12],
    paddingHorizontal: space[16],
    backgroundColor: c.bgSubtle,
    borderTopWidth: size.hairline,
    borderColor: c.borderSubtle,
  },
});
