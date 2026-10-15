import type { ReactNode } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { color, size, space } from '@/theme';
import { AppBar, type AppBarAction, type AppBarTextAction } from './AppBar';
import { ProgressSteps } from './ProgressSteps';
import { Text } from './Text';

/**
 * Task screens (sign-in, code, consent, onboarding; kit TaskScreen as drawn for A-03 to A-06):
 * an AppBar with back only (no wordmark), then a 32 × 2 bronze rule, an optional context line,
 * the title in title-1 and one line of body, the content, and the primary action pinned at the
 * bottom above the keyboard. Onboarding steps put ProgressSteps in the app bar (`progress`).
 */
export function TaskScreen({
  title,
  lede,
  context,
  children,
  footer,
  footerEdge = false,
  canGoBack = true,
  onBack,
  progress,
  appBarTitle,
  appBarActions,
  appBarAction,
  banner,
  appBar = true,
  lead,
  caption,
  fill = false,
}: {
  title: string;
  lede?: ReactNode;
  /** A short line above the title in bronze, e.g. the role being set up. */
  context?: string;
  children: ReactNode;
  footer?: ReactNode;
  /** A 1 pt edge above the pinned action (onboarding steps). */
  footerEdge?: boolean;
  canGoBack?: boolean;
  onBack?: () => void;
  /** Onboarding: "Step n of total: label" in the app bar title slot. */
  progress?: { step: number; total: number; label?: string };
  /** Any other app bar title (a string or a node); `progress` wins when both are set. */
  appBarTitle?: ReactNode;
  appBarActions?: AppBarAction[];
  appBarAction?: AppBarTextAction;
  /** Global banner under the app bar (offline, restricted). */
  banner?: ReactNode;
  /** false draws no app bar at all (A-18, A-05: no back and no bar title, so no empty bar). */
  appBar?: boolean;
  /** Content above the title block: ProgressSteps in the body, a banner above the title. */
  lead?: ReactNode;
  /** One quiet caption above the rule ("Pick up where you left off."). */
  caption?: string;
  /** The content fills the free height (A-06 panels share it equally). */
  fill?: boolean;
}) {
  return (
    <SafeAreaView style={styles.safe} edges={['top', 'bottom', 'left', 'right']}>
      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        {appBar ? (
          <AppBar
            variant="back"
            back={canGoBack}
            onBack={onBack}
            title={progress ? <ProgressSteps {...progress} /> : appBarTitle}
            actions={appBarActions}
            action={appBarAction}
          />
        ) : null}
        {banner}
        <ScrollView
          contentContainerStyle={[styles.scroll, !appBar && styles.scrollBare]}
          keyboardShouldPersistTaps="handled"
        >
          <View style={[styles.column, fill && styles.fill]}>
            {lead}
            <View style={styles.titles}>
              {caption ? (
                <Text variant="caption" tone="tertiary">
                  {caption}
                </Text>
              ) : null}
              <View style={styles.rule} />
              {context ? (
                <Text variant="eyebrow" style={styles.context}>
                  {context}
                </Text>
              ) : null}
              <Text variant="title1" accessibilityRole="header">
                {title}
              </Text>
              {lede ? (
                <Text variant="body" tone="secondary">
                  {lede}
                </Text>
              ) : null}
            </View>
            {children}
          </View>
        </ScrollView>
        {footer ? (
          <View style={[styles.footer, footerEdge && styles.footerEdge]}>
            <View style={styles.footerColumn}>{footer}</View>
          </View>
        ) : null}
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: color.bgPage },
  flex: { flex: 1 },
  scroll: {
    flexGrow: 1,
    paddingHorizontal: size.gutter,
    paddingTop: space[8],
    paddingBottom: space[24],
  },
  scrollBare: { paddingTop: space[24] },
  column: { width: '100%', maxWidth: size.readingMax, alignSelf: 'center', gap: space[24] },
  fill: { flex: 1 },
  titles: { gap: space[8] },
  rule: {
    width: space[32],
    height: size.indicator,
    backgroundColor: color.actionPrimary,
    marginBottom: space[8],
  },
  context: { color: color.textLink },
  footer: {
    paddingHorizontal: size.gutter,
    paddingTop: space[12],
    paddingBottom: space[16],
    backgroundColor: color.bgPage,
  },
  footerEdge: { borderTopWidth: size.hairline, borderTopColor: color.borderSubtle },
  footerColumn: { width: '100%', maxWidth: size.readingMax, alignSelf: 'center', gap: space[8] },
});
