import { Redirect, Tabs } from 'expo-router';
import {
  Compass,
  House,
  Images,
  LayoutDashboard,
  MessageCircle,
  UserRound,
} from 'lucide-react-native';
import { SessionCheck } from '@/components/SignInParts';
import { FloatingTabBar, TabIcon, tabBarOptions } from '@/components/TabBar';
import { useAuth } from '@/lib/auth';
import { useAppFlags } from '@/lib/boards';
import { useBadgeRefresh, useUnreadBadge } from '@/lib/inbox';
import { useBellRefresh } from '@/lib/notifications';
import { homeFor, useSignInFlow } from '@/lib/sign-in-flow';

/**
 * Bottom navigation per role (06 §12.4, scope §5.4):
 * guest: Discover, Sign in; homeowner: Home, Discover, Messages, Account;
 * professional: Home, Discover, Messages, Portfolio (P8.3-08, DISCOVERY-016, D-P8-31), with Account
 * in the header avatar (Amendment A, D4: `useAccountAvatar`).
 * Canvas sits after Discover while `features.canvas` or `features.boards` is on (MB-3).
 * Hidden tabs keep their routes for deep links. The bar is the floating pill (D-TB-01).
 */
export default function TabsLayout() {
  const { state } = useAuth();
  const { browsing } = useSignInFlow();
  const role = state.kind === 'signed_in' ? state.me.active_role : null;
  // The Messages badge counts conversations with unread messages for the active role (D-P9-19).
  const badgeKey = state.kind === 'signed_in' && role ? `${state.me.id}|${role}` : null;
  useBadgeRefresh(badgeKey);
  // The bell (D-P11-11): the same refresh moments as the Messages badge.
  useBellRefresh(badgeKey);
  const unread = useUnreadBadge();
  // The Canvas tab shows while `features.canvas` or `features.boards` is on (MB-3, MB-4).
  const flags = useAppFlags();
  // A-02: the session check shows the wordmark only; signed out starts on Welcome until the guest
  // chooses "Browse without signing in".
  if (state.kind === 'loading') return <SessionCheck />;
  if (state.kind === 'signed_out' && !browsing) return <Redirect href="/welcome" />;
  // A restricted account has its own screen (A-17, A-20); the tabs never show behind it. A
  // suspended account with a deletion pending stays on A-17, which shows the deletion banner.
  const suspended =
    state.kind === 'signed_in' && (state.me.status === 'suspended' || state.me.suspension !== null);
  // A-18 (first consent and re-consent), A-05 and A-06 hold the app until they are answered.
  if (state.kind === 'signed_in' && !suspended) {
    const o = state.me.onboarding;
    if (state.me.consent.required || !o.name_done || !o.role_done)
      return <Redirect href={homeFor(state.me)} />;
  }
  if (suspended) return <Redirect href="/suspended" />;
  if (state.kind === 'signed_in' && state.me.status === 'deletion_pending')
    return <Redirect href="/account/delete" />;
  const show = (visible: boolean) => (visible ? {} : { href: null });
  return (
    // history: back from Account (opened from the header avatar, D4) returns to the tab it came from.
    <Tabs
      screenOptions={tabBarOptions()}
      tabBar={(props) => <FloatingTabBar {...props} />}
      backBehavior="history"
    >
      <Tabs.Screen
        name="home"
        options={{
          title: 'Home',
          ...show(role !== null),
          tabBarIcon: ({ focused }) => <TabIcon icon={House} focused={focused} />,
        }}
      />
      <Tabs.Screen
        name="index"
        options={{
          title: 'Discover',
          tabBarIcon: ({ focused }) => <TabIcon icon={Compass} focused={focused} />,
        }}
      />
      <Tabs.Screen
        name="canvas"
        options={{
          title: 'Canvas',
          ...show(flags.canvas || flags.boards),
          tabBarIcon: ({ focused }) => <TabIcon icon={LayoutDashboard} focused={focused} />,
        }}
      />
      <Tabs.Screen
        name="messages"
        options={{
          title: 'Messages',
          ...show(role !== null),
          tabBarIcon: ({ focused }) => (
            <TabIcon icon={MessageCircle} focused={focused} badge={unread} />
          ),
        }}
      />
      <Tabs.Screen
        name="portfolio"
        options={{
          title: 'Portfolio',
          ...show(role === 'professional'),
          tabBarIcon: ({ focused }) => <TabIcon icon={Images} focused={focused} />,
        }}
      />
      <Tabs.Screen
        name="account"
        options={{
          title: state.kind === 'signed_in' ? 'Account' : 'Sign in',
          ...show(role !== 'professional'),
          tabBarIcon: ({ focused }) => <TabIcon icon={UserRound} focused={focused} />,
        }}
      />
    </Tabs>
  );
}
