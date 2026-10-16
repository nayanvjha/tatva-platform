import type { ReactNode, Ref } from 'react';
import {
  Image,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  View,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useState } from 'react';
import { color, size, space } from '@/theme';
import wordmark from '../../../assets/wordmark-ink.png';
import { AppBar, type AppBarAction, type AppBarTextAction } from '../AppBar';
import { Button } from '../Button';
import { ProgressSteps } from '../ProgressSteps';
import { Text } from '../Text';

const WORDMARK_RATIO = 687 / 180;
const WORDMARK_HEIGHT = space[16] + space[2];

/**
 * The professional frame (pro-onboarding sheet, "The step frame"; pro-profile sheet): an AppBar
 * with back and either the centred wordmark (P-01), "Step n of 7: name" (P-02 to P-07), or a
 * plain title (edit mode, P-12); then the global banner slot, an optional pinned strip (P-03
 * search), the scrolling column and the sticky action bar with its top hairline.
 */
export function ProScreen({
  wordmarkTitle = false,
  progress,
  appBarTitle,
  appBarAction,
  appBarActions,
  trailing,
  onBack,
  canGoBack = true,
  banner,
  before,
  pinned,
  children,
  footer,
  scrollRef,
  belowBar,
}: {
  /** P-01: the wordmark centred in the title slot, no ProgressSteps. */
  wordmarkTitle?: boolean;
  /** P-02 to P-07 in onboarding: step and name; total is 7. */
  progress?: { step: number; label: string };
  /** Edit mode and P-12: a plain title instead of ProgressSteps. */
  appBarTitle?: string;
  appBarAction?: AppBarTextAction;
  appBarActions?: AppBarAction[];
  trailing?: ReactNode;
  onBack?: () => void;
  canGoBack?: boolean;
  /** Global banner under the AppBar (P-07 frame). */
  banner?: ReactNode;
  /** Content above a pinned strip; scrolls away (P-03 head). */
  before?: ReactNode;
  /** A strip that sticks under the AppBar while the content scrolls (P-03 search). */
  pinned?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  scrollRef?: Ref<ScrollView>;
  /** Under the AppBar, above the banner: P-07's "Step 7 of 7" row. */
  belowBar?: ReactNode;
}) {
  const [scrolled, setScrolled] = useState(false);
  const onScroll = (e: NativeSyntheticEvent<NativeScrollEvent>) =>
    setScrolled(e.nativeEvent.contentOffset.y > 0);
  const title = wordmarkTitle ? (
    <View style={styles.wordmarkWrap}>
      <Image
        source={wordmark}
        accessibilityLabel="Tatva"
        accessibilityRole="image"
        style={styles.wordmark}
        resizeMode="contain"
      />
    </View>
  ) : progress ? (
    <View style={styles.steps}>
      <ProgressSteps step={progress.step} total={7} label={progress.label} />
    </View>
  ) : (
    appBarTitle
  );
  const sticky = pinned !== undefined;
  return (
    <SafeAreaView style={styles.safe} edges={['top', 'bottom', 'left', 'right']}>
      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <AppBar
          variant="back"
          back={canGoBack}
          onBack={onBack}
          title={title}
          action={appBarAction}
          actions={appBarActions}
          trailing={trailing}
          scrolled={scrolled && !belowBar}
        />
        {belowBar}
        {banner}
        <ScrollView
          ref={scrollRef}
          contentContainerStyle={styles.scroll}
          keyboardShouldPersistTaps="handled"
          onScroll={onScroll}
          scrollEventThrottle={64}
          stickyHeaderIndices={sticky ? [1] : undefined}
        >
          {sticky ? (
            <View style={[styles.column, styles.pad]}>{before}</View>
          ) : (
            <View style={[styles.column, styles.pad]}>{children}</View>
          )}
          {sticky ? <View style={[styles.pin, scrolled && styles.pinEdge]}>{pinned}</View> : null}
          {sticky ? <View style={[styles.column, styles.padList]}>{children}</View> : null}
        </ScrollView>
        {footer ? (
          <View style={styles.footer}>
            <View style={styles.footerColumn}>{footer}</View>
          </View>
        ) : null}
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

/**
 * The sticky action: a disabled button's reason sits above it as real text (pro-onboarding
 * "Continue disabled with reason"), read with the button by a screen reader.
 */
export function StepAction({
  label,
  onPress,
  loading = false,
  loadingLabel = 'Saving',
  disabled = false,
  reason,
  children,
}: {
  label: string;
  onPress: () => void;
  loading?: boolean;
  loadingLabel?: string;
  disabled?: boolean;
  reason?: string | null;
  /** A tertiary action beneath the primary (P-01 "Not now"). */
  children?: ReactNode;
}) {
  const why = disabled && reason ? reason : null;
  return (
    <>
      {why ? (
        <Text variant="caption" tone="tertiary" accessibilityLiveRegion="polite">
          {why}
        </Text>
      ) : null}
      <Button
        label={label}
        size="md"
        onPress={onPress}
        loading={loading}
        loadingLabel={loadingLabel}
        disabled={disabled}
        accessibilityHint={why ?? undefined}
      />
      {children}
    </>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: color.bgPage },
  flex: { flex: 1 },
  wordmarkWrap: { alignItems: 'center', paddingRight: space[48] },
  wordmark: { height: WORDMARK_HEIGHT, width: WORDMARK_HEIGHT * WORDMARK_RATIO },
  steps: { paddingRight: space[20] },
  scroll: { flexGrow: 1, paddingBottom: space[24] },
  column: { width: '100%', maxWidth: size.readingMax, alignSelf: 'center', gap: space[24] },
  pad: { paddingHorizontal: size.gutter, paddingTop: space[8] },
  padList: { paddingHorizontal: size.gutter },
  pin: {
    paddingHorizontal: size.gutter,
    paddingTop: space[4],
    paddingBottom: space[12],
    backgroundColor: color.bgPage,
  },
  pinEdge: { borderBottomWidth: size.hairline, borderBottomColor: color.borderSubtle },
  footer: {
    paddingHorizontal: size.gutter,
    paddingTop: space[12],
    paddingBottom: space[16],
    backgroundColor: color.bgPage,
    borderTopWidth: size.hairline,
    borderTopColor: color.borderSubtle,
  },
  footerColumn: { width: '100%', maxWidth: size.readingMax, alignSelf: 'center', gap: space[8] },
});
