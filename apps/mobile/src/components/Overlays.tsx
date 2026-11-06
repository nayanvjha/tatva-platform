import { X } from 'lucide-react-native';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import {
  AccessibilityInfo,
  Animated,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  useWindowDimensions,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useReducedMotion } from '@/lib/use-reduced-motion';
import { color, elevation, FONT, motion, radius, size, space } from '@/theme';
import { Button } from './Button';
import { IconButton } from './IconButton';
import { Banner } from './States';
import { Text } from './Text';

/**
 * BottomSheet (06 §12.33): grab handle, title, close button (drag is never the only way out),
 * scrollable content and a sticky footer. Uses the native modal, so focus stays inside and the
 * Android back button closes it unless `dismissible` is false (while submitting).
 */
export function BottomSheet({
  visible,
  onClose,
  title,
  children,
  footer,
  dismissible = true,
  notice,
  tabletPanel = false,
  header,
}: {
  visible: boolean;
  onClose: () => void;
  title: string;
  children: ReactNode;
  footer?: ReactNode;
  dismissible?: boolean;
  /** Shown above the sheet, inside the modal: a Toast that must not hide behind it (A-07). */
  notice?: ReactNode;
  /** From 768 wide the sheet is a centred panel, max 640, no grab handle (A-07 tablet frame). */
  tabletPanel?: boolean;
  /**
   * Replaces the title row, for a sheet whose head is its own (C-04: thumbnail, live status and
   * "Done"). The head must still offer a way out; `title` stays the sheet's accessible name.
   */
  header?: ReactNode;
}) {
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const panel = tabletPanel && width >= size.tabletMin;
  return (
    <Modal
      visible={visible}
      transparent
      animationType="slide"
      onRequestClose={() => dismissible && onClose()}
      statusBarTranslucent
    >
      {/* The sheet rides above the keyboard on iOS, so a field and its action stay visible
          (P-13 name sheet, found on the simulator in phase 1.8, D-P6-115). */}
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        style={[styles.sheetHost, panel && styles.panelHost]}
      >
        <Pressable
          accessibilityLabel="Close"
          accessibilityRole="button"
          style={styles.scrim}
          onPress={() => dismissible && onClose()}
        />
        <View
          style={[
            styles.sheet,
            { paddingBottom: (panel ? 0 : insets.bottom) + space[16] },
            panel && styles.panel,
          ]}
          accessibilityViewIsModal
          accessibilityLabel={header ? title : undefined}
        >
          {notice ? (
            <View style={styles.sheetNotice} pointerEvents="box-none">
              {notice}
            </View>
          ) : null}
          {panel ? null : <View style={styles.grab} />}
          {header ?? (
            <View style={styles.sheetHeader}>
              <Text variant="title3" accessibilityRole="header" style={styles.flex}>
                {title}
              </Text>
              <IconButton icon={X} label="Close" onPress={onClose} disabled={!dismissible} />
            </View>
          )}
          <ScrollView contentContainerStyle={styles.sheetBody} keyboardShouldPersistTaps="handled">
            {children}
          </ScrollView>
          {footer ? <View style={styles.sheetFooter}>{footer}</View> : null}
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

/**
 * Dialog (06 §12.32, kit 40.24): states a decision and its consequences, Cancel plus one action
 * that restates it, stacked with the confirming action first on phones. Destructive dialogs use
 * the destructive-confirm button and put the first focus on Cancel. A failure shows as a danger
 * banner at the top (`error`), or pass any `banner`; `children` hold inputs such as a reason.
 */
export function Dialog({
  visible,
  title,
  body,
  confirmLabel,
  cancelLabel = 'Cancel',
  submittingLabel,
  onConfirm,
  onCancel,
  destructive = false,
  submitting = false,
  error,
  banner,
  children,
  onRequestClose,
  secondary,
  hideCancel = false,
}: {
  visible: boolean;
  title: string;
  /** Left out when the title says it all (B-03 "Discard changes?"). */
  body?: string;
  confirmLabel: string;
  /** The safe way out when it is not "Cancel": "Keep editing", "Go back", "Not now". */
  cancelLabel?: string;
  /** Present participle while submitting, e.g. "Deleting project". */
  submittingLabel?: string;
  onConfirm: () => void;
  onCancel: () => void;
  destructive?: boolean;
  submitting?: boolean;
  error?: string | null;
  banner?: ReactNode;
  children?: ReactNode;
  /** Android back and the system dismiss; defaults to `onCancel`. */
  onRequestClose?: () => void;
  /**
   * A second way forward between the main action and the way out (pro-portfolio "This is the
   * last photo homeowners can see": "Hide project", "Save as draft", "Cancel"). With it the way
   * out becomes a tertiary button.
   */
  secondary?: { label: string; onPress: () => void };
  /**
   * One action only (pro-portfolio "Publish blocked": the reasons and "Close"). The confirm
   * action is then the way out, drawn secondary; Android back runs `onConfirm`.
   */
  hideCancel?: boolean;
}) {
  const cancelRef = useRef<View>(null);
  useEffect(() => {
    if (!visible || !destructive) return;
    // After the modal has mounted, move the screen reader to Cancel.
    const t = setTimeout(() => {
      if (cancelRef.current) AccessibilityInfo.sendAccessibilityEvent(cancelRef.current, 'focus');
    }, motion.colour);
    return () => clearTimeout(t);
  }, [visible, destructive]);
  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      onRequestClose={() =>
        !submitting && (onRequestClose ?? (hideCancel ? onConfirm : onCancel))()
      }
      statusBarTranslucent
    >
      <View style={styles.dialogHost}>
        <View style={styles.dialogScrim} />
        <View style={styles.dialog} accessibilityViewIsModal accessibilityRole="alert">
          {banner}
          {error ? <Banner tone="danger" title={error} urgent /> : null}
          <Text variant="title2" accessibilityRole="header">
            {title}
          </Text>
          {body ? (
            <Text variant="body" tone="secondary">
              {body}
            </Text>
          ) : null}
          {children}
          <View style={styles.dialogActions}>
            <Button
              label={confirmLabel}
              loadingLabel={submittingLabel}
              variant={destructive ? 'destructive-confirm' : hideCancel ? 'secondary' : 'primary'}
              onPress={onConfirm}
              loading={submitting}
            />
            {secondary ? (
              <Button
                label={secondary.label}
                variant="secondary"
                onPress={secondary.onPress}
                disabled={submitting}
              />
            ) : null}
            {hideCancel ? null : (
              <Button
                ref={cancelRef}
                label={cancelLabel}
                variant={secondary ? 'tertiary' : 'secondary'}
                size={secondary ? 'md' : 'lg'}
                onPress={onCancel}
                disabled={submitting}
              />
            )}
          </View>
        </View>
      </View>
    </Modal>
  );
}

interface ToastMessage {
  id: number;
  text: string;
  action?: { label: string; onPress: () => void };
  /** How long it stays; the default is the 4 s token. "Hidden. Undo" keeps 6 s (TC-6a). */
  durationMs?: number;
}

/** The Toast surface on its own, for a toast that must sit inside a modal (A-07 switch failed). */
export function Toast({ text }: { text: string }) {
  return (
    <View style={styles.toast} accessibilityRole="text" accessibilityLiveRegion="polite">
      <Text variant="small" tone="onInverse" style={styles.flex}>
        {text}
      </Text>
    </View>
  );
}

const ToastContext = createContext<
  ((text: string, action?: ToastMessage['action'], durationMs?: number) => void) | null
>(null);

/**
 * Toast (06 §12.34): one at a time, queued, 4 s, announced politely. Confirms what just happened;
 * never the only record of an outcome and never used for errors that need action.
 */
export function ToastProvider({ children }: { children: ReactNode }) {
  const [queue, setQueue] = useState<ToastMessage[]>([]);
  const nextId = useRef(1);
  const show = useCallback((text: string, action?: ToastMessage['action'], durationMs?: number) => {
    setQueue((q) => [...q, { id: nextId.current++, text, action, durationMs }]);
  }, []);
  const current = queue[0];
  const [opacity] = useState(() => new Animated.Value(0));
  const insets = useSafeAreaInsets();
  // Reduced motion (TC14.5): the toast appears and leaves without its fade. Kept in a ref so a
  // change of the setting never restarts a toast already on screen.
  const reduce = useReducedMotion();
  const fade = useRef<number>(motion.colour);
  useEffect(() => {
    fade.current = reduce ? 0 : motion.colour;
  }, [reduce]);

  useEffect(() => {
    if (!current) return;
    AccessibilityInfo.announceForAccessibility(current.text);
    Animated.timing(opacity, {
      toValue: 1,
      duration: fade.current,
      useNativeDriver: true,
    }).start();
    const t = setTimeout(() => {
      Animated.timing(opacity, {
        toValue: 0,
        duration: fade.current,
        useNativeDriver: true,
      }).start(() => setQueue((q) => q.slice(1)));
    }, current.durationMs ?? motion.toast);
    return () => clearTimeout(t);
  }, [current, opacity]);

  const value = useMemo(() => show, [show]);
  return (
    <ToastContext.Provider value={value}>
      {children}
      {current ? (
        <Animated.View
          pointerEvents="box-none"
          style={[
            styles.toastHost,
            { bottom: insets.bottom + size.bottomNav + space[12], opacity },
          ]}
        >
          <View style={styles.toast} accessibilityRole="text" accessibilityLiveRegion="polite">
            <Text variant="small" tone="onInverse" style={styles.flex}>
              {current.text}
            </Text>
            {current.action ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={current.action.label}
                onPress={current.action.onPress}
                style={styles.toastAction}
              >
                <Text variant="small" tone="onInverse" style={styles.toastActionText}>
                  {current.action.label}
                </Text>
              </Pressable>
            ) : null}
          </View>
        </Animated.View>
      ) : null}
    </ToastContext.Provider>
  );
}

export function useToast() {
  const show = useContext(ToastContext);
  if (!show) throw new Error('useToast must be used inside ToastProvider');
  return show;
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  sheetHost: { flex: 1, justifyContent: 'flex-end' },
  panelHost: { justifyContent: 'center', padding: space[24] },
  panel: { borderRadius: radius.card },
  sheetNotice: {
    position: 'absolute',
    bottom: '100%',
    left: 0,
    right: 0,
    paddingHorizontal: space[16],
    paddingBottom: space[12],
    alignItems: 'center',
  },
  scrim: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    backgroundColor: color.scrim,
  },
  sheet: {
    maxHeight: '90%',
    width: '100%',
    maxWidth: size.sheetMax,
    alignSelf: 'center',
    backgroundColor: color.surfaceRaised,
    borderTopLeftRadius: radius.card,
    borderTopRightRadius: radius.card,
    paddingTop: space[8],
    ...elevation.lift,
  },
  grab: {
    width: space[32] + space[4],
    height: space[4],
    borderRadius: radius.ctl,
    backgroundColor: color.borderDefault,
    alignSelf: 'center',
  },
  sheetHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingLeft: space[20],
    paddingRight: space[8],
    paddingTop: space[8],
  },
  sheetBody: { paddingHorizontal: space[20], paddingBottom: space[16], gap: space[12] },
  sheetFooter: { paddingHorizontal: space[20], paddingTop: space[8], gap: space[8] },
  dialogHost: { flex: 1, justifyContent: 'center', alignItems: 'center', padding: space[24] },
  dialogScrim: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    backgroundColor: color.scrim,
  },
  dialog: {
    width: '100%',
    maxWidth: size.dialogMax,
    gap: space[12],
    padding: space[24],
    borderRadius: radius.card,
    backgroundColor: color.surfaceRaised,
    ...elevation.lift,
  },
  dialogActions: { gap: space[8], marginTop: space[8] },
  toastHost: { position: 'absolute', left: space[16], right: space[16], alignItems: 'center' },
  toastAction: {
    minWidth: size.target,
    minHeight: size.target,
    alignItems: 'center',
    justifyContent: 'center',
    marginVertical: -space[12],
    marginRight: -space[8],
  },
  toastActionText: { fontFamily: FONT.textMedium, textDecorationLine: 'underline' },
  toast: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space[16],
    paddingHorizontal: space[16],
    paddingVertical: space[12],
    borderRadius: radius.tile,
    backgroundColor: color.surfaceInverse,
    maxWidth: size.dialogMax,
    width: '100%',
    ...elevation.lift,
  },
});
