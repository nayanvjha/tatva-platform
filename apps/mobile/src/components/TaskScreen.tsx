import { router } from 'expo-router';
import { ChevronLeft } from 'lucide-react-native';
import type { ReactNode } from 'react';
import {
  Image,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { color, size, space } from '@/theme';
import { Text } from './Text';
import wordmark from '../../assets/wordmark-ink.png';

const WORDMARK_RATIO = 180 / 687;

/**
 * Task screens (sign-in, code, consent, onboarding): quiet header with back and a faint wordmark,
 * a bronze rule above a Spectral title, the content, and the primary action pinned at the bottom
 * above the keyboard (TATVA-DESIGN SignIn and OTP composition on MVP tokens).
 */
export function TaskScreen({
  title,
  lede,
  children,
  footer,
  canGoBack = true,
}: {
  title: string;
  lede?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  canGoBack?: boolean;
}) {
  return (
    <SafeAreaView style={styles.safe} edges={['top', 'bottom', 'left', 'right']}>
      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <View style={styles.header}>
          {canGoBack ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Back"
              hitSlop={space[8]}
              onPress={() => (router.canGoBack() ? router.back() : router.replace('/'))}
              style={styles.back}
            >
              <ChevronLeft
                size={size.iconLg}
                strokeWidth={size.iconStroke}
                absoluteStrokeWidth
                color={color.textPrimary}
              />
            </Pressable>
          ) : (
            <View style={styles.back} />
          )}
          <Image
            source={wordmark}
            accessibilityLabel="Tatva"
            style={styles.wordmark}
            resizeMode="contain"
          />
        </View>
        <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
          <View style={styles.column}>
            <View style={styles.titles}>
              <View style={styles.rule} />
              <Text variant="display" accessibilityRole="header">
                {title}
              </Text>
              {lede ? (
                <Text variant="bodyLg" tone="secondary">
                  {lede}
                </Text>
              ) : null}
            </View>
            {children}
          </View>
        </ScrollView>
        {footer ? <View style={styles.footer}>{footer}</View> : null}
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: color.bgPage },
  flex: { flex: 1 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: space[16],
    paddingTop: space[8],
  },
  back: { width: size.target, height: size.target, alignItems: 'center', justifyContent: 'center' },
  wordmark: {
    width: space[80],
    height: space[80] * WORDMARK_RATIO,
    opacity: 0.5,
    marginRight: space[8],
  },
  scroll: {
    flexGrow: 1,
    paddingHorizontal: space[24],
    paddingTop: space[48],
    paddingBottom: space[24],
  },
  column: { width: '100%', maxWidth: size.readingMax, alignSelf: 'center', gap: space[40] },
  titles: { gap: space[16] },
  rule: { width: space[32], height: size.hairline, backgroundColor: color.actionPrimary },
  footer: {
    paddingHorizontal: space[24],
    paddingBottom: space[16],
    paddingTop: space[8],
    width: '100%',
    maxWidth: size.readingMax,
    alignSelf: 'center',
    gap: space[12],
  },
});
