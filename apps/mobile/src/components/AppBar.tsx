import { router } from 'expo-router';
import { ChevronLeft, X, type LucideIcon } from 'lucide-react-native';
import type { ReactNode } from 'react';
import { ActivityIndicator, Image, Pressable, StyleSheet, View } from 'react-native';
import { color, size, space } from '@/theme';
import { IconButton } from './IconButton';
import { Text } from './Text';
import wordmark from '../../assets/wordmark-ink.png';

const WORDMARK_RATIO = 687 / 180;
const WORDMARK_HEIGHT = space[16] + space[2];

/** A trailing icon action. Put any count in the label too: "Notifications, 3 unread". */
export interface AppBarAction {
  icon: LucideIcon;
  label: string;
  onPress: () => void;
  badge?: number;
  badgeCap?: number;
  selected?: boolean;
  /** Drawn but not usable; the screen says why (B-02 Share on an empty board). */
  disabled?: boolean;
}

/** The modal variant's one text action ("Save"). */
export interface AppBarTextAction {
  label: string;
  onPress: () => void;
  disabled?: boolean;
  loading?: boolean;
}

export interface AppBarProps {
  /**
   * root: wordmark, then at most two trailing icons (cart when it has items, then bell).
   * back: back button and a title. modal: close, a title and one text action.
   */
  variant?: 'root' | 'back' | 'modal';
  /** A string is the screen's title (title-3, at most two lines); a node fills the title slot,
   * for example ProgressSteps on onboarding. */
  title?: ReactNode;
  /** back variant: false hides the back button (the first step of a flow). */
  back?: boolean;
  /** Defaults to router.back(), or home when there is no history. */
  onBack?: () => void;
  /** modal variant: closes the task. */
  onClose?: () => void;
  /** At most two trailing icon actions. */
  actions?: AppBarAction[];
  /** modal (and back) variant: one text action. */
  action?: AppBarTextAction;
  /** Extra trailing content before the actions. */
  trailing?: ReactNode;
  /** After scroll: a 1 pt bottom edge. */
  scrolled?: boolean;
  /**
   * root variant: the professional's header avatar, leading (D-70-2, D-A1-08, `useAccountAvatar`).
   * With it the wordmark follows the avatar.
   */
  avatar?: ReactNode;
  /**
   * root variant with an avatar: the verification chip, after the avatar in place of the wordmark
   * until the professional is verified (70.5, D-A1-08).
   */
  status?: ReactNode;
}

function goBack() {
  if (router.canGoBack()) router.back();
  else router.replace('/');
}

/**
 * AppBar (06 §12.3, kit 40.25): 64 high on the page ground, never dark, never a search field.
 * Root screens carry the wordmark and put their title in the page body; pushed screens carry back
 * and a title; modal tasks carry close and one text action. No edge at rest, a 1 pt edge after
 * scroll. The title clamps at two lines (A11Y-20).
 */
export function AppBar({
  variant = 'back',
  title,
  back = true,
  onBack = goBack,
  onClose = goBack,
  actions = [],
  action,
  trailing,
  scrolled = false,
  avatar,
  status,
}: AppBarProps) {
  const icons = actions.slice(0, 2);
  const mark = (
    <Image
      source={wordmark}
      accessibilityLabel="Tatva"
      accessibilityRole="image"
      style={[styles.wordmark, avatar ? styles.wordmarkAfter : null]}
      resizeMode="contain"
    />
  );
  const leading =
    variant === 'root' ? (
      avatar ? (
        <View style={styles.lead}>
          {avatar}
          {status ?? mark}
        </View>
      ) : (
        mark
      )
    ) : variant === 'modal' ? (
      <IconButton icon={X} label="Close" onPress={onClose} />
    ) : back ? (
      <IconButton icon={ChevronLeft} label="Back" onPress={onBack} />
    ) : null;
  return (
    <View style={[styles.bar, scrolled && styles.scrolled]}>
      {leading}
      <View style={[styles.title, !leading && styles.titleAlone]}>
        {typeof title === 'string' ? (
          <Text variant="title3" accessibilityRole="header" numberOfLines={2}>
            {title}
          </Text>
        ) : (
          title
        )}
      </View>
      {trailing}
      {action ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={action.label}
          accessibilityState={{ disabled: !!action.disabled, busy: !!action.loading }}
          disabled={action.disabled || action.loading}
          onPress={action.onPress}
          style={styles.textAction}
        >
          {action.loading ? (
            <ActivityIndicator size="small" color={color.textLink} />
          ) : (
            <Text
              variant="label"
              style={{ color: action.disabled ? color.textDisabled : color.textLink }}
            >
              {action.label}
            </Text>
          )}
        </Pressable>
      ) : null}
      {icons.map((a) => (
        <IconButton
          key={a.label}
          icon={a.icon}
          label={a.label}
          onPress={a.onPress}
          badge={a.badge}
          badgeCap={a.badgeCap}
          selected={a.selected}
          disabled={a.disabled}
        />
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  bar: {
    minHeight: size.appBar,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: space[8],
    backgroundColor: color.bgPage,
  },
  scrolled: { borderBottomWidth: size.hairline, borderBottomColor: color.borderSubtle },
  wordmark: {
    height: WORDMARK_HEIGHT,
    width: WORDMARK_HEIGHT * WORDMARK_RATIO,
    marginLeft: space[12],
  },
  wordmarkAfter: { marginLeft: space[8] },
  lead: { flexDirection: 'row', alignItems: 'center', gap: space[4] },
  title: { flex: 1, minWidth: 0, paddingLeft: space[4], justifyContent: 'center' },
  titleAlone: { paddingLeft: space[12] },
  textAction: {
    minHeight: size.target,
    minWidth: size.target,
    paddingHorizontal: space[12],
    alignItems: 'center',
    justifyContent: 'center',
  },
});
