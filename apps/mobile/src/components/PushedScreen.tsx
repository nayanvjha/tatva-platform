import type { ReactNode } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { color, size, space } from '@/theme';
import { AppBar, type AppBarAction } from './AppBar';

/**
 * A pushed screen as the account sheet draws its sections and A-20 (kit phone with a pushed
 * AppBar): back and a title in the bar, the content on the page ground with 16 between blocks,
 * and the action pinned at the bottom above the keyboard (`footerEdge` adds the 1 pt rule).
 * `appBar={false}` drops the bar for a view that replaces the stack (A-20 scheduled); `center`
 * centres the content vertically. `actions` passes trailing icon actions to the bar, for a screen
 * whose primary action lives in the header (020: "+" to start a new project).
 */
export function PushedScreen({
  title,
  children,
  footer,
  footerEdge = false,
  onBack,
  appBar = true,
  center = false,
  actions,
}: {
  title?: string;
  children: ReactNode;
  footer?: ReactNode;
  footerEdge?: boolean;
  onBack?: () => void;
  appBar?: boolean;
  center?: boolean;
  actions?: AppBarAction[];
}) {
  return (
    <SafeAreaView style={styles.safe} edges={['top', 'bottom', 'left', 'right']}>
      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        {appBar ? (
          <AppBar variant="back" title={title} onBack={onBack} actions={actions} />
        ) : null}
        <ScrollView
          contentContainerStyle={[styles.scroll, center && styles.center]}
          keyboardShouldPersistTaps="handled"
        >
          <View style={styles.column}>{children}</View>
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
  center: { justifyContent: 'center' },
  column: { width: '100%', maxWidth: size.readingMax, alignSelf: 'center', gap: space[16] },
  footer: {
    paddingHorizontal: size.gutter,
    paddingTop: space[12],
    paddingBottom: space[16],
    backgroundColor: color.bgPage,
  },
  footerEdge: { borderTopWidth: size.hairline, borderTopColor: color.borderSubtle },
  footerColumn: { width: '100%', maxWidth: size.readingMax, alignSelf: 'center', gap: space[16] },
});
