import { router } from 'expo-router';
import type { ReactNode } from 'react';
import { Pressable, StyleSheet } from 'react-native';
import { useAuth } from '@/lib/auth';
import { size } from '@/theme';
import type { AppBarAction, AppBarProps } from './AppBar';
import { Avatar } from './Display';
import { useBellAction } from './notifications/useBellAction';

/**
 * The header avatar (Amendment A, kit appbar `avatar`, D4): a professional's bar has five tabs
 * (Home, Discover, Canvas, Messages, Portfolio), so Account opens from a 32 avatar leading every
 * root bar, the wordmark after it (D-70-2, D-A1-08). Homeowners and guests keep Account in the tab
 * bar, so they get nothing here.
 */
export function useAccountAvatar(): ReactNode | undefined {
  const { state } = useAuth();
  if (state.kind !== 'signed_in' || state.me.active_role !== 'professional') return undefined;
  const name = state.me.name?.trim() || 'Account';
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Account"
      onPress={() => router.push('/account')}
      style={({ pressed }) => [styles.target, pressed && styles.pressed]}
    >
      <Avatar name={name} size="sm" />
    </Pressable>
  );
}

/**
 * The universal search action (dp-search, C-05): Projects, Ideas, People and Collections in one
 * box. Signed in only — three of its four groups (`/home-projects`, `/boards`) are per-member.
 */
function useSearchAction(): AppBarAction {
  return {
    icon: 'search',
    label: 'Search',
    onPress: () => router.push('/search'),
  };
}

/**
 * The root bar for Discover, Canvas and Messages: the wordmark, search and the bell once signed
 * in (70.5, D-P11-11), and the professional's avatar. Guests get the wordmark alone. At most two
 * trailing actions are drawn (`AppBar`), so search leads and the bell follows.
 */
export function useRootBar(): AppBarProps {
  const { state } = useAuth();
  const search = useSearchAction();
  const bell = useBellAction();
  const avatar = useAccountAvatar();
  return { variant: 'root', actions: state.kind === 'signed_in' ? [search, bell] : [], avatar };
}

const styles = StyleSheet.create({
  target: {
    minWidth: size.target,
    minHeight: size.target,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pressed: { opacity: 0.7 },
});
